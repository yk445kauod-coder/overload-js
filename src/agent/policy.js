'use strict';

const { URL } = require('url');

const DEFAULT_METHODS = ['GET', 'HEAD', 'POST'];
const MAX_BODY_BYTES = 64 * 1024;
const MAX_URL_LENGTH = 2048;

/**
 * The model proposes, this file decides.
 *
 * A model that can emit "open 500 browser tabs" or "POST to billing.example.com"
 * must never be trusted with the socket. Every action is validated against the
 * run's own origin, a method allowlist and size limits before it is executed,
 * and the rejection is recorded as a finding rather than silently dropped.
 */
class ActionRejected extends Error {
  constructor(reason) {
    super(reason);
    this.name = 'ActionRejected';
    this.code = 'CTX_AGENT_REJECTED';
  }
}

function allowedHostsFor(target, extra = []) {
  const hosts = new Set(extra);
  if (target) {
    try {
      hosts.add(new URL(target).host);
    } catch {
      // a target that cannot be parsed simply allows no origin
    }
  }
  return hosts;
}

function validateAction(action, options = {}) {
  if (!action || typeof action !== 'object' || Array.isArray(action)) {
    throw new ActionRejected('action must be a JSON object');
  }
  if (action.done === true) return { done: true, reason: String(action.reason || '').slice(0, 500) };

  const method = String(action.method || 'GET').toUpperCase();
  const methods = options.allowedMethods || DEFAULT_METHODS;
  if (!methods.includes(method)) {
    throw new ActionRejected(`method ${method} is not in the allowlist (${methods.join(', ')})`);
  }

  const rawUrl = String(action.url || '');
  if (!rawUrl) throw new ActionRejected('action has no url');
  if (rawUrl.length > MAX_URL_LENGTH) throw new ActionRejected('url is longer than 2048 characters');
  if (/^[a-z]+:/i.test(rawUrl) && !/^https?:/i.test(rawUrl)) {
    throw new ActionRejected(`refusing non-HTTP scheme in ${rawUrl.slice(0, 40)}`);
  }

  let resolved;
  try {
    resolved = new URL(rawUrl, options.target || undefined);
  } catch {
    throw new ActionRejected(`unparseable url: ${rawUrl.slice(0, 80)}`);
  }
  const hosts = options.allowedHosts || allowedHostsFor(options.target);
  if (hosts.size > 0 && !hosts.has(resolved.host)) {
    throw new ActionRejected(`host ${resolved.host} is outside the allowed origins`);
  }

  let body;
  if (action.body !== undefined && action.body !== null) {
    body = typeof action.body === 'string' ? action.body : JSON.stringify(action.body);
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) throw new ActionRejected('body is larger than 64 KiB');
  }

  return {
    method,
    url: resolved.toString(),
    body,
    reason: String(action.reason || '').slice(0, 500)
  };
}

/** One observation line per executed action, kept short for the next prompt. */
function describeObservation(result, limit = 600) {
  const contentType = result.headers && result.headers['content-type'] ? result.headers['content-type'] : '';
  let body = typeof result.data === 'string' ? result.data : JSON.stringify(result.data);
  if (body.length > limit) body = body.slice(0, limit) + '...';
  return `${result.status} ${contentType} ${body}`.trim();
}

module.exports = { validateAction, describeObservation, ActionRejected, allowedHostsFor, DEFAULT_METHODS };
