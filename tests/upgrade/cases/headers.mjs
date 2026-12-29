// Step 0.3 "Protect the shell while preserving embedded views": no Server header anywhere; nosniff, Referrer-Policy,
// X-Frame-Options DENY and CSP frame-ancestors 'none' on the shell; the shell CSP enforced (report-only = rollback stage);
// the same-origin child documents (KVM web client, 3D twin) embeddable by the shell only. Under the enforced policy every
// page, band and window works and nothing of it is blocked: the label sheet, a terminal, a file, a console, the display.
// Production templates with loopback values in front of the isolated app (twin on) and a stub upstream; Firefox over TLS
// with the test CA by enterprise policy, Microsoft Edge through the test-only plain-HTTP measurement listener. Ports
// 47900-47949.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { launchIsolated } from '../lib/browser.mjs';
import { buildFrontend } from '../lib/build.mjs';
import { ROOT, sleep, waitFor } from '../lib/common.mjs';
import { PREVIEW_PASSWORD, startPreview } from '../lib/preview.mjs';
import { goTo, PAGES, shown, signIn, signOut, VIEWS } from '../lib/site.mjs';
import {
  EDGE_NAME, NULL_DEVICE, curl, deferFinalSweep, edgeConfig, findCurl, loopbackLookup, makePki, nginxBinary,
  renderEdge, request, startEdge, validate, withMeasurementListener, writeArtifact,
} from '../edge/edge.mjs';
import { startStub } from '../edge/stub.mjs';

const APP_PORT = 47900;
const STUB_PORT = 47901;
const STUB_EDGE = { httpsPort: 47910, legacyPort: 47911, httpPort: 47912 };
const APP_EDGE = { httpsPort: 47920, legacyPort: 47921, httpPort: 47922 };
const MEASURE_PORT = 47939;
const FRAMER = `http://127.0.0.1:${STUB_PORT}`;   // another loopback origin
const secure = port => `https://${EDGE_NAME}:${port}`;
const plain = port => `http://${EDGE_NAME}:${port}`;
const SHELL_WRITES = [/^POST \/api\/auth\/(login|logout)$/, /^POST \/api\/kvms\/kvm1\/ports\/1\/mark-(in-use|free)$/];

function cspFrom(edge) {
  const site = readFileSync(path.join(edge.confDir, 'lab-manager.conf'), 'utf8');
  return site.match(/map \$host \$lab_manager_csp \{\n {4}default "([^"]+)";/)[1];
}

/** Collects securitypolicyviolation events from every frame of the browser's context (report-only ones included). */
async function watchCsp(browser) {
  const violations = [];
  await browser.context.exposeBinding('__cspViolation', ({ frame }, violation) => violations.push({ ...violation, frame: frame?.url() }));
  await browser.context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', event => {
      window.__cspViolation?.({ directive: event.effectiveDirective || event.violatedDirective, blocked: event.blockedURI,
        disposition: event.disposition, sample: event.sample, source: event.sourceFile, line: event.lineNumber, document: event.documentURI });
    }, true);
  });
  return violations;
}

// The framing checks provoke these on purpose; nothing else may log a CSP or framing error.
const FRAMING_BLOCKED = [/Content-Security-Policy: .*\(frame-ancestors\).*frame-ancestors '(none|self)'/,
  /^Framing '[^']+' violates the following Content Security Policy directive: "frame-ancestors '(none|self)'"\. The request has been blocked\.\s*$/];

async function firefox(t, { origin, allowOrigins = [], trustCa, allowWrites = null, label }) {
  const policies = path.join(t.tmp, `${label}-policies.json`);
  writeFileSync(policies, JSON.stringify({ policies: { Certificates: { Install: [trustCa] } } }));
  return launchIsolated(t, {
    engine: 'firefox', origin, allowOrigins, allowWrites, expectConsole: FRAMING_BLOCKED,
    launchOptions: {
      timeout: 120_000,
      env: { ...process.env, PLAYWRIGHT_FIREFOX_POLICIES_JSON: policies },
      firefoxUserPrefs: { 'network.dns.localDomains': EDGE_NAME, 'network.proxy.no_proxies_on': `127.0.0.1, localhost, ${EDGE_NAME}` },
    },
  });
}

