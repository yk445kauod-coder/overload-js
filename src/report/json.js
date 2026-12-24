'use strict';

const fs = require('fs');
const path = require('path');

function writeJsonReport(report, file) {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
  return file;
}

module.exports = { writeJsonReport };
