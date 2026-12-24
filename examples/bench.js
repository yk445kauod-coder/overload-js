#!/usr/bin/env node
'use strict';

// Local throughput check: how many requests per second can this machine's load
// generator push against a trivial server? It measures the tool, not your app.
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const os = require('os');
const fs = require('fs');

const requests = Number(process.env.REQUESTS || 20000);
const users = Number(process.env.USERS || 500);
const workers = Number(process.env.WORKERS || Math.max(1, Math.min(4, os.cpus().length)));

const server = http.createServer((request, response) => {
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end('{"ok":true}');
});

server.listen(0, '127.0.0.1', () => {
  const { port } = server.address();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'overload-bench-'));
  const scenario = path.join(dir, 'bench.yaml');
  fs.writeFileSync(scenario, `name: bench\nconfig:\n  baseUrl: http://127.0.0.1:${port}\n  keepAlive: true\nusers: ${users}\nduration: 30s\nsteps:\n  - name: ping\n    url: /\n`);
  const cli = path.join(__dirname, '..', 'src', 'cli', 'index.js');
  const child = spawn(process.execPath, [cli, 'run', scenario, '--users', String(users), '--workers', String(workers), '--json', path.join(dir, 'bench.json')], { stdio: 'inherit' });
  child.on('exit', code => {
    const report = JSON.parse(fs.readFileSync(path.join(dir, 'bench.json'), 'utf8'));
    console.log(`\n  ${workers} workers · ${users} users · ${report.totalRequests} requests · ${report.rps} req/s · p95 ${report.latency.p95} ms`);
    console.log(`  target: ${requests} requests is ${(requests / report.rps).toFixed(1)}s at this rate`);
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
    process.exit(code);
  });
});
