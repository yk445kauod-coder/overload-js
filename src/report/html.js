'use strict';

const fs = require('fs');

const STYLE = `
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;font:14px/1.5 ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#0b1020;color:#e6ecff}
main{max-width:1080px;margin:0 auto;padding:32px 20px 64px}
h1{font-size:24px;margin:0 0 4px}
h2{font-size:16px;margin:32px 0 12px;color:#9fb4ff;text-transform:uppercase;letter-spacing:.08em}
.sub{color:#8a97b8;margin:0 0 24px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}
.card{background:#141a2e;border:1px solid #22304f;border-radius:10px;padding:14px}
.card .k{color:#8a97b8;font-size:12px;text-transform:uppercase;letter-spacing:.06em}
.card .v{font-size:22px;font-weight:600;margin-top:4px}
.good{color:#5ddb8d}.warn{color:#ffc857}.bad{color:#ff6b81}
table{width:100%;border-collapse:collapse;font-size:13px}
th,td{text-align:left;padding:8px 10px;border-bottom:1px solid #1e2942}
th{color:#8a97b8;font-weight:500}
td.num{text-align:right;font-variant-numeric:tabular-nums}
.pass{color:#5ddb8d}.fail{color:#ff6b81}
.sev{display:inline-block;padding:1px 8px;border-radius:999px;font-size:11px;text-transform:uppercase;letter-spacing:.05em}
.sev-critical{background:#5a1230;color:#ff9db1}.sev-high{background:#4a1f12;color:#ffb38a}
.sev-medium{background:#463a10;color:#ffe08a}.sev-low{background:#12324a;color:#9fd8ff}
.sev-info{background:#1e2942;color:#b9c6e6}
code{background:#0f1730;padding:1px 5px;border-radius:4px}
.bar{height:8px;border-radius:4px;background:#22304f;overflow:hidden}.bar>span{display:block;height:100%}
`;

