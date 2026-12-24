'use strict';

const fs = require('fs');

function escapeXml(value) {
  return String(value).replace(/[<>&"']/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[char]));
}

/**
 * JUnit XML so a performance gate can block a merge in any CI that reads test
 * reports. One testcase per configured SLO check.
 */
function writeJunitReport(summary, file, options = {}) {
  const suiteName = options.name || 'overload';
  const checks = (summary.slo && summary.slo.checks) || [];
  const cases = checks.map(check => {
    const title = `${check.name} ${check.mode === 'max' ? '<=' : '>='} ${check.limit}`;
    return check.pass
      ? `    <testcase classname="${escapeXml(suiteName)}" name="${escapeXml(title)}"/>`
      : `    <testcase classname="${escapeXml(suiteName)}" name="${escapeXml(title)}">\n      <failure message="actual ${escapeXml(check.actual)}"/>\n    </testcase>`;
  });
  const failures = checks.filter(check => !check.pass).length;
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuite name="${escapeXml(suiteName)}" tests="${checks.length}" failures="${failures}" errors="0" time="${((summary.durationMs || 0) / 1000).toFixed(3)}">`,
    ...cases,
    '</testsuite>'
  ].join('\n');
  fs.writeFileSync(file, `${xml}\n`);
  return file;
}

module.exports = { writeJunitReport, escapeXml };
