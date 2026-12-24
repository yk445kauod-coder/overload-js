'use strict';

const test = require('node:test');
const assert = require('node:assert');
const Coordinator = require('../src/cluster/Coordinator');
const Compiler = require('../src/core/ScenarioCompiler');
const { startServer } = require('./helpers');

test('two workers split the users and merge their metrics', async () => {
  const server = await startServer();
  try {
    const scenario = new Compiler().compile({
      name: 'swarm',
      config: { baseUrl: server.url, timeoutMs: 2000 },
      users: 8,
      duration: '700ms',
      steps: [{ name: 'json', url: '/json' }],
      thresholds: { errorRate: 1 }
    });
    const coordinator = new Coordinator({ scenario, workers: 2, users: 8, durationMs: 700 });
    const summary = await coordinator.run();
    assert.equal(summary.workers, 2);
    assert.equal(summary.crashes.length, 0);
    assert.ok(summary.totalRequests >= 8, `requests ${summary.totalRequests}`);
    assert.equal(summary.errorRate, 0);
    assert.equal(summary.steps[0].count, summary.totalRequests);
    assert.equal(summary.slo.pass, true);
  } finally {
    await server.close();
  }
});

test('a staged scenario survives the worker boundary', async () => {
  const server = await startServer();
  try {
    const scenario = new Compiler().compile({
      name: 'staged-swarm',
      config: { baseUrl: server.url, timeoutMs: 2000 },
      stages: [{ duration: '400ms', target: 4 }, { duration: '300ms', target: 0 }],
      steps: [{ name: 'json', url: '/json' }]
    });
    const coordinator = new Coordinator({ scenario, workers: 2, users: 0, durationMs: scenario.durationMs });
    const summary = await coordinator.run();
    assert.equal(summary.crashes.length, 0, JSON.stringify(summary.crashes));
    assert.ok(summary.totalRequests > 0, 'expected requests from the ramp');
  } finally {
    await server.close();
  }
});

test('a worker crash is reported instead of hanging the run', async () => {
  const server = await startServer();
  try {
    const scenario = new Compiler().compile({
      name: 'broken-adapter',
      adapter: 'nonsense',
      config: { baseUrl: server.url },
      users: 2,
      duration: '300ms',
      steps: [{ name: 'json', url: '/json' }]
    });
    const coordinator = new Coordinator({ scenario, workers: 1, users: 2, durationMs: 300 });
    const summary = await coordinator.run();
    assert.equal(summary.crashes.length, 1);
    assert.match(summary.crashes[0], /unknown adapter/);
  } finally {
    await server.close();
  }
});
