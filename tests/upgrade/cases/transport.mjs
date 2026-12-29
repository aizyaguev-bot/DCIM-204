// Step 0.1 "Close the confirmed HTTP entry point", edge part. The production nginx templates (deploy/edge), rendered by
// scripts/edge-config.py with loopback values, run in front of a stub upstream (echo, stream, WebSocket) and of the
// isolated real app (accounts mode). Every client validates the test CA for lab-manager.test and connects to
// 127.0.0.1 only. Ports 47900-47949.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { launchIsolated } from '../lib/browser.mjs';
import { buildFrontend } from '../lib/build.mjs';
import { ROOT, sleep, waitFor } from '../lib/common.mjs';
import { PREVIEW_PASSWORD, PREVIEW_VERSION, portFree, startPreview } from '../lib/preview.mjs';
import { signOut } from '../lib/site.mjs';
import {
  EDGE_NAME, NULL_DEVICE, curl, echo, edgeConfig, edgeTmp, findCurl, handshake, listeners, makePki, nginxBinary, nginxUnder,
  openWebSocket, renderEdge, request, startEdge, validate, writeArtifact,
} from '../edge/edge.mjs';
import { startStub } from '../edge/stub.mjs';

const LOW = 47900;
const HIGH = 47949;
const APP_PORT = 47900;
const STUB_PORT = 47901;
const STUB_EDGE = { httpsPort: 47910, legacyPort: 47911, httpPort: 47912 };
const APP_EDGE = { httpsPort: 47920, legacyPort: 47921, httpPort: 47922 };
const LONG_IDLE_MS = 65_000;   // longer than nginx's default 60 s proxy_read_timeout
const ENDED = 'Your session ended: it expired or an administrator changed your account.';
const ELSEWHERE = 'You signed out in another tab.';
const TEST_CA = 'Lab Manager test CA (temporary)';

const secure = port => `https://${EDGE_NAME}:${port}`;
const plain = port => `http://${EDGE_NAME}:${port}`;
const sha256 = data => createHash('sha256').update(data).digest('hex');
const settle = promise => promise.then(value => ({ value }), error => ({ error }));

function parseCookie(header) {
  const [pair, ...attributes] = header.split(';').map(part => part.trim());
  const attrs = {};
  for (const attribute of attributes) {
    const [key, ...rest] = attribute.split('=');
    attrs[key.toLowerCase()] = rest.length ? rest.join('=') : true;
  }
  return { name: pair.slice(0, pair.indexOf('=')), value: pair.slice(pair.indexOf('=') + 1), attrs };
}

function sessionCookie(response) {
  const found = (response.headers['set-cookie'] ?? []).map(parseCookie).filter(cookie => cookie.name === 'dcim_session');
  assert.equal(found.length, 1, `exactly one dcim_session cookie (status ${response.status})`);
  return found[0];
}

const describeCookie = cookie => ['dcim_session=<redacted>', ...Object.entries(cookie.attrs).map(([key, value]) => (value === true ? key : `${key}=${value}`))].join('; ');

function withDb(file, fn) {
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout = 10000');
    return fn(db);
  } finally {
    db.close();
  }
}

async function firefox(t, { origin, label, trustCa = null, allowWrites = null }) {
  const policies = path.join(t.tmp, `${label}-policies.json`);
  writeFileSync(policies, JSON.stringify({ policies: trustCa ? { Certificates: { Install: [trustCa] } } : {} }));
  return launchIsolated(t, {
    engine: 'firefox', origin, allowWrites,
    launchOptions: {
      timeout: 120_000,
      // Playwright's Firefox reads enterprise policies from this file: the test CA becomes a trusted root, nothing else changes.
      env: { ...process.env, PLAYWRIGHT_FIREFOX_POLICIES_JSON: policies },
      firefoxUserPrefs: { 'network.dns.localDomains': EDGE_NAME, 'network.proxy.no_proxies_on': `127.0.0.1, localhost, ${EDGE_NAME}` },
    },
  });
}

