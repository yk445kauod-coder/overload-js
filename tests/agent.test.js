'use strict';

const test = require('node:test');
const assert = require('node:assert');
const AgentAdapter = require('../src/agent/AgentAdapter');
const { parseAction } = require('../src/agent/AgentAdapter');
const { validateAction, ActionRejected } = require('../src/agent/policy');
const { createProvider, PROVIDERS } = require('../src/agent/providers');
const { startServer } = require('./helpers');

test('policy rejects foreign hosts, schemes and methods', () => {
  const options = { target: 'https://app.test', allowedMethods: ['GET', 'POST'] };
  assert.throws(() => validateAction({ url: 'https://evil.test/x' }, options), ActionRejected);
  assert.throws(() => validateAction({ url: 'file:///etc/passwd' }, options), ActionRejected);
  assert.throws(() => validateAction({ url: '/x', method: 'DELETE' }, options), ActionRejected);
  assert.throws(() => validateAction({ url: '/x', body: 'x'.repeat(70000) }, options), /64 KiB/);
  const ok = validateAction({ url: '/x', method: 'post', reason: 'login' }, options);
  assert.equal(ok.method, 'POST');
  assert.equal(ok.url, 'https://app.test/x');
});

test('policy allows an explicit finish action', () => {
  const done = validateAction({ done: true, reason: 'nothing left' }, { target: 'https://app.test' });
  assert.equal(done.done, true);
});

test('parseAction tolerates fenced JSON and surrounding prose', () => {
  assert.deepEqual(parseAction('```json\n{"url":"/x"}\n```'), { url: '/x' });
  assert.deepEqual(parseAction('Sure! {"url":"/y"} hope that helps'), { url: '/y' });
  assert.throws(() => parseAction('no json here'), /did not return JSON/);
  assert.throws(() => parseAction(''), /empty response/);
});

test('agent adapter turns model actions into real requests and accounts tokens', async () => {
  const server = await startServer();
  const adapter = new AgentAdapter({
    target: server.url,
    provider: 'mock',
    mockPaths: ['/json', '/html'],
    maxStepsPerUser: 3
  });
  try {
    const context = { user: { id: 1 } };
    const first = await adapter.execute({ params: {} }, context);
    assert.equal(first.status, 200);
    assert.equal(first.data.id, 7);
    const second = await adapter.execute({ params: {} }, context);
    assert.equal(second.status, 200);
    const third = await adapter.execute({ params: {} }, context);
    assert.equal(third.data.done, true);
    assert.equal(adapter.usage.modelCalls, 3);
    assert.equal(adapter.usage.requests, 2);
    assert.equal(adapter.usage.promptTokens, 36);
  } finally {
    await adapter.close();
    await server.close();
  }
});

test('a rejected action is counted and surfaced as an error', async () => {
  const adapter = new AgentAdapter({
    target: 'http://127.0.0.1:9',
    provider: 'mock',
    mockPlan: [{ method: 'GET', url: 'http://evil.test/steal' }]
  });
  const context = { user: { id: 1 } };
  await assert.rejects(() => adapter.execute({ params: {} }, context), /outside the allowed origins/);
  assert.equal(adapter.usage.rejections, 1);
  await adapter.close();
});

test('the request budget stops the agent instead of running forever', async () => {
  const server = await startServer();
  const adapter = new AgentAdapter({
    target: server.url,
    provider: 'mock',
    mockPaths: ['/json'],
    providerOptions: { doneAfter: 99 },
    maxStepsPerUser: 100,
    maxRequests: 2
  });
  try {
    const context = { user: { id: 1 } };
    await adapter.execute({ params: {} }, context);
    await adapter.execute({ params: {} }, context);
    await assert.rejects(() => adapter.execute({ params: {} }, context), /budget exhausted/);
    assert.equal(adapter.usage.budgetExhausted, true);
  } finally {
    await adapter.close();
    await server.close();
  }
});

test('provider factory knows the families it claims', () => {
  assert.equal(createProvider('mock').name, 'mock');
  assert.equal(createProvider('openai', { apiKey: 'x' }).name, 'openai');
  assert.equal(createProvider('anthropic', { apiKey: 'x' }).name, 'anthropic');
  assert.equal(createProvider('ollama').name, 'ollama');
  assert.ok(PROVIDERS.includes('deepseek') && PROVIDERS.includes('groq'));
  assert.throws(() => createProvider('gpt-9000'), /unknown provider/);
});
