#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const ScenarioCompiler = require('../core/ScenarioCompiler');
const SimulationEngine = require('../core/SimulationEngine');
const Coordinator = require('../cluster/Coordinator');
const MetricsAggregator = require('../core/Metrics');
const { createAdapter } = require('../adapters');
const { detectChromium } = require('../adapters/browser');
const { startDashboard } = require('../dashboard/server');
const { writeReports, formatSummary, finalise } = require('../report');
const { scan } = require('../pentest/scanner');
const { summarise, sortFindings } = require('../pentest/findings');
const { parseDuration } = require('../core/stats');
const pkg = require('../../package.json');

function parseArgs(argv) {
  const args = { _: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) {
      args._.push(token);
      continue;
    }
    const eq = token.indexOf('=');
    if (eq > -1) {
      args[token.slice(2, eq)] = token.slice(eq + 1);
      continue;
    }
    const key = token.slice(2);
    const next = argv[index + 1];
    if (next === undefined || next.startsWith('--')) {
      args[key] = true;
    } else {
      args[key] = next;
      index += 1;
    }
  }
  return args;
}

function loadScenario(file) {
  const fullPath = path.resolve(process.cwd(), file);
  if (!fs.existsSync(fullPath)) throw new Error(`scenario not found: ${file}`);
  const raw = fullPath.endsWith('.yaml') || fullPath.endsWith('.yml')
    ? yaml.load(fs.readFileSync(fullPath, 'utf8'))
    : require(fullPath);
  return new ScenarioCompiler().compile(raw);
}

function help() {
  return `overload ${pkg.version} — load, browser, agent and security testing

  overload run <scenario.yaml|js> [options]
  overload agent <url> [options]
  overload scan <url> --authorized [options]
  overload report <results.json> [options]
  overload doctor

run options
  --users N            concurrent clients (closed model)
  --rate N             arrivals per second (open model)
  --duration 30s       how long to run
  --workers N          worker threads (default: 1)
  --adapter NAME       http | ws | browser | agent
  --browser NAME       playwright | puppeteer
  --max-sockets N      socket pool size per process
  --retries N          retries per step
  --retry-delay 500ms
  --dashboard [port]   live web view (default 8090)
  --json FILE --csv FILE --html FILE --junit FILE --out DIR
  --fail-fast          exit 1 when an SLO threshold fails

agent options
  --provider NAME      openai | anthropic | ollama | mock (any OpenAI-compatible base URL)
  --model NAME --goal "..." --max-requests N --max-tokens N --max-steps N

scan options (only for systems you are allowed to test)
  --authorized         required; confirms written permission
  --max-requests N     request budget (default 200)
  --delay 50ms         pacing between probes
  --fail-on high       exit 3 when a finding at or above this severity exists
`;
}

async function commandRun(args) {
  const file = args._[1];
  if (!file) throw usageError('run needs a scenario file');
  const scenario = loadScenario(file);
  const users = numberArg(args.users, scenario.users);
  const rate = numberArg(args.rate, scenario.rate);
  const durationMs = args.duration ? parseDuration(args.duration) : scenario.durationMs;
  const workers = numberArg(args.workers, 1);
  const adapterOptions = {
    adapter: args.adapter || scenario.adapter,
    browserEngine: args.browser,
    maxSockets: numberArg(args['max-sockets'], 0)
  };
  const retry = { attempts: numberArg(args.retries, 1), delay: args['retry-delay'] ? parseDuration(args['retry-delay']) : 0 };

  const dashboard = args.dashboard ? startDashboard({ port: numberArg(args.dashboard, 8090) }) : null;
  if (dashboard) process.stdout.write(`  dashboard: ${dashboard.url}\n`);

  let summary;
  if (workers > 1) {
    const coordinator = new Coordinator({ scenario, workers, users, rate, durationMs, retry, adapterOptions });
    if (dashboard) {
      coordinator.emitter.on('step:error', event => dashboard.log(`error ${event.step}: ${event.error}`));
      coordinator.emitter.on('swarm:start', event => dashboard.log(`swarm: ${event.workers} workers, ${event.users} users`));
    }
    summary = await coordinator.run();
  } else {
    const engine = new SimulationEngine({
      scenario,
      users,
      rate,
      durationMs,
      retry,
      adapterFactory: s => createAdapter(s, adapterOptions)
    });
    if (dashboard) {
      engine.emitter.on('engine:stats', stats => dashboard.stats(stats));
      engine.emitter.on('step:error', event => dashboard.log(`error ${event.step}: ${event.error}`));
    }
    summary = await engine.run();
    if (engine.adapter && engine.adapter.usage) summary.agent = engine.adapter.usage;
    if (engine.adapter && engine.adapter.close) await engine.adapter.close();
  }
  summary.name = scenario.name;
  if (dashboard) {
    dashboard.log(`done: ${summary.totalRequests} requests, ${summary.errorRate}% errors`);
    dashboard.close();
  }
  return finish(summary, args);
}

