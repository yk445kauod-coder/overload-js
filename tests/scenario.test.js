'use strict';

const test = require('node:test');
const assert = require('node:assert');
const Compiler = require('../src/core/ScenarioCompiler');
const { StagePlan } = require('../src/core/Scheduler');

const compiler = new Compiler();

function base(extra = {}) {
  return { name: 'demo', config: { baseUrl: 'http://app.test' }, steps: [{ name: 'home', url: '/' }], ...extra };
}

test('compiles a minimal scenario with sane defaults', () => {
  const scenario = compiler.compile(base());
  assert.equal(scenario.name, 'demo');
  assert.equal(scenario.users, 10);
  assert.equal(scenario.config.timeoutMs, 10000);
  assert.deepEqual(scenario.steps[0].expect.statuses, [200, 201, 202, 204]);
  assert.equal(scenario.steps[0].onFailure, 'continue');
});

test('rejects a scenario without steps or with a url-less step', () => {
  assert.throws(() => compiler.compile({ name: 'x', steps: [] }), /steps/);
  assert.throws(() => compiler.compile({ name: 'x', steps: [{ name: 'bad' }] }), /needs a url/);
  assert.throws(() => compiler.compile({ name: 'x', steps: [{ url: '/', method: 'BREW' }] }), /unsupported method/);
});

test('accepts YAML text and keeps stage plans', () => {
  const scenario = compiler.compile(`
name: yaml-demo
config:
  baseUrl: http://app.test
stages:
  - duration: 1s
    target: 5
  - duration: 2s
    target: 20
steps:
  - name: home
    url: /
`);
  assert.equal(scenario.durationMs, 3000);
  assert.equal(scenario.plan.targetAt(1500), 20);
  assert.equal(scenario.plan.peakTarget, 20);
  assert.equal(scenario.stagesAreRate, false);
});

test('rate stages are labelled as such', () => {
  const scenario = compiler.compile(base({ stages: [{ duration: '1s', rate: 100 }] }));
  assert.equal(scenario.stagesAreRate, true);
  assert.equal(scenario.plan.targetAt(0), 100);
});

test('think time accepts numbers, strings and ranges', () => {
  const scenario = compiler.compile(base({ steps: [{ name: 'a', url: '/', thinkTime: '250ms' }, { name: 'b', url: '/', thinkTime: { min: '10ms', max: '30ms' } }] }));
  assert.equal(scenario.steps[0].thinkTime.ms, 250);
  assert.equal(scenario.steps[1].thinkTime.kind, 'uniform');
  assert.equal(scenario.steps[1].thinkTime.min, 10);
  assert.throws(() => compiler.compile(base({ steps: [{ url: '/', thinkTime: { min: 50, max: 10 } }] })), /smaller/);
});

test('thresholds are normalised and unknown keys ignored', () => {
  const scenario = compiler.compile(base({ thresholds: { p95: '300', errorRate: 1, bogus: 5 } }));
  assert.deepEqual(scenario.thresholds, { p95: 300, errorRate: 1 });
});

test('templates render from captured variables', () => {
  const { render, pick } = require('../src/core/ScenarioCompiler');
  assert.equal(render('/users/{{id}}', { id: 9 }), '/users/9');
  assert.equal(render({ a: ['{{x.y}}'] }, { x: { y: 'deep' } }).a[0], 'deep');
  assert.equal(render('{{missing}}', {}), '{{missing}}');
  assert.equal(pick({ a: { b: [10, 20] } }, 'a.b[1]'), 20);
  assert.equal(pick({ a: 1 }, 'nope.deep'), undefined);
});

test('weighted selection respects weights deterministically', () => {
  const steps = [{ name: 'a', weight: 1 }, { name: 'b', weight: 3 }];
  assert.equal(compiler.weightedSelect(steps, 0.0).name, 'a');
  assert.equal(compiler.weightedSelect(steps, 0.5).name, 'b');
  assert.equal(compiler.weightedSelect(steps, 0.99).name, 'b');
});

test('stage plan rejects zero durations and negative targets', () => {
  assert.throws(() => new StagePlan([{ duration: 0, target: 1 }]), /positive duration/);
  assert.throws(() => new StagePlan([{ duration: '1s', target: -1 }]), /numeric target/);
});

test('step-level expect contains and json checks survive compilation', () => {
  const scenario = compiler.compile(base({ steps: [{ url: '/', expect: { statuses: 201, contains: 'ok', json: { path: 'id', equals: 7 } } }] }));
  assert.deepEqual(scenario.steps[0].expect.statuses, [201]);
  assert.equal(scenario.steps[0].expect.contains, 'ok');
  assert.equal(scenario.steps[0].expect.json.equals, 7);
});
