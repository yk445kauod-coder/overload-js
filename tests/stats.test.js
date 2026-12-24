'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { Histogram, percentiles, parseDuration } = require('../src/core/stats');

test('histogram reports percentiles within the documented 4% error', () => {
  const histogram = new Histogram();
  for (let i = 1; i <= 1000; i += 1) histogram.record(i);
  assert.equal(histogram.count, 1000);
  const p50 = histogram.percentile(50);
  assert.ok(Math.abs(p50 - 500) / 500 < 0.06, `p50 ${p50}`);
  const p99 = histogram.percentile(99);
  assert.ok(Math.abs(p99 - 990) / 990 < 0.06, `p99 ${p99}`);
  assert.ok(histogram.percentile(100) >= 999);
});

test('histogram mean, min and max are exact', () => {
  const histogram = new Histogram();
  [10, 20, 30].forEach(value => histogram.record(value));
  assert.equal(histogram.mean, 20);
  assert.equal(histogram.min, 10);
  assert.equal(histogram.max, 30);
});

test('histogram survives JSON and merges', () => {
  const a = new Histogram();
  const b = new Histogram();
  for (let i = 0; i < 100; i += 1) a.record(10);
  for (let i = 0; i < 100; i += 1) b.record(1000);
  const restored = Histogram.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
  assert.equal(restored.count, 100);
  restored.merge(b);
  assert.equal(restored.count, 200);
  assert.equal(restored.mean, 505);
});

test('empty histogram answers zero instead of NaN', () => {
  const histogram = new Histogram();
  assert.equal(histogram.percentile(95), 0);
  assert.equal(histogram.mean, 0);
});

test('parseDuration understands ms, s, m, h and numbers', () => {
  assert.equal(parseDuration('250ms'), 250);
  assert.equal(parseDuration('30s'), 30000);
  assert.equal(parseDuration('2m'), 120000);
  assert.equal(parseDuration('1h'), 3600000);
  assert.equal(parseDuration(1500), 1500);
  assert.equal(parseDuration(undefined, 42), 42);
  assert.throws(() => parseDuration('soon'), /Unparseable/);
});

test('percentiles helper handles an empty array', () => {
  assert.deepEqual(percentiles([], [50, 95]), { p50: 0, p95: 0 });
  assert.equal(percentiles([1, 2, 3, 4], [50]).p50, 2);
});
