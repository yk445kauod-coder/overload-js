const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const EventEmitter = require('../src/core/EventEmitter.js');
const MetricsAggregator = require('../src/core/Metrics.js');
const VirtualUser = require('../src/core/VirtualUser.js');
const FetchAdapter = require('../src/adapters/FetchAdapter.js');

test('EventEmitter delivers to every listener and stops after off()', () => {
  const emitter = new EventEmitter();
  const seen = [];
  const listener = (value) => seen.push(value);

  emitter.on('tick', listener);
  emitter.on('tick', (value) => seen.push(`second:${value}`));
  emitter.emit('tick', 1);
  emitter.off('tick', listener);
  emitter.emit('tick', 2);

  assert.deepStrictEqual(seen, [1, 'second:1', 'second:2']);
});

test('once() fires exactly one time', () => {
  const emitter = new EventEmitter();
  let calls = 0;
  emitter.once('ready', () => calls++);
  emitter.emit('ready');
  emitter.emit('ready');
  assert.strictEqual(calls, 1);
});

test('metrics count successes, errors and latencies', () => {
  const metrics = new MetricsAggregator();
  metrics.record({ success: true, latency: 10 });
  metrics.record({ success: true, latency: 30 });
  metrics.record({ success: false, error: 'boom' });

  const summary = metrics.getSummary();
  assert.strictEqual(summary.totalRequests, 3);
  assert.strictEqual(summary.successCount, 2);
  assert.strictEqual(summary.errorCount, 1);
  assert.strictEqual(summary.avgLatencyMs, '20.00');
  assert.strictEqual(summary.errorRate, '33.33%');
});

test('metrics survive an empty run without dividing by zero', () => {
  const summary = new MetricsAggregator().getSummary();
  assert.strictEqual(summary.totalRequests, 0);
  assert.strictEqual(summary.avgLatencyMs, '0.00');
  assert.strictEqual(summary.errorRate, '0.00%');
});

test('a virtual user walks its steps and records a result for each', async () => {
  const metrics = new MetricsAggregator();
  const emitter = new EventEmitter();
  const events = [];
  emitter.on('step:start', () => events.push('start'));
  emitter.on('user:end', () => events.push('end'));

  const adapter = { execute: async (step) => ({ status: 200, step: step.name }) };
  const scenario = { steps: [{ name: 'home', action: 'request' }, { name: 'search', action: 'request' }] };
  const user = new VirtualUser('u1', scenario, adapter, metrics, emitter);

  await user.run();

  assert.strictEqual(metrics.successCount, 2);
  assert.deepStrictEqual(events, ['start', 'start', 'end']);
  assert.strictEqual(user.isRunning, false);
});

test('an adapter failure is recorded as an error, not thrown at the caller', async () => {
  const metrics = new MetricsAggregator();
  const emitter = new EventEmitter();
  const adapter = { execute: async () => { throw new Error('connection refused'); } };
  const user = new VirtualUser('u2', { steps: [{ name: 'home', action: 'request' }] }, adapter, metrics, emitter);

  await user.run();

  assert.strictEqual(metrics.errorCount, 1);
  assert.match(metrics.errors[0], /connection refused/);
});

test('the fetch adapter performs a real request and parses JSON', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ path: req.url, ok: true }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const adapter = new FetchAdapter({ baseUrl: `http://127.0.0.1:${port}` });
    const result = await adapter.execute({ action: 'request', params: { url: '/health' } }, {});
    assert.strictEqual(result.status, 200);
    assert.deepStrictEqual(result.data, { path: '/health', ok: true });
  } finally {
    server.close();
  }
});

test('the built browser bundle defines its globals on window', () => {
  const file = path.join(__dirname, '..', 'dist', 'overload.browser.js');
  if (!fs.existsSync(file)) {
    throw new Error('dist/overload.browser.js is missing; run npm run build:browser');
  }

  const sandbox = { window: {}, console };
  sandbox.self = sandbox.window;
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), sandbox);

  for (const name of ['OverloadEventEmitter', 'OverloadMetrics', 'OverloadVirtualUser', 'OverloadSimulationEngine', 'OverloadFetchAdapter']) {
    assert.strictEqual(typeof sandbox.window[name], 'function', `${name} is not defined by the bundle`);
  }

  assert.strictEqual(sandbox.window.Overload.Engine, sandbox.window.OverloadSimulationEngine);
  assert.strictEqual(sandbox.window.Overload.FetchAdapter, sandbox.window.OverloadFetchAdapter);

  const metrics = new sandbox.window.OverloadMetrics();
  metrics.record({ success: true, latency: 5 });
  assert.strictEqual(metrics.getSummary().totalRequests, 1);
});
