#!/usr/bin/env node
// Rollback rehearsal (tooling, not a verify case). Loopback fixtures only, behind the egress guard.
//   node tests/upgrade/rehearse-rollback.mjs [--report-dir <dir>] [--keep-tmp]
// One TLS edge rendered from the production templates (CSP enforced, HSTS stage 1, asset retention) stays up while
// its private upstream switches, one restart each, from release A (v2.47.1 as the VM serves it today: git archive of
// f279ca4, its own backend and committed frontend/dist) to release B (this checkout: backend, frontend built from
// source) and back to A. Each release starts on the database the one before it left, as on the VM. Checked: restart
// windows, trusted TLS and unchanged redirects at every probe, the database (B adds its tables and changes nothing of
// A's; A runs on a database that holds B's tables and leaves them alone; a session lives through both switches),
// stale-tab asset retrieval in both directions, fresh tabs on both releases, Secure cookies and CSRF after the rollback,
// the monitor fallback (/api/version where /api/health does not exist), 502 (never a made-up success) while the upstream
// is down, and the edge's rollback stages (CSP report-only, HSTS clear) validated before each reload while a WebSocket
// through the same nginx stays open. Report: .verify-upgrade/rehearsal-<time>/report.md (exit 1 on any problem).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { launchIsolated } from './lib/browser.mjs';
import { buildFrontend } from './lib/build.mjs';
import { MissingFixture, ROOT, sleep, waitFor } from './lib/common.mjs';
import { contentsOf, databaseOf } from './lib/database.mjs';
import { installEgressGuard } from './lib/egress-guard.mjs';
import { PREVIEW_PASSWORD, PREVIEW_VERSION, startPreview } from './lib/preview.mjs';
import { RELEASE_V2_47_1, extractRelease } from './lib/release.mjs';
import { goTo, shown } from './lib/site.mjs';
import {
  EDGE_NAME, deferFinalSweep, edgeAssets, edgeConfig, edgeTmp, logCount, makePki, nginxBinary, renderEdge, request,
  servedBy, startEdge, validate,
} from './edge/edge.mjs';
import { startStub } from './edge/stub.mjs';

const RELEASE_A = RELEASE_V2_47_1;   // what the VM serves today
const APP_PORT = 47900;
const STUB_PORT = 47901;
const EDGE_PORTS = { httpsPort: 47920, legacyPort: 47921, httpPort: 47922 };
const WS_PORT = 47938;   // test-only listener in the same nginx instance, for the WebSocket held across reloads
const EDGE = `https://${EDGE_NAME}:${EDGE_PORTS.httpsPort}`;
const CLEAR = `http://${EDGE_NAME}:${EDGE_PORTS.legacyPort}`;
const DEADLINE_MS = 25 * 60_000;
const SIGN_IN_WRITES = [/^POST \/api\/auth\/(login|logout)$/];
// The tables of B that A does not have (backend/app/server_use.py): made by B's first start, unknown to A.
const TABLES_OF_B = ['server_use', 'server_use_addresses', 'server_use_state'];
const SETTINGS = { start_page: 'racks', refresh_seconds: 30, confirm_power: true, compact_racks: true };   // not the defaults
const NEW_START = { ...SETTINGS, start_page: 'scan' };      // a start page that only B lets one choose

function describe(error) {
  return error instanceof Error ? (error.stack || error.message).split('\n').slice(0, 6).join('\n') : String(error);
}

class Rehearsal {
  constructor(dir, tmp) {
    Object.assign(this, { name: 'rehearsal', dir, tmp, shared: {}, root: ROOT, checks: [], events: [], measurements: {}, notes: [], cleanups: [] });
  }
  async check(title, fn) {
    const started = Date.now();
    try {
      await fn();
      this.checks.push({ title, ok: true, ms: Date.now() - started });
    } catch (error) {
      this.checks.push({ title, ok: false, ms: Date.now() - started, error: describe(error) });
    }
  }
  fixture(relative) {
    const target = path.resolve(ROOT, relative);
    if (!existsSync(target)) throw new MissingFixture(relative);
    return target;
  }
  measure(key, value) { this.measurements[key] = value; }
  note(text) { this.notes.push(String(text)); }
  unexpected(kind, detail) { this.events.push({ kind, detail: String(detail).slice(0, 500) }); }
  skip(reason) { throw new Error(`skipping is not allowed (${reason})`); }
  defer(fn) { this.cleanups.push(fn); }
  artifact(name) { return path.join(this.dir, name.replace(/[^\w.-]+/g, '_')); }
}

/**
 * One release's preview (that tree's backend and tests/browser/preview-server.py) behind the egress guard. after: the
 * release that ran before it and has stopped by now; this one goes on with its database. (null: a new one, with test data)
 */
