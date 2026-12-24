'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Metrics = require('../src/core/Metrics');
const { writeReports, formatSummary, finalise } = require('../src/report');
const { escapeXml } = require('../src/report/junit');
const { renderHtml } = require('../src/report/html');

function sampleSummary() {
  const metrics = new Metrics();
  for (let i = 0; i < 20; i += 1) metrics.record({ stepName: 'GET /cart', success: i % 10 !== 0, latency: 20 + i, status: 200 });
  metrics.stop();
  const summary = metrics.summary({ slo: { p95: 50, errorRate: 1 } });
  summary.name = 'checkout';
  return summary;
}

test('writes json, csv, junit and html in one call', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'overload-report-'));
  const { files, report } = writeReports(sampleSummary(), {
    json: path.join(dir, 'run.json'),
    csv: path.join(dir, 'run.csv'),
    junit: path.join(dir, 'run.xml'),
    html: path.join(dir, 'run.html')
  });
  assert.equal(files.length, 4);
  assert.equal(report.version, require('../package.json').version);
  const csv = fs.readFileSync(path.join(dir, 'run.csv'), 'utf8');
  assert.match(csv, /step,count,errors/);
  assert.match(csv, /GET \/cart/);
  const xml = fs.readFileSync(path.join(dir, 'run.xml'), 'utf8');
  assert.match(xml, /<testsuite/);
  assert.match(xml, /failures="1"/);
  const html = fs.readFileSync(path.join(dir, 'run.html'), 'utf8');
  assert.match(html, /SLO gate/);
  assert.match(html, /checkout/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('junit escapes hostile step names', () => {
  assert.equal(escapeXml('<a&b>'), '&lt;a&amp;b&gt;');
});

test('html report escapes user content', () => {
  const summary = sampleSummary();
  summary.name = '<script>alert(1)</script>';
  const html = renderHtml(summary);
  assert.equal(html.includes('<script>alert(1)</script>'), false);
  assert.match(html, /&lt;script&gt;/);
});

test('terminal summary mentions the gate and the verdict', () => {
  const text = formatSummary(sampleSummary());
  assert.match(text, /SLO gate: FAILED/);
  assert.match(text, /survival:/);
});

test('finalise stamps version and timestamp without mutating input', () => {
  const summary = sampleSummary();
  const stamped = finalise(summary);
  assert.ok(stamped.generatedAt);
  assert.equal(summary.version, undefined);
});
