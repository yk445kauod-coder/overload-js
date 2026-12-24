'use strict';

const http = require('http');

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>overload live</title>
<style>
body{margin:0;background:#0b1020;color:#e6ecff;font:14px/1.6 ui-sans-serif,system-ui;padding:24px}
h1{font-size:18px;margin:0 0 16px;color:#9fb4ff}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin-bottom:20px}
.card{background:#141a2e;border:1px solid #22304f;border-radius:10px;padding:12px}
.k{color:#8a97b8;font-size:11px;text-transform:uppercase;letter-spacing:.06em}
.v{font-size:22px;font-weight:600}
#log{background:#0f1730;border-radius:8px;padding:12px;height:320px;overflow:auto;font:12px/1.5 ui-monospace,monospace;white-space:pre}
</style></head><body>
<h1>overload · live run</h1>
<div class="grid">
  <div class="card"><div class="k">requests</div><div class="v" id="req">0</div></div>
  <div class="card"><div class="k">errors</div><div class="v" id="err">0</div></div>
  <div class="card"><div class="k">active users</div><div class="v" id="users">0</div></div>
  <div class="card"><div class="k">in flight</div><div class="v" id="flows">0</div></div>
</div>
<div id="log"></div>
<script>
const log=document.getElementById('log');
const es=new EventSource('/events');
es.onmessage=e=>{const d=JSON.parse(e.data);
 if(d.type==='stats'){document.getElementById('req').textContent=d.totalRequests;
   document.getElementById('err').textContent=d.errors;
   document.getElementById('users').textContent=d.activeUsers;
   document.getElementById('flows').textContent=d.pendingFlows;}
 else{const line=document.createElement('div');line.textContent=d.text;log.appendChild(line);log.scrollTop=log.scrollHeight;}
};
</script></body></html>`;

/**
 * Live view over server-sent events. Deliberately no framework: the dashboard
 * should not be the heaviest thing in a load test.
 */
function startDashboard(options = {}) {
  const port = options.port || 8090;
  const clients = new Set();
  const server = http.createServer((request, response) => {
    if (request.url === '/events') {
      response.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive', 'access-control-allow-origin': '*'
      });
      clients.add(response);
      request.on('close', () => clients.delete(response));
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(PAGE);
  });
  server.listen(port);
  if (server.unref) server.unref();

  const publish = payload => {
    const data = `data: ${JSON.stringify(payload)}\n\n`;
    for (const client of clients) client.write(data);
  };

  return {
    port,
    url: `http://127.0.0.1:${port}`,
    stats: stats => publish({ type: 'stats', ...stats }),
    log: text => publish({ type: 'log', text }),
    close: () => {
      for (const client of clients) client.end();
      server.close();
    }
  };
}

module.exports = { startDashboard };
