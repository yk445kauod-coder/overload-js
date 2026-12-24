'use strict';

const EventEmitter = require('./EventEmitter');
const MetricsAggregator = require('./Metrics');
const VirtualUser = require('./VirtualUser');
const { RateLimiter, sleep } = require('./Scheduler');

/**
 * Runs a scenario in one process.
 *
 * Two models, because they answer different questions:
 *   - closed (`users`): N clients looping as fast as the app allows. Use it to
 *     ask "what breaks with 2,000 concurrent shoppers".
 *   - open (`rate`): arrivals paced by a token bucket. Use it to ask "what
 *     happens at 5,000 requests per second" without the request rate being a
 *     function of how slow the app is.
 */
class SimulationEngine {
  constructor(options = {}) {
    this.scenario = options.scenario || null;
    this.adapterFactory = options.adapterFactory || null;
    this.adapter = options.adapter || null;
    this.metrics = options.metrics || new MetricsAggregator();
    this.emitter = options.emitter || new EventEmitter();
    this.users = options.users || (this.scenario && this.scenario.users) || 0;
    this.rate = options.rate || (this.scenario && this.scenario.rate) || 0;
    this.durationMs = options.durationMs || (this.scenario && this.scenario.durationMs) || 0;
    this.graceMs = options.graceMs ?? 5000;
    this.retry = options.retry || { attempts: 1, delay: 0 };
    this.maxConcurrency = options.maxConcurrency || 10000;
    this.plan = options.plan || (this.scenario && this.scenario.plan) || null;
    this.stagesAreRate = options.stagesAreRate ?? Boolean(this.scenario && this.scenario.stagesAreRate);
    this.statsIntervalMs = options.statsIntervalMs || 1000;
    this.rateLimiter = this.rate > 0 ? new RateLimiter({ rate: this.rate }) : null;
    this.activeUsers = 0;
    this.spawnedUsers = 0;
    this.pendingFlows = 0;
    this.stopping = false;
    this.userPromises = new Set();
    this.liveUsers = new Set();
    this.statsTimer = null;
    this.selector = steps => this.pickStep(steps);
  }

  pickStep(steps) {
    const total = steps.reduce((sum, step) => sum + Math.max(0, step.weight ?? 1), 0);
    if (total <= 0) return steps[0];
    let cursor = Math.random() * total;
    for (const step of steps) {
      cursor -= Math.max(0, step.weight ?? 1);
      if (cursor < 0) return step;
    }
    return steps[steps.length - 1];
  }

  async run() {
    if (!this.scenario) throw new Error('SimulationEngine needs a scenario');
    this.metrics.reset();
    this.deadline = this.durationMs ? Date.now() + this.durationMs : 0;
    this.emitter.emit('simulation:start', { scenario: this.scenario.name, users: this.users, rate: this.rate });
    this.startStats();

    if (this.rate > 0) {
      await this.runOpenModel();
    } else {
      await this.runClosedModel();
    }

    await this.drain();
    this.stopStats();
    this.metrics.stop();
    const summary = this.metrics.summary({ slo: this.scenario.thresholds, users: this.users });
    this.emitter.emit('simulation:end', summary);
    return summary;
  }

  async runClosedModel() {
    const target = this.plan ? this.plan.peakTarget : this.users;
    const spawnUser = () => {
      if (this.stopping) return;
      if (this.deadline && Date.now() >= this.deadline) return;
      this.spawnedUsers += 1;
      const user = new VirtualUser(this.spawnedUsers, this.scenario, this.getAdapter(), this.metrics, this.emitter, {
        retry: this.retry,
        iterations: this.scenario.iterations,
        deadline: this.deadline,
        selector: this.selector
      });
      this.activeUsers += 1;
      this.liveUsers.add(user);
      const promise = user.run().finally(() => {
        this.activeUsers -= 1;
        this.liveUsers.delete(user);
        this.userPromises.delete(promise);
      });
      this.userPromises.add(promise);
      return user;
    };

    if (!this.plan) {
      for (let i = 0; i < target; i += 1) spawnUser();
      return;
    }

    // Ramp: every 250 ms compare the plan with what is running and correct it.
    let desired = 0;
    while (!this.stopping) {
      const elapsed = this.durationMs - (this.deadline - Date.now());
      if (this.deadline && Date.now() >= this.deadline) break;
      desired = this.plan.targetAt(Math.max(0, elapsed));
      while (this.activeUsers < desired) spawnUser();
      if (this.activeUsers > desired) {
        // Ask the excess to finish their current flow and exit.
        const excess = this.activeUsers - desired;
        let stopped = 0;
        for (const user of this.liveUsers) {
          if (stopped >= excess) break;
          user.stop();
          stopped += 1;
        }
      }
      await sleep(250);
    }
  }

  async runOpenModel() {
    const limiter = this.rateLimiter;
    const inFlight = new Set();
    const oneShot = () => {
      const user = new VirtualUser(this.spawnedUsers + 1, this.scenario, this.getAdapter(), this.metrics, this.emitter, {
        retry: this.retry,
        iterations: 1,
        deadline: this.deadline,
        selector: this.selector
      });
      this.spawnedUsers += 1;
      this.pendingFlows += 1;
      const promise = user.run().finally(() => {
        this.pendingFlows -= 1;
        inFlight.delete(promise);
        this.userPromises.delete(promise);
      });
      inFlight.add(promise);
      this.userPromises.add(promise);
      return promise;
    };

    while (!this.stopping) {
      if (this.deadline && Date.now() >= this.deadline) break;
      if (this.pendingFlows >= this.maxConcurrency) {
        await sleep(5);
        continue;
      }
      const allowed = await limiter.acquire();
      if (!allowed) break;
      oneShot();
    }
    await Promise.allSettled([...inFlight]);
  }

  async drain() {
    const deadline = Date.now() + this.graceMs;
    while (this.userPromises.size > 0 && Date.now() < deadline) {
      await Promise.race([
        Promise.allSettled([...this.userPromises]),
        sleep(Math.max(1, deadline - Date.now()))
      ]);
      if (this.userPromises.size > 0 && Date.now() >= deadline) break;
    }
    if (this.userPromises.size > 0) this.metrics.aborted = true;
  }

  getAdapter() {
    if (this.adapter) return this.adapter;
    if (this.adapterFactory) {
      this.adapter = this.adapterFactory(this.scenario);
      return this.adapter;
    }
    throw new Error('SimulationEngine needs an adapter or an adapterFactory');
  }

  startStats() {
    this.statsTimer = setInterval(() => {
      this.emitter.emit('engine:stats', {
        activeUsers: this.activeUsers,
        pendingFlows: this.pendingFlows,
        totalRequests: this.metrics.totalRequests,
        errors: this.metrics.errorCount
      });
    }, this.statsIntervalMs);
    if (this.statsTimer.unref) this.statsTimer.unref();
  }

  stopStats() {
    if (this.statsTimer) clearInterval(this.statsTimer);
    this.statsTimer = null;
  }

  stop() {
    this.stopping = true;
    if (this.rateLimiter) this.rateLimiter.stop();
    for (const user of this.liveUsers) user.stop();
  }
}

module.exports = SimulationEngine;
