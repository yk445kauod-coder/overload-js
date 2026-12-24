'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { detectChromium } = require('../src/adapters/browser');

const enabled = process.env.RUN_BROWSER === '1';
const chromium = detectChromium();

// A real Chromium run is opt-in: it needs a browser binary and ~200 MB of RAM,
// which is not something a default `npm test` should depend on.
test('chromium is detectable when present', { skip: !enabled }, () => {
  assert.ok(chromium, 'no chromium found; set CHROME_PATH or run npx playwright install chromium');
});

test('browser adapter measures a real page', { skip: !enabled }, async () => {
  const BrowserAdapter = require('../src/adapters/browser');
  const { startServer } = require('./helpers');
  const server = await startServer();
  const adapter = new BrowserAdapter({ engine: 'playwright', baseUrl: server.url, maxPages: 2, timeoutMs: 15000 });
  try {
    const result = await adapter.execute({ params: { op: 'goto', url: '/html' } }, { user: { id: 1 } });
    assert.equal(result.status, 200);
    assert.match(result.data, /hello/);
    assert.ok(result.timing && result.timing.load >= 0);
  } finally {
    await adapter.close();
    await server.close();
  }
});