async function startRelease(t, { root, port, dist = null, label, after = null }) {
  const preview = await startPreview(t, { port, accounts: true, dist, label, root, database: after?.database, env: { DCIM_TEST_SERVER_USE: '1' } });
  return { ...preview, database: await databaseOf(preview) };
}

/** A session outside a browser, through the edge: ask() sends its cookie and CSRF token. */
async function signedIn(ca) {
  const login = await request(`${EDGE}/api/auth/login`, { method: 'POST', ca, body: JSON.stringify({ username: 'admin', password: PREVIEW_PASSWORD }),
    headers: { 'content-type': 'application/json', origin: EDGE } });
  assert.equal(login.status, 200, login.text);
  const cookie = login.headers['set-cookie'].find(value => value.startsWith('dcim_session='));
  const headers = { cookie: cookie.split(';')[0], 'x-dcim-csrf': JSON.parse(login.text).csrf_token };
  return {
    cookie,
    async ask(method, uri, body = null, origin = EDGE) {
      const response = await request(`${EDGE}${uri}`, { method, ca, ...(body ? { body: JSON.stringify(body) } : {}),
        headers: { ...headers, origin, ...(body ? { 'content-type': 'application/json' } : {}) } });
      return { status: response.status, body: JSON.parse(response.text) };
    },
  };
}

const without = (contents, names) => Object.fromEntries(Object.entries(contents).filter(([name]) => !names.includes(name)));

/** TEST-ONLY: the rendered nginx.conf plus a plain-HTTP loopback listener to the stub's echo WebSocket. */
function withWebSocketListener(edge) {
  writeFileSync(path.join(edge.confDir, 'fixture-websocket.conf'), [
    '# TEST-ONLY (tests/upgrade/rehearse-rollback.mjs): a WebSocket through this nginx instance while it reloads.',
    'server {',
    `    listen 127.0.0.1:${WS_PORT};`,
    '    server_name _;',
    '    location / {',
    `        proxy_pass http://127.0.0.1:${STUB_PORT};`,
    '        proxy_http_version 1.1;',
    '        proxy_set_header Upgrade $http_upgrade;',
    '        proxy_set_header Connection $lab_manager_connection;',
    '        proxy_read_timeout 1d;',
    '    }',
    '}',
    '',
  ].join('\n'));
  const main = readFileSync(edge.conf, 'utf8');
  assert.ok(main.includes('    include lab-manager.conf;\n'));
  const conf = path.join(edge.confDir, 'fixture-nginx.conf');
  writeFileSync(conf, '# TEST-ONLY: the rendered nginx.conf plus the rehearsal WebSocket listener.\n' +
    main.replace('    include lab-manager.conf;\n', '    include lab-manager.conf;\n    include fixture-websocket.conf;\n'));
  return { ...edge, production: edge.conf, conf, ports: [...edge.ports, WS_PORT] };
}

function tlsProbe(ca) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host: '127.0.0.1', port: EDGE_PORTS.httpsPort, ca, servername: EDGE_NAME });
    const timer = setTimeout(() => socket.destroy(new Error('TLS probe timed out')), 5000);
    socket.once('secureConnect', () => {
      clearTimeout(timer);
      resolve({ authorized: socket.authorized, fingerprint: socket.getPeerCertificate().fingerprint256, protocol: socket.getProtocol() });
      socket.end();
    });
    socket.once('error', error => { clearTimeout(timer); reject(error); });
  });
}

/** Probes continuously (100 ms apart) until stopped: TLS handshake, /api/version, /api/health, the legacy redirect. */
function startProbes(ca) {
  const samples = [];
  let running = true;
  const attempt = async fn => { try { return await fn(); } catch (error) { return { error: error.code || error.message }; } };
  const loop = (async () => {
    while (running) {
      const at = Date.now();
      const [handshake, version, health, legacy] = await Promise.all([
        attempt(() => tlsProbe(ca)),
        attempt(() => request(`${EDGE}/api/version`, { ca, timeout: 5000 })),
        attempt(() => request(`${EDGE}/api/health`, { ca, timeout: 5000 })),
        attempt(() => request(`${CLEAR}/?tab=display`, { timeout: 5000 })),
      ]);
      samples.push({
        at, tls: handshake.error ? `error ${handshake.error}` : `${handshake.protocol} ${handshake.fingerprint}`,
        version: version.error ? `error ${version.error}` : version.status,
        versionBody: version.status === 200 ? JSON.parse(version.text).version : null,
        health: health.error ? `error ${health.error}` : health.status, healthBody: health.status === 200 ? health.text : null,
        legacy: legacy.error ? `error ${legacy.error}` : `${legacy.status} ${legacy.headers.location}`,
      });
      await sleep(100);
    }
  })();
  return { samples, stop: async () => { running = false; await loop; } };
}

