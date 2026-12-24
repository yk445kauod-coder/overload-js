'use strict';

const { parseDuration } = require('./stats');
const { StagePlan } = require('./Scheduler');

const HTTP_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);

/**
 * Turns a YAML/JS scenario into the exact shape the engine executes.
 *
 * Everything that can be wrong with a scenario is rejected here, once, with the
 * step name in the message: a run that fails at minute nine because step 12 had
 * no url is a waste of nine minutes.
 */
class ScenarioCompiler {
  compile(scenarioData) {
    if (typeof scenarioData === 'string') {
      const yaml = require('js-yaml');
      scenarioData = yaml.load(scenarioData);
    }
    if (!scenarioData || typeof scenarioData !== 'object') {
      throw new Error('Invalid scenario: expected an object or YAML text');
    }
    if (!scenarioData.name) throw new Error('Invalid scenario: `name` is required');
    if (!Array.isArray(scenarioData.steps) || scenarioData.steps.length === 0) {
      throw new Error('Invalid scenario: `steps` must be a non-empty array');
    }

    const config = scenarioData.config || {};
    const stages = scenarioData.stages || config.stages || null;
    const plan = stages ? new StagePlan(stages) : null;

    const scenario = {
      name: String(scenarioData.name),
      description: scenarioData.description || '',
      adapter: scenarioData.adapter || config.adapter || 'http',
      config: {
        baseUrl: config.baseUrl || scenarioData.baseUrl || '',
        headers: config.headers || {},
        timeoutMs: parseDuration(config.timeout ?? config.timeoutMs, 10000),
        followRedirects: config.followRedirects !== false,
        maxRedirects: config.maxRedirects ?? 5,
        verifyTls: config.verifyTls !== false,
        thinkTime: normaliseThinkTime(config.thinkTime ?? 0),
        flow: config.flow === 'random' ? 'random' : 'ordered',
        keepAlive: config.keepAlive !== false,
        maxSockets: config.maxSockets || 0
      },
      users: Number(scenarioData.users ?? config.users ?? 0) || 0,
      rate: Number(scenarioData.rate ?? config.rate ?? 0) || 0,
      durationMs: parseDuration(scenarioData.duration ?? config.duration, 0),
      iterations: Number(scenarioData.iterations ?? config.iterations ?? 0) || 0,
      stages,
      plan,
      stagesAreRate: Boolean(stages && stages.some(stage => stage.rate !== undefined)),
      thresholds: normaliseThresholds(scenarioData.thresholds || config.thresholds),
      steps: scenarioData.steps.map((step, index) => this.compileStep(step, index))
    };

    if (!scenario.durationMs && plan) scenario.durationMs = plan.durationMs;
    if (!scenario.users && !scenario.rate && !plan) scenario.users = 10;
    return scenario;
  }

  compileStep(step, index = 0) {
    if (typeof step === 'string') step = { name: step, action: 'http', params: { url: step } };
    if (!step || typeof step !== 'object') {
      throw new Error(`Invalid scenario: step ${index} must be an object`);
    }

    const name = step.name || step.action || `step-${index + 1}`;
    const action = step.action || 'http';
    const params = { ...(step.params || {}) };
    if (step.url && !params.url) params.url = step.url;
    if (step.method && !params.method) params.method = step.method;

    if (action === 'http' && !params.url) {
      throw new Error(`Invalid scenario: step "${name}" needs a url`);
    }
    if (params.method && !HTTP_METHODS.has(String(params.method).toUpperCase())) {
      throw new Error(`Invalid scenario: step "${name}" has unsupported method ${params.method}`);
    }

    return {
      name,
      action,
      params,
      headers: step.headers || {},
      thinkTime: normaliseThinkTime(step.thinkTime ?? 0),
      weight: Number(step.weight ?? 1) || 0,
      onFailure: step.onFailure || 'continue',
      expect: normaliseExpect(step.expect),
      capture: step.capture || null
    };
  }

  weightedSelect(steps, random = Math.random()) {
    const total = steps.reduce((sum, step) => sum + Math.max(0, step.weight ?? 1), 0);
    if (total <= 0) return steps[0];
    let cursor = random * total;
    for (const step of steps) {
      cursor -= Math.max(0, step.weight ?? 1);
      if (cursor < 0) return step;
    }
    return steps[steps.length - 1];
  }
}

function normaliseThinkTime(value) {
  if (value === undefined || value === null || value === 0) return { kind: 'fixed', ms: 0 };
  if (typeof value === 'number') return { kind: 'fixed', ms: Math.max(0, value) };
  if (typeof value === 'string') return { kind: 'fixed', ms: Math.max(0, parseDuration(value)) };
  const min = parseDuration(value.min ?? value.minMs ?? 0);
  const max = parseDuration(value.max ?? value.maxMs ?? min);
  if (max < min) throw new Error('thinkTime.max is smaller than thinkTime.min');
  return { kind: 'uniform', min, max };
}

function normaliseExpect(expect) {
  if (!expect) return { statuses: [200, 201, 202, 204] };
  if (Array.isArray(expect)) return { statuses: expect };
  if (typeof expect === 'number') return { statuses: [expect] };
  const statuses = expect.statuses || expect.status || expect.statusCode;
  return {
    statuses: statuses ? (Array.isArray(statuses) ? statuses : [statuses]) : [200, 201, 202, 204],
    contains: expect.contains,
    json: expect.json
  };
}

function normaliseThresholds(thresholds) {
  if (!thresholds) return {};
  const out = {};
  for (const [key, value] of Object.entries(thresholds)) {
    const canonical = { p95: 'p95', p99: 'p99', errorRate: 'errorRate', minRps: 'minRps', minSuccessRate: 'minSuccessRate' }[key];
    if (canonical) out[canonical] = Number(value);
  }
  return out;
}

/** Replaces `{{name}}` from the scenario context, recursively. */
function render(value, context) {
  if (typeof value === 'string') {
    return value.replace(/{{\s*([\w.]+)\s*}}/g, (match, path) => {
      const resolved = path.split('.').reduce((acc, key) => (acc == null ? acc : acc[key]), context);
      return resolved === undefined || resolved === null ? match : String(resolved);
    });
  }
  if (Array.isArray(value)) return value.map(entry => render(entry, context));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, entry] of Object.entries(value)) out[key] = render(entry, context);
    return out;
  }
  return value;
}

/** Reads `a.b[0].c` out of a parsed JSON body. */
function pick(object, path) {
  if (!path) return object;
  return path.split('.').reduce((acc, raw) => {
    if (acc === undefined || acc === null) return undefined;
    const match = /^(\w+)(?:\[(\d+)\])?$/.exec(raw);
    if (!match) return undefined;
    const value = acc[match[1]];
    return match[2] === undefined ? value : value?.[Number(match[2])];
  }, object);
}

module.exports = ScenarioCompiler;
module.exports.render = render;
module.exports.pick = pick;
module.exports.normaliseThinkTime = normaliseThinkTime;
