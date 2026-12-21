// Step 1.5 (F3a): what loads before the sign-in form is usable, and what loads after it.
// Microsoft Edge against the guarded preview on 47814 (temporary build, temporary data, DCIM_FIXTURE_ONE_PLACE=1). The
// Vite manifest names every chunk; the gzip size is zlib level 9 of the built file (lib/build.mjs).
//   - Cold load of the sign-in page: every script requested until the username and password fields are enabled and
//     focusable (and while the form then sits idle), including modulepreload links, sums to at most 150,000 gzip-9
//     bytes, and each is the entry or one of its static imports: no part of the signed-in app loads before sign-in.
//   - After sign-in: the signed-in app loads; a temporary password loads only the password change; a backend without
//     accounts (legacy) loads the app at once; a session that ends keeps the page mounted under the sign-in.
// Only GETs and the sign-in itself reach the fixture from the browser; nothing else is written.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { launchIsolated, playwright } from '../lib/browser.mjs';
import { buildFrontend } from '../lib/build.mjs';
import { sleep, waitFor } from '../lib/common.mjs';
import { PREVIEW_PASSWORD, startPreview } from '../lib/preview.mjs';

const PORT = 47814;
const BUDGET = 150_000;
const WRITES = [/^POST \/api\/auth\/login$/];

// The build's chunks: file -> { file, raw, gzip9, key (manifest), name, entry, dynamic, imports (files, static) }.
function describeChunks(build) {
  const sizes = new Map(build.files.map(file => [file.path, file]));
  const manifest = build.manifest;
  assert.ok(manifest, 'the build writes a Vite manifest');
  const chunks = new Map();
  for (const [key, item] of Object.entries(manifest)) {
    if (!item.file.endsWith('.js')) continue;
    const file = `/${item.file}`;
    const size = sizes.get(file);
    assert.ok(size, `${file} is in the build`);
    const known = chunks.get(file);
    const label = item.src ?? `${item.name} (${item.isDynamicEntry ? 'lazy entry' : 'shared'})`;
    chunks.set(file, {
      file, raw: size.bytes, gzip9: size.gzip9, key: known && !known.key.includes('(') ? known.key : label, name: item.name,
      entry: !!item.isEntry || !!known?.entry, dynamic: !!item.isDynamicEntry || !!known?.dynamic,
      imports: (item.imports || []).map(k => `/${manifest[k].file}`),
      dynamicImports: (item.dynamicImports || []).map(k => `/${manifest[k].file}`),
    });
  }
  return chunks;
}

// The chunk of a lazily imported source file. Vite keys a dynamic entry by its source, or by "_<file>" when the
// chunk also carries modules other chunks import (then only its name says which entry it is).
function chunkOf(build, src) {
  const manifest = build.manifest;
  const name = src.split('/').pop().replace(/\.\w+$/, '');
  const item = manifest[src] ?? Object.values(manifest).find(entry => entry.isDynamicEntry && entry.name === name && !entry.src);
  assert.ok(item?.isDynamicEntry, `${src} is a lazy chunk of this build`);
  return `/${item.file}`;
}

function staticClosure(chunks, roots) {
  const seen = new Set();
  const visit = file => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const next of chunks.get(file)?.imports || []) visit(next);
  };
  roots.forEach(visit);
  return seen;
}

// Every script a page requests: { at, path, type }. Same-origin /assets/*.js only (the build's chunks).
function scriptLog(page, origin) {
  const log = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.origin === origin && url.pathname.startsWith('/assets/') && url.pathname.endsWith('.js')) {
      log.push({ at: Date.now(), path: url.pathname, type: request.resourceType() });
    }
  });
  return log;
}

const unique = list => [...new Set(list)];
const nameOf = (chunks, file) => chunks.get(file)?.key ?? file;

async function signInForm(page) {
  const user = page.locator('input[name="username"]');
  const pass = page.locator('input[name="password"]');
  await user.waitFor({ state: 'visible' });
  await waitFor(async () => (await user.isEnabled()) && (await pass.isEnabled()), 10_000, 'the sign-in fields are not enabled');
  for (const [field, name] of [[pass, 'password'], [user, 'username']]) {
    await field.focus();
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('name')), name, `${name} takes the focus`);
  }
  return { user, pass };
}

