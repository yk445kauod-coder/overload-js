'use strict';

const path = require('path');
const { Worker } = require('worker_threads');
const MetricsAggregator = require('../core/Metrics');
const EventEmitter = require('../core/EventEmitter');

/**
 * Spreads one scenario over N worker threads.
 *
 * One Node process can push a few thousand concurrent sockets; past that the
 * event loop, not the app under test, is the bottleneck. Workers give the load
 * generator its own cores, and each worker reports a metric snapshot that the
 * coordinator merges with the same code path a single process uses.
 */
class Coordinator {
  constructor(options = {}) {
    if (!options.scenario) throw new Error('Coordinator needs a scenario');
    this.scenario = options.scenario;
    this.workers = Math.max(1, options.workers || 1);
    this.users = options.users || 0;
    this.rate = options.rate || 0;
    this.durationMs = options.durationMs || 0;
    this.graceMs = options.graceMs ?? 5000;
    this.retry = options.retry || { attempts: 1, delay: 0 };
    this.adapterOptions = options.adapterOptions || {};
    this.emitter = options.emitter || new EventEmitter();
    this.snapshots = [];
    this.crashes = [];
    this.workerRefs = [];
  }

  shardUsers() {
    if (!this.users) return 0;
    return Math.max(1, Math.floor(this.users / this.workers));
  }

  shardRate() {
    if (!this.rate) return 0;
    return Math.max(0.1, this.rate / this.workers);
  }

  async run() {
    const started = Date.now();
    this.emitter.emit('swarm:start', { workers: this.workers, users: this.users, rate: this.rate });
    const workerFile = path.join(__dirname, 'worker.js');
    const promises = [];

    for (let index = 0; index < this.workers; index += 1) {
      const worker = new Worker(workerFile, {
        workerData: {
          scenario: this.scenario,
          users: this.shardUsers(),
          rate: this.shardRate(),
          durationMs: this.durationMs,
          graceMs: this.graceMs,
          retry: this.retry,
          adapterOptions: this.adapterOptions
        }
      });
      this.workerRefs.push(worker);
      const promise = new Promise(resolve => {
        worker.on('message', message => {
          if (message.type === 'snapshot') this.snapshots.push(message.snapshot);
          else if (message.type === 'crash') this.crashes.push(message.error);
          else if (message.type === 'error') this.emitter.emit('step:error', message.event);
        });
        worker.on('error', error => {
          this.crashes.push(error.message);
          resolve();
        });
        worker.on('exit', resolve);
      });
      promises.push(promise);
    }

    await Promise.all(promises);
    const merged = MetricsAggregator.merge(this.snapshots.length ? this.snapshots : [emptySnapshot(started)]);
    const summary = merged.summary({ slo: this.scenario.thresholds });
    summary.workers = this.workers;
    summary.crashes = this.crashes;
    summary.wallMs = Date.now() - started;
    this.emitter.emit('swarm:end', summary);
    return summary;
  }

  async stop() {
    for (const worker of this.workerRefs) worker.postMessage({ type: 'stop' });
  }
}

function emptySnapshot(started) {
  return {
    startTime: started,
    endTime: Date.now(),
    totalRequests: 0,
    successCount: 0,
    errorCount: 0,
    steps: [],
    statuses: {},
    errors: {},
    timeline: []
  };
}

module.exports = Coordinator;