async function firefox(t, pki, label) {
  const policies = path.join(t.tmp, `${label}-policies.json`);
  writeFileSync(policies, JSON.stringify({ policies: { Certificates: { Install: [pki.ca] } } }));
  return launchIsolated(t, {
    engine: 'firefox', origin: EDGE, allowWrites: SIGN_IN_WRITES,
    launchOptions: {
      timeout: 120_000,
      env: { ...process.env, PLAYWRIGHT_FIREFOX_POLICIES_JSON: policies },
      firefoxUserPrefs: { 'network.dns.localDomains': EDGE_NAME, 'network.proxy.no_proxies_on': `127.0.0.1, localhost, ${EDGE_NAME}` },
    },
  });
}

async function newTab(lab) {
  const page = await lab.newPage();
  page.setDefaultTimeout(30_000);
  return page;
}

// Signed in as the admin: release A has the bar with the tabs, B the one of today (lib/site.mjs).
const adminOnA = page => page.locator('.account-menu-toggle span').filter({ hasText: 'Admin' }).waitFor();
const adminOnB = page => page.getByRole('button', { name: 'Account: Lab Admin, Admin', exact: true }).waitFor();

async function signIn(page, signedIn) {
  await page.goto(`${EDGE}/`);
  await page.getByLabel('Username', { exact: true }).fill('admin');
  await page.getByLabel('Password', { exact: true }).fill(PREVIEW_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await signedIn(page);
}

const entryOf = html => html.match(/<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"/)?.[1];

/** Loads URLs the page has not loaded yet, from that page (dynamic import for JS, a stylesheet link for CSS). */
async function loadFromStaleTab(page, edge, uris, upstream) {
  const results = [];
  for (const uri of uris) {
    const direct = await request(`${upstream}${uri}`);
    const before = logCount(edge, uri);
    const outcome = await page.evaluate(async url => {
      try {
        if (url.endsWith('.css')) {
          await new Promise((resolve, reject) => {
            const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: url });
            link.onload = resolve;
            link.onerror = () => reject(new Error('stylesheet failed'));
            document.head.appendChild(link);
          });
        } else {
          await import(url);
        }
        return 'loaded';
      } catch (error) {
        return `failed: ${error.message}`;
      }
    }, uri);
    results.push({ uri, outcome, servedBy: await servedBy(edge, uri, before), appItself: direct.status });
  }
  return results;
}

async function restart(t, label, ca, stopOld, startNew) {
  const probes = startProbes(ca);
  await sleep(800);
  const t0 = Date.now();
  await stopOld();
  const stopped = Date.now();
  const next = await startNew();
  const ready = Date.now();
  await waitFor(() => probes.samples.some(sample => sample.at >= ready && sample.version === 200), 15_000, 'the edge did not serve the new upstream');
  await sleep(800);
  await probes.stop();
  // A probe round stamped just before the stop can be the first to see the outage (its answer came after it).
  const firstDown = probes.samples.find(sample => sample.version !== 200);
  const backUp = probes.samples.find(sample => firstDown && sample.at > firstDown.at && sample.version === 200);
  const window = { stopMs: stopped - t0, startToReadyMs: ready - stopped, stopToReadyMs: ready - t0,
    edgeOutageMs: firstDown && backUp ? backUp.at - firstDown.at : 0, probes: probes.samples.length,
    probesDuringSwitch: probes.samples.filter(sample => sample.at >= t0 && sample.at < ready).length };
  writeFileSync(t.artifact(`probes-${label}.json`), JSON.stringify(probes.samples, null, 1));
  return { next, window, samples: probes.samples, t0, ready };
}

