'use strict';

const { parentPort, workerData } = require('worker_threads');
const SimulationEngine = require('../core/SimulationEngine');
const MetricsAggregator = require('../core/Metrics');
const { createAdapter } = require('../adapters');

const engine = new SimulationEngine({
  scenario: workerData.scenario,
  users: workerData.users,
  rate: workerData.rate,
  durationMs: workerData.durationMs,
  adapterFactory: scenario => createAdapter(scenario, workerData.adapterOptions),
  metrics: new MetricsAggregator(),
  graceMs: workerData.graceMs,
  retry: workerData.retry
});

engine.emitter.on('step:error', event => {
  parentPort.postMessage({ type: 'error', event });
});

parentPort.on('message', message => {
  if (message && message.type === 'stop') engine.stop();
});

process.on('unhandledRejection', error => {
  parentPort.postMessage({ type: 'crash', error: String(error && error.message ? error.message : error) });
});

(async () => {
  try {
    await engine.run();
    parentPort.postMessage({ type: 'snapshot', snapshot: engine.metrics.snapshot() });
  } catch (error) {
    parentPort.postMessage({ type: 'crash', error: error.message });
  } finally {
    process.exit(0);
  }
})();