function esc(value) {
  return String(value ?? '').replace(/[<>&"']/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[char]));
}

function toneClass(value, warn, bad) {
  if (value >= bad) return 'bad';
  if (value >= warn) return 'warn';
  return 'good';
}

function sparkline(timeline) {
  if (!timeline || timeline.length < 2) return '<p class="sub">not enough data for a timeline</p>';
  const width = 1000;
  const height = 120;
  const max = Math.max(...timeline.map(entry => entry.requests), 1);
  const step = width / Math.max(1, timeline.length - 1);
  const points = timeline.map((entry, index) => `${(index * step).toFixed(1)},${(height - (entry.requests / max) * height).toFixed(1)}`).join(' ');
  const errorPoints = timeline.filter(entry => entry.errors > 0).length;
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" height="120" role="img" aria-label="requests per second over time">
  <polyline fill="none" stroke="#6f8dff" stroke-width="2" points="${points}"/>
</svg>
<p class="sub">peak ${max} req/s · ${timeline.length} seconds · ${errorPoints} seconds with errors</p>`;
}

function runView(report) {
  const latency = report.latency || {};
  const slo = report.slo || { configured: false, checks: [] };
  const survival = report.survival || {};
  const checks = slo.checks.map(check => `<tr><td>${esc(check.name)}</td><td class="num">${esc(check.actual)}</td><td class="num">${check.mode === 'max' ? '&le;' : '&ge;'} ${esc(check.limit)}</td><td class="${check.pass ? 'pass' : 'fail'}">${check.pass ? 'pass' : 'FAIL'}</td></tr>`).join('');
  const steps = (report.steps || []).map(step => `<tr><td>${esc(step.name)}</td><td class="num">${step.count}</td><td class="num">${step.errors}</td><td class="num">${step.rps}</td><td class="num">${step.latency.avg}</td><td class="num">${step.latency.p95}</td><td class="num">${step.latency.p99}</td><td class="num">${step.latency.max}</td></tr>`).join('');
  const errors = (report.errors || []).map(error => `<tr><td>${esc(error.message)}</td><td class="num">${error.count}</td></tr>`).join('');
  const agent = report.agent ? `<h2>Agent usage</h2><div class="cards">
    <div class="card"><div class="k">model</div><div class="v" style="font-size:15px">${esc(report.agent.provider)} ${esc(report.agent.model)}</div></div>
    <div class="card"><div class="k">calls</div><div class="v">${report.agent.modelCalls}</div></div>
    <div class="card"><div class="k">tokens in</div><div class="v">${report.agent.promptTokens}</div></div>
    <div class="card"><div class="k">tokens out</div><div class="v">${report.agent.completionTokens}</div></div>
    <div class="card"><div class="k">rejected actions</div><div class="v">${report.agent.rejections}</div></div>
  </div>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Overload report — ${esc(report.name || 'run')}</title><style>${STYLE}</style></head><body><main>
<h1>${esc(report.name || 'Load test')}</h1>
<p class="sub">${report.durationSeconds}s · ${report.totalRequests} requests · ${report.workers ? `${report.workers} workers · ` : ''}${report.aborted ? '<span class="bad">drained before finishing</span>' : 'completed'}</p>
<div class="cards">
  <div class="card"><div class="k">requests/s</div><div class="v">${report.rps}</div></div>
  <div class="card"><div class="k">error rate</div><div class="v ${toneClass(report.errorRate, 1, 5)}">${report.errorRate}%</div></div>
  <div class="card"><div class="k">p95</div><div class="v ${toneClass(latency.p95 || 0, 300, 1000)}">${latency.p95 || 0} ms</div></div>
  <div class="card"><div class="k">p99</div><div class="v ${toneClass(latency.p99 || 0, 600, 2000)}">${latency.p99 || 0} ms</div></div>
  <div class="card"><div class="k">sustainable</div><div class="v">${survival.sustainableRps ?? 0} req/s</div></div>
  <div class="card"><div class="k">verdict</div><div class="v ${survival.verdict === 'stable' ? 'good' : survival.verdict === 'degraded' ? 'warn' : ''}" style="font-size:16px">${esc(survival.verdict || 'n/a')}</div></div>
</div>
<h2>Throughput</h2>${sparkline(report.timeline)}
${slo.configured ? `<h2>SLO gate</h2><table><thead><tr><th>check</th><th class="num">actual</th><th class="num">limit</th><th>result</th></tr></thead><tbody>${checks}</tbody></table>` : ''}
<h2>Steps</h2><table><thead><tr><th>step</th><th class="num">count</th><th class="num">errors</th><th class="num">rps</th><th class="num">avg</th><th class="num">p95</th><th class="num">p99</th><th class="num">max</th></tr></thead><tbody>${steps}</tbody></table>
${errors ? `<h2>Errors</h2><table><thead><tr><th>message</th><th class="num">count</th></tr></thead><tbody>${errors}</tbody></table>` : ''}
${agent}
<p class="sub">generated by overload ${esc(report.version || '')} · ${esc(report.generatedAt || new Date().toISOString())}</p>
</main></body></html>`;
}

function scanView(report) {
  const counts = report.summary.counts;
  const findings = report.findings.map(entry => `<tr>
    <td><span class="sev sev-${entry.severity}">${esc(entry.severity)}</span></td>
    <td><strong>${esc(entry.title)}</strong><br><span class="sub">${esc(entry.id)} · ${esc(entry.url)}</span></td>
    <td>${esc(entry.evidence)}<br><span class="sub">${esc(entry.remediation)}</span></td>
    <td class="sub">${esc((entry.refs || []).join(', '))}</td>
  </tr>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Overload scan — ${esc(report.target)}</title><style>${STYLE}</style></head><body><main>
<h1>Security baseline</h1>
<p class="sub">${esc(report.target)} · ${report.requests}/${report.requestBudget} requests · ${(report.durationMs / 1000).toFixed(1)}s${report.stoppedEarly ? ' · stopped at the budget' : ''}</p>
<div class="cards">
  <div class="card"><div class="k">score</div><div class="v ${report.summary.score >= 80 ? 'good' : report.summary.score >= 50 ? 'warn' : 'bad'}">${report.summary.score}</div></div>
  <div class="card"><div class="k">critical</div><div class="v ${counts.critical ? 'bad' : 'good'}">${counts.critical}</div></div>
  <div class="card"><div class="k">high</div><div class="v ${counts.high ? 'bad' : 'good'}">${counts.high}</div></div>
  <div class="card"><div class="k">medium</div><div class="v ${counts.medium ? 'warn' : 'good'}">${counts.medium}</div></div>
  <div class="card"><div class="k">low / info</div><div class="v">${counts.low} / ${counts.info}</div></div>
</div>
<h2>Findings</h2>
<table><thead><tr><th>severity</th><th>finding</th><th>evidence and fix</th><th>refs</th></tr></thead><tbody>${findings || '<tr><td colspan="4" class="sub">no findings</td></tr>'}</tbody></table>
<h2>What this scan did not do</h2>
<ul class="sub">${report.limitations.map(item => `<li>${esc(item)}</li>`).join('')}</ul>
<p class="sub">generated by overload ${esc(report.version || '')} · ${esc(report.startedAt)}</p>
</main></body></html>`;
}

function renderHtml(report) {
  return report.kind === 'security-scan' ? scanView(report) : runView(report);
}

function writeHtmlReport(report, file) {
  fs.writeFileSync(file, renderHtml(report));
  return file;
}

module.exports = { renderHtml, writeHtmlReport };
