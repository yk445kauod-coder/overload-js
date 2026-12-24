'use strict';

const http = require('http');
const zlib = require('zlib');

/** A target for the tests: no dependencies, every endpoint described in one place. */
async function startServer() {
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const send = (status, body, headers = {}) => {
      response.writeHead(status, { 'content-type': 'application/json', ...headers });
      response.end(body);
    };

    if (url.pathname === '/json') return send(200, JSON.stringify({ ok: true, id: 7, token: 'abc123' }));
    if (url.pathname === '/html') {
      response.writeHead(200, { 'content-type': 'text/html' });
      return response.end('<html><body><h1>hello</h1></body></html>');
    }
    if (url.pathname === '/slow') {
      const ms = Number(url.searchParams.get('ms') || 50);
      return setTimeout(() => send(200, JSON.stringify({ waited: ms })), ms);
    }
    if (url.pathname === '/flaky') {
      const fails = Number(url.searchParams.get('fails') || 1);
      if (Math.random() < 0.5 || fails > 0) return send(500, JSON.stringify({ error: 'boom' }));
      return send(200, JSON.stringify({ ok: true }));
    }
    if (url.pathname === '/always500') return send(500, JSON.stringify({ error: 'always' }));
    if (url.pathname === '/redirect') {
      response.writeHead(302, { location: '/json' });
      return response.end();
    }
    if (url.pathname === '/login') {
      response.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'sid=s3cret; Path=/; HttpOnly' });
      return response.end(JSON.stringify({ ok: true }));
    }
    if (url.pathname === '/whoami') {
      return send(200, JSON.stringify({ cookie: request.headers.cookie || '' }));
    }
    if (url.pathname === '/echo') {
      let body = '';
      request.on('data', chunk => { body += chunk; });
      request.on('end', () => send(200, JSON.stringify({ method: request.method, body })));
      return;
    }
    if (url.pathname === '/gzip') {
      const payload = zlib.gzipSync('compressed hello');
      response.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'gzip' });
      return response.end(payload);
    }
    if (url.pathname === '/vuln') {
      response.writeHead(200, { 'content-type': 'text/html' });
      return response.end(`<html><body>you searched for ${url.searchParams.get('q') || ''}</body></html>`);
    }
    if (url.pathname === '/.env') {
      response.writeHead(200, { 'content-type': 'text/plain' });
      return response.end('DB_PASSWORD=hunter2\nAPI_KEY=abc\n');
    }
    if (url.pathname === '/next') {
      response.writeHead(302, { location: url.searchParams.get('next') || '/' });
      return response.end();
    }
    if (url.pathname === '/robots.txt') {
      response.writeHead(200, { 'content-type': 'text/plain' });
      return response.end('User-agent: *\nDisallow: /admin\n');
    }
    if (url.pathname === '/secure') {
      response.writeHead(200, {
        'content-type': 'text/html',
        'strict-transport-security': 'max-age=31536000',
        'content-security-policy': "default-src 'self'",
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
        'referrer-policy': 'strict-origin-when-cross-origin'
      });
      return response.end('<html><body>secure</body></html>');
    }
    return send(404, JSON.stringify({ error: 'not found' }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise(resolve => server.close(resolve))
  };
}

/** A websocket echo server sharing the same port lifecycle as startServer. */
async function startWsServer() {
  const { WebSocketServer } = require('ws');
  const http = require('http');
  const server = http.createServer();
  const wss = new WebSocketServer({ server });
  wss.on('connection', socket => socket.on('message', data => socket.send(`echo:${data}`)));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return {
    port,
    url: `ws://127.0.0.1:${port}`,
    close: () => new Promise(resolve => {
      wss.close();
      server.close(resolve);
    })
  };
}

module.exports = { startServer, startWsServer };