export default async function (t) {
  const nginx = nginxBinary(t);
  t.measure('nginx', { binary: nginx.binary, pinned: nginx.sha256 ? `OpenResty ${nginx.version} win64 zip SHA-256 ${nginx.sha256}` : 'nginx from PATH' });
  // Runs after every other cleanup: no listener and no nginx of this case may be left behind.
  t.defer(async () => {
    const leftovers = nginxUnder(edgeTmp(t));
    const busy = listeners(LOW, HIGH).rows;
    if (leftovers.length || busy.length) {
      throw new Error(`after cleanup: nginx [${leftovers.join(', ')}], listeners [${busy.map(row => `${row.address}:${row.port} ${row.process}`).join(', ')}]`);
    }
  });
  const pki = makePki(t);
  const ca = pki.caPem;
  const curlTool = findCurl();
  t.measure('curl', `${curlTool.version} (${curlTool.backend})`);

  const stubConf = renderEdge(t, { label: 'edge-stub', ...STUB_EDGE, upstreamPort: STUB_PORT, pki });
  const appConf = renderEdge(t, { label: 'edge-app', ...APP_EDGE, upstreamPort: APP_PORT, pki });
  const productionValues = { serverName: 'ftlab.nvidia.com', listen: ['0.0.0.0', '[::]'], httpsPort: 443, httpPort: 80, upstreamPort: 8001, pki, workerProcesses: 'auto' };
  const production = renderEdge(t, { label: 'production-values', ...productionValues, legacyPort: 8000 });
  const staged = renderEdge(t, { label: 'production-staged', ...productionValues, legacyPort: null });
  const validator = {};

  await t.check('the validator (nginx -t) accepts the template rendered with the production values: ftlab.nvidia.com on 0.0.0.0 and [::], 443, legacy 8000, 80, upstream 127.0.0.1:8001; and the front door staged before the cutover (no legacy listener)', async () => {
    for (const [label, edge] of [['production', production], ['production staged (before the cutover)', staged]]) {
      const result = validate(nginx, edge);
      validator[label] = result.output;
      assert.equal(result.status, 0, `${label}: ${result.output}`);
      assert.match(result.output, /syntax is ok/);
      assert.match(result.output, /test is successful/);
    }
    const main = readFileSync(production.conf, 'utf8');
    const site = readFileSync(path.join(production.confDir, 'lab-manager.conf'), 'utf8');
    assert.match(site, /listen 0\.0\.0\.0:443 ssl;\n {4}listen \[::\]:443 ssl;\n {4}server_name ftlab\.nvidia\.com;/);
    assert.match(site, /listen 0\.0\.0\.0:8000 ssl default_server;\n {4}listen \[::\]:8000 ssl default_server;/);
    assert.match(site, /listen 0\.0\.0\.0:80 default_server;/);
    assert.match(site, /return 308 https:\/\/ftlab\.nvidia\.com\$request_uri;/);
    assert.match(main, /worker_processes auto;/);
    const stagedSite = readFileSync(path.join(staged.confDir, 'lab-manager.conf'), 'utf8');
    assert.doesNotMatch(stagedSite, /:8000/);
    assert.equal(stagedSite.replace(/#if legacy_port[\s\S]*?#endif/, ''), stagedSite, 'no template markers are left');
    assert.deepEqual(staged.manifest.templates, production.manifest.templates);
  });

  await t.check('the fixture configurations are the committed templates rendered with other values; only the canonical server proxies, to 127.0.0.1:<upstream>', async () => {
    const committed = Object.fromEntries(Object.keys(production.manifest.templates)
      .map(name => [name, sha256(readFileSync(path.join(ROOT, 'deploy', 'edge', name)))]));
    for (const edge of [stubConf, appConf, production, staged]) {
      assert.deepEqual(edge.manifest.templates, committed, `${edge.label}: template hashes`);
      const { server_name: name, canonical, upstream_port: upstream } = edge.manifest.values;
      const site = readFileSync(path.join(edge.confDir, 'lab-manager.conf'), 'utf8');
      assert.doesNotMatch(site, /include lab-manager-proxy\.conf;/, 'servers proxy only through lab-manager-locations.conf');
      assert.match(readFileSync(path.join(edge.confDir, 'lab-manager-locations.conf'), 'utf8'), /include lab-manager-proxy\.conf;/);
      const servers = site.split(/^server \{$/m).slice(1);
      const proxying = servers.filter(server => server.includes('include lab-manager-locations.conf;'));
      assert.equal(proxying.length, 1, `${edge.label}: one proxying server`);
      assert.match(proxying[0], new RegExp(`server_name ${name.replaceAll('.', '\\.')};`));
      for (const server of servers.filter(server => !proxying.includes(server))) {
        assert.ok(server.includes(`return 308 https://${canonical}$request_uri;`), `${edge.label}: a redirect-only server`);
      }
      const proxy = readFileSync(path.join(edge.confDir, 'lab-manager-proxy.conf'), 'utf8');
      assert.deepEqual(proxy.match(/^proxy_pass .*$/gm), [`proxy_pass http://127.0.0.1:${upstream};`]);
      const text = file => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
      assert.equal(text(path.join(edge.confDir, 'lab-manager-hsts.conf')), text(path.join(ROOT, 'deploy', 'edge', 'hsts', 'off.conf')), 'HSTS ships off');
      assert.equal(edge.manifest.hsts, 'off');
    }
  });

  await t.check('the renderer refuses unsafe values: an IP literal or single-label name, the upstream on the legacy port, directive characters in a path, a host name as listen address', async () => {
    const out = path.join(edgeTmp(t), 'refused');
    const base = ['render', '--prefix', out, '--listen', '127.0.0.1', '--upstream-port', '47999', '--cert', pki.cert, '--key', pki.key];
    for (const [extra, message] of [
      [['--server-name', '10.1.2.3'], /not an IP literal/],
      [['--server-name', 'ftlab'], /fully qualified DNS name/],
      [['--server-name', EDGE_NAME, '--legacy-port', '47999'], /must differ from --legacy-port/],
      [['--server-name', EDGE_NAME, '--key', `${pki.key};include evil.conf`], /not allowed in the edge configuration/],
      [['--server-name', EDGE_NAME, '--listen', 'example.com'], /--listen must be an IPv4 or IPv6 address/],
    ]) {
      const result = edgeConfig([...base, ...extra]);
      assert.equal(result.status, 2, `${extra.join(' ')}: ${result.output}`);
      assert.match(result.stderr, message);
    }
  });

  const build = buildFrontend(t);
  const ASSET = build.entry;
  assert.ok(ASSET?.startsWith('/assets/'), `the built entry script (${ASSET})`);
  t.measure('ASSET', ASSET);

  const stub = await startStub(t, { port: STUB_PORT });
  const stubEdge = await startEdge(t, nginx, stubConf);
  validator.stub = validate(nginx, stubEdge).output;
  const STUB = secure(STUB_EDGE.httpsPort);

  // Long-lived traffic runs while the other checks do.
  const slow = settle(request(`${STUB}/slow?ms=${LONG_IDLE_MS}`, { ca, timeout: LONG_IDLE_MS + 60_000 }));
  const idle = settle((async () => {
    const { ws } = await openWebSocket(`wss://${EDGE_NAME}:${STUB_EDGE.httpsPort}/ws`, { ca, origin: STUB });
    try {
      await sleep(LONG_IDLE_MS);
      return await echo(ws, 'after a long idle');
    } finally {
      ws.terminate();
    }
  })());

  await t.check('the certificate chain validates against the test CA for lab-manager.test (TLS 1.3 and 1.2, HTTPS and legacy port), and fails without the CA or for another name', async () => {
    const tls13 = await handshake(STUB_EDGE.httpsPort, { ca });
    assert.deepEqual([tls13.authorized, tls13.protocol, tls13.subject, tls13.issuer, tls13.san], [true, 'TLSv1.3', EDGE_NAME, TEST_CA, `DNS:${EDGE_NAME}`]);
    const tls12 = await handshake(STUB_EDGE.httpsPort, { ca, minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2' });
    assert.deepEqual([tls12.authorized, tls12.protocol], [true, 'TLSv1.2']);
    assert.match(tls12.cipher, /^ECDHE-RSA-(AES(128|256)-GCM-SHA(256|384)|CHACHA20-POLY1305)$/);
    const legacy = await handshake(STUB_EDGE.legacyPort, { ca });
    assert.deepEqual([legacy.authorized, legacy.subject], [true, EDGE_NAME]);
    await assert.rejects(handshake(STUB_EDGE.httpsPort, {}),
      error => ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY'].includes(error.code));
    await assert.rejects(handshake(STUB_EDGE.httpsPort, { ca, servername: 'alias.test' }), { code: 'ERR_TLS_CERT_ALTNAME_INVALID' });
    t.measure('tls', { tls13: `${tls13.protocol} ${tls13.cipher}`, tls12: `${tls12.protocol} ${tls12.cipher}`, issuer: tls13.issuer, san: tls13.san });
  });

  await t.check('the canonical origin forwards Host with its port, X-Forwarded-Proto https and the peer as X-Forwarded-For (client values replaced, other forwarding headers dropped); path, query, Origin and cookies arrive untouched', async () => {
    const before = stub.state.requests;
    const response = await request(`${STUB}/echo/a%2Fb?x=1&y=%20z&tab=display`, { ca, headers: {
      origin: STUB, cookie: 'dcim_session=fixture-cookie; other=1', 'x-forwarded-proto': 'http', 'x-forwarded-for': '203.0.113.9',
      forwarded: 'for=203.0.113.9;proto=http', 'x-forwarded-host': 'evil.test', 'x-forwarded-port': '80', 'x-real-ip': '203.0.113.9',
    } });
    assert.equal(response.status, 200, response.text);
    const seen = JSON.parse(response.text);
    assert.deepEqual(seen, {
      method: 'GET', url: '/echo/a%2Fb?x=1&y=%20z&tab=display', host: `${EDGE_NAME}:${STUB_EDGE.httpsPort}`, xForwardedProto: 'https',
      xForwardedFor: '127.0.0.1', forwarded: null, xForwardedHost: null, xForwardedPort: null, xRealIp: null, origin: STUB,
      cookie: 'dcim_session=fixture-cookie; other=1', authorization: null, upgrade: null, connection: 'close', bodyBytes: 0,
    });
    assert.equal(stub.state.requests, before + 1);
    assert.equal(response.headers['strict-transport-security'], undefined, 'HSTS ships off');
  });

  await t.check('plain HTTP (legacy port, port-80 equivalent, the HTTPS port), the legacy port over TLS, IP literals and other names all get 308 to the fixed https://lab-manager.test:47910 with path and query; sign-ins, cookies and Authorization over HTTP never reach the upstream', async () => {
    const target = `${STUB}/?tab=display`;
    const login = JSON.stringify({ username: 'admin', password: 'fixture-not-a-password', remember: true });
    const credentials = { cookie: 'dcim_session=fixture-cookie', authorization: 'Basic Zml4dHVyZTpmaXh0dXJl' };
    const json = { 'content-type': 'application/json', ...credentials };
    const cases = [
      ['legacy port, plain HTTP', `${plain(STUB_EDGE.legacyPort)}/?tab=display`, {}, target],
      ['legacy port over TLS (an HSTS-upgraded bookmark)', `${secure(STUB_EDGE.legacyPort)}/?tab=display`, {}, target],
      ['port-80 equivalent', `${plain(STUB_EDGE.httpPort)}/?tab=display`, {}, target],
      ['plain HTTP to the HTTPS port (497)', `${plain(STUB_EDGE.httpsPort)}/?tab=display`, {}, target],
      ['IP literal on the legacy port', `http://127.0.0.1:${STUB_EDGE.legacyPort}/?tab=display`, {}, target],
      ['IP literal with a foreign Host on the port-80 equivalent', `http://127.0.0.1:${STUB_EDGE.httpPort}/x/y?z=1&tab=display`,
        { headers: { host: 'evil.example' } }, `${STUB}/x/y?z=1&tab=display`],
      ['HTTPS with an IP-literal Host', `${STUB}/?tab=display`, { servername: EDGE_NAME, headers: { host: `127.0.0.1:${STUB_EDGE.httpsPort}` } }, target],
      ['HTTPS with a short-name Host', `${STUB}/?tab=display`, { servername: EDGE_NAME, headers: { host: 'lab-manager' } }, target],
      ['HTTPS without SNI, IP-literal Host', `${STUB}/?tab=display`, { servername: '', headers: { host: '127.0.0.1' } }, target],
      ['sign-in POST, legacy port', `${plain(STUB_EDGE.legacyPort)}/api/auth/login`, { method: 'POST', body: login, headers: json }, `${STUB}/api/auth/login`],
      ['sign-in POST, port-80 equivalent', `${plain(STUB_EDGE.httpPort)}/api/auth/login`, { method: 'POST', body: login, headers: json }, `${STUB}/api/auth/login`],
      ['sign-in POST, plain HTTP to the HTTPS port', `${plain(STUB_EDGE.httpsPort)}/api/auth/login`, { method: 'POST', body: login, headers: json }, `${STUB}/api/auth/login`],
      ['Cookie and Authorization, legacy port', `${plain(STUB_EDGE.legacyPort)}/api/me`, { headers: credentials }, `${STUB}/api/me`],
    ];
    const before = { requests: stub.state.requests, upgrades: stub.state.upgrades };
    const seen = [];
    for (const [label, url, options, location] of cases) {
      const response = await request(url, { ca, ...options });
      assert.equal(response.status, 308, `${label}: ${response.status} ${response.text.slice(0, 200)}`);
      assert.equal(response.headers.location, location, label);
      assert.equal(response.headers['set-cookie'], undefined, label);
      assert.match(response.text, /<title>308 Permanent Redirect<\/title>/, label);
      seen.push(`${label}: 308 -> ${response.headers.location}`);
    }
    assert.deepEqual({ requests: stub.state.requests, upgrades: stub.state.upgrades }, before, 'the upstream saw none of them');
    t.measure('redirects', seen);
  });

  await t.check('a WebSocket through the edge reaches the upstream with Upgrade, Host, X-Forwarded-Proto https and Origin, and echoes text and binary', async () => {
    const before = stub.state.upgrades;
    const { ws, hello } = await openWebSocket(`wss://${EDGE_NAME}:${STUB_EDGE.httpsPort}/ws?session=fixture`, { ca, origin: STUB });
    try {
      const { seen } = hello;
      assert.deepEqual([seen.url, seen.host, seen.xForwardedProto, seen.xForwardedFor, seen.origin, seen.upgrade.toLowerCase()],
        ['/ws?session=fixture', `${EDGE_NAME}:${STUB_EDGE.httpsPort}`, 'https', '127.0.0.1', STUB, 'websocket']);
      assert.match(seen.connection, /upgrade/i);
      assert.equal(await echo(ws, 'console keystrokes'), 'console keystrokes');
      const frame = Buffer.from([0, 1, 2, 250, 255]);
      assert.deepEqual(await echo(ws, frame), frame);
    } finally {
      ws.terminate();
    }
    assert.equal(stub.state.upgrades, before + 1);
  });

  await t.check('a chunked answer streams through the edge as the upstream writes it (no buffering)', async () => {
    const response = await request(`${STUB}/stream`, { ca });
    assert.equal(response.text, 'chunk-1\nchunk-2\nchunk-3\n');
    const first = response.arrivals[0];
    const last = response.arrivals.at(-1);
    assert.ok(response.arrivals.length >= 3, `separate arrivals: ${response.arrivals}`);
    assert.ok(first < 700 && last - first >= 1200, `incremental: arrivals at ${response.arrivals.join(', ')} ms`);
    t.measure('stream_arrivals_ms', response.arrivals);
  });

  await t.check('no new limits: a 20 MiB request body and a 10 KB response header pass; the app\'s relative redirect stays relative', async () => {
    const body = Buffer.alloc(20 * 1024 * 1024, 120);
    const upload = await request(`${STUB}/upload`, { method: 'POST', body, ca, timeout: 120_000, headers: { 'content-type': 'application/octet-stream' } });
    assert.equal(upload.status, 200, upload.text.slice(0, 300));
    assert.equal(JSON.parse(upload.text).bodyBytes, body.length);
    const big = await request(`${STUB}/big-header`, { ca });
    assert.equal(big.status, 200);
    assert.equal(big.headers['x-big']?.length, 10_000);
    const redirect = await request(`${STUB}/relative-redirect`, { ca });
    assert.deepEqual([redirect.status, redirect.headers.location], [307, '/after?x=1']);
  });

  const preview = await startPreview(t, { port: APP_PORT, accounts: true, dist: build.dir });
  const dataDir = await waitFor(() => readFileSync(preview.logFile, 'utf8').match(/^ISOLATED_PREVIEW_DATA=(.+)$/m)?.[1].trim(), 15_000,
    'the preview did not print ISOLATED_PREVIEW_DATA');
  const dbFile = path.join(dataDir, 'preview.db');
  const appEdge = await startEdge(t, nginx, appConf);
  validator.app = validate(nginx, appEdge).output;
  const EDGE = secure(APP_EDGE.httpsPort);
  const CLEAR = plain(APP_EDGE.legacyPort);
  const DIRECT = `http://127.0.0.1:${APP_PORT}`;
  const sessions = {};

  await t.check('through the edge the isolated app answers: /api/version, the app page (no-cache) that loads ASSET, and ASSET itself', async () => {
    const version = await request(`${EDGE}/api/version`, { ca });
    assert.equal(version.status, 200);
    assert.equal(JSON.parse(version.text).version, PREVIEW_VERSION);
    const page = await request(`${EDGE}/?tab=display`, { ca });
    assert.equal(page.status, 200);
    assert.match(page.headers['content-type'], /^text\/html/);
    assert.equal(page.headers['cache-control'], 'no-cache, no-store, must-revalidate');
    assert.ok(page.text.includes(ASSET), 'the page loads the built entry');
    const asset = await request(`${EDGE}${ASSET}`, { ca });
    assert.equal(asset.status, 200);
    assert.match(asset.headers['content-type'], /javascript/);
    assert.ok(asset.body.length > 1000);
  });

  const signIn = (base, remember) => request(`${base}/api/auth/login`, { method: 'POST', ca, body: JSON.stringify({ username: 'admin', password: PREVIEW_PASSWORD, remember }),
    headers: { 'content-type': 'application/json', origin: base } });

  await t.check('sign-in through the edge issues a Secure, HttpOnly, SameSite=Lax cookie with the existing Max-Age (12 h; 365 days when kept): the upstream\'s own cookie plus Secure', async () => {
    const directNormal = sessionCookie(await signIn(DIRECT, false));
    const directKept = sessionCookie(await signIn(DIRECT, true));
    const normal = await signIn(EDGE, false);
    const kept = await signIn(EDGE, true);
    assert.deepEqual([normal.status, kept.status], [200, 200]);
    const normalCookie = sessionCookie(normal);
    const keptCookie = sessionCookie(kept);
    assert.equal(directNormal.attrs.secure, undefined, 'the plain-HTTP upstream itself sets no Secure');
    assert.deepEqual(normalCookie.attrs, { httponly: true, 'max-age': '43200', path: '/', samesite: 'lax', secure: true });
    assert.deepEqual(normalCookie.attrs, { ...directNormal.attrs, secure: true });
    assert.deepEqual(keptCookie.attrs, { ...directKept.attrs, secure: true });
    assert.equal(keptCookie.attrs['max-age'], '31536000');
    sessions.normal = { token: normalCookie.value, csrf: JSON.parse(normal.text).csrf_token, attrs: normalCookie.attrs };
    sessions.kept = { token: keptCookie.value, csrf: JSON.parse(kept.text).csrf_token, attrs: keptCookie.attrs };
    t.measure('cookie_signin', describeCookie(normalCookie));
    t.measure('cookie_kept_signin', describeCookie(keptCookie));
  });

  await t.check('a kept session renews through the edge with the same cookie flags (its renewal time moved back in the temporary database)', async () => {
    const hash = sha256(sessions.kept.token);
    const row = () => withDb(dbFile, db => db.prepare('SELECT renewed_at, expires_at FROM user_sessions WHERE token_hash = ?').get(hash));
    const before = row();
    assert.ok(before, 'the session row exists');
    withDb(dbFile, db => db.prepare('UPDATE user_sessions SET renewed_at = renewed_at - 7200 WHERE token_hash = ?').run(hash));
    const response = await request(`${EDGE}/api/auth/status`, { ca, headers: { cookie: `dcim_session=${sessions.kept.token}` } });
    assert.equal(response.status, 200);
    assert.equal(JSON.parse(response.text).user?.username, 'admin');
    const renewed = sessionCookie(response);
    assert.equal(renewed.value, sessions.kept.token, 'the same session');
    assert.deepEqual(renewed.attrs, sessions.kept.attrs, 'the same flags and Max-Age');
    const after = row();
    assert.ok(after.renewed_at >= before.renewed_at && after.expires_at > before.expires_at, `renewed in the database: ${JSON.stringify({ before, after })}`);
    const again = await request(`${EDGE}/api/auth/status`, { ca, headers: { cookie: `dcim_session=${sessions.kept.token}` } });
    assert.equal(again.headers['set-cookie'], undefined, 'renewed at most once an hour');
    t.measure('cookie_renewed', describeCookie(renewed));
  });

  await t.check('a same-origin write with the CSRF header succeeds through the edge (Host and X-Forwarded-Proto preserved); another origin, http, a port-less Origin, a missing header, or the same request sent straight to the upstream are rejected', async () => {
    const preferences = JSON.stringify({ start_page: 'dashboard', refresh_seconds: 15, confirm_power: true, compact_racks: false });
    const put = (origin, csrf, base = EDGE) => request(`${base}/api/me/preferences`, { method: 'PUT', ca, body: preferences, headers: {
      'content-type': 'application/json', cookie: `dcim_session=${sessions.normal.token}`, origin, ...(csrf ? { 'x-dcim-csrf': csrf } : {}),
    } });
    const ok = await put(EDGE, sessions.normal.csrf);
    assert.equal(ok.status, 200, ok.text);
    for (const [label, origin, csrf, base, detail] of [
      ['another origin', 'https://evil.test', sessions.normal.csrf, EDGE, 'Cross-origin action rejected'],
      ['the http scheme', plain(APP_EDGE.httpsPort), sessions.normal.csrf, EDGE, 'Cross-origin action rejected'],
      ['an Origin without the port', `https://${EDGE_NAME}`, sessions.normal.csrf, EDGE, 'Cross-origin action rejected'],
      ['no CSRF header', EDGE, null, EDGE, 'Refresh the page and retry (invalid CSRF token)'],
      ['straight to the upstream (http, Host 127.0.0.1)', EDGE, sessions.normal.csrf, DIRECT, 'Cross-origin action rejected'],
    ]) {
      const response = await put(origin, csrf, base);
      assert.equal(response.status, 403, `${label}: ${response.text}`);
      assert.equal(JSON.parse(response.text).detail, detail, label);
    }
  });

  await t.check('an expired session gets the existing 401 through the edge, identical to the upstream\'s answer', async () => {
    withDb(dbFile, db => db.prepare('UPDATE user_sessions SET expires_at = ? WHERE token_hash = ?').run(Date.now() / 1000 - 5, sha256(sessions.normal.token)));
    const cookie = `dcim_session=${sessions.normal.token}`;
    const viaEdge = await request(`${EDGE}/api/me`, { ca, headers: { cookie } });
    const direct = await request(`${DIRECT}/api/me`, { headers: { cookie } });
    assert.equal(viaEdge.status, 401);
    assert.deepEqual(JSON.parse(viaEdge.text), { detail: 'Sign in to continue' });
    assert.equal(viaEdge.headers['cache-control'], 'no-store');
    assert.deepEqual([direct.status, direct.text], [viaEdge.status, viaEdge.text]);
  });

  await t.check('sign-out through the edge clears the cookie and ends the session', async () => {
    const response = await request(`${EDGE}/api/auth/logout`, { method: 'POST', ca, headers: {
      origin: EDGE, cookie: `dcim_session=${sessions.kept.token}`, 'x-dcim-csrf': sessions.kept.csrf } });
    assert.equal(response.status, 200, response.text);
    assert.equal(sessionCookie(response).attrs['max-age'], '0');
    const after = await request(`${EDGE}/api/me`, { ca, headers: { cookie: `dcim_session=${sessions.kept.token}` } });
    assert.equal(after.status, 401);
  });

  await t.check('over plain HTTP the app edge never serves the app page, and a correct sign-in is redirected without creating a session (the edge log shows upstream=- for each)', async () => {
    const count = () => withDb(dbFile, db => db.prepare('SELECT COUNT(*) AS n FROM user_sessions').get().n);
    const before = count();
    for (const base of [CLEAR, plain(APP_EDGE.httpPort), `http://127.0.0.1:${APP_EDGE.legacyPort}`]) {
      const page = await request(`${base}/?tab=display`);
      assert.deepEqual([page.status, page.headers.location], [308, `${EDGE}/?tab=display`], base);
      assert.ok(!page.text.includes(ASSET) && !page.text.includes('id="root"'), `${base}: no app page over HTTP`);
      const login = await request(`${base}/api/auth/login`, { method: 'POST', body: JSON.stringify({ username: 'admin', password: PREVIEW_PASSWORD, remember: true }),
        headers: { 'content-type': 'application/json', origin: base } });
      assert.deepEqual([login.status, login.headers.location, login.headers['set-cookie']], [308, `${EDGE}/api/auth/login`, undefined], base);
    }
    assert.equal(count(), before, 'no session was created');
    const lines = readFileSync(appEdge.accessLog, 'utf8').split(/\r?\n/).filter(line => new RegExp(` (${APP_EDGE.legacyPort}|${APP_EDGE.httpPort}) "`).test(line));
    assert.ok(lines.length >= 6 && lines.every(line => line.includes(' 308 ') && line.endsWith('upstream=-/-')), lines.join('\n'));
  });

  await t.check('command equivalents with EDGE, CLEAR, CA and ASSET (curl): CLEAR/?tab=display is 308 to EDGE/?tab=display, EDGE/ and EDGE+ASSET are 200 with the CA and fail without it', async () => {
    const vars = { EDGE, CLEAR, CA: pki.ca, ASSET };
    const runs = [
      ['curl -sS -D - -o /dev/null "$CLEAR/?tab=display"', ['-sS', '-D', '-', '-o', NULL_DEVICE, `${CLEAR}/?tab=display`], [APP_EDGE.legacyPort],
        r => { assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /^HTTP\/1\.1 308 Permanent Redirect\r?$/m); assert.match(r.stdout, new RegExp(`^Location: ${EDGE.replaceAll('.', '\\.')}/\\?tab=display\\r?$`, 'm')); }],
      ['curl --cacert "$CA" -sS -D - -o /dev/null "$EDGE/"', ['--cacert', pki.ca, '-sS', '-D', '-', '-o', NULL_DEVICE, `${EDGE}/`], [APP_EDGE.httpsPort],
        r => { assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /^HTTP\/1\.1 200 OK\r?$/m); assert.match(r.stdout, /^cache-control: no-cache, no-store, must-revalidate\r?$/mi); }],
      ['curl --cacert "$CA" -sS -D - -o /dev/null "$EDGE$ASSET"', ['--cacert', pki.ca, '-sS', '-D', '-', '-o', NULL_DEVICE, `${EDGE}${ASSET}`], [APP_EDGE.httpsPort],
        r => { assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /^HTTP\/1\.1 200 OK\r?$/m); assert.match(r.stdout, /^content-type: [a-z/]*javascript/mi); }],
      ['curl --cacert "$CA" -sS -D - -o /dev/null "https://lab-manager.test:47921/?tab=display"   (legacy port over TLS)', ['--cacert', pki.ca, '-sS', '-D', '-', '-o', NULL_DEVICE, `${secure(APP_EDGE.legacyPort)}/?tab=display`], [APP_EDGE.legacyPort],
        r => { assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /^HTTP\/1\.1 308 /m); assert.match(r.stdout, new RegExp(`^Location: ${EDGE.replaceAll('.', '\\.')}/\\?tab=display\\r?$`, 'm')); }],
      ['curl -sS -D - -o /dev/null "http://lab-manager.test:47922/?tab=display"   (port-80 equivalent)', ['-sS', '-D', '-', '-o', NULL_DEVICE, `${plain(APP_EDGE.httpPort)}/?tab=display`], [APP_EDGE.httpPort],
        r => { assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /^HTTP\/1\.1 308 /m); assert.match(r.stdout, new RegExp(`^Location: ${EDGE.replaceAll('.', '\\.')}/\\?tab=display\\r?$`, 'm')); }],
      ['curl -sS -D - -o /dev/null "http://127.0.0.1:47921/?tab=display"   (IP literal)', ['-sS', '-D', '-', '-o', NULL_DEVICE, `http://127.0.0.1:${APP_EDGE.legacyPort}/?tab=display`], [],
        r => { assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, new RegExp(`^Location: ${EDGE.replaceAll('.', '\\.')}/\\?tab=display\\r?$`, 'm')); }],
      ['curl -sS -D - -o /dev/null "$EDGE/"   (no CA: must fail validation)', ['-sS', '-D', '-', '-o', NULL_DEVICE, `${EDGE}/`], [APP_EDGE.httpsPort],
        r => { assert.equal(r.status, 60, `${r.status} ${r.stderr}`); assert.doesNotMatch(r.stderr, /revocation/i); }],
      ['curl --cacert "$CA" -sS -D - -o /dev/null "https://127.0.0.1:47920/"   (IP literal: name mismatch must fail validation)', ['--cacert', pki.ca, '-sS', '-D', '-', '-o', NULL_DEVICE, `https://127.0.0.1:${APP_EDGE.httpsPort}/`], [],
        r => { assert.equal(r.status, 60, `${r.status} ${r.stderr}`); assert.doesNotMatch(r.stderr, /revocation/i); }],
    ];
    // Schannel cannot ask the private test CA about revocation (no CRL or OCSP address). If that is the only failure,
    // --ssl-revoke-best-effort is used for every TLS run: it still validates the chain and the name, as the two
    // must-fail runs above show with the same flag. Never --insecure.
    const probe = curl(curlTool, ['--cacert', pki.ca, '-sS', '-o', NULL_DEVICE, `${EDGE}/api/version`], { resolve: [APP_EDGE.httpsPort] });
    const revoke = probe.status !== 0 && /revocation/i.test(probe.stderr) && curlTool.backend === 'Schannel' ? ['--ssl-revoke-best-effort'] : [];
    if (revoke.length) t.note(`curl (Schannel): "${probe.stderr.trim()}" for the private test CA; TLS runs use --ssl-revoke-best-effort, which keeps chain and name validation (the no-CA and IP-literal runs still fail with exit 60)`);
    else assert.equal(probe.status, 0, probe.stderr);
    const transcript = [`curl: ${curlTool.version} (${curlTool.backend})${revoke.length ? `; TLS runs add ${revoke[0]}` : ''}`,
      ...Object.entries(vars).map(([key, value]) => `${key}=${value}`), ''];
    const summary = {};
    for (const [shown, args, resolve, expect] of runs) {
      const tlsRun = args.some(arg => arg.startsWith('https://'));
      const result = curl(curlTool, [...(tlsRun ? revoke : []), ...args], { resolve });
      transcript.push(`$ ${shown}`, `# argv: ${result.argv.join(' ')}`, `# exit ${result.status}`, result.stdout.trim(), result.stderr.trim(), '');
      expect(result);
      summary[shown.split('   ')[0]] = `exit ${result.status}; ${result.stdout.split(/\r?\n/).filter(line => /^(HTTP\/|location:|content-type:)/i.test(line)).join(' | ') || result.stderr.trim().split('\n')[0]}`;
    }
    writeArtifact(t, 'curl.txt', transcript.join('\n'));
    t.measure('curl_commands', summary);
  });

  await t.check('listener inspection: the upstreams listen on 127.0.0.1 only and nginx owns the edge ports (nothing on a wildcard address)', async () => {
    const { tool, rows } = listeners(LOW, HIGH);
    writeArtifact(t, 'listeners.txt', [tool, ...rows.map(row => `${row.address}:${row.port} pid ${row.pid} ${row.process}`)].join('\n') + '\n');
    const at = port => rows.filter(row => row.port === port);
    assert.deepEqual(at(APP_PORT).map(row => row.address), ['127.0.0.1'], 'the app upstream');
    assert.match(at(APP_PORT)[0].process, /python/i);
    assert.deepEqual(at(STUB_PORT).map(row => [row.address, row.pid]), [['127.0.0.1', process.pid]], 'the stub upstream');
    for (const port of [...Object.values(STUB_EDGE), ...Object.values(APP_EDGE)]) {
      assert.ok(at(port).length >= 1 && at(port).every(row => row.address === '127.0.0.1' && /nginx/i.test(row.process)), `edge port ${port}: ${JSON.stringify(at(port))}`);
    }
    assert.ok(!rows.some(row => ['0.0.0.0', '::'].includes(row.address)), 'no wildcard listener');
    t.measure('listeners', `${tool}: ${rows.map(row => `${row.address}:${row.port} ${row.process}`).join(', ')}`);
  });

  await t.check('Firefox without the test CA refuses the edge (SEC_ERROR_UNKNOWN_ISSUER): the browser checks below trust only the CA installed by policy', async () => {
    const untrusted = await firefox(t, { origin: EDGE, label: 'firefox-untrusted' });
    try {
      const page = await untrusted.newPage();
      await assert.rejects(page.goto(`${EDGE}/`, { timeout: 30_000 }), /SEC_ERROR_UNKNOWN_ISSUER/);
    } finally {
      await untrusted.browser.close();
    }
  });

  // Started by the first check that needs it: without Firefox its own checks fail and the others still run.
  let started = null;
  const inFirefox = async () => (started ??= await firefox(t, { origin: EDGE, label: 'firefox-trusted', trustCa: pki.ca, allowWrites: [/^POST \/api\/auth\/(login|logout)$/] }));
  const overlay = page => page.getByRole('dialog', { name: 'Sign in to Lab Manager again', exact: true });
  const admin = page => page.getByRole('button', { name: 'Account: Lab Admin, Admin', exact: true });
  const cookieOf = async () => (await (await inFirefox()).context.cookies(EDGE)).find(cookie => cookie.name === 'dcim_session');
  const fillSignIn = async (page, username, remember) => {
    const username_ = page.getByLabel('Username', { exact: true });
    if ((await username_.inputValue()) !== username) await username_.fill(username);
    await page.getByLabel('Password', { exact: true }).fill(PREVIEW_PASSWORD);
    await page.getByLabel('Keep me signed in').setChecked(remember);
    const answered = page.waitForResponse(response => new URL(response.url()).pathname === '/api/auth/login', { timeout: 30_000 });
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    assert.equal((await answered).status(), 200);
  };
  let first = null;

  await t.check('Firefox over the TLS edge (test CA by enterprise policy, full validation): normal sign-in works and sets the Secure, HttpOnly, Lax 12-hour cookie', async () => {
    first = await (await inFirefox()).newPage();
    first.setDefaultTimeout(30_000);
    const response = await first.goto(`${EDGE}/`);
    assert.equal((await response.securityDetails())?.issuer, TEST_CA);
    await fillSignIn(first, 'admin', false);
    await admin(first).waitFor();
    const cookie = await cookieOf();
    assert.ok(cookie, 'session cookie stored');
    assert.deepEqual([cookie.secure, cookie.httpOnly, cookie.sameSite], [true, true, 'Lax']);
    assert.ok(Math.abs(cookie.expires - (Date.now() / 1000 + 43_200)) < 600, `expires in 12 h (${cookie.expires})`);
  });

  await t.check('Firefox over the TLS edge: a session that expires underneath the page shows the existing "Your session ended" sign-in; signing in again restores the page', async () => {
    const token = (await cookieOf()).value;
    withDb(dbFile, db => db.prepare('UPDATE user_sessions SET expires_at = ? WHERE token_hash = ?').run(Date.now() / 1000 - 5, sha256(token)));
    const expiredAt = Date.now();
    await overlay(first).getByRole('alert').filter({ hasText: ENDED }).waitFor({ timeout: 60_000 });
    t.measure('browser_expiry_noticed_s', Math.round((Date.now() - expiredAt) / 100) / 10);
    assert.equal(await first.getByLabel('Username', { exact: true }).inputValue(), 'admin', 'the ended user is suggested');
    await fillSignIn(first, 'admin', false);
    await overlay(first).waitFor({ state: 'detached' });
    await admin(first).waitFor();
  });

  await t.check('Firefox over the TLS edge: signing out in a second tab covers the first tab within 2 s ("You signed out in another tab.") and removes the cookie', async () => {
    const second = await (await inFirefox()).newPage();
    second.setDefaultTimeout(30_000);
    await second.goto(`${EDGE}/`);
    await admin(second).waitFor();
    const [out] = await Promise.all([second.waitForResponse(response => new URL(response.url()).pathname === '/api/auth/logout', { timeout: 30_000 }), signOut(second)]);
    assert.equal(out.status(), 200);
    const signedOutAt = Date.now();
    await overlay(first).getByRole('alert').filter({ hasText: ELSEWHERE }).waitFor({ timeout: 15_000 });
    const took = (Date.now() - signedOutAt) / 1000;
    t.measure('browser_cross_tab_s', took);
    assert.ok(took <= 2, `the other tab is covered within 2 s (took ${took.toFixed(1)} s)`);
    await second.getByRole('button', { name: 'Sign in', exact: true }).waitFor();
    assert.equal(await cookieOf(), undefined, 'the cookie is gone');
    await second.close();
    await first.close();
  });

  await t.check('Firefox over the TLS edge: the lab display (?tab=display) shows the TV sign-in with "Keep me signed in" unticked (an opt-in, step 1.1); ticked, it keeps the Viewer for a year and loads', async () => {
    const tv = await (await inFirefox()).newPage();
    tv.setDefaultTimeout(30_000);
    await tv.setViewportSize({ width: 1920, height: 1080 });
    await tv.goto(`${EDGE}/?tab=display`);
    const title = tv.locator('.auth-tv #sign-in-title');
    await title.waitFor();
    assert.equal(await title.innerText(), "Lab display signed out — sign in with the lab's Viewer account");
    const remember = tv.locator('.auth-tv input[name="remember"]');
    assert.equal(await remember.isChecked(), false, 'the box starts unticked on the TV too');
    assert.equal(await tv.locator('#remember-help').innerText(), 'Tick this box to keep the wall display signed in.');
    await remember.check();
    assert.equal(await tv.locator('#remember-help').innerText(), 'This TV’s session renews while the display is in use. You or an administrator can end it.');
    await fillSignIn(tv, 'viewer', true);
    await tv.locator('.lab-display[data-loaded="true"]').waitFor({ timeout: 45_000 });
    assert.equal(new URL(tv.url()).searchParams.get('tab'), 'display');
    const cookie = await cookieOf();
    assert.deepEqual([cookie?.secure, cookie?.httpOnly, cookie?.sameSite], [true, true, 'Lax']);
    assert.ok(Math.abs(cookie.expires - (Date.now() / 1000 + 365 * 86_400)) < 86_400, `kept for a year (${cookie.expires})`);
    await tv.close();
  });
  await started?.browser.close();

  await t.check(`no 60 s cut: a request answered after ${LONG_IDLE_MS / 1000} s and a WebSocket idle for ${LONG_IDLE_MS / 1000} s pass through the edge`, async () => {
    const answer = await slow;
    if (answer.error) throw answer.error;
    assert.equal(answer.value.status, 200);
    assert.ok(answer.value.ms >= LONG_IDLE_MS, `answered after ${answer.value.ms} ms`);
    const quiet = await idle;
    if (quiet.error) throw quiet.error;
    assert.equal(quiet.value, 'after a long idle');
    t.measure('long_request_ms', answer.value.ms);
  });

  await t.check('the edge log has no query strings or credentials, and every redirect is logged as never proxied (upstream=-)', async () => {
    const lines = readFileSync(stubEdge.accessLog, 'utf8').trim().split(/\r?\n/);
    assert.ok(lines.length >= 15, `${lines.length} lines`);
    assert.ok(lines.every(line => !line.includes('?')), 'no query strings');
    assert.ok(lines.every(line => !/dcim_session|fixture-cookie|Basic |password/i.test(line)), 'no credentials');
    const redirects = lines.filter(line => / 308 \d+ /.test(line));
    assert.ok(redirects.length >= 13 && redirects.every(line => line.endsWith('upstream=-/-')), redirects.join('\n'));
    assert.ok(lines.some(line => line.endsWith(`upstream=127.0.0.1:${STUB_PORT}/200`)), 'proxied requests name the upstream');
  });

  await t.check('HSTS stages switch by include and validated reload: off (shipped) -> max-age=300 -> max-age=31536000 -> max-age=0 -> off, only on canonical HTTPS answers, never includeSubDomains or preload; an open WebSocket survives the reloads', async () => {
    const { ws } = await openWebSocket(`wss://${EDGE_NAME}:${STUB_EDGE.httpsPort}/ws`, { ca, origin: STUB });
    const observed = [];
    try {
      const shipped = await request(`${STUB}/hsts`, { ca });
      assert.equal(shipped.headers['strict-transport-security'], undefined);
      for (const [stage, expected] of [['stage1', 'max-age=300'], ['stage2', 'max-age=31536000'], ['clear', 'max-age=0'], ['off', undefined]]) {
        const switched = edgeConfig(['hsts', '--conf-dir', stubEdge.confDir, stage]);
        assert.equal(switched.status, 0, switched.output);
        const valid = validate(nginx, stubEdge);
        assert.equal(valid.status, 0, valid.output);
        const reloaded = stubEdge.reload();
        assert.equal(reloaded.status, 0, reloaded.output);
        await waitFor(async () => (await request(`${STUB}/hsts`, { ca })).headers['strict-transport-security'] === expected, 20_000, `HSTS ${stage} not served`);
        for (const url of [`${secure(STUB_EDGE.legacyPort)}/`, `${plain(STUB_EDGE.legacyPort)}/`, `${plain(STUB_EDGE.httpPort)}/`, `${plain(STUB_EDGE.httpsPort)}/`]) {
          const redirect = await request(url, { ca });
          assert.deepEqual([redirect.status, redirect.headers['strict-transport-security']], [308, undefined], `${stage}: ${url}`);
        }
        const other = await request(`${STUB}/`, { ca, servername: EDGE_NAME, headers: { host: '127.0.0.1' } });
        assert.deepEqual([other.status, other.headers['strict-transport-security']], [308, undefined], `${stage}: another name`);
        observed.push(`${stage}: ${expected ?? '(no header)'}`);
      }
      assert.equal(await echo(ws, 'after four reloads'), 'after four reloads');
    } finally {
      ws.terminate();
    }
    t.measure('hsts', observed);
  });

  await t.check('with the upstream stopped the edge never synthesizes success: /api/health, /api/version, / and ASSET answer 502 (the legacy port still redirects)', async () => {
    await preview.stop();
    await waitFor(() => portFree(APP_PORT), 15_000, 'the app upstream still listens');
    const answers = {};
    for (const route of ['/api/health', '/api/version', '/', '/?tab=display', ASSET]) {
      const response = await request(`${EDGE}${route}`, { ca });
      answers[route] = response.status;
      assert.equal(response.status, 502, `${route}: ${response.status}`);
      assert.match(response.text, /502 Bad Gateway/);
      assert.doesNotMatch(response.text, /LOCAL PREVIEW|"status"/);
    }
    const legacy = await request(`${CLEAR}/api/health`);
    assert.deepEqual([legacy.status, legacy.headers.location], [308, `${EDGE}/api/health`]);
    t.measure('upstream_down', answers);
  });

  writeArtifact(t, 'validator.txt', Object.entries(validator).map(([label, output]) => `## ${label}\n${output}\n`).join('\n'));
  t.measure('validator', Object.fromEntries(Object.entries(validator).map(([label, output]) => [label, output.split(/\r?\n/).filter(Boolean).map(line => line.replace(/^nginx: /, '').replace(/ [A-Z]:\/\S+| \/\S+/g, ' <conf>'))])));
  t.note(`listener inspection: ${process.platform === 'win32' ? 'Get-NetTCPConnection -State Listen (Windows equivalent of ss -ltnp)' : 'ss -ltnp'}; validator: nginx -t -p <prefix> -c <conf>`);
  t.note(`timeouts: the edge allows a day of inactivity; this run proves that nginx's 60 s default is gone (${LONG_IDLE_MS / 1000} s request and idle WebSocket), not a full 3600 s SSH session`);
}
