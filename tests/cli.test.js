const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

const root = path.join(__dirname, '..');

function startServer() {
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push({ method: req.method, url: req.url });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, path: req.url }));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, requests, port: server.address().port }));
  });
}

function runCli(args, cwd) {
  return new Promise((resolve) => {
    execFile(process.execPath, [path.join(root, 'src', 'cli', 'index.js'), ...args],
      { cwd, timeout: 60000 },
      (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr }));
  });
}

test('the CLI runs a YAML scenario against a real server', async () => {
  const { server, requests, port } = await startServer();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'overload-'));
  fs.writeFileSync(path.join(dir, 'scenario.yaml'), [
    'name: "Local smoke"',
    'config:',
    `  baseUrl: "http://127.0.0.1:${port}"`,
    '  rampUpTime: 0',
    'steps:',
    '  - name: "List"',
    '    action: "get"',
    '    params:',
    '      url: "/items"',
    '    thinkTime: 0',
    '    weight: 1',
  ].join('\n'));

  try {
    const result = await runCli(['scenario.yaml', '2', 'fetch'], dir);
    assert.strictEqual(result.code, 0, result.stderr);
    assert.ok(requests.length > 0, 'the server received at least one request');
    assert.strictEqual(requests[0].url, '/items');

    const saved = path.join(dir, 'overload-results.json');
    assert.ok(fs.existsSync(saved), 'results are written next to the scenario');
    const parsed = JSON.parse(fs.readFileSync(saved, 'utf8'));
    assert.ok(parsed, 'the exported results parse as JSON');
    assert.ok(JSON.stringify(parsed).length > 2);
  } finally {
    server.close();
  }
});

test('the CLI refuses to run without a scenario', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'overload-'));
  const result = await runCli([], dir);
  assert.strictEqual(result.code, 1);
  assert.ok(result.stdout.includes('Usage:'));
});
