const test = require('node:test');
const assert = require('node:assert');

const SimulationEngine = require('../src/core/SimulationEngine.js');

function scenario(overrides = {}) {
  return {
    name: 'engine test',
    config: {},
    steps: [{ name: 'ping', action: 'get', params: {}, thinkTime: 0, weight: 1 }],
    ...overrides
  };
}

function flakyAdapter(failures) {
  let calls = 0;
  return {
    calls: () => calls,
    async execute() {
      calls++;
      if (calls <= failures) throw new Error('boom');
      return { ok: true };
    }
  };
}

test('a failing step is retried and succeeds within the attempt budget', async () => {
  const adapter = flakyAdapter(2);
  const engine = new SimulationEngine({ maxConcurrency: 1, retryPolicy: { attempts: 3, delay: 0 } });
  const retries = [];
  engine.eventEmitter.on('step:retry', e => retries.push(e.attempt));

  const summary = await engine.start(scenario(), adapter);

  assert.strictEqual(adapter.calls(), 3);
  assert.deepStrictEqual(retries, [1, 2]);
  assert.strictEqual(summary.successCount, 1);
  assert.strictEqual(summary.errorCount, 0);
  assert.strictEqual(engine.metrics.results[0].attempts, 3);
});

test('a step that keeps failing is recorded once, as an error', async () => {
  const adapter = flakyAdapter(99);
  const engine = new SimulationEngine({ maxConcurrency: 1, retryPolicy: { attempts: 2, delay: 0 } });

  const summary = await engine.start(scenario(), adapter);

  assert.strictEqual(adapter.calls(), 2);
  assert.strictEqual(summary.errorCount, 1);
  assert.strictEqual(summary.successCount, 0);
  assert.strictEqual(engine.metrics.results.length, 1);
  assert.match(engine.metrics.results[0].error, /boom/);
});

test('csv export writes a header and one row per recorded result', async () => {
  const engine = new SimulationEngine({ maxConcurrency: 2 });
  await engine.start(scenario(), flakyAdapter(0));

  const csv = await engine.export('csv');
  const lines = csv.trim().split('\n');

  assert.strictEqual(lines.length, engine.metrics.results.length + 1);
  assert.match(lines[0], /userId,stepName,success,latency/);
  assert.strictEqual(lines[1].split(',').length, lines[0].split(',').length);
});

test('the resource monitor emits memory and cpu numbers', () => {
  const engine = new SimulationEngine({});
  engine.startTime = Date.now() - 1000;
  const samples = [];
  engine.eventEmitter.on('monitor:resources', s => samples.push(s));

  const sample = engine.monitorResources();

  assert.strictEqual(samples.length, 1);
  assert.ok(sample.rssMb > 0);
  assert.ok(sample.heapUsedMb > 0);
  assert.strictEqual(typeof sample.cpuPercent, 'number');
  assert.ok(sample.cpuPercent >= 0);
});

test('a run starts and stops the monitor timer', async () => {
  const engine = new SimulationEngine({ maxConcurrency: 1 });
  await engine.start(scenario(), flakyAdapter(0));
  assert.strictEqual(engine.monitorTimer, null);
});
