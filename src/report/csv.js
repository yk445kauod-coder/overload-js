'use strict';

const fs = require('fs');

function cell(value) {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** One row per step, so a run can be diffed in a spreadsheet or a git history. */
function writeCsvReport(summary, file) {
  const header = ['step', 'count', 'errors', 'error_rate_pct', 'rps', 'avg_ms', 'p50_ms', 'p90_ms', 'p95_ms', 'p99_ms', 'max_ms', 'bytes'];
  const rows = [header.join(',')];
  for (const step of summary.steps || []) {
    rows.push([
      cell(step.name), step.count, step.errors, step.errorRate, step.rps,
      step.latency.avg, step.latency.p50, step.latency.p90, step.latency.p95, step.latency.p99, step.latency.max, step.bytes
    ].join(','));
  }
  fs.writeFileSync(file, `${rows.join('\n')}\n`);
  return file;
}

module.exports = { writeCsvReport };