async function signInWith(page, username) {
  const { user, pass } = await signInForm(page);
  await user.fill(username);
  await pass.fill(PREVIEW_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

const dashboard = page => page.getByRole('heading', { name: 'Dashboard', exact: true });

export default async function (t) {
  const build = buildFrontend(t, { label: 'chunks' });
  const chunks = describeChunks(build);
  const entry = `/${build.manifest['index.html'].file}`;
  assert.equal(entry, build.entry, 'index.html loads the manifest entry');
  const initial = staticClosure(chunks, [entry]);
  const dynamicEntries = [...chunks.values()].filter(c => c.dynamic).map(c => c.file);
  const shell = chunkOf(build, 'src/AuthenticatedApp.jsx');
  const manifestArtifact = {
    entry, budget: BUDGET,
    chunks: [...chunks.values()].sort((a, b) => b.gzip9 - a.gzip9).map(({ file, key, raw, gzip9, entry: isEntry, dynamic, imports }) =>
      ({ file, key, raw, gzip9, entry: isEntry, dynamic, imports, initial: initial.has(file) })),
    requested: {},
  };
  const saveManifest = () => writeFileSync(t.artifact('chunks-manifest.json'), JSON.stringify(manifestArtifact, null, 2));
  saveManifest();
  t.measure('entry', { file: entry, raw: chunks.get(entry).raw, gzip9: chunks.get(entry).gzip9 });
  t.measure('signedInApp', { file: shell, raw: chunks.get(shell).raw, gzip9: chunks.get(shell).gzip9 });

  const { origin } = await startPreview(t, { port: PORT, dist: build.dir, env: { DCIM_FIXTURE_ONE_PLACE: '1' } });
  const lab = await launchIsolated(t, { engine: 'msedge', origin, allowWrites: WRITES });
  const page = await lab.newPage();
  page.setDefaultTimeout(15_000);
  const scripts = scriptLog(page, origin);
  const apiGets = [];
  const everything = [];
  page.on('request', request => {
    const url = new URL(request.url());
    everything.push({ at: Date.now(), method: request.method(), path: url.pathname, type: request.resourceType() });
    if (request.method() === 'GET' && url.pathname.startsWith('/api/')) apiGets.push(url.pathname);
  });

  await t.check('Cold sign-in page: every script until the form is usable is the entry or its static imports, within 150,000 gzip-9 bytes', async () => {
    const started = Date.now();
    await page.goto(`${origin}/`);
    await signInForm(page);
    const usableAt = Date.now();
    const untilUsable = scripts.filter(s => s.at <= usableAt);
    await page.waitForLoadState('networkidle');
    await sleep(2000);   // the form sits idle: nothing more may load by itself
    const whileShown = unique(scripts.map(s => s.path));
    const counted = unique([...whileShown, ...build.preloads]);
    const total = counted.reduce((sum, file) => sum + (chunks.get(file)?.gzip9 ?? Number.NaN), 0);
    const trace = untilUsable.map(s => ({ ms: s.at - started, path: s.path, type: s.type, key: nameOf(chunks, s.path),
      raw: chunks.get(s.path)?.raw, gzip9: chunks.get(s.path)?.gzip9 }));
    const requests = everything.filter(r => r.at <= usableAt).map(r => ({ ms: r.at - started, method: r.method, path: r.path, type: r.type }));
    writeFileSync(t.artifact('sign-in-trace.json'), JSON.stringify({ usableMs: usableAt - started, trace, requests, whileShown,
      preloads: build.preloads, total, budget: BUDGET }, null, 2));
    manifestArtifact.requested.signIn = whileShown.map(file => nameOf(chunks, file));
    t.measure('signInTrace', { usableMs: usableAt - started, scripts: trace.map(s => `${s.path} ${s.gzip9}`), total });
    for (const file of counted) assert.ok(chunks.has(file), `${file} is a chunk of this build`);
    assert.ok(Number.isFinite(total) && total <= BUDGET, `scripts before sign-in: ${total} gzip-9 bytes (budget ${BUDGET})`);
    assert.deepEqual(whileShown.filter(file => !initial.has(file)), [], 'only the entry and its static imports');
    assert.deepEqual(whileShown.filter(file => dynamicEntries.includes(file)), [], 'no lazy part before sign-in');
    assert.ok(whileShown.includes(entry));
  });

  await t.check('One stylesheet before sign-in, as before; no lazy part but the terminal brings its own', async () => {
    assert.equal(build.styles.length, 1, 'index.html links one stylesheet');
    const own = Object.values(build.manifest).filter(item => item.css?.length && !item.isEntry).map(item => item.src ?? item.name);
    assert.deepEqual(own, ['src/pages/SshTerminal.jsx'], 'only the terminal (xterm.css) loads styles later, as it did');
    t.measure('stylesheet', { file: build.styles[0], bytes: build.files.find(file => file.path === build.styles[0])?.bytes });
  });

  await t.check('Signing in loads the signed-in app once; the dashboard needs no other lazy part', async () => {
    const from = scripts.length;
    await signInWith(page, 'admin');
    await dashboard(page).waitFor();
    await page.waitForLoadState('networkidle');
    const loaded = unique(scripts.slice(from).map(s => s.path));
    manifestArtifact.requested.signedInDashboard = loaded.map(file => nameOf(chunks, file));
    t.measure('signedInDashboard', loaded.map(file => `${nameOf(chunks, file)} ${chunks.get(file)?.gzip9}`));
    assert.ok(loaded.includes(shell), 'the signed-in app');
    const parts = loaded.filter(file => dynamicEntries.includes(file) && file !== shell);
    assert.deepEqual(parts.map(file => nameOf(chunks, file)), [], 'no page, Admin page or dialog loads for the dashboard');
    assert.equal(apiGets.filter(p => p === '/api/version').length, 1, 'App mounted once');
  });

  await t.check('A session that ends keeps the page mounted under the sign-in; signing in again keeps its input', async () => {
    const search = page.getByLabel('Search devices', { exact: true });
    await search.fill('PDU 0');
    await page.locator('header').first().evaluate(element => { element.dataset.chunksMark = 'kept'; });
    const from = scripts.length;
    const versions = apiGets.filter(p => p === '/api/version').length;
    await page.evaluate(() => window.dispatchEvent(new Event('dcim-session-expired')));
    const overlay = page.getByRole('dialog', { name: /Lab Manager/ });
    await overlay.getByRole('alert').filter({ hasText: 'Your session ended' }).waitFor();
    assert.equal(await page.locator('[inert] input[aria-label="Search devices"]').count(), 1, 'the page stays, inert');
    await overlay.locator('input[name="password"]').fill(PREVIEW_PASSWORD);
    await overlay.getByRole('button', { name: 'Sign in', exact: true }).click();
    await overlay.waitFor({ state: 'detached' });
    assert.equal(await search.inputValue(), 'PDU 0', 'unsaved input kept');
    assert.equal(await page.locator('header[data-chunks-mark="kept"]').count(), 1, 'the same header element');
    await page.waitForLoadState('networkidle');
    assert.deepEqual(unique(scripts.slice(from).map(s => s.path)), [], 'nothing loads again');
    assert.equal(apiGets.filter(p => p === '/api/version').length, versions, 'App was not mounted again');
  });

  await t.check('A temporary password loads only the password change after sign-in, not the signed-in app', async () => {
    const api = await playwright().request.newContext({ baseURL: origin });
    try {
      const admin = await api.post('/api/auth/login', { data: { username: 'admin', password: PREVIEW_PASSWORD } });
      assert.equal(admin.status(), 200);
      const { csrf_token: csrf } = await admin.json();
      const made = await api.post('/api/users', { headers: { 'X-DCIM-CSRF': csrf },
        data: { name: 'QA Chunks', username: 'qachunks', role: 'Viewer', password: 'qa-chunks-only-1' } });
      assert.equal(made.status(), 201, 'a fixture user with a temporary password');
    } finally {
      await api.dispose();
    }
    const context = await lab.browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
    try {
      await context.route('**/*', route => (new URL(route.request().url()).origin === origin ? route.fallback() : route.abort('blockedbyclient')));
      const fresh = await context.newPage();
      fresh.setDefaultTimeout(15_000);
      fresh.on('pageerror', error => t.unexpected('pageerror', error.message));
      fresh.on('console', message => { if (message.type() === 'error') t.unexpected('console', message.text()); });
      const log = scriptLog(fresh, origin);
      await fresh.goto(`${origin}/`);
      const { user, pass } = await signInForm(fresh);
      const before = unique(log.map(s => s.path));
      await user.fill('qachunks');
      await pass.fill('qa-chunks-only-1');
      await fresh.getByRole('button', { name: 'Sign in', exact: true }).click();
      await fresh.getByRole('heading', { name: 'Change your temporary password', exact: true }).waitFor();
      await fresh.waitForLoadState('networkidle');
      const after = unique(log.map(s => s.path)).filter(file => !before.includes(file));
      const pages = chunkOf(build, 'src/pages/AccountPages.jsx');
      manifestArtifact.requested.passwordChange = after.map(file => nameOf(chunks, file));
      assert.ok(after.includes(pages), 'the account pages');
      assert.ok(!after.includes(shell), 'the signed-in app is not loaded for the password change');
    } finally {
      await context.close();
    }
  });

  await t.check('A backend without accounts (legacy: /api/auth/status answered by the page itself) shows the app at once', async () => {
    const legacy = await lab.newPage();
    legacy.setDefaultTimeout(15_000);
    const log = scriptLog(legacy, origin);
    // An older VM answers unknown paths with the page (200, text/html): AccountsProvider reads that as legacy mode.
    await legacy.route(`${origin}/api/auth/status`, route => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html>' }));
    try {
      await legacy.goto(`${origin}/?tab=dashboard`);
      await dashboard(legacy).waitFor();
      assert.equal(await legacy.locator('input[name="password"]').count(), 0, 'no sign-in');
      assert.equal(await legacy.locator('.account-menu-toggle').count(), 0, 'no user menu');
      assert.ok(unique(log.map(s => s.path)).includes(shell));
    } finally {
      await legacy.close();
    }
  });

  manifestArtifact.measured = new Date().toISOString();
  saveManifest();
}
