// Step 0.2 "Compress and cache the right assets": gzip and immutable caching for fingerprinted /assets/ files only,
// retained files of earlier releases served first (scripts/edge-assets.py), everything else as before. The production
// templates (deploy/edge) run with loopback values in front of the isolated app and a stub upstream; every HTTPS
// client validates the test CA for lab-manager.test. Release A is v2.47.1 as the VM serves it (its committed bundle and
// backend, exact blobs from git, with the pages of that time); release B is this checkout (backend, frontend built from
// source: every page is a part of its own, the styles are one file). Ports 47900-47949.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync } from 'node:zlib';
import { launchIsolated } from '../lib/browser.mjs';
import { buildFrontend, describeBuild } from '../lib/build.mjs';
import { ROOT, waitFor } from '../lib/common.mjs';
import { PREVIEW_PASSWORD, pythonPath, startPreview } from '../lib/preview.mjs';
import { RELEASE_V2_47_1, extractRelease } from '../lib/release.mjs';
import { account, shown } from '../lib/site.mjs';
import {
  EDGE_NAME, NULL_DEVICE, curl, deferFinalSweep, edgeAssets, edgeTmp, findCurl, logCount, makePki,
  nginxBinary, renderEdge, request, servedBy, startEdge, validate, withMeasurementListener, writeArtifact,
} from '../edge/edge.mjs';
import { startStub } from '../edge/stub.mjs';

const APP_PORT = 47900;
const STUB_PORT = 47901;
const STUB_EDGE = { httpsPort: 47910, legacyPort: 47911, httpPort: 47912 };
const APP_EDGE = { httpsPort: 47920, legacyPort: 47921, httpPort: 47922 };
const MEASURE_PORT = 47939;
const BASELINE = { 'index-Otr-UkS9.js': 1_322_212, 'index-HWePCS1b.css': 151_075 };
const GZIP_BUDGET = 480_000;
const IMMUTABLE = 'public, max-age=31536000, immutable';
const HTML_POLICY = 'no-cache, no-store, must-revalidate';
const ACCEPTED_REVISION = '09cf8db';   // step 0.1 on this branch, the edge before these asset rules

// Content types of /assets/ files by extension: the edge's types block for retained files, with charset=utf-8 where
// its charset_types adds it; the app (the fallback) adds a charset to text types only.
const TYPES = { js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', json: 'application/json',
  map: 'application/json', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  avif: 'image/avif', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', wasm: 'application/wasm' };
const EDGE_CHARSET = new Set(['text/css', 'text/javascript', 'application/json', 'image/svg+xml']);
// Retained files with these extensions get a level-9 .gz from edge-assets.py (served by gzip_static).
const COMPRESSIBLE = /\.(js|mjs|css|map|json|svg)$/;

function expectedType(uri, via) {
  const type = TYPES[uri.split('.').pop()];
  assert.ok(type, `${uri}: an asset type the edge does not declare`);
  const charset = via === '-/-' ? EDGE_CHARSET.has(type) : type.startsWith('text/');
  return charset ? `${type}; charset=utf-8` : type;
}

const secure = port => `https://${EDGE_NAME}:${port}`;
const sha256 = data => createHash('sha256').update(data).digest('hex');
const gzip = { 'accept-encoding': 'gzip' };

function withDb(file, fn) {
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout = 10000');
    return fn(db);
  } finally {
    db.close();
  }
}

function decoded(response) {
  return response.headers['content-encoding'] === 'gzip' ? gunzipSync(response.body) : response.body;
}

/** deploy/edge and scripts/edge-config.py as accepted in step 0.1, for the rollback check. */
function acceptedEdge(t) {
  const tree = path.join(edgeTmp(t), 'accepted-0.1');
  const list = spawnSync('git', ['ls-tree', '-r', '--name-only', ACCEPTED_REVISION, 'deploy/edge', 'scripts/edge-config.py'],
    { cwd: ROOT, encoding: 'utf8', timeout: 30_000 });
  assert.equal(list.status, 0, list.stderr);
  for (const file of list.stdout.split('\n').filter(Boolean)) {
    const show = spawnSync('git', ['show', `${ACCEPTED_REVISION}:${file}`], { cwd: ROOT, timeout: 30_000, maxBuffer: 16 << 20 });
    assert.equal(show.status, 0, String(show.stderr));
    mkdirSync(path.dirname(path.join(tree, file)), { recursive: true });
    writeFileSync(path.join(tree, file), show.stdout);
  }
  return path.join(tree, 'scripts', 'edge-config.py');
}