async function main() {
  const keepTmp = process.argv.includes('--keep-tmp');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-'), given = process.argv.indexOf('--report-dir') + 1;
  const dir = given ? path.resolve(process.argv[given]) : path.join(ROOT, '.verify-upgrade', `rehearsal-${stamp}`);
  mkdirSync(dir, { recursive: true });
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'verify-rehearsal-'));
  const t = new Rehearsal(dir, tmp);
  installEgressGuard(host => t.unexpected('egress', host));
  const started = Date.now();
  let failure = null;
  let deadline;
  try {
    await Promise.race([run(t), new Promise((_, reject) => { deadline = setTimeout(() => reject(new Error(`rehearsal exceeded ${DEADLINE_MS / 60_000} min`)), DEADLINE_MS); })]);
  } catch (error) {
    failure = describe(error);
  } finally {
    clearTimeout(deadline);
  }
  for (const cleanup of t.cleanups.reverse()) {
    try { await cleanup(); } catch (error) { t.unexpected('cleanup', describe(error)); }
  }
  if (!keepTmp) rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  const failed = t.checks.filter(check => !check.ok);
  const ok = !failure && t.checks.length > 0 && !failed.length && !t.events.length;
  const report = { started: new Date(started).toISOString(), seconds: Math.round((Date.now() - started) / 1000), head: git('rev-parse', 'HEAD'),
    dirty: (git('status', '--porcelain') ?? '').split('\n').filter(Boolean).length, releaseA: RELEASE_A, ok, failure,
    checks: t.checks, events: t.events, measurements: t.measurements, notes: t.notes };
  writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report, null, 2));
  writeFileSync(path.join(dir, 'report.md'), markdown(report, dir));
  console.log(`${ok ? 'PASS' : 'FAIL'} rehearsal (${t.checks.filter(check => check.ok).length}/${t.checks.length} checks, ${report.seconds} s)`);
  if (failure) console.log(`  - ${failure.split('\n')[0]}`);
  for (const check of failed) console.log(`  - ${check.title}: ${check.error.split('\n')[0]}`);
  for (const event of t.events.slice(0, 10)) console.log(`  - unexpected ${event.kind}: ${event.detail.split('\n')[0]}`);
  console.log(`report: ${path.relative(ROOT, path.join(dir, 'report.md'))}`);
  return ok ? 0 : 1;
}

function git(...args) {
  const result = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', timeout: 30_000, windowsHide: true });
  return result.status === 0 ? result.stdout.trim() : null;
}

function markdown(report, dir) {
  const m = report.measurements;
  const row = (label, w) => (w ? `| ${label} | ${w.stopMs} | ${w.startToReadyMs} | ${w.stopToReadyMs} | ${w.edgeOutageMs} | ${w.probes} |` : `| ${label} | not measured | | | | |`);
  const lines = [
    '# Rollback rehearsal (isolated fixture)', '',
    `- Result: ${report.ok ? 'PASS' : 'FAIL'} (${report.checks.filter(check => check.ok).length}/${report.checks.length} checks, ${report.seconds} s)`,
    `- HEAD: ${report.head ?? 'unknown'}${report.dirty ? ` (uncommitted: ${report.dirty} path(s))` : ''}; release A: v2.47.1 ${report.releaseA}`,
    `- Started: ${report.started}`,
    ...(report.failure ? [`- Stopped by: ${report.failure.split('\n')[0]}`] : []), '',
    '## Restart windows (ms)', '',
    '| Switch | Stop old | Start to ready | Stop to ready | Edge outage seen (502) | Probes |', '| --- | ---: | ---: | ---: | ---: | ---: |',
    row('Install B (A → B)', m.window_install), row('Roll back (B → A)', m.window_rollback), '',
    '## Checks', '',
    ...report.checks.map(check => `- [${check.ok ? 'x' : ' '}] ${check.title}${check.ok ? '' : `: ${check.error.split('\n')[0]}`}`),
    ...report.events.map(event => `- unexpected ${event.kind}: ${event.detail.split('\n')[0]}`), '',
    '## Measurements', '',
    ...Object.entries(m).map(([key, value]) => `- ${key}: ${JSON.stringify(value)}`), '',
    '## Notes', '', ...report.notes.map(note => `- ${note}`), '',
    '## Evidence', '',
    ...readdirSync(dir).filter(name => !name.startsWith('report.')).sort().map(name => `- ${path.join(path.relative(ROOT, dir), name)}`), '',
  ];
  return lines.join('\n');
}