async function commandAgent(args) {
  const target = args._[1];
  if (!target) throw usageError('agent needs a target URL');
  const scenario = new ScenarioCompiler().compile({
    name: `agent:${target}`,
    adapter: 'agent',
    users: numberArg(args.users, 4),
    duration: args.duration || '20s',
    config: { baseUrl: target, timeoutMs: 30000 },
    steps: [{ name: 'agent:act', action: 'agent', params: {} }],
    thresholds: { errorRate: numberArg(args['max-error-rate'], 25) }
  });
  const adapterOptions = {
    adapter: 'agent',
    agent: {
      provider: args.provider || 'mock',
      model: args.model,
      goal: args.goal || scenario.config.baseUrl,
      maxRequests: numberArg(args['max-requests'], 200),
      maxTokens: numberArg(args['max-tokens'], 200000),
      maxStepsPerUser: numberArg(args['max-steps'], 8),
      mockPaths: args.paths ? String(args.paths).split(',') : ['/']
    }
  };
  const engine = new SimulationEngine({
    scenario,
    adapterFactory: s => createAdapter(s, adapterOptions)
  });
  const summary = await engine.run();
  if (engine.adapter && engine.adapter.usage) summary.agent = engine.adapter.usage;
  if (engine.adapter && engine.adapter.close) await engine.adapter.close();
  summary.name = scenario.name;
  return finish(summary, args);
}

async function commandScan(args) {
  const target = args._[1];
  if (!target) throw usageError('scan needs a target URL');
  const report = await scan({
    target,
    authorized: args.authorized === true || args.authorized === 'true',
    maxRequests: numberArg(args['max-requests'], 200),
    delayMs: args.delay ? parseDuration(args.delay) : 50,
    timeoutMs: args.timeout ? parseDuration(args.timeout) : 10000
  });
  report.version = pkg.version;
  process.stdout.write(`\n  ${report.target}\n  score ${report.summary.score}/100 · ${report.summary.total} findings · ${report.requests} requests\n\n`);
  for (const entry of report.findings) {
    process.stdout.write(`  [${entry.severity.padEnd(8)}] ${entry.id} ${entry.title}\n`);
  }
  const files = writeReports(report, { json: args.json, html: args.html });
  for (const file of files.files) process.stdout.write(`\n  wrote ${file}\n`);
  const failOn = args['fail-on'];
  if (failOn) {
    const order = ['info', 'low', 'medium', 'high', 'critical'];
    const threshold = order.indexOf(String(failOn));
    const worst = Math.max(-1, ...report.findings.map(entry => order.indexOf(entry.severity)));
    if (worst >= threshold) return 3;
  }
  return 0;
}

async function commandReport(args) {
  const file = args._[1];
  if (!file) throw usageError('report needs a results JSON file');
  const report = JSON.parse(fs.readFileSync(file, 'utf8'));
  const files = writeReports(report, { html: args.html || file.replace(/\.json$/, '.html'), json: args.json });
  for (const entry of files.files) process.stdout.write(`  wrote ${entry}\n`);
  return 0;
}

function commandDoctor() {
  const chromium = detectChromium();
  const checks = [
    ['node', process.version, Number(process.versions.node.split('.')[0]) >= 20],
    ['chromium', chromium || 'not found (browser runs unavailable)', Boolean(chromium)],
    ['playwright', safeRequire('playwright'), Boolean(safeRequire('playwright'))],
    ['puppeteer', safeRequire('puppeteer') ? 'installed' : 'not installed (optional)', true],
    ['openai key', process.env.OPENAI_API_KEY ? 'set' : 'not set', true],
    ['anthropic key', process.env.ANTHROPIC_API_KEY ? 'set' : 'not set', true]
  ];
  process.stdout.write(`\n  overload ${pkg.version} doctor\n\n`);
  for (const [name, value, ok] of checks) {
    process.stdout.write(`  ${ok ? 'ok  ' : 'warn'} ${name.padEnd(14)} ${value}\n`);
  }
  process.stdout.write('\n');
  return 0;
}

function finish(summary, args) {
  const files = writeReports(summary, {
    json: args.json, csv: args.csv, html: args.html, junit: args.junit, outDir: args.out,
    name: summary.name
  });
  process.stdout.write(formatSummary(files.report));
  if (summary.crashes && summary.crashes.length) {
    for (const crash of summary.crashes) process.stderr.write(`  worker crash: ${crash}\n`);
  }
  for (const file of files.files) process.stdout.write(`  wrote ${file}\n`);
  if (args['fail-fast'] && summary.slo && summary.slo.configured && !summary.slo.pass) return 1;
  if (summary.crashes && summary.crashes.length) return 1;
  return 0;
}

function numberArg(value, fallback) {
  if (value === undefined || value === true) return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function safeRequire(name) {
  try {
    require.resolve(name);
    return true;
  } catch {
    return false;
  }
}

function usageError(message) {
  const error = new Error(message);
  error.usage = true;
  return error;
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h') {
    process.stdout.write(help());
    return 0;
  }
  const command = argv[0];
  const args = parseArgs(argv.slice(1));
  try {
    if (command === 'run') return await commandRun({ ...args, _: ['run', ...args._] });
    if (command === 'agent') return await commandAgent({ ...args, _: ['agent', ...args._] });
    if (command === 'scan') return await commandScan({ ...args, _: ['scan', ...args._] });
    if (command === 'report') return await commandReport({ ...args, _: ['report', ...args._] });
    if (command === 'doctor') return commandDoctor();
    process.stderr.write(help());
    return 2;
  } catch (error) {
    process.stderr.write(`\n  error: ${error.message}\n\n`);
    return error.usage ? 2 : 1;
  }
}

main().then(code => process.exit(code));