export default async function (t) {
  deferFinalSweep(t);
  const nginx = nginxBinary(t);
  const pki = makePki(t);
  const ca = pki.caPem;
  const curlTool = findCurl();
  const retained = path.join(edgeTmp(t), 'retained');
  // Release A: v2.47.1's committed frontend/dist and backend; extractRelease checks every asset against its git blob.
  const releaseA = extractRelease(RELEASE_V2_47_1, path.join(edgeTmp(t), 'release-a'));
  const build = describeBuild(releaseA.dist);
  const ASSET = build.entry;
  const files = Object.fromEntries(build.files.map(file => [file.path, readFileSync(path.join(build.dir, file.path))]));
  const lazy = build.files.map(file => file.path).filter(name => /\/SshTerminal-[^/]+\.(js|css)$/.test(name));
  t.measure('release_a', build.files.map(file => `${file.path} ${file.bytes} B (gzip -9: ${file.gzip9} B)`));
  const buildB = buildFrontend(t);
  const filesB = Object.fromEntries(buildB.files.map(file => [file.path, readFileSync(path.join(buildB.dir, file.path))]));
  t.measure('release_b', buildB.files.map(file => `${file.path} ${file.bytes} B`));

  const stubConf = renderEdge(t, { label: 'edge-stub', ...STUB_EDGE, upstreamPort: STUB_PORT, pki });
  const appConf = withMeasurementListener(renderEdge(t, { label: 'edge-app', ...APP_EDGE, upstreamPort: APP_PORT, pki, assetsRoot: retained }), MEASURE_PORT);
  const production = renderEdge(t, { label: 'production-values', serverName: 'ftlab.nvidia.com', listen: ['0.0.0.0', '[::]'], httpsPort: 443,
    legacyPort: 8000, httpPort: 80, upstreamPort: 8001, pki, workerProcesses: 'auto', assetsRoot: '/srv/lab-manager-edge/retained' });
  const validator = {};

  await t.check('the validator accepts the production render with asset retention (/srv/lab-manager-edge/retained); the measurement listener exists only in fixture files', async () => {
    const result = validate(nginx, production);
    validator.production = result.output;
    assert.equal(result.status, 0, result.output);
    const locations = readFileSync(path.join(production.confDir, 'lab-manager-locations.conf'), 'utf8');
    assert.match(locations, /location \/assets\/ \{[\s\S]*root \/srv\/lab-manager-edge\/retained;\n {4}try_files \$uri @lab_manager_assets_app;/);
    for (const name of readdirSync(production.confDir)) assert.doesNotMatch(name, /fixture/, 'no fixture file in a production render');
    assert.doesNotMatch(readFileSync(path.join(production.confDir, 'nginx.conf'), 'utf8'), /fixture|47939/);
    assert.match(readFileSync(appConf.conf, 'utf8'), /include fixture-measurement\.conf;/);
  });

  await t.check('the baseline is v2.47.1\'s committed bundle from git (exact blobs): index-Otr-UkS9.js 1,322,212 B and index-HWePCS1b.css 151,075 B (1,473,287 B)', async () => {
    for (const [name, bytes] of Object.entries(BASELINE)) {
      const blob = spawnSync('git', ['cat-file', 'blob', `${RELEASE_V2_47_1}:frontend/dist/assets/${name}`], { cwd: ROOT, timeout: 30_000, maxBuffer: 64 << 20 });
      assert.equal(blob.status, 0, String(blob.stderr));
      assert.ok(blob.stdout.equals(files[`/assets/${name}`]), `${name}: the git blob's bytes`);
      assert.equal(files[`/assets/${name}`].length, bytes, name);
    }
    assert.equal(ASSET, '/assets/index-Otr-UkS9.js');
    assert.ok(!filesB[ASSET], 'release B is another build');
  });

  const stub = await startStub(t, { port: STUB_PORT });
  const stubEdge = await startEdge(t, nginx, stubConf);
  let preview = await startPreview(t, { port: APP_PORT, accounts: true, dist: releaseA.dist, root: releaseA.root, label: 'preview-release-a' });
  const dataDir = await waitFor(() => readFileSync(preview.logFile, 'utf8').match(/^ISOLATED_PREVIEW_DATA=(.+)$/m)?.[1].trim(), 15_000, 'no preview data folder');
  const appEdge = await startEdge(t, nginx, appConf);
  validator.stub = validate(nginx, stubEdge).output;
  validator.app = validate(nginx, appEdge).output;
  const EDGE = secure(APP_EDGE.httpsPort);
  const STUB = secure(STUB_EDGE.httpsPort);
  const MEASURE = appEdge.measurement;
  const fetchAsset = async (base, uri, headers = {}) => {
    const before = logCount(appEdge, uri);
    const response = await request(`${base}${uri}`, { ca, headers });
    return { response, via: base.startsWith('https://') || base === MEASURE ? await servedBy(appEdge, uri, before) : null };
  };
  const gzipTotals = {};

  // A gzip request: compressible files are encoded (their .gz when retained, the on-the-fly filter from the app).
  const assertAsset = (response, original, { uri, via, label = uri, encoded = COMPRESSIBLE.test(uri) }) => {
    assert.equal(response.status, 200, `${label}: ${response.status}`);
    assert.equal(response.headers['cache-control'], IMMUTABLE, `${label}: Cache-Control`);
    if (COMPRESSIBLE.test(uri)) assert.match(response.headers.vary ?? '', /Accept-Encoding/i, `${label}: Vary`);
    assert.equal(response.headers['content-type'], expectedType(uri, via), `${label}: Content-Type`);
    assert.equal(response.headers['content-encoding'], encoded ? 'gzip' : undefined, `${label}: Content-Encoding`);
    assert.ok(decoded(response).equals(original), `${label}: the decoded bytes are the file`);
    assert.equal(response.headers['set-cookie'], undefined);
  };

  await t.check('before any sync, fingerprinted files come from the app with on-the-fly gzip that decodes exactly, Vary, the right types and immutable caching', async () => {
    let total = 0;
    for (const name of Object.keys(BASELINE)) {
      const uri = `/assets/${name}`;
      const { response, via } = await fetchAsset(EDGE, uri, gzip);
      assertAsset(response, files[uri], { uri, via });
      assert.equal(via, `127.0.0.1:${APP_PORT}/200`, 'served by the app');
      total += response.body.length;
    }
    gzipTotals.app_gzip_level_6 = total;
    assert.ok(total <= GZIP_BUDGET, `${total} B over ${GZIP_BUDGET}`);
  });

  await t.check('edge-assets.py sync retains release A (fingerprinted files plus .gz) and verify agrees', async () => {
    const sync = edgeAssets(['sync', '--root', retained, '--dist', build.dir, '--release', 'release-a']);
    assert.equal(sync.status, 0, sync.output);
    assert.deepEqual(JSON.parse(sync.stdout).skipped, []);
    const verify = edgeAssets(['verify', '--root', retained, '--dist', build.dir]);
    assert.equal(verify.status, 0, verify.output);
  });

  await t.check(`the baseline files as transferred by the edge from the retained copy total at most ${GZIP_BUDGET.toLocaleString('en-US')} gzip bytes and decode exactly; identity (no Accept-Encoding) and 304 revalidation work`, async () => {
    let total = 0;
    for (const name of Object.keys(BASELINE)) {
      const uri = `/assets/${name}`;
      const { response, via } = await fetchAsset(EDGE, uri, gzip);
      assertAsset(response, files[uri], { uri, via });
      assert.equal(via, '-/-', 'served from the retained copy');
      assert.equal(Number(response.headers['content-length']), response.body.length);
      total += response.body.length;
      const identity = await fetchAsset(EDGE, uri);
      assertAsset(identity.response, files[uri], { uri, via: identity.via, label: `${name} (identity)`, encoded: false });
      assert.equal(Number(identity.response.headers['content-length']), BASELINE[name]);
      const again = await request(`${EDGE}${uri}`, { ca, headers: { ...gzip, 'if-none-match': response.headers.etag } });
      assert.deepEqual([again.status, again.headers['cache-control'], again.body.length], [304, IMMUTABLE, 0], `${name}: 304`);
    }
    gzipTotals.retained_gzip_level_9 = total;
    t.measure('baseline_gzip_bytes', { ...gzipTotals, identity: 1_473_287, budget: GZIP_BUDGET });
    assert.ok(total <= GZIP_BUDGET, `${total} B over ${GZIP_BUDGET}`);
  });

  await t.check('lazy chunks (SshTerminal JS and CSS) are compressed, decode exactly and are immutable', async () => {
    assert.equal(lazy.length, 2, `lazy chunks: ${lazy}`);
    for (const uri of lazy) {
      const { response, via } = await fetchAsset(EDGE, uri, gzip);
      assertAsset(response, files[uri], { uri, via });
      assert.equal(via, '-/-');
    }
  });

  await t.check('a missing fingerprinted file is the app\'s 404, never immutable', async () => {
    const { response, via } = await fetchAsset(EDGE, '/assets/index-ZZZZZZZZ.js', gzip);
    assert.equal(response.status, 404);
    assert.notEqual(response.headers['cache-control'], IMMUTABLE);
    assert.equal(via, `127.0.0.1:${APP_PORT}/404`);
  });

  await t.check('the app page keeps its no-store policy unchanged and is neither compressed nor immutable', async () => {
    for (const route of ['/', '/?tab=display', '/index.html']) {
      const response = await request(`${EDGE}${route}`, { ca, headers: gzip });
      assert.equal(response.status, 200, route);
      assert.equal(response.headers['cache-control'], HTML_POLICY, route);
      assert.equal(response.headers['content-encoding'], undefined, route);
      assert.match(response.headers['content-type'], /^text\/html/);
      assert.ok(response.text.includes(ASSET));
    }
  });

  await t.check('a private answer (signed-in /api/auth/status renewing its cookie, /api/me) is not compressed and not immutable', async () => {
    const login = await request(`${EDGE}/api/auth/login`, { method: 'POST', ca, body: JSON.stringify({ username: 'admin', password: PREVIEW_PASSWORD, remember: true }),
      headers: { 'content-type': 'application/json', origin: EDGE, ...gzip } });
    assert.equal(login.status, 200);
    assert.equal(login.headers['content-encoding'], undefined);
    const token = login.headers['set-cookie'][0].split(';')[0].split('=')[1];
    withDb(path.join(dataDir, 'preview.db'), db => db.prepare('UPDATE user_sessions SET renewed_at = renewed_at - 7200 WHERE token_hash = ?').run(sha256(token)));
    const status = await request(`${EDGE}/api/auth/status`, { ca, headers: { cookie: `dcim_session=${token}`, ...gzip } });
    assert.equal(status.status, 200);
    assert.ok(status.headers['set-cookie']?.some(cookie => cookie.startsWith('dcim_session=')), 'the session cookie was renewed');
    assert.equal(status.headers['content-encoding'], undefined);
    assert.equal(status.headers['cache-control'], 'no-store');
    const me = await request(`${EDGE}/api/me`, { ca, headers: { cookie: `dcim_session=${token}`, ...gzip } });
    assert.equal(me.status, 200);
    assert.equal(me.headers['content-encoding'], undefined);
    assert.notEqual(me.headers['cache-control'], IMMUTABLE);
  });

  await t.check('under /assets/ only a plain 200 for a fingerprinted name is immutable: never with a Set-Cookie, for an HTML fallback, an error, or a name without a fingerprint', async () => {
    const plain = await request(`${STUB}/assets/plain-AAAAAAAA.js`, { ca, headers: gzip });
    assert.deepEqual([plain.status, plain.headers['cache-control'], plain.headers['content-encoding']], [200, IMMUTABLE, 'gzip']);
    for (const [name, status] of [['cookie-AAAAAAAA.js', 200], ['page-AAAAAAAA.js', 200], ['boom-AAAAAAAA.js', 500], ['notfingerprinted.js', 200]]) {
      const response = await request(`${STUB}/assets/${name}`, { ca, headers: gzip });
      assert.equal(response.status, status, name);
      assert.equal(response.headers['cache-control'], undefined, `${name}: no Cache-Control from the edge`);
    }
    assert.equal(stub.state.last.url, '/assets/notfingerprinted.js');
  });

  await t.check('command equivalent: curl --cacert "$CA" -sS -H "Accept-Encoding: gzip" -D - -o /dev/null "$EDGE$ASSET"', async () => {
    const args = ['--cacert', pki.ca, '-sS', '-H', 'Accept-Encoding: gzip', '-D', '-', '-o', NULL_DEVICE, `${EDGE}${ASSET}`];
    let result = curl(curlTool, args, { resolve: [APP_EDGE.httpsPort] });
    let note = '';
    if (result.status !== 0 && /revocation/i.test(result.stderr) && curlTool.backend === 'Schannel') {
      result = curl(curlTool, ['--ssl-revoke-best-effort', ...args], { resolve: [APP_EDGE.httpsPort] });
      note = ' (Schannel cannot check revocation for the private test CA: --ssl-revoke-best-effort, chain and name still validated)';
    }
    writeArtifact(t, 'curl.txt', [`curl: ${curlTool.version}${note}`, `EDGE=${EDGE}`, `CA=${pki.ca}`, `ASSET=${ASSET}`,
      '$ curl --cacert "$CA" -sS -H "Accept-Encoding: gzip" -D - -o /dev/null "$EDGE$ASSET"', `# argv: ${result.argv.join(' ')}`,
      `# exit ${result.status}`, result.stdout.trim(), result.stderr.trim(), ''].join('\n'));
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^HTTP\/1\.1 200 OK\r?$/m);
    assert.match(result.stdout, /^Content-Encoding: gzip\r?$/mi);
    assert.match(result.stdout, /^Vary: Accept-Encoding\r?$/mi);
    assert.match(result.stdout, /^Cache-Control: public, max-age=31536000, immutable\r?$/mi);
    t.measure('curl_asset', result.stdout.split(/\r?\n/).filter(line => /^(HTTP\/|content-(type|encoding|length)|cache-control|vary):?/i.test(line)).join(' | ') + note);
  });

  // The app in Microsoft Edge through the measurement listener, as an admin; the /assets/ files it loaded, each of them
  // gzip and immutable.
  const loadedInEdge = async (search, ready) => {
    const login = await request(`http://127.0.0.1:${APP_PORT}/api/auth/login`, { method: 'POST', body: JSON.stringify({ username: 'admin', password: PREVIEW_PASSWORD }),
      headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${APP_PORT}` } });
    const token = login.headers['set-cookie'][0].split(';')[0].split('=')[1];
    const edgeBrowser = await launchIsolated(t, { engine: 'msedge', origin: MEASURE, allowWrites: [] });
    try {
      await edgeBrowser.context.addCookies([{ name: 'dcim_session', value: token, url: MEASURE }]);
      const assets = [];
      const tab = await edgeBrowser.newPage();
      tab.setDefaultTimeout(30_000);
      tab.on('response', response => {
        if (new URL(response.url()).pathname.startsWith('/assets/')) assets.push(response);
      });
      await tab.goto(`${MEASURE}/${search}`);
      await ready(tab);
      for (const response of assets) {
        const headers = await response.allHeaders();
        assert.deepEqual([response.status(), headers['content-encoding'], headers['cache-control']], [200, 'gzip', IMMUTABLE], response.url());
      }
      return assets.map(response => new URL(response.url()).pathname);
    } finally {
      await edgeBrowser.browser.close();
    }
  };

  await t.check('the test-only measurement listener (plain HTTP, 127.0.0.1:47939) serves the same snippets: Microsoft Edge, signed in, loads release A with every /assets/ file gzip and immutable', async () => {
    const page = await request(`${MEASURE}/`, { headers: gzip });
    assert.deepEqual([page.status, page.headers['cache-control'], page.headers['content-encoding']], [200, HTML_POLICY, undefined]);
    const loaded = await loadedInEdge('?tab=dashboard', tab => tab.locator('.account-menu-toggle span').filter({ hasText: 'Admin' }).waitFor());
    assert.ok(loaded.length >= 2, `${loaded.length} asset responses`);
  });

  await t.check('after a release switch (app on release B = this checkout, sync B) release A\'s entry and lazy chunks are still served from the retained copy, the ones B no longer has included; every B file is served with its type', async () => {
    await preview.stop();
    preview = await startPreview(t, { port: APP_PORT, accounts: true, dist: buildB.dir, label: 'preview-release-b' });
    const sync = edgeAssets(['sync', '--root', retained, '--dist', buildB.dir, '--release', 'release-b']);
    assert.equal(sync.status, 0, sync.output);
    assert.deepEqual(JSON.parse(sync.stdout).conflicts, [], 'a name both releases use has the same bytes in both');
    const page = await request(`${EDGE}/`, { ca });
    assert.ok(page.text.includes(buildB.entry) && !page.text.includes(ASSET), 'the app page is release B');
    let onlyInA = 0;
    for (const uri of [ASSET, ...lazy]) {
      const direct = await request(`http://127.0.0.1:${APP_PORT}${uri}`);
      // B keeps a file of A only under the same name with the same bytes (fingerprints); otherwise the app has lost it.
      assert.equal(direct.status, filesB[uri] ? 200 : 404, `${uri}: the app (release B) ${filesB[uri] ? 'shares it' : 'no longer has it'}`);
      if (!filesB[uri]) onlyInA += 1;
      const { response, via } = await fetchAsset(EDGE, uri, gzip);
      assertAsset(response, files[uri], { uri, via, label: `${uri} (release A)` });
      assert.equal(via, '-/-');
    }
    assert.ok(!filesB[ASSET] && onlyInA >= 2, `A's entry and its SSH chunk exist only in the retained copy (${onlyInA} files)`);
    for (const uri of Object.keys(filesB)) {
      const { response, via } = await fetchAsset(EDGE, uri, gzip);
      assertAsset(response, filesB[uri], { uri, via, label: `${uri} (release B)` });
      assert.equal(via, '-/-', `${uri}: served from the retained copy after the sync`);
    }
    const verify = edgeAssets(['verify', '--root', retained, '--dist', buildB.dir]);
    assert.equal(verify.status, 0, verify.output);
    const prune = edgeAssets(['prune', '--root', retained, '--dry-run']);
    assert.equal(prune.status, 0, prune.output);
    assert.deepEqual(JSON.parse(prune.stdout).deleted, [], 'the default policy keeps both releases');
    t.measure('retained_files', readdirSync(path.join(retained, 'assets')).length);
  });

  await t.check('release B in Microsoft Edge the same way: the Lab page loads with its own part and the one stylesheet, every /assets/ file gzip and immutable', async () => {
    const loaded = await loadedInEdge('?tab=lab', async tab => {
      await shown(tab, 'lab');
      assert.equal(await account(tab).getAttribute('aria-label'), 'Account: Lab Admin, Admin');
    });
    const labPage = Object.values(buildB.manifest).find(part => part.isDynamicEntry && part.name === 'LabPage');
    const needed = [buildB.entry, ...buildB.styles, `/${labPage.file}`];
    assert.equal(buildB.styles.length, 1, 'one stylesheet');
    assert.deepEqual(needed.filter(uri => !loaded.includes(uri)), [], `loaded: ${loaded}`);
  });

  await t.check('rollback: the step 0.1 rules rendered, validated and reloaded stop compression and immutable caching; rendering this step again, validating and reloading brings them back', async () => {
    const plainAsset = `${STUB}/assets/plain-AAAAAAAA.js`;
    const renderWith = script => {
      const result = spawnSync(pythonPath(), [script, 'render', '--replace', '--prefix', stubConf.prefix, '--server-name', EDGE_NAME,
        '--listen', '127.0.0.1', '--https-port', String(STUB_EDGE.httpsPort), '--legacy-port', String(STUB_EDGE.legacyPort),
        '--http-port', String(STUB_EDGE.httpPort), '--upstream-port', String(STUB_PORT), '--cert', pki.cert, '--key', pki.key,
        '--worker-processes', '1'], { encoding: 'utf8', timeout: 120_000, windowsHide: true });
      assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
      const valid = validate(nginx, stubEdge);
      assert.equal(valid.status, 0, valid.output);
      const reloaded = stubEdge.reload();
      assert.equal(reloaded.status, 0, reloaded.output);
    };
    renderWith(acceptedEdge(t));
    await waitFor(async () => (await request(plainAsset, { ca, headers: gzip })).headers['cache-control'] === undefined, 20_000, 'the 0.1 rules did not take over');
    const before = await request(plainAsset, { ca, headers: gzip });
    assert.deepEqual([before.status, before.headers['content-encoding']], [200, undefined]);
    renderWith(path.join(ROOT, 'scripts', 'edge-config.py'));
    await waitFor(async () => (await request(plainAsset, { ca, headers: gzip })).headers['cache-control'] === IMMUTABLE, 20_000, 'the asset rules did not come back');
  });

  writeArtifact(t, 'validator.txt', Object.entries(validator).map(([label, output]) => `## ${label}\n${output}\n`).join('\n'));
  t.measure('validator', Object.fromEntries(Object.entries(validator).map(([label, output]) => [label, /test is successful/.test(output) ? 'syntax is ok; test is successful' : output])));
  t.note('the measurement listener is fixture-only (fixture-measurement.conf, fixture-nginx.conf next to the rendered files); tests/upgrade/edge/measure.mjs starts it for tests/upgrade/lighthouse.mjs --target-origin');
}
