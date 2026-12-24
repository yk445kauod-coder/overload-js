'use strict';

const http = require('http');
const https = require('https');
const zlib = require('zlib');
const { URL } = require('url');

const MAX_BODY_BYTES = 4 * 1024 * 1024;

/**
 * HTTP/1.1 adapter built on node:http instead of fetch.
 *
 * Why not fetch: a load tool needs to own the socket pool. With `fetch` you
 * cannot say "4,000 sockets, keep-alive on, no more than 50 per origin host",
 * and the connection setup cost is hidden inside someone else's pool. This
 * adapter exposes the pool, the redirect policy, the timeout and the cookie jar
 * so a run is reproducible.
 */
class HttpAdapter {
  constructor(config = {}, options = {}) {
    this.baseUrl = config.baseUrl || '';
    this.headers = { ...(config.headers || {}) };
    this.timeoutMs = config.timeoutMs || config.timeout || 10000;
    this.followRedirects = config.followRedirects !== false;
    this.maxRedirects = config.maxRedirects ?? 5;
    this.verifyTls = config.verifyTls !== false;
    this.keepAlive = config.keepAlive !== false;
    this.maxSockets = options.maxSockets || config.maxSockets || 0;
    this.agentOptions = {
      keepAlive: this.keepAlive,
      maxSockets: this.maxSockets || Infinity,
      maxFreeSockets: 256,
      scheduling: 'lifo',
      timeout: this.timeoutMs
    };
    this.httpAgent = null;
    this.httpsAgent = null;
  }

  agentFor(protocol) {
    if (protocol === 'https:') {
      if (!this.httpsAgent) {
        this.httpsAgent = new https.Agent({ ...this.agentOptions, rejectUnauthorized: this.verifyTls });
      }
      return this.httpsAgent;
    }
    if (!this.httpAgent) this.httpAgent = new http.Agent(this.agentOptions);
    return this.httpAgent;
  }

  resolveUrl(rawUrl) {
    if (!rawUrl) throw new Error('step has no url');
    try {
      return new URL(rawUrl, this.baseUrl || undefined).toString();
    } catch {
      throw new Error(`invalid url: ${rawUrl}`);
    }
  }

  async execute(step, context = {}) {
    const params = step.params || {};
    const method = String(params.method || 'GET').toUpperCase();
    const url = this.resolveUrl(params.url);
    let body = params.body;
    const headers = { ...this.headers, ...(step.headers || {}), ...(params.headers || {}) };

    if (body !== undefined && body !== null && typeof body !== 'string') {
      if (Buffer.isBuffer(body)) {
        // keep as is
      } else {
        body = JSON.stringify(body);
        headers['Content-Type'] = headers['Content-Type'] || headers['content-type'] || 'application/json';
      }
    }
    if (body === undefined || body === null) body = null;
    if (body !== null && !headers['Content-Length'] && !headers['content-length']) {
      headers['Content-Length'] = Buffer.byteLength(body);
    }
    headers['Accept-Encoding'] = headers['Accept-Encoding'] || 'gzip, deflate';

    const jar = context.cookies || (context.cookies = new Map());
    if (jar.size > 0 && !headers.Cookie) {
      headers.Cookie = [...jar.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
    }

    let currentUrl = url;
    for (let redirect = 0; redirect <= this.maxRedirects; redirect += 1) {
      const response = await this.send(currentUrl, method, headers, body, step);
      if (response.status >= 300 && response.status < 400 && response.headers.location && this.followRedirects) {
        currentUrl = new URL(response.headers.location, currentUrl).toString();
        if (method === 'POST' && response.status === 303) {
          // 303 turns the request into a GET with no body.
          body = null;
          delete headers['Content-Length'];
        }
        continue;
      }
      this.storeCookies(jar, response.headers['set-cookie']);
      return {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
        data: response.data,
        bytes: response.bytes,
        url: currentUrl
      };
    }
    throw new Error('too many redirects');
  }

  send(url, method, headers, body, step) {
    return new Promise((resolve, reject) => {
      const target = new URL(url);
      const transport = target.protocol === 'https:' ? https : http;
      const request = transport.request(
        {
          protocol: target.protocol,
          hostname: target.hostname,
          port: target.port || (target.protocol === 'https:' ? 443 : 80),
          path: target.pathname + target.search,
          method,
          headers,
          agent: this.agentFor(target.protocol)
        },
        response => {
          const chunks = [];
          let size = 0;
          response.on('data', chunk => {
            size += chunk.length;
            if (size > MAX_BODY_BYTES) {
              request.destroy(new Error('response body exceeded 4 MiB'));
              return;
            }
            chunks.push(chunk);
          });
          response.on('end', () => {
            let raw = Buffer.concat(chunks);
            const encoding = (response.headers['content-encoding'] || '').toLowerCase();
            try {
              if (encoding === 'gzip') raw = zlib.gunzipSync(raw);
              else if (encoding === 'deflate') raw = zlib.inflateSync(raw);
              else if (encoding === 'br') raw = zlib.brotliDecompressSync(raw);
            } catch {
              // A broken body is a finding for the caller, not a crash here.
            }
            resolve({
              status: response.statusCode,
              statusText: response.statusMessage,
              headers: response.headers,
              data: decodeBody(raw, response.headers['content-type']),
              bytes: raw.length
            });
          });
        }
      );
      request.setTimeout(step.timeoutMs || this.timeoutMs, () => {
        const error = new Error(`timeout after ${this.timeoutMs}ms`);
        error.code = 'ETIMEDOUT';
        request.destroy(error);
      });
      request.on('error', reject);
      if (body) request.write(body);
      request.end();
    });
  }

  storeCookies(jar, setCookie) {
    if (!setCookie) return;
    for (const cookie of [].concat(setCookie)) {
      const [pair] = cookie.split(';');
      const index = pair.indexOf('=');
      if (index > 0) jar.set(pair.slice(0, index).trim(), pair.slice(index + 1).trim());
    }
  }

  async close() {
    for (const agent of [this.httpAgent, this.httpsAgent]) {
      if (agent) agent.destroy();
    }
    this.httpAgent = null;
    this.httpsAgent = null;
  }
}

function decodeBody(raw, contentType = '') {
  const text = raw.toString('utf8');
  if (contentType.includes('application/json')) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return text;
}

module.exports = HttpAdapter;
module.exports.decodeBody = decodeBody;
