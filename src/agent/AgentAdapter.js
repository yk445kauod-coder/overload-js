'use strict';

const HttpAdapter = require('../adapters/http');
const { createProvider } = require('./providers');
const { validateAction, describeObservation, allowedHostsFor } = require('./policy');

const SAMPLE_ACTION = { method: 'GET', url: '/path', reason: 'one short line' };
const SAMPLE_DONE = { done: true, reason: 'goal reached' };

function systemPrompt(methods) {
  return [
    'You are a load-testing agent driving a web application on behalf of its owner.',
    'You get a goal and a short history. Reply with exactly one JSON object and nothing else.',
    'Pick the next HTTP request a real user with this goal would send, as a relative path.',
    'Allowed methods: ' + methods.join(', ') + '.',
    'Action shape: ' + JSON.stringify(SAMPLE_ACTION),
    'When the goal is reached or impossible: ' + JSON.stringify(SAMPLE_DONE),
    'Never repeat an action that just failed; try a different path or finish.'
  ].join('\n');
}

/**
 * An adapter that lets a model drive the requests.
 *
 * The engine does not care that a model is behind it: one `agent:act` step is
 * one model call plus one HTTP request, so agent traffic lands in the same
 * latency histogram, the same error counts and the same timeline as any other
 * virtual user. Every action passes through `policy.validateAction` before it
 * touches the socket, and the run stops at the token and request budget it was
 * given.
 */
class AgentAdapter {
  constructor(config = {}) {
    this.target = config.target || config.baseUrl || '';
    this.goal = config.goal || 'explore the application the way a normal user would';
    this.methods = config.allowedMethods || ['GET', 'HEAD', 'POST'];
    this.allowedHosts = allowedHostsFor(this.target, config.allowedHosts || []);
    this.maxStepsPerUser = config.maxStepsPerUser || 8;
    this.maxRequests = config.maxRequests || 200;
    this.maxTokens = config.maxTokens || 200000;
    this.historyLimit = config.historyLimit || 8;
    this.timeoutMs = config.timeoutMs || 30000;
    this.providerRetries = config.providerRetries ?? 2;
    this.usage = {
      modelCalls: 0,
      promptTokens: 0,
      completionTokens: 0,
      requests: 0,
      rejections: 0,
      budgetExhausted: false
    };

    const providerOptions = {
      model: config.model,
      apiKey: config.apiKey,
      baseUrl: config.providerBaseUrl,
      paths: config.mockPaths || [this.target || '/'],
      plan: config.mockPlan,
      ...(config.providerOptions || {})
    };
    this.provider = config.provider && typeof config.provider.complete === 'function'
      ? config.provider
      : createProvider(config.provider || 'mock', providerOptions);
    this.http = new HttpAdapter({ ...config, baseUrl: this.target, timeoutMs: this.timeoutMs });
    this.system = systemPrompt(this.methods);
  }

  budgetExhausted() {
    return this.usage.requests >= this.maxRequests
      || (this.usage.promptTokens + this.usage.completionTokens) >= this.maxTokens;
  }

  async execute(step, context = {}) {
    if (!context.agent || context.agent.steps >= this.maxStepsPerUser) {
      context.agent = { history: [], steps: 0, goal: this.goal };
    }
    if (this.budgetExhausted()) {
      this.usage.budgetExhausted = true;
      throw new Error('agent budget exhausted (requests or tokens)');
    }

    const state = context.agent;
    const action = await this.nextAction(state, step);
    state.steps += 1;

    if (action.done) {
      return { status: 200, data: { done: true, reason: action.reason }, bytes: 0, url: this.target };
    }

    this.usage.requests += 1;
    const response = await this.http.execute({ params: { url: action.url, method: action.method, body: action.body }, headers: {} }, context);
    const observation = describeObservation(response);
    state.history.push(`${action.method} ${action.url} -> ${observation}`);
    if (state.history.length > this.historyLimit) state.history.shift();
    return {
      ...response,
      agent: { provider: this.provider.name, model: this.provider.model, reason: action.reason }
    };
  }

  async nextAction(state, step) {
    const messages = [
      { role: 'user', content: `Goal: ${state.goal}\nStep: ${state.steps + 1} of ${this.maxStepsPerUser}\nHistory:\n${state.history.length ? state.history.join('\n') : '(nothing yet)'}` }
    ];
    let lastError = null;
    for (let attempt = 0; attempt <= this.providerRetries; attempt += 1) {
      try {
        const completion = await this.provider.complete({
          system: this.system,
          messages,
          maxTokens: step.params && step.params.maxTokens ? step.params.maxTokens : 200,
          json: true
        });
        this.usage.modelCalls += 1;
        this.usage.promptTokens += completion.usage ? completion.usage.promptTokens : 0;
        this.usage.completionTokens += completion.usage ? completion.usage.completionTokens : 0;
        const parsed = parseAction(completion.text);
        return validateAction(parsed, { target: this.target, allowedHosts: this.allowedHosts, allowedMethods: this.methods });
      } catch (error) {
        lastError = error;
        const retryable = error.status === 429 || (error.status >= 500 && error.status < 600);
        if (error.code === 'CTX_AGENT_REJECTED') {
          this.usage.rejections += 1;
          throw error;
        }
        if (!retryable || attempt === this.providerRetries) break;
        await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)));
      }
    }
    throw new Error(`agent provider failed: ${lastError ? lastError.message : 'unknown error'}`);
  }

  async close() {
    await this.http.close();
  }
}

/** Models wrap JSON in prose or fences often enough that this has to be lenient. */
function parseAction(text) {
  if (!text || typeof text !== 'string') throw new Error('provider returned an empty response');
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) throw new Error(`provider did not return JSON: ${text.slice(0, 120)}`);
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch (error) {
    throw new Error(`provider returned invalid JSON: ${error.message}`);
  }
}

module.exports = AgentAdapter;
module.exports.parseAction = parseAction;
