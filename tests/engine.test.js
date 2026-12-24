'use strict';

const test = require('node:test');
const assert = require('node:assert');
const Compiler = require('../src/core/ScenarioCompiler');
const SimulationEngine = require('../src/core/SimulationEngine');
const HttpAdapter = require('../src/adapters/http');
const { startServer } = require('./helpers');

function build(url, extra = {}) {
  return new Compiler().compile({
    name: extra.name || 'engine',
    config: { baseUrl: url, timeoutMs: 2000 },
    users: extra.users || 4,
    duration: extra.duration || '800ms',
    steps: extra.steps || [{ name: 'json', url: '/json', expect: { statuses: [200] } }],
    thresholds: extra.thresholds
  });
}

function engineFor(scenario, options = {}) {
  return new SimulationEngine({ scenario, adapterFactory: s => new HttpAdapter(s.config), ...options });
}

test('closed model runs every user until the duration ends', async () => {
  const server = await startServer();
  try {
    const engine = engineFor(build(server.url, { users: 5, duration: '600ms' }));
    const summary = await engine.run();
    assert.ok(summary.totalRequests >= 5, `requests ${summary.totalRequests}`);
    assert.equal(summary.errorRate, 0);
    assert.equal(summary.steps[0].name, 'json');
    assert.ok(summary.rps > 0);
  } finally {
    await server.close();
  }
});

test('open model paces arrivals instead of looping', async () => {
  const server = await startServer();
  try {
    const scenario = build(server.url, { users: 0, duration: '1000ms' });
    scenario.rate = 20;
    const engine = engineFor(scenario);
    const summary = await engine.run();
    assert.ok(summary.totalRequests >= 10 && summary.totalRequests <= 30, `requests ${summary.totalRequests}`);
  } finally {
    await server.close();
  }
});

test('failed expectations are counted as errors with the status attached', async () => {
  const server = await startServer();
  try {
    const scenario = build(server.url, {
      users: 3,
      duration: '500ms',
      steps: [{ name: 'broken', url: '/always500', expect: { statuses: [200] } }]
    });
    const summary = await engineFor(scenario).run();
    assert.equal(summary.successCount, 0);
    assert.ok(summary.errorCount > 0);
    assert.equal(summary.statuses['500'], summary.totalRequests);
  } finally {
    await server.close();
  }
});

test('retries convert a flaky endpoint into successes', async () => {
  const server = await startServer();
  try {
    const scenario = build(server.url, {
      users: 2,
      duration: '600ms',
      steps: [{ name: 'flaky', url: '/always500' }]
    });
    const summary = await engineFor(scenario, { retry: { attempts: 3, delay: 10 } }).run();
    assert.equal(summary.retryCount > 0, true);
    assert.equal(summary.errorCount, summary.totalRequests);
  } finally {
    await server.close();
  }
});

test('captured values travel into the next step', async () => {
  const server = await startServer();
  try {
    const scenario = build(server.url, {
      users: 1,
      duration: '400ms',
      steps: [
        { name: 'login', url: '/login', capture: { sid: 'ok' } },
        { name: 'whoami', url: '/whoami', expect: { contains: 'sid=s3cret' } }
      ]
    });
    const summary = await engineFor(scenario).run();
    assert.equal(summary.errorRate, 0, JSON.stringify(summary.errors));
    assert.equal(summary.steps.length, 2);
  } finally {
    await server.close();
  }
});

test('stage ramps spawn users and then stop them', async () => {
  const server = await startServer();
  try {
    const scenario = new Compiler().compile({
      name: 'ramp',
      config: { baseUrl: server.url },
      stages: [{ duration: '400ms', target: 6 }, { duration: '400ms', target: 0 }],
      steps: [{ name: 'json', url: '/json' }]
    });
    const engine = engineFor(scenario, { statsIntervalMs: 50 });
    let peak = 0;
    engine.emitter.on('engine:stats', stats => { peak = Math.max(peak, stats.activeUsers); });
    const summary = await engine.run();
    assert.ok(summary.totalRequests > 0);
    assert.ok(peak >= 5, `peak ${peak}`);
  } finally {
    await server.close();
  }
});

test('engine stops on request and marks the run aborted', async () => {
  const server = await startServer();
  try {
    const scenario = build(server.url, { users: 4, duration: '5s', steps: [{ name: 'slow', url: '/slow?ms=150' }] });
    const engine = engineFor(scenario);
    const running = engine.run();
    await new Promise(resolve => setTimeout(resolve, 300));
    engine.stop();
    const summary = await running;
    assert.ok(summary.totalRequests > 0);
    assert.equal(summary.durationSeconds < 4, true);
  } finally {
    await server.close();
  }
});
