'use strict';

const test = require('node:test');
const assert = require('node:assert');
const Metrics = require('../src/core/Metrics');

function recordMany(metrics, count, { failures = 0, latency = 10 } = {}) {
  for (let i = 0; i < count; i += 1) {
    metrics.record({ stepName: 'GET /', success: i >= failures, latency, status: i >= failures ? 200 : 500, error: i < failures ? 'HTTP 500' : undefined });
  }
}

test('summary counts requests, errors and status codes', () => {
  const metrics = new Metrics();
  recordMany(metrics, 10, { failures: 2 });
  const summary = metrics.summary();
  assert.equal(summary.totalRequests, 10);
  assert.equal(summary.errorCount, 2);
  assert.equal(summary.errorRate, 20);
  assert.equal(summary.statuses['500'], 2);
  assert.equal(summary.steps.length, 1);
});

test('SLO gate reports every check and the first failure', () => {
  const metrics = new Metrics();
  recordMany(metrics, 20, { failures: 3, latency: 40 });
  const summary = metrics.summary({ slo: { p95: 100, errorRate: 10 } });
  assert.equal(summary.slo.configured, true);
  assert.equal(summary.slo.pass, false);
  const failing = summary.slo.checks.filter(check => !check.pass).map(check => check.name);
  assert.deepEqual(failing, ['error rate']);
});

test('survival analysis finds the sustainable rate and the break', () => {
  const metrics = new Metrics();
  metrics.timeline = [
    { second: 0, requests: 20, errors: 0, p95: 400, mean: 20 },
    { second: 1, requests: 100, errors: 0, p95: 50, mean: 20 },
    { second: 2, requests: 200, errors: 1, p95: 60, mean: 25 },
    { second: 3, requests: 400, errors: 2, p95: 80, mean: 30 },
    { second: 4, requests: 900, errors: 120, p95: 2500, mean: 900 },
    { second: 5, requests: 800, errors: 300, p95: 3000, mean: 1200 },
    { second: 6, requests: 300, errors: 0, p95: 90, mean: 40 }
  ];
  const summary = metrics.summary({ slo: { p95: 500, errorRate: 5 } });
  assert.equal(summary.survival.sustainableRps, 400);
  assert.equal(summary.survival.verdict, 'degraded');
  assert.equal(summary.survival.breakingPointRps, 900);
});

test('a run with no dips is reported stable', () => {
  const metrics = new Metrics();
  metrics.timeline = [
    { second: 0, requests: 20, errors: 0, p95: 20, mean: 10 },
    { second: 1, requests: 50, errors: 0, p95: 20, mean: 10 },
    { second: 2, requests: 60, errors: 0, p95: 25, mean: 12 }
  ];
  assert.equal(metrics.summary({ slo: { p95: 500 } }).survival.verdict, 'stable');
});

test('warm-up noise and a single bad second do not count as a break', () => {
  const metrics = new Metrics();
  metrics.timeline = [
    { second: 0, requests: 10, errors: 0, p95: 900, mean: 400 },
    { second: 1, requests: 500, errors: 0, p95: 40, mean: 20 },
    { second: 2, requests: 900, errors: 3, p95: 1400, mean: 60 },
    { second: 3, requests: 950, errors: 0, p95: 45, mean: 20 }
  ];
  const survival = metrics.summary({ slo: { p95: 500, errorRate: 5 } }).survival;
  assert.equal(survival.verdict, 'stable');
  assert.equal(survival.breakingPointRps, null);
  assert.equal(survival.sustainableRps, 950);
});

test('a run that never recovers is collapsed', () => {
  const metrics = new Metrics();
  metrics.timeline = [
    { second: 0, requests: 50, errors: 0, p95: 30, mean: 10 },
    { second: 1, requests: 100, errors: 0, p95: 40, mean: 12 },
    { second: 2, requests: 800, errors: 400, p95: 5000, mean: 900 },
    { second: 3, requests: 100, errors: 80, p95: 6000, mean: 900 }
  ];
  const survival = metrics.summary({ slo: { p95: 500, errorRate: 5 } }).survival;
  assert.equal(survival.verdict, 'collapsed');
  assert.equal(survival.breakingPointRps, 800);
});

test('snapshots merge across workers without losing percentiles', () => {
  const a = new Metrics();
  const b = new Metrics();
  recordMany(a, 100, { latency: 10 });
  recordMany(b, 100, { latency: 100, failures: 10 });
  const merged = Metrics.merge([a.snapshot(), b.snapshot()]);
  const summary = merged.summary();
  assert.equal(summary.totalRequests, 200);
  assert.equal(summary.errorCount, 10);
  assert.ok(summary.latency.p95 > 50, `p95 ${summary.latency.p95}`);
  assert.equal(summary.steps[0].count, 200);
});

test('timeline is bucketed per second and capped', () => {
  const metrics = new Metrics();
  metrics.record({ stepName: 'x', success: true, latency: 5 });
  metrics.stop();
  const snapshot = metrics.snapshot();
  assert.equal(snapshot.timeline.length, 1);
  assert.equal(snapshot.timeline[0].requests, 1);
});
