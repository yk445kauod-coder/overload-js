'use strict';

const { URL } = require('url');

/**
 * WebSocket adapter. One socket per user per URL, kept open across steps so a
 * flow can measure a real session instead of a handshake per message.
 */
class WebSocketAdapter {
  constructor(config = {}) {
    this.baseUrl = config.baseUrl || '';
    this.timeoutMs = config.timeoutMs || 10000;
    this.maxMessageBytes = config.maxMessageBytes || 1024 * 1024;
    this.WebSocket = null;
  }

  resolve(raw) {
    const url = new URL(raw, this.baseUrl || undefined);
    if (url.protocol === 'http:') url.protocol = 'ws:';
    if (url.protocol === 'https:') url.protocol = 'wss:';
    return url.toString();
  }

  socketFor(context, url) {
    if (!context.sockets) context.sockets = new Map();
    let socket = context.sockets.get(url);
    if (socket && socket.readyState === 1) return Promise.resolve(socket);
    return this.open(context, url);
  }

  open(context, url) {
    const WebSocket = this.load();
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url, { handshakeTimeout: this.timeoutMs });
      const timer = setTimeout(() => {
        socket.terminate();
        reject(Object.assign(new Error('websocket handshake timed out'), { code: 'TIMEOUT' }));
      }, this.timeoutMs);
      timer.unref && timer.unref();
      socket.once('open', () => {
        clearTimeout(timer);
        if (!context.sockets) context.sockets = new Map();
        context.sockets.set(url, socket);
        socket.on('message', data => {
          socket.lastMessage = data.toString();
          const waiter = socket.waiters && socket.waiters.shift();
          if (waiter) waiter(socket.lastMessage);
        });
        socket.on('error', () => {});
        resolve(socket);
      });
      socket.once('error', error => {
        clearTimeout(timer);
        reject(error);
      });
    });
  }

  waitForMessage(socket, timeoutMs) {
    return new Promise((resolve, reject) => {
      socket.waiters = socket.waiters || [];
      const timer = setTimeout(() => reject(Object.assign(new Error('no message received'), { code: 'TIMEOUT' })), timeoutMs);
      timer.unref && timer.unref();
      socket.waiters.push(message => {
        clearTimeout(timer);
        resolve(message);
      });
    });
  }

  async execute(step, context = {}) {
    const params = step.params || {};
    const action = params.op || params.operation || 'send';
    const url = this.resolve(params.url || this.baseUrl);
    const socket = await this.socketFor(context, url);

    if (action === 'connect') {
      return { status: 101, data: 'connected', bytes: 0, url };
    }
    if (action === 'close') {
      socket.close();
      context.sockets.delete(url);
      return { status: 1000, data: 'closed', bytes: 0, url };
    }
    if (action === 'send') {
      const payload = typeof params.message === 'string' ? params.message : JSON.stringify(params.message ?? '');
      if (Buffer.byteLength(payload) > this.maxMessageBytes) throw new Error('websocket message too large');
      const started = Date.now();
      socket.send(payload);
      if (params.expectReply === false) {
        return { status: 0, data: null, bytes: 0, url, sentAt: started };
      }
      const message = await this.waitForMessage(socket, params.timeoutMs || this.timeoutMs);
      if (params.contains && !message.includes(params.contains)) {
        throw new Error(`websocket reply does not contain "${params.contains}"`);
      }
      return { status: 0, data: message, bytes: Buffer.byteLength(message), url, latencyMs: Date.now() - started };
    }
    throw new Error(`unknown websocket operation: ${action}`);
  }

  load() {
    if (this.WebSocket) return this.WebSocket;
    try {
      this.WebSocket = require('ws');
    } catch (error) {
      throw new Error('the ws package is required for websocket scenarios: npm install ws');
    }
    return this.WebSocket;
  }

  async close() {
    // Sockets are per-user and closed by the flow or when the process exits.
  }
}

module.exports = WebSocketAdapter;