/** Whether a child frame of `page` (by iframe name) shows `marker`: a frame blocked by frame-ancestors never does. */
async function frameShows(page, name, marker) {
  const frame = page.frames().find(candidate => candidate.name() === name);
  if (!frame) return false;
  try {
    return (await frame.content()).includes(marker);
  } catch {
    return false;
  }
}

/** A raw request line, for answers a normal client never provokes (nginx's own 400). */
function rawHttp(port, text) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    let data = '';
    socket.setTimeout(10_000, () => socket.destroy(new Error('raw request timed out')));
    socket.on('data', chunk => { data += chunk; });
    socket.on('end', () => resolve(data));
    socket.on('error', reject);
    socket.write(text);
  });
}

export default async function (t) {
  deferFinalSweep(t);
  const nginx = nginxBinary(t);
  const pki = makePki(t);
  const ca = pki.caPem;
  const curlTool = findCurl();
  const build = buildFrontend(t);
  const stubConf = renderEdge(t, { label: 'edge-stub', ...STUB_EDGE, upstreamPort: STUB_PORT, pki });
  const appConf = withMeasurementListener(renderEdge(t, { label: 'edge-app', ...APP_EDGE, upstreamPort: APP_PORT, pki }), MEASURE_PORT);
  const production = renderEdge(t, { label: 'production-values', serverName: 'ftlab.nvidia.com', listen: ['0.0.0.0', '[::]'], httpsPort: 443,
    legacyPort: 8000, httpPort: 80, upstreamPort: 8001, pki, workerProcesses: 'auto', assetsRoot: '/srv/lab-manager-edge/retained' });
  const rollback = renderEdge(t, { label: 'production-rollback', serverName: 'ftlab.nvidia.com', listen: ['0.0.0.0', '[::]'], httpsPort: 443,
    legacyPort: 8000, httpPort: 80, upstreamPort: 8001, pki, workerProcesses: 'auto', extra: ['--csp', 'report-only'] });
  const POLICY = cspFrom(production);
  const ENFORCED = `frame-ancestors 'none', ${POLICY}`;   // the two Content-Security-Policy headers, as Node joins them
  t.measure('csp', POLICY);
  const validator = {};

  await t.check('the validator accepts the production renders: by default the shell policy is enforced (no report-only header); the rollback stage (--csp report-only) is report-only and keeps frame-ancestors \'none\' and X-Frame-Options DENY; Server removal by headers-more', async () => {
    for (const [label, edge] of [['production (default: CSP enforced)', production], ['production, rollback stage (CSP report-only)', rollback]]) {
      const result = validate(nginx, edge);
      validator[label] = result.output;
      assert.equal(result.status, 0, `${label}: ${result.output}`);
    }
    const file = (edge, name) => readFileSync(path.join(edge.confDir, name), 'utf8');
    assert.equal(production.manifest.csp, 'enforce');
    assert.match(file(production, 'lab-manager-csp.conf'), /^add_header Content-Security-Policy \$lab_manager_csp always;$/m);
    assert.doesNotMatch(file(production, 'lab-manager-csp.conf'), /Report-Only/);
    assert.equal(rollback.manifest.csp, 'report-only');
    assert.match(file(rollback, 'lab-manager-csp.conf'), /^add_header Content-Security-Policy-Report-Only \$lab_manager_csp always;$/m);
    for (const edge of [production, rollback]) {
      assert.match(file(edge, 'lab-manager-shell-headers.conf'), /^add_header Content-Security-Policy "frame-ancestors 'none'" always;$/m);
      assert.match(file(edge, 'lab-manager-shell-headers.conf'), /^add_header X-Frame-Options "DENY" always;$/m);
      assert.match(file(edge, 'lab-manager.conf'), /^more_clear_headers Server;$/m);
      assert.match(file(edge, 'lab-manager.conf'), /^ssl_protocols TLSv1\.2 TLSv1\.3;$/m);
    }
    assert.doesNotMatch(POLICY, /unsafe-eval|\*|https?:/, 'no unsafe-eval, wildcard or scheme-wide source');
  });

  const stub = await startStub(t, { port: STUB_PORT });
  const stubEdge = await startEdge(t, nginx, stubConf);
  await startPreview(t, { port: APP_PORT, accounts: true, dist: build.dir, env: { TWIN_ENABLED: '1', DCIM_FIXTURE_ONE_PLACE: '1' } });
  const appEdge = await startEdge(t, nginx, appConf);
  validator.stub = validate(nginx, stubEdge).output;
  validator.app = validate(nginx, appEdge).output;
  const EDGE = secure(APP_EDGE.httpsPort);
  const STUB = secure(STUB_EDGE.httpsPort);
  const MEASURE = appEdge.measurement;
  const login = await request(`${EDGE}/api/auth/login`, { method: 'POST', ca, body: JSON.stringify({ username: 'admin', password: PREVIEW_PASSWORD }),
    headers: { 'content-type': 'application/json', origin: EDGE } });
  const cookie = login.headers['set-cookie'][0].split(';')[0];

  await t.check('the shell (page and API) has nosniff, Referrer-Policy, X-Frame-Options DENY, frame-ancestors \'none\' and the enforced policy (no report-only header); no Server', async () => {
    for (const route of ['/', '/?tab=display', '/api/version', '/api/me']) {
      const response = await request(`${EDGE}${route}`, { ca, headers: { cookie } });
      const h = response.headers;
      assert.equal(response.status, 200, route);
      assert.deepEqual([h['x-content-type-options'], h['referrer-policy'], h['x-frame-options'], h['content-security-policy'], h['content-security-policy-report-only'], h.server],
        ['nosniff', 'strict-origin-when-cross-origin', 'DENY', ENFORCED, undefined, undefined], route);
    }
  });

  await t.check('the embedded documents (KVM autologin and proxied client, 3D twin) are framable by this origin only, without the shell policy; the KVM client gets no nosniff', async () => {
    const expect = (response, label, nosniff) => {
      const h = response.headers;
      assert.deepEqual([h['x-frame-options'], h['content-security-policy'], h['content-security-policy-report-only'], h['referrer-policy'], h['x-content-type-options'], h.server],
        ['SAMEORIGIN', "frame-ancestors 'self'", undefined, 'strict-origin-when-cross-origin', nosniff ? 'nosniff' : undefined, undefined], label);
    };
    const kvm = await request(`${EDGE}/api/kvms/kvm1/autologin?port=1`, { ca, headers: { cookie } });
    assert.equal(kvm.status, 200);
    assert.match(kvm.text, /Console preview/);
    expect(kvm, 'autologin', false);
    expect(await request(`${EDGE}/api/kvms/kvm1/proxy/home.asp`, { ca, headers: { cookie } }), 'proxied KVM client', false);
    const twin = await request(`${EDGE}/twin/index.html?embed=1`, { ca, headers: { cookie } });
    assert.equal(twin.status, 200, 'the twin is on in this fixture');
    expect(twin, 'twin', true);
    const redirect = await request(`${STUB}/api/kvms/kvm1/autologin?port=1`, { ca });
    assert.equal(redirect.status, 302);
    expect(redirect, 'autologin redirect', false);
    const asset = await request(`${EDGE}${build.entry}`, { ca });
    assert.deepEqual([asset.headers['x-content-type-options'], asset.headers['x-frame-options'], asset.headers.server], ['nosniff', undefined, undefined]);
  });

  await t.check('no Server header on any answer: 200, 304, 101, 308 (plain HTTP, legacy port, other names), 497 redirect, nginx 400, 404 and the measurement listener', async () => {
    const seen = {};
    const answers = {
      'shell 200': await request(`${EDGE}/`, { ca }),
      'retained-less asset 200': await request(`${EDGE}${build.entry}`, { ca }),
      'legacy plain 308': await request(`${plain(APP_EDGE.legacyPort)}/?tab=display`),
      'legacy TLS 308': await request(`${secure(APP_EDGE.legacyPort)}/?tab=display`, { ca }),
      'port-80 equivalent 308': await request(`${plain(APP_EDGE.httpPort)}/`),
      'other name 308': await request(`${EDGE}/`, { ca, servername: EDGE_NAME, headers: { host: '127.0.0.1' } }),
      '497 redirect': await request(`${plain(APP_EDGE.httpsPort)}/`),
      'app 404': await request(`${EDGE}/api/no-such-route`, { ca, headers: { cookie } }),
      'asset 404': await request(`${EDGE}/assets/index-ZZZZZZZZ.js`, { ca }),
      'measurement 200': await request(`${MEASURE}/`),
    };
    const etag = answers['retained-less asset 200'].headers.etag;
    answers['asset 304'] = await request(`${EDGE}${build.entry}`, { ca, headers: { 'if-none-match': etag } });
    for (const [label, response] of Object.entries(answers)) {
      seen[label] = response.status;
      assert.equal(response.headers.server, undefined, `${label} (${response.status})`);
    }
    assert.deepEqual([answers['asset 304'].status, answers['497 redirect'].status, answers['app 404'].status], [304, 308, 404]);
    const bad = await rawHttp(APP_EDGE.httpPort, 'GET / HTTP/1.1\r\n\r\n');
    assert.match(bad, /^HTTP\/1\.1 400 /);
    assert.doesNotMatch(bad, /^server:/im, 'nginx 400');
    seen['nginx 400 (no Host)'] = 400;
    t.measure('server_absent', seen);
  });

  await t.check('the WebSocket upgrade (101) through the edge carries no Server header', async () => {
    const { WebSocket } = createRequire(path.join(ROOT, 'tests', 'upgrade', 'package.json'))('ws');
    const headers = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`wss://${EDGE_NAME}:${STUB_EDGE.httpsPort}/ws`, { ca, origin: STUB, lookup: loopbackLookup, handshakeTimeout: 15_000 });
      ws.once('upgrade', response => { resolve(response.headers); ws.terminate(); });
      ws.once('error', reject);
    });
    assert.equal(headers.server, undefined);
    assert.equal(headers.upgrade?.toLowerCase(), 'websocket');
  });

  await t.check('command equivalent: curl --cacert "$CA" -sS -D - -o /dev/null "$EDGE/" shows the shell headers and no Server', async () => {
    const args = ['--cacert', pki.ca, '-sS', '-D', '-', '-o', NULL_DEVICE, `${EDGE}/`];
    let result = curl(curlTool, args, { resolve: [APP_EDGE.httpsPort] });
    let note = '';
    if (result.status !== 0 && /revocation/i.test(result.stderr) && curlTool.backend === 'Schannel') {
      result = curl(curlTool, ['--ssl-revoke-best-effort', ...args], { resolve: [APP_EDGE.httpsPort] });
      note = ' (Schannel cannot check revocation for the private test CA: --ssl-revoke-best-effort, chain and name still validated)';
    }
    writeArtifact(t, 'curl.txt', [`curl: ${curlTool.version}${note}`, `EDGE=${EDGE}`, `CA=${pki.ca}`,
      '$ curl --cacert "$CA" -sS -D - -o /dev/null "$EDGE/"', `# argv: ${result.argv.join(' ')}`, `# exit ${result.status}`,
      result.stdout.trim(), result.stderr.trim(), ''].join('\n'));
    assert.equal(result.status, 0, result.stderr);
    for (const line of ['X-Content-Type-Options: nosniff', 'Referrer-Policy: strict-origin-when-cross-origin', 'X-Frame-Options: DENY',
      "Content-Security-Policy: frame-ancestors 'none'", `Content-Security-Policy: ${POLICY}`]) {
      assert.ok(result.stdout.split(/\r?\n/).includes(line), `missing: ${line}`);
    }
    assert.doesNotMatch(result.stdout, /^server:/im);
    assert.doesNotMatch(result.stdout, /^content-security-policy-report-only:/im, 'enforced, not report-only');
    t.measure('curl_shell', result.stdout.split(/\r?\n/).filter(Boolean).join(' | ') + note);
  });

  // Started by the first check that needs it: without Firefox its own checks fail and the others still run.
  let started = null;
  const inFirefox = async () => {
    if (!started) {
      const browser = await firefox(t, { origin: EDGE, allowOrigins: [STUB, FRAMER], trustCa: pki.ca, allowWrites: SHELL_WRITES, label: 'firefox' });
      started = { ...browser, violations: await watchCsp(browser) };
    }
    return started;
  };

  await t.check('Firefox: a page on another origin cannot frame the shell, the mock shell or the KVM client (the framer\'s own page frames fine)', async () => {
    const page = await (await inFirefox()).newPage();
    page.setDefaultTimeout(30_000);
    const srcs = [`${EDGE}/`, `${STUB}/mock-shell`, `${STUB}/api/kvms/kvm1/autologin?port=1`, `${FRAMER}/plain-page`];
    await page.goto(`${FRAMER}/framer?${srcs.map(src => `src=${encodeURIComponent(src)}`).join('&')}`);
    await waitFor(() => frameShows(page, 'f3', 'Plain page on the framer origin'), 15_000, 'the control frame did not load');
    await sleep(1500);
    assert.equal(await frameShows(page, 'f0', 'id="root"'), false, 'the shell must not be framed');
    assert.equal(await frameShows(page, 'f1', 'Mock shell'), false, 'the mock shell must not be framed');
    assert.equal(await frameShows(page, 'f2', 'Mock KVM client'), false, 'the KVM client must not be framed by another origin');
    await page.close();
  });

  await t.check('Firefox: the mock shell (policy enforced) frames the KVM client through its redirect and the twin, whose inline scripts run; its WebSocket echoes; a blob: CSV downloads; a data: image shows; no CSP violation', async () => {
    const { newPage, violations } = await inFirefox();
    const before = violations.length;
    const page = await newPage();
    page.setDefaultTimeout(30_000);
    await page.goto(`${STUB}/mock-shell`);
    await waitFor(async () => (await page.evaluate(() => window.__mock?.ws)) === 'mock shell echo', 15_000, 'no WebSocket echo');
    await waitFor(async () => (await page.frames().find(frame => frame.name() === 'kvm')?.title()) === 'KVM client ran its inline script', 15_000, 'the KVM frame');
    await waitFor(async () => (await page.frames().find(frame => frame.name() === 'twin')?.title()) === 'Twin ran its inline script', 15_000, 'the twin frame');
    assert.equal(await page.evaluate(() => document.getElementById('logo').naturalWidth), 10);
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
    assert.equal(readFileSync(await download.path(), 'utf8'), 'server,rack\nOPT11,Rack-01\n');
    assert.deepEqual(violations.slice(before), []);
    await page.close();
  });

  const routes = [];
  // Goes everywhere, as an admin. Firefox signs in with the form and out again. Edge has the session already (the app
  // refuses every write through the measurement listener), so there the mark on a KVM port is answered in the page.
  const sweep = async (browser, base, label, { form = true } = {}) => {
    const visited = [];
    const page = await browser.newPage();
    page.setDefaultTimeout(30_000);
    await page.goto(`${base}/`);
    if (form) {
      await page.getByRole('button', { name: 'Sign in', exact: true }).waitFor();
      visited.push('sign-in');
      await signIn(page, 'admin');
    }
    await page.getByRole('button', { name: 'Account: Lab Admin, Admin', exact: true }).waitFor();
    for (const key of Object.keys(PAGES)) {
      await goTo(page, key);
      await shown(page, key);
      await sleep(800);
      visited.push(`page ${key}`);
    }
    for (const [name, { search, ready }] of Object.entries(VIEWS)) {
      await page.goto(`${base}/${search}`);
      await page.locator(ready).first().waitFor();
      await sleep(500);
      visited.push(name);
    }
    // What is printed is a second copy of the labels; the stylesheet hides the rest of the page on paper.
    await page.goto(`${base}/${PAGES.scan.search}`);
    await page.getByRole('button', { name: 'Location labels', exact: true }).click();
    const sheet = page.locator('body > .scan-label-print');
    await sheet.locator('.scan-label-barcode rect').first().waitFor({ state: 'attached' });
    assert.equal(await sheet.isVisible(), false, 'the sheet is not on the screen');
    await page.emulateMedia({ media: 'print' });
    assert.deepEqual([await sheet.locator('.scan-label-card').first().isVisible(), await page.locator('#root').isVisible()], [true, false], 'on paper: the labels, not the page');
    await page.emulateMedia({ media: null });
    await sleep(500);
    visited.push('scan: Location labels, on paper');
    // The preview cannot reach an SSH target. In this page only, its real SSH status is patched to "available" and the
    // terminal WebSocket is answered inside the browser (no network), so xterm connects and renders colored output.
    const session = (await browser.context.cookies(base)).find(entry => entry.name === 'dcim_session');
    const real = await request(`${base}/api/ssh/status`, { ca, headers: { cookie: `dcim_session=${session.value}` } });
    assert.equal(real.status, 200, 'the preview answers its SSH status');
    const status = JSON.parse(real.text);
    const available = { ...status, enabled: true, installed: true, available: true, transport_allowed: true, key_source: 'vm', key_exists: true,
      servers: [...(status.servers ?? []).filter(server => server?.key !== 'opt11'), { key: 'opt11', name: 'OPT11', host: 'opt11.fixture.test', user: 'root', allowed: true }] };
    await page.route('**/api/ssh/status', route => route.fulfill({ json: available, headers: { 'cache-control': 'no-store' } }).catch(() => {}));
    await page.routeWebSocket(/\/api\/ssh\/opt11\/terminal$/, ws => {
      ws.onMessage(() => {
        ws.send(JSON.stringify({ type: 'status', state: 'connected' }));
        ws.send(JSON.stringify({ type: 'output', data: '\x1b[1;31mred bold\x1b[0m \x1b[4;32mgreen underline\x1b[0m \x1b[7minverse\x1b[0m https://example.invalid/docs\r\nroot@opt11:~# ' }));
      });
    });
    await page.goto(`${base}/?tab=ssh&server=opt11`);
    await page.locator('.xterm-rows').filter({ hasText: 'green underline' }).waitFor();
    await page.locator('.xterm-rows').hover();
    await sleep(1500);
    visited.push('SSH page (xterm connected to an in-browser mock, colored output and a link)');
    await page.unroute('**/api/ssh/status');
    await page.goto(`${base}/${PAGES.inventory.search}`);
    await shown(page, 'inventory');
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV', exact: true }).click()]);
    assert.match(readFileSync(await file.path(), 'utf8'), /,/);
    visited.push(`CSV download (${file.suggestedFilename()})`);
    if (!form) await page.route(/\/api\/kvms\/kvm1\/ports\/1\/mark-(in-use|free)$/, route => route.fulfill({ json: { ok: true, lease: 'f'.repeat(32), sessions: 1 } }));
    await page.goto(`${base}/${PAGES.consoles.search}`);
    await page.locator('[data-row="kvm1:1"] [data-action="open-console"]').click();
    await page.frameLocator('iframe[title="KVM console viewer"]').getByRole('heading', { name: 'Console preview' }).waitFor();
    visited.push('KVM console in the page (autologin frame)');
    await page.locator('[data-action="close-console"]').click();
    await page.locator('iframe[title="KVM console viewer"]').waitFor({ state: 'detached' });
    await page.evaluate(() => {
      const frame = document.createElement('iframe');
      frame.name = 'twin-check';
      frame.src = '/twin/index.html?embed=1';
      document.body.appendChild(frame);
    });
    await waitFor(async () => (await page.frames().find(frame => frame.name() === 'twin-check')?.url())?.includes('/twin/index.html'), 15_000, 'twin frame');
    await sleep(2000);
    assert.match(await page.frames().find(frame => frame.name() === 'twin-check').content(), /<body/);
    visited.push('3D twin frame (/twin/index.html?embed=1, TWIN_ENABLED=1)');
    const display = await browser.newPage();
    display.setDefaultTimeout(30_000);
    await display.goto(`${base}/?tab=display`);
    await display.locator('.lab-display[data-loaded="true"]').waitFor({ timeout: 45_000 });
    await sleep(1000);
    visited.push('display mode');
    await display.close();
    if (form) {
      await signOut(page);
      await page.getByRole('button', { name: 'Sign in', exact: true }).waitFor();
    }
    await page.close();
    routes.push(`${label}: ${visited.join(', ')}`);
  };

  const switchCsp = async stage => {
    const switched = edgeConfig(['csp', '--conf-dir', appEdge.confDir, stage]);
    assert.equal(switched.status, 0, switched.output);
    const valid = validate(nginx, appEdge);
    assert.equal(valid.status, 0, valid.output);
    assert.equal(appEdge.reload().status, 0);
    const expected = stage === 'enforce' ? [ENFORCED, undefined] : ["frame-ancestors 'none'", POLICY];
    return waitFor(async () => {
      const response = await request(`${EDGE}/`, { ca });
      const now = [response.headers['content-security-policy'], response.headers['content-security-policy-report-only']];
      return now[0] === expected[0] && now[1] === expected[1] ? response : null;
    }, 20_000, `the ${stage} stage was not served`);
  };

  await t.check('Firefox over TLS, the shell policy enforced as shipped: sign-in, every page, band and window, the label sheet, the SSH terminal, a CSV download, the KVM console in the page, the twin frame and display mode work, and nothing is blocked', async () => {
    const browser = await inFirefox(), { violations } = browser;
    const before = violations.length;
    await sweep(browser, EDGE, 'Firefox, enforced');
    const found = violations.slice(before);
    writeArtifact(t, 'csp-enforced.json', JSON.stringify(found, null, 1));
    assert.deepEqual(found, [], JSON.stringify(found.slice(0, 8)));
  });

  await t.check('rollback stage: switched to report-only (validated, reloaded), frame-ancestors \'none\', X-Frame-Options DENY and TLS stay, framing stays denied, the same routes report no violation; switching back to enforce restores the shipped state', async () => {
    const response = await switchCsp('report-only');
    try {
      assert.deepEqual([response.headers['x-frame-options'], response.tls.authorized], ['DENY', true]);
      const browser = await inFirefox(), { violations } = browser;
      const page = await browser.newPage();
      await page.goto(`${FRAMER}/framer?src=${encodeURIComponent(`${EDGE}/`)}&src=${encodeURIComponent(`${FRAMER}/plain-page`)}`);
      await waitFor(() => frameShows(page, 'f1', 'Plain page on the framer origin'), 15_000, 'control frame');
      await sleep(1500);
      assert.equal(await frameShows(page, 'f0', 'id="root"'), false, 'the shell must not be framed in the rollback stage either');
      await page.close();
      const before = violations.length;
      await sweep(browser, EDGE, 'Firefox, report-only (rollback stage)');
      const found = violations.slice(before);
      writeArtifact(t, 'csp-report-only.json', JSON.stringify(found, null, 1));
      assert.deepEqual(found, [], JSON.stringify(found.slice(0, 8)));
    } finally {
      await switchCsp('enforce');
    }
  });
  await started?.browser.close();

  await t.check('Microsoft Edge through the measurement listener: another origin cannot frame the shell; every page, band and window, the label sheet, the SSH terminal, a CSV download, the KVM console in the page, the twin frame and display mode work, and nothing is blocked', async () => {
    const edgeBrowser = await launchIsolated(t, { engine: 'msedge', origin: MEASURE, allowOrigins: [FRAMER], allowWrites: [], expectConsole: FRAMING_BLOCKED });
    try {
      const found = await watchCsp(edgeBrowser);
      const direct = await request(`http://127.0.0.1:${APP_PORT}/api/auth/login`, { method: 'POST', body: JSON.stringify({ username: 'admin', password: PREVIEW_PASSWORD }),
        headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${APP_PORT}` } });
      const token = direct.headers['set-cookie'][0].split(';')[0].split('=')[1];
      await edgeBrowser.context.addCookies([{ name: 'dcim_session', value: token, url: MEASURE }]);
      const framer = await edgeBrowser.newPage();
      await framer.goto(`${FRAMER}/framer?src=${encodeURIComponent(`${MEASURE}/`)}&src=${encodeURIComponent(`${FRAMER}/plain-page`)}`);
      await waitFor(() => frameShows(framer, 'f1', 'Plain page on the framer origin'), 15_000, 'control frame');
      await sleep(1500);
      assert.equal(await frameShows(framer, 'f0', 'id="root"'), false, 'Edge must not frame the shell');
      await framer.close();
      await sweep(edgeBrowser, MEASURE, 'Edge, enforced', { form: false });
      writeArtifact(t, 'csp-edge.json', JSON.stringify(found, null, 1));
      assert.deepEqual(found, [], JSON.stringify(found.slice(0, 8)));
    } finally {
      await edgeBrowser.browser.close();
    }
  });

  await t.check('502 answers (upstream stopped) carry no Server header and never a synthetic success', async () => {
    await stub.stop();
    const response = await request(`${STUB}/`, { ca });
    assert.deepEqual([response.status, response.headers.server], [502, undefined]);
  });

  t.measure('routes', routes);
  writeArtifact(t, 'validator.txt', Object.entries(validator).map(([label, output]) => `## ${label}\n${output}\n`).join('\n'));
  t.measure('validator', Object.fromEntries(Object.entries(validator).map(([label, output]) => [label, /test is successful/.test(output) ? 'syntax is ok; test is successful' : output])));
  t.note('nosniff is not sent for /api/kvms/<id>/autologin and /api/kvms/<id>/proxy/: the KVM firmware decides those content types and no real KVM is available to show it is safe');
}