async function run(t) {
  deferFinalSweep(t);
  const nginx = nginxBinary(t);
  const pki = makePki(t);
  const ca = pki.caPem;
  const { root: treeA, dist: distA } = extractRelease(RELEASE_A, path.join(edgeTmp(t), 'release-a'));
  const buildB = buildFrontend(t, { label: 'candidate' });
  const entryA = entryOf(readFileSync(path.join(distA, 'index.html'), 'utf8'));
  const assetsA = readdirSync(path.join(distA, 'assets')).map(name => `/assets/${name}`);
  const lazyA = assetsA.filter(uri => /\/SshTerminal-[^/]+\.(js|css)$/.test(uri));
  t.measure('release_a', { entry: entryA, assets: assetsA.length, lazy: lazyA, bytes: 'identical to the repository (checked by extractRelease)' });
  t.measure('release_b', { entry: buildB.entry, assets: buildB.files.length });
  t.note('Release A = git archive of v2.47.1 (its backend, preview fixture and committed frontend/dist, the bundle the VM serves). Release B = this checkout (backend) with its frontend built from source.');
  t.note('One upstream restart = stop the preview process, start the other release on the same private port. The fixture kills the process; on the VM scripts/install-monitoring.py stops the one backend gracefully and starts the installed commit. The database goes from one release to the next (a copy of the file the stopped one left), and the second start on is the app\'s own; the JSON files next to it are made anew each time.');
  t.note('Stale-tab retrieval: from a page still running the previous release, its not-yet-loaded lazy chunks are requested exactly as a lazy load does (dynamic import; a stylesheet link for CSS), through the edge.');

  const retained = path.join(edgeTmp(t), 'retained');
  const stub = await startStub(t, { port: STUB_PORT });
  const edgeConf = withWebSocketListener(renderEdge(t, { label: 'edge', ...EDGE_PORTS, upstreamPort: APP_PORT, pki, assetsRoot: retained,
    extra: ['--hsts', 'stage1'] }));
  const validator = {};
  await t.check('the production render (CSP enforced, HSTS stage 1, asset retention) passes the validator', async () => {
    const result = validate(nginx, { ...edgeConf, conf: edgeConf.production });
    validator.production = result.output;
    assert.equal(result.status, 0, result.output);
    assert.deepEqual([edgeConf.manifest.csp, edgeConf.manifest.hsts], ['enforce', 'stage1']);
  });
  const edge = await startEdge(t, nginx, edgeConf);
  // Firefox starts with the first check that needs it: without it only the checks of a tab fail.
  const opened = {};
  const firefoxOf = async release => (opened[release] ??= await firefox(t, pki, `firefox-${release}`));
  const tabOf = async release => (opened[`tab-${release}`] ??= await newTab(await firefoxOf(release)));

  // ── (a) release A serves; its assets are retained; a tab opens on A ──
  let upstream = await startRelease(t, { root: treeA, port: APP_PORT, label: 'release-a' });
  await t.check('(a) release A serves through the edge (v2.47.1 bundle) and its assets are retained', async () => {
    const page = await request(`${EDGE}/`, { ca });
    assert.equal(entryOf(page.text), entryA);
    assert.equal(entryA, '/assets/index-Otr-UkS9.js', 'the committed v2.47.1 bundle');
    const sync = edgeAssets(['sync', '--root', retained, '--dist', distA, '--release', 'v2.47.1']);
    assert.equal(sync.status, 0, sync.output);
  });
  const session = await signedIn(ca);   // lives through both switches, with what it saves
  assert.equal((await session.ask('PUT', '/api/me/preferences', SETTINGS)).status, 200);
  const devices = (await session.ask('GET', '/api/devices/')).body;
  await t.check('(a) a Firefox tab signs in on A over trusted TLS', async () => {
    const tabA = await tabOf('a');
    await signIn(tabA, adminOnA);
    const issuer = (await (await tabA.goto(`${EDGE}/?tab=dashboard`)).securityDetails())?.issuer;
    assert.equal(issuer, 'Lab Manager test CA (temporary)');
    await adminOnA(tabA);
  });

  // ── (b) install B with one restart ──
  const first = upstream;
  const install = await restart(t, 'install', ca, () => first.stop(),
    () => startRelease(t, { root: ROOT, port: APP_PORT, dist: buildB.dir, label: 'release-b', after: first }));
  upstream = install.next;
  t.measure('window_install', install.window);
  const baseline = install.samples[0].tls;
  await t.check(`(b) install B with one upstream restart (stop to ready ${install.window.stopToReadyMs} ms): TLS trusted with the same certificate and the legacy redirect unchanged at every probe; the outage is 502, never a made-up success`, async () => {
    assertProbes(install, baseline);
  });
  await t.check('(b) B serves (its bundle); its assets are retained next to A\'s', async () => {
    const page = await request(`${EDGE}/`, { ca });
    assert.equal(entryOf(page.text), buildB.entry);
    const sync = edgeAssets(['sync', '--root', retained, '--dist', buildB.dir, '--release', 'candidate']);
    assert.equal(sync.status, 0, sync.output);
    const verify = edgeAssets(['verify', '--root', retained, '--dist', buildB.dir]);
    assert.equal(verify.status, 0, verify.output);
  });
  await t.check('(b) B starts on the database A left: it adds its three tables and changes nothing else; the session from A is still signed in, with what it saved', async () => {
    const left = contentsOf(first.database), now = contentsOf(upstream.database);
    assert.deepEqual(Object.keys(now).filter(name => !left[name]), TABLES_OF_B);
    assert.deepEqual(without(now, TABLES_OF_B), left);
    const me = await session.ask('GET', '/api/me');
    assert.deepEqual([me.status, me.body.username, me.body.preferences], [200, 'admin', SETTINGS]);
    assert.deepEqual((await session.ask('GET', '/api/devices/')).body, devices);
    t.measure('database_of_a', { tables: Object.values(left).filter(entry => entry.rows).length, rows: Object.values(left).reduce((sum, entry) => sum + (entry.rows?.length ?? 0), 0) });
  });
  await t.check('(b) B fills its tables: SSH use is turned on, a round reads the servers, an address gets a name; it also saves a start page A does not offer', async () => {
    assert.equal((await session.ask('PUT', '/api/ssh/use', { enabled: true })).status, 200);
    const use = await waitFor(async () => {
      const { body } = await session.ask('GET', '/api/ssh/use');
      return body.checked_at && !body.checking && body;
    }, 60_000, 'the first round did not end');
    assert.equal(use.servers.opt11.state, 'in_use');
    assert.equal((await session.ask('PUT', '/api/ssh/use/addresses', { address: '10.7.12.33', name: 'Dana' })).status, 200);
    assert.equal((await session.ask('PUT', '/api/me/preferences', NEW_START)).status, 200);
    const rows = Object.fromEntries(TABLES_OF_B.map(name => [name, contentsOf(upstream.database)[name].rows.length]));
    assert.ok(TABLES_OF_B.every(name => rows[name] > 0), JSON.stringify(rows));
    t.measure('tables_of_b', rows);
  });
  await t.check('(b) the A tab, still open, loads its not-yet-loaded lazy chunk and stylesheet from the retained assets (B no longer has them)', async () => {
    const tabA = await tabOf('a');
    const loaded = await tabA.evaluate(() => performance.getEntriesByType('resource').map(entry => new URL(entry.name).pathname));
    const pending = lazyA.filter(uri => !loaded.includes(uri));
    assert.equal(pending.length, 2, `A's SshTerminal chunk and stylesheet not loaded yet: ${pending}`);
    const results = await loadFromStaleTab(tabA, edge, pending, `http://127.0.0.1:${APP_PORT}`);
    t.measure('stale_tab_a', results);
    const live = new Set(buildB.files.map(file => file.path));
    for (const result of results) {
      assert.deepEqual([result.outcome, result.servedBy], ['loaded', '-/-'], result.uri);
      assert.equal(result.appItself, live.has(result.uri) ? 200 : 404, `${result.uri}: the app on B has it only if B shares it`);
    }
    assert.ok(results.some(result => result.appItself === 404), 'at least one file exists only in the retained copy');
  });
  await t.check('(b) a fresh tab works on B (sign-in over trusted TLS, the start page just saved, the Lab page with its map); /api/health is 200 {"status":"ok"} and /api/version answers', async () => {
    const tabB = await tabOf('b');
    await signIn(tabB, adminOnB);
    await shown(tabB, NEW_START.start_page);
    await goTo(tabB, 'lab');
    await shown(tabB, 'lab');
    const health = await request(`${EDGE}/api/health`, { ca });
    assert.deepEqual([health.status, health.text, health.headers['cache-control']], [200, '{"status":"ok"}', 'no-store']);
    const version = await request(`${EDGE}/api/version`, { ca });
    assert.deepEqual([version.status, JSON.parse(version.text).version], [200, PREVIEW_VERSION]);
  });

  // ── (c) roll back to A behind the same edge ──
  const second = upstream;
  const rollback = await restart(t, 'rollback', ca, () => second.stop(),
    () => startRelease(t, { root: treeA, port: APP_PORT, label: 'release-a-again', after: second }));
  upstream = rollback.next;
  t.measure('window_rollback', rollback.window);
  await t.check(`(c) roll back to A with one upstream restart behind the same edge (stop to ready ${rollback.window.stopToReadyMs} ms): TLS trusted with the same certificate and the legacy redirect unchanged at every probe; the outage is 502`, async () => {
    assertProbes(rollback, baseline);
    const page = await request(`${EDGE}/`, { ca });
    assert.equal(entryOf(page.text), entryA, 'A serves again');
  });
  await t.check('(c) A starts on the database B left: it changes nothing in it, B\'s three tables stay as they are, and the session is still signed in, with what it saved', async () => {
    const left = contentsOf(second.database);
    assert.deepEqual(contentsOf(upstream.database), left);
    const me = await session.ask('GET', '/api/me');
    assert.deepEqual([me.status, me.body.username, me.body.preferences], [200, 'admin', NEW_START]);
    assert.deepEqual((await session.ask('GET', '/api/devices/')).body, devices);
    // What B wrote into a table of A: the SSH log has events A does not know, and is still served.
    const log = await session.ask('GET', '/api/ssh/sessions');
    assert.deepEqual([log.status, log.body.map(entry => entry.event).sort()], [200, ['use_address_named', 'use_check_on']]);
  });
  await t.check('(c) the A UI works after the rollback: a fresh tab is still signed in, starts with the page chosen in B and opens two more; without its session it signs in again over trusted TLS', async () => {
    const fresh = await newTab(await firefoxOf('a'));
    await fresh.goto(`${EDGE}/`);
    await adminOnA(fresh);
    await fresh.getByRole('heading', { level: 1, name: 'Scan & Track', exact: true }).waitFor();
    const nav = fresh.getByRole('navigation', { name: 'Main navigation' });
    for (const tab of ['Racks', 'Power']) {
      await nav.getByRole('button', { name: tab, exact: true }).click();
      await sleep(1000);
    }
    await fresh.context().clearCookies();
    await signIn(fresh, adminOnA);
    await fresh.close();
  });
  await t.check('(c) after the rollback: Secure, HttpOnly, SameSite=Lax cookie issued over HTTPS; a same-origin write with the CSRF header works; a cross-origin write is rejected', async () => {
    const { cookie, ask } = await signedIn(ca);
    assert.match(cookie, /; HttpOnly/i);
    assert.match(cookie, /; Secure/i);
    assert.match(cookie, /; SameSite=lax/i);
    const preferences = { start_page: 'dashboard', refresh_seconds: 15, confirm_power: true, compact_racks: false };
    assert.equal((await ask('PUT', '/api/me/preferences', preferences)).status, 200);
    const foreign = await ask('PUT', '/api/me/preferences', preferences, 'https://evil.test');
    assert.deepEqual([foreign.status, foreign.body.detail], [403, 'Cross-origin action rejected']);
  });
  await t.check('(c) the B tab, still open, loads its not-yet-loaded lazy chunks from the retained assets after the rollback (A does not have them)', async () => {
    const tabB = await tabOf('b');
    const loaded = await tabB.evaluate(() => performance.getEntriesByType('resource').map(entry => new URL(entry.name).pathname));
    const dynamic = Object.values(buildB.manifest ?? {}).filter(chunk => chunk.isDynamicEntry)
      .flatMap(chunk => [chunk.file, ...(chunk.css ?? [])]).map(file => `/${file}`);
    const pending = [...new Set(dynamic)].filter(uri => !loaded.includes(uri));
    assert.ok(pending.length >= 3, `B has lazy chunks its tab did not load: ${pending.length}`);
    const results = await loadFromStaleTab(tabB, edge, pending, `http://127.0.0.1:${APP_PORT}`);
    const live = new Set(assetsA);
    t.measure('stale_tab_b', { files: results.length, servedFromRetained: results.filter(result => result.servedBy === '-/-').length,
      onlyInRetained: results.filter(result => result.appItself === 404).length, sample: results.slice(0, 4) });
    for (const result of results) {
      assert.deepEqual([result.outcome, result.servedBy], ['loaded', '-/-'], result.uri);
      assert.equal(result.appItself, live.has(result.uri) ? 200 : 404, `${result.uri}: the app on A has it only if A shares it`);
    }
    assert.ok(results.filter(result => result.appItself === 404).length >= 3, 'B\'s own lazy chunks exist only in the retained copy');
  });

  // ── (d) monitor fallback ──
  await t.check('(d) monitor fallback: on A /api/health is not a passing check while GET /api/version returns JSON with a version; on B both passed; the edge answered 502 while the upstream was down', async () => {
    const health = await request(`${EDGE}/api/health`, { ca });
    assert.notEqual(health.status, 200);
    const version = await request(`${EDGE}/api/version`, { ca });
    assert.deepEqual([version.status, typeof JSON.parse(version.text).version], [200, 'string']);
    const onB = install.samples.filter(sample => sample.at >= install.ready && sample.version === 200);
    assert.ok(onB.length && onB.every(sample => sample.health === 200 && sample.healthBody === '{"status":"ok"}'), 'B: /api/health passing');
    const onA = rollback.samples.filter(sample => sample.at >= rollback.ready && sample.version === 200);
    assert.ok(onA.length && onA.every(sample => sample.health !== 200), 'A: /api/health never passing');
    // Down = 502 for both checks. The two probes run in parallel, so one may already see the next release's answer.
    const all = [...install.samples, ...rollback.samples];
    const healthStatuses = [...new Set(all.map(sample => sample.health))];
    assert.ok(healthStatuses.every(status => [200, 401, 404, 502].includes(status)), `health answers: ${healthStatuses}`);
    assert.ok(all.filter(sample => sample.health === 200).every(sample => sample.healthBody === '{"status":"ok"}'), 'a 200 is always B\'s exact answer');
    assert.ok(all.some(sample => sample.version === 502) && all.some(sample => sample.health === 502), 'the outage was 502 for both checks');
    t.measure('monitor', { a_health_unauthenticated: health.status, a_version: 200, b_health: '200 {"status":"ok"}',
      down: '502 for /api/health and /api/version', health_answers_seen: healthStatuses });
  });

  // ── (e) edge rollback stages while a WebSocket stays open ──
  await t.check('(e) edge rollback stages: CSP report-only and back to enforced, HSTS clear (max-age=0 over trusted HTTPS) and back to stage 1, each validated before its reload, while a WebSocket through the same nginx stays open', async () => {
    const { WebSocket } = createRequire(path.join(ROOT, 'tests', 'upgrade', 'package.json'))('ws');
    const ws = await new Promise((resolve, reject) => {
      const socket = new WebSocket(`ws://127.0.0.1:${WS_PORT}/ws`, { handshakeTimeout: 10_000 });
      socket.once('message', () => resolve(socket));
      socket.once('error', reject);
    });
    const stages = [];
    try {
      for (const [kind, stage, expect] of [
        ['csp', 'report-only', r => r.headers['content-security-policy'] === "frame-ancestors 'none'" && !!r.headers['content-security-policy-report-only']],
        ['csp', 'enforce', r => r.headers['content-security-policy']?.startsWith("frame-ancestors 'none', default-src 'none'") && !r.headers['content-security-policy-report-only']],
        ['hsts', 'clear', r => r.headers['strict-transport-security'] === 'max-age=0'],
        ['hsts', 'stage1', r => r.headers['strict-transport-security'] === 'max-age=300'],
      ]) {
        const switched = edgeConfig([kind, '--conf-dir', edge.confDir, stage]);
        assert.equal(switched.status, 0, switched.output);
        const production = validate(nginx, { ...edge, conf: edge.production });
        assert.equal(production.status, 0, production.output);
        const instance = validate(nginx, edge);
        assert.equal(instance.status, 0, instance.output);
        assert.equal(edge.reload().status, 0);
        const response = await waitFor(async () => {
          const r = await request(`${EDGE}/`, { ca });
          return r.tls.authorized && expect(r) ? r : null;
        }, 20_000, `${kind} ${stage} was not served`);
        assert.equal(response.headers['x-frame-options'], 'DENY');
        stages.push(`${kind} ${stage}: validated, reloaded, served over trusted TLS`);
      }
      const reply = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('no echo after the reloads')), 10_000);
        ws.once('message', data => { clearTimeout(timer); resolve(String(data)); });
        ws.send('still open after four reloads');
      });
      assert.equal(reply, 'still open after four reloads');
    } finally {
      ws.terminate();
    }
    t.measure('edge_stages', stages);
  });

  writeFileSync(t.artifact('validator.txt'), Object.entries(validator).map(([label, output]) => `## ${label}\n${output}\n`).join('\n'));
  writeFileSync(t.artifact('edge-access.log'), readFileSync(edge.accessLog, 'utf8'));
  for (const release of ['a', 'b']) await opened[release]?.browser.close();
  await upstream.stop();
  await stub.stop();
}

