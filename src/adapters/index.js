'use strict';

const HttpAdapter = require('./http');
const WebSocketAdapter = require('./ws');
const BrowserAdapter = require('./browser');

const ALIASES = {
  http: 'http',
  fetch: 'http',
  ws: 'ws',
  websocket: 'ws',
  browser: 'browser',
  playwright: 'browser',
  puppeteer: 'browser',
  agent: 'agent'
};

/** Builds the adapter named by a scenario or by `--adapter`. */
function createAdapter(scenario, options = {}) {
  const name = options.adapter || scenario.adapter || 'http';
  const kind = ALIASES[name];
  if (!kind) throw new Error(`unknown adapter "${name}"; use http, ws, browser or agent`);
  if (kind === 'http') return new HttpAdapter({ ...scenario.config, maxSockets: options.maxSockets }, options);
  if (kind === 'ws') return new WebSocketAdapter(scenario.config);
  if (kind === 'browser') {
    return new BrowserAdapter({
      ...scenario.config,
      engine: options.browserEngine || scenario.config.engine || 'playwright',
      maxPages: options.maxPages || scenario.config.maxPages
    });
  }
  const AgentAdapter = require('../agent/AgentAdapter');
  return new AgentAdapter({ ...scenario.config, ...options.agent, target: scenario.config.baseUrl });
}

module.exports = { createAdapter, HttpAdapter, WebSocketAdapter, BrowserAdapter, ALIASES };
