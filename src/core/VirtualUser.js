'use strict';

const { render, pick } = require('./ScenarioCompiler');
const { sleep } = require('./Scheduler');

/**
 * One simulated client. It repeats the scenario flow until the engine stops it
 * or it runs out of iterations, and records one metric entry per logical step.
 */
class VirtualUser {
  constructor(id, scenario, adapter, metrics, emitter, options = {}) {
    this.id = id;
    this.scenario = scenario;
    this.adapter = adapter;
    this.metrics = metrics;
    this.emitter = emitter;
    this.context = { user: { id }, vars: {} };
    this.isRunning = false;
    this.retry = options.retry || { attempts: 1, delay: 0 };
    this.selector = options.selector || (steps => steps[steps.length - 1]);
    this.iterations = options.iterations || 0;
    this.deadline = options.deadline || 0;
    this.flow = scenario.config.flow;
  }

  async run() {
    this.isRunning = true;
    this.emitter.emit('user:start', { id: this.id });
    let iterations = 0;
    try {
      while (this.isRunning) {
        if (this.deadline && Date.now() >= this.deadline) break;
        if (this.iterations && iterations >= this.iterations) break;
        const completed = await this.runFlow();
        iterations += 1;
        this.emitter.emit('iteration:end', { id: this.id, iterations });
        if (!completed) break;
      }
    } catch (error) {
      this.emitter.emit('user:error', { id: this.id, error: error.message });
    } finally {
      this.isRunning = false;
      this.emitter.emit('user:end', { id: this.id, iterations });
    }
    return iterations;
  }

  async runFlow() {
    if (this.flow === 'random') {
      return this.executeStep(this.selector(this.scenario.steps));
    }
    for (const step of this.scenario.steps) {
      if (!this.isRunning) return false;
      if (this.deadline && Date.now() >= this.deadline) return false;
      const ok = await this.executeStep(step);
      if (!ok && step.onFailure === 'stop') return false;
    }
    return true;
  }

  async executeStep(rawStep) {
    const step = this.materialise(rawStep);
    const attempts = Math.max(1, this.retry.attempts || 1);
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const started = process.hrtime.bigint();
      this.emitter.emit('step:start', { id: this.id, step: step.name, attempt });
      try {
        const result = await this.adapter.execute(step, this.context);
        const latency = elapsedMs(started);
        this.assertExpectations(step, result);
        if (step.capture) this.capture(step.capture, result);
        this.metrics.record({
          userId: this.id,
          stepName: step.name,
          success: true,
          latency,
          status: result.status,
          bytes: result.bytes || 0,
          retry: attempt > 1
        });
        this.emitter.emit('step:success', { id: this.id, step: step.name, latency, attempt });
        await sleep(this.sampleThinkTime(step.thinkTime));
        return true;
      } catch (error) {
        const latency = elapsedMs(started);
        if (attempt < attempts) {
          this.emitter.emit('step:retry', { id: this.id, step: step.name, attempt, error: error.message });
          await sleep(this.retry.delay || 0);
          continue;
        }
        this.metrics.record({
          userId: this.id,
          stepName: step.name,
          success: false,
          latency,
          status: error.status,
          error: describe(error),
          retry: attempt > 1
        });
        this.emitter.emit('step:error', { id: this.id, step: step.name, error: error.message });
        if (step.onFailure === 'stop') this.isRunning = false;
        return false;
      }
    }
    return false;
  }

  materialise(step) {
    if (!step.params || Object.keys(step.params).length === 0) return step;
    return {
      ...step,
      params: render(step.params, this.context.vars),
      headers: render(step.headers || {}, this.context.vars)
    };
  }

  assertExpectations(step, result) {
    const expect = step.expect || {};
    if (expect.statuses && expect.statuses.length && !expect.statuses.includes(result.status)) {
      const error = new Error(`HTTP ${result.status} not in expected ${expect.statuses.join('/')}`);
      error.status = result.status;
      throw error;
    }
    if (expect.contains && typeof result.data === 'string' && !result.data.includes(expect.contains)) {
      throw new Error(`body does not contain "${expect.contains}"`);
    }
    if (expect.json) {
      const actual = pick(result.data, expect.json.path || expect.json);
      const expected = expect.json.equals ?? expect.json.value;
      if (expected !== undefined && String(actual) !== String(expected)) {
        throw new Error(`json ${expect.json.path} is ${actual}, expected ${expected}`);
      }
    }
  }

  capture(capture, result) {
    for (const [name, path] of Object.entries(capture)) {
      const value = pick(result.data, path);
      if (value !== undefined) this.context.vars[name] = value;
    }
  }

  sampleThinkTime(thinkTime) {
    if (!thinkTime) return 0;
    if (thinkTime.kind === 'uniform') {
      return thinkTime.min + Math.random() * (thinkTime.max - thinkTime.min);
    }
    return thinkTime.ms || 0;
  }

  stop() {
    this.isRunning = false;
  }
}

function elapsedMs(started) {
  return Number(process.hrtime.bigint() - started) / 1e6;
}

function describe(error) {
  if (error.status) return `HTTP ${error.status}`;
  if (error.code === 'ECONNREFUSED') return 'connection refused';
  if (error.code === 'ETIMEDOUT' || error.code === 'TIMEOUT') return 'timeout';
  if (error.code === 'ECONNRESET') return 'connection reset';
  return error.message || 'unknown error';
}

module.exports = VirtualUser;
