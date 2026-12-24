'use strict';

const test = require('node:test');
const assert = require('node:assert');
const HttpAdapter = require('../src/adapters/http');
const WebSocketAdapter = require('../src/adapters/ws');
const { createAdapter } = require('../src/adapters');
const { startServer, startWsServer } = require('./helpers');

test('http adapter parses json, keeps cookies and follows redirects', async () => {
  const server = await startServer();
  const adapter = new HttpAdapter({ baseUrl: server.url, timeoutMs: 2000 });
  try {
    const context = {};
    const json = await adapter.execute({ params: { url: '/json' } }, context);
    assert.equal(json.status, 200);
    assert.equal(json.data.id, 7);

    await adapter.execute({ params: { url: '/login' } }, context);
    const whoami = await adapter.execute({ params: { url: '/whoami' } }, context);
    assert.match(whoami.data.cookie, /sid=s3cret/);

    const redirect = await adapter.execute({ params: { url: '/redirect' } }, context);
    assert.equal(redirect.data.ok, true);
    assert.match(redirect.url, /\/json$/);
  } finally {
    await adapter.close();
    await server.close();
  }
});

test('http adapter decodes gzip and refuses to hang past the timeout', async () => {
  const server = await startServer();
  const adapter = new HttpAdapter({ baseUrl: server.url, timeoutMs: 150 });
  try {
    const gzip = await adapter.execute({ params: { url: '/gzip' } }, {});
    assert.equal(gzip.data, 'compressed hello');
    await assert.rejects(
      () => adapter.execute({ params: { url: '/slow?ms=600' } }, {}),
      /timeout/
    );
  } finally {
    await adapter.close();
    await server.close();
  }
});

test('http adapter sends bodies and preserves the method', async () => {
  const server = await startServer();
  const adapter = new HttpAdapter({ baseUrl: server.url, timeoutMs: 2000 });
  try {
    const response = await adapter.execute({ params: { url: '/echo', method: 'POST', body: { hello: 'world' } } }, {});
    assert.equal(response.data.method, 'POST');
    assert.equal(response.data.body, '{"hello":"world"}');
  } finally {
    await adapter.close();
    await server.close();
  }
});

test('websocket adapter keeps one socket per user and measures replies', async () => {
  const server = await startWsServer();
  const adapter = new WebSocketAdapter({ baseUrl: server.url, timeoutMs: 2000 });
  try {
    const context = { user: { id: 1 } };
    await adapter.execute({ params: { op: 'connect' } }, context);
    const reply = await adapter.execute({ params: { op: 'send', message: 'ping', contains: 'echo:ping' } }, context);
    assert.equal(reply.data, 'echo:ping');
    assert.equal(context.sockets.size, 1);
    await adapter.execute({ params: { op: 'close' } }, context);
    assert.equal(context.sockets.size, 0);
  } finally {
    await adapter.close();
    await server.close();
  }
});

test('adapter factory maps names and rejects unknown ones', () => {
  const scenario = { adapter: 'fetch', config: {} };
  assert.equal(createAdapter(scenario).constructor.name, 'HttpAdapter');
  assert.equal(createAdapter({ adapter: 'ws', config: {} }).constructor.name, 'WebSocketAdapter');
  assert.throws(() => createAdapter({ adapter: 'carrier-pigeon', config: {} }), /unknown adapter/);
});