function assertProbes(switched, baseline) {
  const { samples, t0, ready } = switched;
  const span = [samples.filter(sample => sample.at < t0).length, samples.filter(sample => sample.at >= t0 && sample.at < ready).length,
    samples.filter(sample => sample.at >= ready).length];
  // On Windows a connect to the closed upstream port takes about 2 s before nginx can answer 502, so few probes fit in
  // the outage; what matters is that probes straddle the switch and see it.
  assert.ok(span[0] >= 1 && span[1] >= 1 && span[2] >= 1, `probes before / during / after the switch: ${span}`);
  const bad = samples.filter(sample => sample.tls !== baseline);
  assert.deepEqual(bad.map(sample => sample.tls), [], 'every TLS handshake validated, same certificate');
  const redirect = `308 ${EDGE}/?tab=display`;
  assert.deepEqual(samples.filter(sample => sample.legacy !== redirect).map(sample => sample.legacy), [], 'legacy redirect unchanged');
  const statuses = samples.map(sample => sample.version);
  assert.ok(statuses.every(status => status === 200 || status === 502), `only 200 (from the app) or 502: ${[...new Set(statuses)]}`);
  assert.ok(samples.filter(sample => sample.version === 200).every(sample => sample.versionBody === PREVIEW_VERSION), 'every 200 is the app\'s answer');
  assert.ok(statuses.includes(502), 'the outage was visible as 502');
}

main().then(code => { process.exitCode = code; }, error => { console.error(describe(error)); process.exitCode = 1; });
