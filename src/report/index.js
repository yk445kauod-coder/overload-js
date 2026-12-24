'use strict';

const path = require('path');
const pkg = require('../../package.json');
const { writeJsonReport } = require('./json');
const { writeCsvReport } = require('./csv');
const { writeJunitReport } = require('./junit');
const { writeHtmlReport } = require('./html');

/** Stamps the report so a file on disk says which build produced it. */
function finalise(report) {
  return { ...report, version: pkg.version, generatedAt: new Date().toISOString() };
}

/** Writes every format the caller asked for and returns the list of files. */
function writeReports(report, options = {}) {
  const stamped = finalise(report);
  const files = [];
  if (options.json) files.push(writeJsonReport(stamped, options.json));
  if (options.csv && stamped.steps) files.push(writeCsvReport(stamped, options.csv));
  if (options.junit) files.push(writeJunitReport(stamped, options.junit, { name: stamped.name }));
  if (options.html) files.push(writeHtmlReport(stamped, options.html));
  if (options.outDir) {
    const base = path.join(options.outDir, options.name || 'report');
    files.push(writeJsonReport(stamped, `${base}.json`));
    if (stamped.steps) files.push(writeCsvReport(stamped, `${base}.csv`));
    files.push(writeHtmlReport(stamped, `${base}.html`));
  }
  return { report: stamped, files };
}

/** Compact terminal table, because most runs do not open the HTML. */
function formatSummary(summary) {
  const lines = [];
  lines.push('');
  lines.push(`  ${summary.name || 'run'}  ${summary.durationSeconds}s  ${summary.totalRequests} requests  ${summary.rps} req/s`);
  lines.push('');
  lines.push('  step                     count     err     rps    avg    p95    p99    max');
  for (const step of summary.steps || []) {
    lines.push(
      `  ${String(step.name).slice(0, 22).padEnd(22)} ${String(step.count).padStart(8)} ${String(step.errors).padStart(7)}` +
      ` ${String(step.rps).padStart(7)} ${String(step.latency.avg).padStart(6)} ${String(step.latency.p95).padStart(6)}` +
      ` ${String(step.latency.p99).padStart(6)} ${String(step.latency.max).padStart(6)}`
    );
  }
  lines.push('');
  if (summary.slo && summary.slo.configured) {
    lines.push(`  SLO gate: ${summary.slo.pass ? 'passed' : 'FAILED'}`);
    for (const check of summary.slo.checks) {
      lines.push(`    ${check.pass ? 'ok  ' : 'fail'} ${check.name}: ${check.actual} (limit ${check.mode === 'max' ? '<=' : '>='} ${check.limit})`);
    }
  }
  if (summary.survival) {
    lines.push(`  survival: ${summary.survival.verdict}, held ${summary.survival.sustainableRps} req/s${summary.survival.breakingPointRps ? `, broke at ${summary.survival.breakingPointRps} req/s` : ''}`);
  }
  if (summary.agent) {
    lines.push(`  agent: ${summary.agent.provider}/${summary.agent.model}, ${summary.agent.modelCalls} model calls, ${summary.agent.promptTokens + summary.agent.completionTokens} tokens, ${summary.agent.rejections} rejected actions`);
  }
  lines.push('');
  return lines.join('\n');
}

module.exports = { writeReports, finalise, formatSummary };
