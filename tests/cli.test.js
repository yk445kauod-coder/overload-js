'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { spawn } = require('child_process');

const CLI = path.join(__dirname, '..', 'src', 'cli', 'index.js');

function runCli(args, options = {}) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 60000, ...options });
}

function startFixture() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, 'fixture-server.js')]);
    let output = '';
    child.stdout.on('data', chunk => {
      output += chunk.toString();
      const match = /http:\/\/127\.0\.0\.1:\d+/.exec(output);
      if (match) resolve({ url: match[0], close: () => child.kill('SIGTERM') });
    });
    child.on('error', reject);
  });
}

test('help lists every command', () => {
  const result = runCli(['--help']);
  assert.equal(result.status, 0);
  for (const command of ['run', 'agent', 'scan', 'report', 'doctor']) {
    assert.match(result.stdout, new RegExp(command));
  }
});

test('doctor reports the environment without failing', () => {
  const result = runCli(['doctor']);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /node/);
});

test('run executes a scenario and writes json and junit', async () => {
  const server = await startFixture();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'overload-cli-'));
  const scenarioFile = path.join(dir, 'scenario.yaml');
  fs.writeFileSync(scenarioFile, `
name: cli-demo
config:
  baseUrl: ${server.url}
  timeoutMs: 2000
users: 3
duration: 400ms
thresholds:
  p95: 2000
  errorRate: 5
steps:
  - name: json
    url: /json
    expect:
      statuses: [200]
`);
  try {
    const result = runCli(['run', scenarioFile, '--json', path.join(dir, 'out.json'), '--junit', path.join(dir, 'out.xml')]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /json/);
    const report = JSON.parse(fs.readFileSync(path.join(dir, 'out.json'), 'utf8'));
    assert.equal(report.name, 'cli-demo');
    assert.ok(report.totalRequests >= 3);
    assert.equal(report.slo.pass, true);
    assert.match(fs.readFileSync(path.join(dir, 'out.xml'), 'utf8'), /testsuite/);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a failing threshold makes --fail-fast exit non-zero', async () => {
  const server = await startFixture();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'overload-cli-'));
  const scenarioFile = path.join(dir, 'scenario.yaml');
  fs.writeFileSync(scenarioFile, `
name: cli-failing
config:
  baseUrl: ${server.url}
users: 1
duration: 300ms
thresholds:
  p95: 0
steps:
  - name: always500
    url: /always500
    expect:
      statuses: [200]
`);
  try {
    const result = runCli(['run', scenarioFile, '--fail-fast']);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /SLO gate: FAILED/);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('scan refuses to run without --authorized', () => {
  const result = runCli(['scan', 'http://127.0.0.1:9/']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /authorization/);
});

test('scan reports findings and honours --fail-on', async () => {
  const server = await startFixture();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'overload-scan-'));
  try {
    const result = runCli(['scan', `${server.url}/vuln?q=x`, '--authorized', '--max-requests', '60', '--delay', '0ms', '--html', path.join(dir, 'scan.html'), '--json', path.join(dir, 'scan.json')]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /score/);
    const report = JSON.parse(fs.readFileSync(path.join(dir, 'scan.json'), 'utf8'));
    assert.equal(report.kind, 'security-scan');
    assert.ok(report.findings.length > 0);
    const gated = runCli(['scan', `${server.url}/vuln?q=x`, '--authorized', '--max-requests', '60', '--delay', '0ms', '--fail-on', 'medium']);
    assert.equal(gated.status, 3);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('report converts a saved run into html', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'overload-report-'));
  const json = path.join(dir, 'run.json');
  fs.writeFileSync(json, JSON.stringify({ name: 'saved', durationSeconds: 1, totalRequests: 5, rps: 5, errorRate: 0, latency: { avg: 5, p95: 9, p99: 9, max: 9 }, steps: [], timeline: [], slo: { configured: false, checks: [] } }));
  const result = runCli(['report', json]);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'run.html')));
  fs.rmSync(dir, { recursive: true, force: true });
});
