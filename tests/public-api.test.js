'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const api = require('../src/index.js');
const pkg = require('../package.json');

const root = path.join(__dirname, '..');

const EXPECTED = [
  'SimulationEngine',
  'ScenarioCompiler',
  'MetricsAggregator',
  'evaluateSlo',
  'analyseSurvival',
  'StagePlan',
  'RateLimiter',
  'Histogram',
  'percentiles',
  'parseDuration',
  'writeReports',
  'finalise',
  'formatSummary',
  'writeJsonReport',
  'writeCsvReport',
  'writeJunitReport',
  'writeHtmlReport',
  'renderHtml',
  'scan',
  'createAdapter',
  'Coordinator',
];

test('the public entry point exports the documented API', () => {
  for (const name of EXPECTED) {
    assert.ok(name in api, 'missing export: ' + name);
    assert.ok(typeof api[name] === 'function', name + ' is not callable');
  }
});

test('every path in the exports map exists', () => {
  const entries = [];
  for (const [key, value] of Object.entries(pkg.exports)) {
    if (typeof value === 'string') entries.push([key, value]);
    else for (const [condition, target] of Object.entries(value)) entries.push([key + ' (' + condition + ')', target]);
  }
  assert.ok(entries.length > 0, 'package.json has no exports');
  for (const [key, target] of entries) {
    if (target.includes('*')) continue;
    assert.ok(fs.existsSync(path.join(root, target)), key + ' points at a missing file: ' + target);
  }
});

test('the types file is shipped and declares the main class', () => {
  assert.strictEqual(pkg.types, 'types/index.d.ts');
  const types = fs.readFileSync(path.join(root, pkg.types), 'utf8');
  assert.match(types, /export class SimulationEngine/);
  assert.match(types, /export function scan\(/);
  assert.ok(pkg.files.includes('types'), 'types/ is not in package.files');
});

test('deep imports still resolve through the src wildcard', () => {
  assert.ok(pkg.exports['./src/*'], 'the ./src/* wildcard is gone');
  const Engine = require('../src/core/SimulationEngine.js');
  assert.strictEqual(Engine, api.SimulationEngine);
});
