// Stub upstream for the edge fixture, on 127.0.0.1 only. It echoes what the edge forwarded (method, path and query,
// Host, forwarding headers, Origin, cookies; Authorization only as "present"), counts every request and WebSocket
// upgrade (plain HTTP must never reach it), and serves a chunked stream, a slow answer, a large header, a relative
// redirect and an echo WebSocket (pinned ws).
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { ROOT, sleep } from '../lib/common.mjs';
import { portFree } from '../lib/preview.mjs';

const require = createRequire(path.join(ROOT, 'tests', 'upgrade', 'package.json'));

function seen(request, bodyBytes) {
  const header = name => request.headers[name] ?? null;
  return {
    method: request.method, url: request.url, host: header('host'), xForwardedProto: header('x-forwarded-proto'),
    xForwardedFor: header('x-forwarded-for'), forwarded: header('forwarded'), xForwardedHost: header('x-forwarded-host'),
    xForwardedPort: header('x-forwarded-port'), xRealIp: header('x-real-ip'), origin: header('origin'),
    cookie: header('cookie'), authorization: request.headers.authorization ? 'present' : null,
    upgrade: header('upgrade'), connection: header('connection'), bodyBytes,
  };
}

export async function startStub(t, { port }) {
  const { WebSocketServer } = require('ws');
  if (!(await portFree(port))) throw new Error(`stub port ${port} is in use; the fixture port is fixed`);
  const state = { requests: 0, upgrades: 0, last: null };
  const sockets = new Set();
  const server = http.createServer(async (request, response) => {
    state.requests += 1;
    let bodyBytes = 0;
    try {
      for await (const chunk of request) bodyBytes += chunk.length;
    } catch {
      return;
    }
    const echo = seen(request, bodyBytes);
    state.last = echo;
    const url = new URL(request.url, 'http://stub.invalid');
    if (url.pathname === '/stream') {
      response.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
      for (const [index, pause] of [[1, 800], [2, 800], [3, 0]]) {
        response.write(`chunk-${index}\n`);
        if (pause) await sleep(pause);
      }
      response.end();
      return;
    }
    if (url.pathname.startsWith('/assets/')) {
      // Answers under asset names that must never become immutable (a cookie, an HTML fallback, an error), next
      // to plain ones that must.
      const name = url.pathname.slice('/assets/'.length);
      const kind = name.split('-')[0];
      const headers = { 'content-type': kind === 'page' ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8' };
      if (kind === 'cookie') headers['set-cookie'] = 'fixture_session=1; Path=/; HttpOnly';
      response.writeHead(kind === 'boom' ? 500 : 200, headers);
      response.end(kind === 'page' ? `<!doctype html><title>fallback</title>${'<p>x</p>'.repeat(300)}` : `/* ${name} */\n${'x;'.repeat(3000)}`);
      return;
    }
    if (url.pathname === '/slow') await sleep(Math.min(Number(url.searchParams.get('ms')) || 0, 120_000));
    if (url.pathname === '/relative-redirect') {
      response.writeHead(307, { location: '/after?x=1' });
      response.end();
      return;
    }
    const headers = { 'content-type': 'application/json', 'cache-control': 'no-store' };
    if (url.pathname === '/big-header') headers['x-big'] = 'b'.repeat(10_000);
    response.writeHead(200, headers);
    response.end(JSON.stringify(echo));
  });
  server.on('connection', socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });
  server.on('upgrade', (request, socket, head) => {
    state.requests += 1;
    state.upgrades += 1;
    const echo = seen(request, 0);
    if (new URL(request.url, 'http://stub.invalid').pathname !== '/ws') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, ws => {
      ws.send(JSON.stringify({ type: 'hello', seen: echo }));
      ws.on('message', (data, isBinary) => ws.send(data, { binary: isBinary }));
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    for (const client of wss.clients) client.terminate();
    for (const socket of sockets) socket.destroy();
    await Promise.race([new Promise(resolve => server.close(() => resolve())), sleep(5000)]);
  };
  t.defer(stop);
  return { port, origin: `http://127.0.0.1:${port}`, state, stop };
}
