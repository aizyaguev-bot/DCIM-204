// Step 1.5 (F3a): what loads before the sign-in form is usable, and what loads after it.
// Microsoft Edge against the guarded preview on 47814 (temporary build, temporary data, DCIM_FIXTURE_ONE_PLACE=1). The
// Vite manifest names every chunk; the gzip size is zlib level 9 of the built file (lib/build.mjs).
//   - Cold load of the sign-in page: every script requested until the username and password fields are enabled and
//     focusable (and while the form then sits idle), including modulepreload links, and the stylesheet sum to at most
//     150,000 gzip-9 bytes, and each script is the entry or one of its static imports: no part of the signed-in app
//     loads before sign-in.
//   - After sign-in: the signed-in app and its start page, the Lab page, load and nothing else; a temporary password
//     loads only the password change; a backend without accounts (legacy) loads the app at once; a session that ends
//     keeps the page mounted under the sign-in.
//   - One stylesheet for everything (build.cssCodeSplit false in vite.config.js): no page brings styles later.
//   - Every page opened cold by its link loads the signed-in app and only its own part (the lab display only for
//     ?tab=display); window, ?add=server, display and old (?tab=racks) links; Back / Forward and going from page to page
//     keep the bar, the providers, open windows and dialogs and what was typed while a page loads.
//   - The add-server dialog is one lazy chunk, not fetched with the Lab page, whose own form needs none of it.
//   - A missing chunk (answered 404 by the case: a page, the signed-in app, the add-server dialog) and a tab left open
//     across releases (the preview's folder is switched from build A to build B on disk, with and without A's files
//     kept): the part says it could not load, the rest of the page stays, nothing is sent again, Try again / Reload page
//     recover; with A's files kept the old tab keeps working.
// Only GETs and the sign-in itself reach the fixture from the browser; nothing else is written.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { launchIsolated, playwright } from '../lib/browser.mjs';
import { buildFrontend, describeBuild } from '../lib/build.mjs';
import { ROOT, sleep, waitFor } from '../lib/common.mjs';
import { PREVIEW_PASSWORD, startPreview } from '../lib/preview.mjs';
import { account, bar, choose, goTo, PAGES, shown } from '../lib/site.mjs';

const PORT = 47814;
const BUDGET = 150_000;
const WRITES = [/^POST \/api\/auth\/login$/];
// The recovery checks make chunks fail on purpose: the browser logs the 404 and React logs the PartLoadError it shows.
const EXPECTED_FAILURES = [/^Failed to load resource: the server responded with a status of 404 \(Not Found\)$/,
  /^PartLoadError: Lab Manager could not load part of the page: /];

// Another release of the same source: Vite with different file names (release "a"), so none of its hashed files is
// one of the current build's, as after a real release.
function buildRelease(t, label) {
  const frontend = path.join(ROOT, 'frontend');
  const outDir = path.join(t.tmp, `release-${label}`);
  const vite = pathToFileURL(path.join(frontend, 'node_modules', 'vite', 'dist', 'node', 'index.js')).href;
  const script = path.join(t.tmp, `build-${label}.mjs`);
  const names = `assets/[name]-${label}-[hash]`;
  writeFileSync(script, `import { build } from ${JSON.stringify(vite)};\nawait build(${JSON.stringify({
    root: frontend, configFile: path.join(frontend, 'vite.config.js'), logLevel: 'error',
    build: { outDir, emptyOutDir: true, manifest: true,
      rollupOptions: { output: { entryFileNames: `${names}.js`, chunkFileNames: `${names}.js`, assetFileNames: `${names}[extname]` } } },
  })});\n`);
  const result = spawnSync(process.execPath, [script], { cwd: frontend, encoding: 'utf8', windowsHide: true, timeout: 180_000 });
  if (result.status !== 0) throw new Error(`release ${label} build failed:\n${(result.stderr || result.stdout || '').slice(-2000)}`);
  return describeBuild(outDir);
}

// What the preview serves from its folder (read on every request): index.html of one build, the assets of some.
function serve(dir, { index, assets }) {
  const target = path.join(dir, 'assets');
  mkdirSync(target, { recursive: true });
  const keep = new Set(assets.flatMap(build => build.files.map(file => path.basename(file.path))));
  for (const name of readdirSync(target)) if (!keep.has(name)) rmSync(path.join(target, name));
  for (const build of assets) for (const file of build.files) copyFileSync(path.join(build.dir, file.path), path.join(target, path.basename(file.path)));
  copyFileSync(path.join(index.dir, 'index.html'), path.join(dir, 'index.html'));
}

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

const banner = page => page.getByRole('banner');
const search = page => page.getByRole('combobox', { name: 'Search the lab', exact: true });
// The page the bar says this is: a link, or the menu the page is in.
const current = page => bar(page).locator('[aria-current="page"]').innerText();
const loadingStatus = (page, what) => page.locator('main[aria-busy="true"] [role="status"]').filter({ hasText: `Loading ${what}…` });
const writesSince = (requests, from) => requests.slice(from).filter(r => !['GET', 'HEAD', 'OPTIONS'].includes(r.method))
  .map(r => `${r.method} ${new URL(r.url).pathname}`);
const mark = element => element.evaluate(el => { el.dataset.chunksMark = 'kept'; });
const addServerFrom = async page => choose(page, page.locator('[data-page="equipment"] [data-action="add"]'), 'server');
// Holds one asset's response until release(): the part is visibly loading meanwhile.
async function hold(page, url) {
  const gate = Promise.withResolvers();
  const handler = async route => { await gate.promise; return route.fallback(); };
  await page.route(url, handler);
  return { release: () => gate.resolve(), undo: async () => { gate.resolve(); await page.unroute(url, handler); } };
}

// Each page, opened cold by its link: what is on the screen then, and the lazy part it needs.
const LINKS = [
  ...Object.entries(PAGES).map(([key, { search: at, source }]) => [key, `/${at}`, source, page => shown(page, key)]),
  ['a rack, by the address of the old Racks page', '/?tab=racks&rack=Rack-02', PAGES.lab.source, async page => {
    await shown(page, 'lab');
    await page.locator('[data-dock="rack"]').getByRole('heading', { name: 'Rack-02', exact: true }).waitFor();
    assert.deepEqual([...new URL(page.url()).searchParams], [['tab', 'lab'], ['open', 'rack:Rack-02']], 'the address of today');
  }],
  ['the SSH terminal', '/?tab=ssh&server=opt11', 'src/pages/SshTerminal.jsx', page => page.getByRole('heading', { name: 'OPT11', level: 1, exact: true }).waitFor()],
  ['the lab display', '/?tab=display', 'src/pages/LabDisplay.jsx', async page => {
    await page.locator('.ld-conn-state').waitFor();
    assert.equal(await bar(page).count(), 0, 'the display alone');
  }],
];

export default async function (t) {
  const build = buildFrontend(t, { label: 'chunks' });
  const chunks = describeChunks(build);
  const entry = `/${build.manifest['index.html'].file}`;
  assert.equal(entry, build.entry, 'index.html loads the manifest entry');
  const initial = staticClosure(chunks, [entry]);
  const dynamicEntries = [...chunks.values()].filter(c => c.dynamic).map(c => c.file);
  const shell = chunkOf(build, 'src/AuthenticatedApp.jsx'), start = chunkOf(build, PAGES.lab.source);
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
  t.measure('startPage', { file: start, raw: chunks.get(start).raw, gzip9: chunks.get(start).gzip9 });

  // The preview serves a folder of this case, so a release can be swapped in on disk while pages stay open.
  const served = path.join(t.tmp, 'served');
  serve(served, { index: build, assets: [build] });
  const { origin } = await startPreview(t, { port: PORT, dist: served, env: { DCIM_FIXTURE_ONE_PLACE: '1' } });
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

  await t.check('Cold sign-in page: every script until the form is usable is the entry or its static imports; with the stylesheet within 150,000 gzip-9 bytes', async () => {
    const started = Date.now();
    await page.goto(`${origin}/`);
    await signInForm(page);
    const usableAt = Date.now();
    const untilUsable = scripts.filter(s => s.at <= usableAt);
    await page.waitForLoadState('networkidle');
    await sleep(2000);   // the form sits idle: nothing more may load by itself
    const whileShown = unique(scripts.map(s => s.path));
    const counted = unique([...whileShown, ...build.preloads]);
    // The styles of every page are in the one stylesheet, so they all come before the form does.
    const styles = build.files.filter(file => build.styles.includes(file.path)).reduce((sum, file) => sum + file.gzip9, 0);
    const total = styles + counted.reduce((sum, file) => sum + (chunks.get(file)?.gzip9 ?? Number.NaN), 0);
    const trace = untilUsable.map(s => ({ ms: s.at - started, path: s.path, type: s.type, key: nameOf(chunks, s.path),
      raw: chunks.get(s.path)?.raw, gzip9: chunks.get(s.path)?.gzip9 }));
    const requests = everything.filter(r => r.at <= usableAt).map(r => ({ ms: r.at - started, method: r.method, path: r.path, type: r.type }));
    writeFileSync(t.artifact('sign-in-trace.json'), JSON.stringify({ usableMs: usableAt - started, trace, requests, whileShown,
      preloads: build.preloads, total, budget: BUDGET }, null, 2));
    manifestArtifact.requested.signIn = whileShown.map(file => nameOf(chunks, file));
    t.measure('signInTrace', { usableMs: usableAt - started, scripts: trace.map(s => `${s.path} ${s.gzip9}`), styles, total });
    for (const file of counted) assert.ok(chunks.has(file), `${file} is a chunk of this build`);
    assert.ok(Number.isFinite(total) && styles > 0 && total <= BUDGET, `scripts and styles before sign-in: ${total} gzip-9 bytes (budget ${BUDGET})`);
    assert.deepEqual(whileShown.filter(file => !initial.has(file)), [], 'only the entry and its static imports');
    assert.deepEqual(whileShown.filter(file => dynamicEntries.includes(file)), [], 'no lazy part before sign-in');
    assert.ok(whileShown.includes(entry));
  });

  await t.check('One stylesheet, before sign-in: no page brings styles of its own later', async () => {
    assert.equal(build.styles.length, 1, 'index.html links one stylesheet');
    assert.deepEqual(build.files.filter(file => file.path.endsWith('.css')).map(file => file.path), build.styles, 'the build has no other');
    assert.deepEqual(Object.values(build.manifest).filter(item => item.css?.length).map(item => item.src ?? item.name), [], 'no part names one');
    const { bytes, gzip9 } = build.files.find(file => file.path === build.styles[0]);
    t.measure('stylesheet', { file: build.styles[0], bytes, gzip9 });
  });

  await t.check('Signing in loads the signed-in app once, with its start page (the Lab page) and no other part', async () => {
    const from = scripts.length, signedIn = Date.now();
    await signInWith(page, 'admin');
    await shown(page, 'lab');
    const shownAt = Date.now();
    await page.waitForLoadState('networkidle');
    const loaded = unique(scripts.slice(from).map(s => s.path));
    manifestArtifact.requested.signedIn = loaded.map(file => nameOf(chunks, file));
    t.measure('signedIn', { shownMs: shownAt - signedIn, scripts: loaded.map(file => `${nameOf(chunks, file)} ${chunks.get(file)?.gzip9}`) });
    assert.ok(loaded.includes(shell), 'the signed-in app');
    const parts = loaded.filter(file => dynamicEntries.includes(file) && file !== shell);
    assert.deepEqual(parts.map(file => nameOf(chunks, file)), [nameOf(chunks, start)], 'the Lab page; no other page, Admin page or dialog');
    assert.equal(apiGets.filter(p => p === '/api/version').length, 1, 'App mounted once');
  });

  await t.check('A session that ends keeps the page mounted under the sign-in; signing in again keeps its input', async () => {
    await page.locator('[data-action="add-server"]').click();
    const name = page.locator('[data-dock="free"]').getByLabel('Name', { exact: true });
    await name.fill('QA-UNSAVED');
    await mark(banner(page));
    const from = scripts.length;
    const versions = apiGets.filter(p => p === '/api/version').length;
    await page.evaluate(() => window.dispatchEvent(new Event('dcim-session-expired')));
    const overlay = page.getByRole('dialog', { name: 'Sign in to Lab Manager again', exact: true });
    await overlay.getByRole('alert').filter({ hasText: 'Your session ended' }).waitFor();
    assert.equal(await page.locator('[inert] [data-dock="free"]').count(), 1, 'the page stays, inert');
    await overlay.locator('input[name="password"]').fill(PREVIEW_PASSWORD);
    await overlay.getByRole('button', { name: 'Sign in', exact: true }).click();
    await overlay.waitFor({ state: 'detached' });
    assert.equal(await name.inputValue(), 'QA-UNSAVED', 'unsaved input kept');
    assert.equal(await page.locator('header[data-chunks-mark="kept"]').count(), 1, 'the same bar');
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
      await legacy.goto(`${origin}/?tab=lab`);
      await shown(legacy, 'lab');
      assert.equal(await legacy.locator('input[name="password"]').count(), 0, 'no sign-in');
      assert.equal(await account(legacy).count(), 0, 'no user menu');
      assert.ok(unique(log.map(s => s.path)).includes(shell));
    } finally {
      await legacy.close();
    }
  });

  // ── every page by its link, cold (a new tab; routing keeps the browser cache off) ──────────────────────────────
  const assistant = chunkOf(build, 'src/components/assistant/AssistantPanel.jsx');
  let assistantShown = false;
  for (const [key, link, part, ready] of LINKS) {
    await t.check(`Cold link ${link}: ${key} shows; only the signed-in app and ${part.split('/').pop()} load`, async () => {
      const cold = await lab.newPage();
      cold.setDefaultTimeout(20_000);
      const log = scriptLog(cold, origin);
      try {
        await cold.goto(`${origin}${link}`);
        await ready(cold);
        await cold.waitForLoadState('networkidle');
        const loaded = unique(log.map(s => s.path));
        if (key === 'lab') assistantShown = loaded.includes(assistant);
        const partFile = chunkOf(build, part);
        const allowed = staticClosure(chunks, [entry, shell, partFile, ...(assistantShown ? [assistant] : [])]);
        manifestArtifact.requested[key] = { link, scripts: loaded.map(file => nameOf(chunks, file)),
          gzip9: loaded.reduce((sum, file) => sum + chunks.get(file).gzip9, 0) };
        assert.ok(loaded.includes(shell), 'the signed-in app');
        assert.ok(loaded.includes(partFile), `${part} loads`);
        assert.deepEqual(loaded.filter(file => !allowed.has(file)).map(file => nameOf(chunks, file)), [], 'no other part loads');
      } finally {
        await cold.close();
      }
    });
  }
  t.measure('perPage', Object.fromEntries(Object.entries(manifestArtifact.requested).filter(([, value]) => value.link)
    .map(([key, value]) => [key, value.gzip9])));
  saveManifest();

  await t.check('Window link over a lazy page: the window shows while Equipment loads and is the same window once it has', async () => {
    const p = await lab.newPage();
    p.setDefaultTimeout(20_000);
    const held = await hold(p, `${origin}${chunkOf(build, PAGES.inventory.source)}`);
    try {
      await p.goto(`${origin}/?tab=inventory&srv=opt11`);
      const win = p.locator('[data-window="server"]');
      await win.locator('h2', { hasText: 'OPT11' }).waitFor();
      // The page behind an open window is aria-hidden (WindowBackdrop), so the status is found by its markup.
      await p.locator('[data-window-backdrop] main[aria-busy="true"] [role="status"]').filter({ hasText: 'Loading Equipment…' }).waitFor();
      await mark(win);
      held.release();
      await p.locator('main[data-page="equipment"]').waitFor({ state: 'attached' });
      assert.equal(await p.locator('[data-window="server"][data-chunks-mark="kept"]').count(), 1, 'the same window element');
      assert.equal(new URL(p.url()).searchParams.get('srv'), 'opt11');
      await p.goto(`${origin}/?tab=power&open=dev:pdu1`);
      await p.locator('[data-window="pdu"]').waitFor();
      await p.locator('main[data-page="power"]').waitFor({ state: 'attached' });
    } finally {
      await held.undo();
      await p.close();
    }
  });

  await t.check('?add=server&rack= opens the add-server dialog on that rack; Cancel drops add= and sends nothing', async () => {
    const p = await lab.newPage();
    p.setDefaultTimeout(20_000);
    const from = lab.requests.length;
    try {
      await p.goto(`${origin}/?tab=lab&add=server&rack=Rack-05`);
      const dialog = p.getByRole('dialog', { name: 'Add a server to Rack-05', exact: true });
      await dialog.locator('[data-ask="place"] input:checked[value^="Rack-05."]').waitFor({ state: 'attached' });
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await dialog.waitFor({ state: 'detached' });
      assert.equal(new URL(p.url()).searchParams.has('add'), false);
      await shown(p, 'lab');
      assert.deepEqual(writesSince(lab.requests, from), []);
    } finally {
      await p.close();
    }
  });

  await t.check('Lab display in the bar opens the lab display alone in a new tab; it loads LabDisplay, not the pages', async () => {
    const p = await lab.newPage();
    p.setDefaultTimeout(20_000);
    try {
      await p.goto(`${origin}/?tab=lab`);
      await shown(p, 'lab');
      const link = banner(p).getByRole('link', { name: 'Lab display', exact: true });
      assert.equal(await link.getAttribute('href'), '/?tab=display');
      assert.equal(await link.getAttribute('target'), '_blank');
      const opened = lab.context.waitForEvent('page');
      await link.click();
      const tv = await opened;
      const log = scriptLog(tv, origin);
      await tv.locator('.ld-conn-state').waitFor({ timeout: 20_000 });
      await tv.waitForLoadState('networkidle');
      const loaded = unique(log.map(s => s.path));
      const display = chunkOf(build, 'src/pages/LabDisplay.jsx');
      // The new tab may have fetched the entry before this listener was attached; the lazy parts come later.
      assert.ok(loaded.includes(display), 'the lab display');
      const allowed = staticClosure(chunks, [entry, shell, display]);
      assert.deepEqual(loaded.filter(file => !allowed.has(file)).map(file => nameOf(chunks, file)), []);
      await tv.close();
    } finally {
      await p.close();
    }
  });

  await t.check('From page to page, Back and Forward keep the bar and App, Back brings a page\'s search back; a page loading shows a labelled status', async () => {
    const p = await lab.newPage();
    p.setDefaultTimeout(20_000);
    let versionReads = 0;
    p.on('request', request => { if (new URL(request.url()).pathname === '/api/version') versionReads += 1; });
    const from = lab.requests.length;
    const held = await hold(p, `${origin}${chunkOf(build, PAGES.inventory.source)}`);
    try {
      await p.goto(`${origin}/?tab=lab`);
      await shown(p, 'lab');
      await search(p).fill('OPT1');
      await mark(banner(p));
      await goTo(p, 'inventory');
      await loadingStatus(p, 'Equipment').waitFor();
      assert.equal(await current(p), 'Equipment', 'the bar says where this is while the page loads');
      held.release();
      await shown(p, 'inventory');
      assert.equal(await search(p).inputValue(), '', 'a new page starts with an empty search');
      await goTo(p, 'power');
      await shown(p, 'power');
      assert.equal(await current(p), 'Power');
      await p.goBack();
      await shown(p, 'inventory');
      assert.equal(new URL(p.url()).searchParams.get('tab'), 'inventory');
      await p.goBack();
      await shown(p, 'lab');
      assert.equal(await search(p).inputValue(), 'OPT1', 'the search of this page is back');
      await p.goForward();
      await shown(p, 'inventory');
      await p.goForward();
      await shown(p, 'power');
      assert.equal(await p.locator('header[data-chunks-mark="kept"]').count(), 1, 'the same bar throughout');
      assert.equal(versionReads, 1, 'App mounted once');
      assert.deepEqual(writesSince(lab.requests, from), []);
    } finally {
      await held.undo();
      await p.close();
    }
  });

  await t.check('An open dialog and its input stay while a page loads under it (Back onto a page not loaded yet)', async () => {
    const p = await lab.newPage();
    p.setDefaultTimeout(20_000);
    const from = lab.requests.length;
    const held = await hold(p, `${origin}${chunkOf(build, 'src/pages/ScanView.jsx')}`);
    try {
      await p.goto(`${origin}/?tab=inventory`);
      await shown(p, 'inventory');
      await addServerFrom(p);
      const dialog = p.locator('[data-dialog="add-server"]');
      await dialog.getByLabel('Name', { exact: true }).fill('QA-UNSAVED');
      await mark(dialog);
      await p.evaluate(() => {
        history.pushState({ tab: 'scan', view: { kind: 'dashboard' } }, '', '/?tab=scan');
        history.pushState({ tab: 'inventory', view: { kind: 'dashboard' } }, '', '/?tab=inventory');
        history.back();
      });
      await p.locator('main[aria-busy="true"] [role="status"]').filter({ hasText: 'Loading Scan & Track…' }).waitFor();
      assert.equal(await p.locator('[data-dialog="add-server"][data-chunks-mark="kept"]').count(), 1, 'the same dialog while Scan loads');
      held.release();
      await p.locator('main h1', { hasText: 'Scan & Track' }).waitFor({ state: 'attached' });
      assert.equal(await p.locator('[data-dialog="add-server"][data-chunks-mark="kept"]').count(), 1, 'the same dialog once Scan is shown');
      assert.equal(await dialog.getByLabel('Name', { exact: true }).inputValue(), 'QA-UNSAVED', 'its input kept');
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await dialog.waitFor({ state: 'detached' });
      assert.deepEqual(writesSince(lab.requests, from), []);
    } finally {
      await held.undo();
      await p.close();
    }
  });
  const addServer = chunkOf(build, 'src/server/AddServerDialog.jsx');
  await t.check('Add server: neither the Lab page nor its own form fetches the dialog; a phone\'s Menu and Equipment\'s Add share one chunk', async () => {
    const p = await lab.newPage();
    p.setDefaultTimeout(20_000);
    const log = scriptLog(p, origin);
    const from = lab.requests.length;
    const dialog = p.locator('[data-dialog="add-server"]');
    try {
      await p.goto(`${origin}/?tab=lab`);
      await shown(p, 'lab');
      await p.locator('[data-action="add-server"]').click();
      await p.locator('[data-dock="free"] [data-action="create-server"]').waitFor();
      await p.waitForLoadState('networkidle');
      assert.equal(log.filter(s => s.path === addServer).length, 0, 'not fetched with the Lab page');
      await p.getByRole('button', { name: 'Close the details', exact: true }).click();
      await p.setViewportSize({ width: 390, height: 844 });
      await choose(p, 'Menu', 'add-server');
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await dialog.waitFor({ state: 'detached' });
      await p.setViewportSize({ width: 1440, height: 1000 });
      await goTo(p, 'inventory');
      await addServerFrom(p);
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await dialog.waitFor({ state: 'detached' });
      assert.equal(log.filter(s => s.path === addServer).length, 1, 'fetched once, for both');
      assert.deepEqual(writesSince(lab.requests, from), []);
    } finally {
      await p.close();
    }
  });
  await lab.browser.close();

  // ── failed loads, in a browser that expects their 404s and the errors React logs for them ─────────────────────
  const rec = await launchIsolated(t, { engine: 'msedge', origin, allowWrites: WRITES, expectConsole: EXPECTED_FAILURES });
  const admin = await rec.context.request.post(`${origin}/api/auth/login`, { data: { username: 'admin', password: PREVIEW_PASSWORD } });
  assert.equal(admin.status(), 200);
  const failedPart = (page, title) => page.getByRole('alert').filter({ hasText: title });

  await t.check('A missing page chunk: the page says so in its place; the bar stays, Back works; nothing is sent; Try again loads it', async () => {
    const p = await rec.newPage();
    p.setDefaultTimeout(20_000);
    const monitoring = `${origin}${chunkOf(build, PAGES.monitoring.source)}`;
    let missing = true, asked = 0;
    await p.route(monitoring, route => { asked += 1; return missing ? route.fulfill({ status: 404, body: 'Not Found' }) : route.fallback(); });
    try {
      await p.goto(`${origin}/?tab=lab`);
      await shown(p, 'lab');
      await search(p).fill('OPT1');
      await mark(banner(p));
      const from = rec.requests.length;
      await goTo(p, 'monitoring');
      const alert = failedPart(p, 'Ping monitor could not load.');
      await alert.waitFor();
      assert.match(await alert.innerText(), /Nothing was sent\./);
      for (const name of ['Try again', 'Reload page']) await alert.getByRole('button', { name, exact: true }).waitFor();
      assert.equal(await current(p), 'Equipment');
      assert.equal(await p.locator('header[data-chunks-mark="kept"]').count(), 1, 'the bar stays');
      await p.goBack();
      await shown(p, 'lab');
      assert.equal(await search(p).inputValue(), 'OPT1', 'the search of the Lab page is back');
      await goTo(p, 'monitoring');
      await alert.waitFor();
      missing = false;
      await alert.getByRole('button', { name: 'Try again', exact: true }).click();
      await shown(p, 'monitoring');
      assert.equal(await p.locator('header[data-chunks-mark="kept"]').count(), 1);
      assert.ok(asked >= 2, `the chunk was asked for again (${asked})`);
      assert.deepEqual(writesSince(rec.requests, from), [], 'nothing is sent again');
    } finally {
      await p.close();
    }
  });

  await t.check('A missing signed-in app chunk: the screen says so after the session check; Try again loads the app', async () => {
    const p = await rec.newPage();
    p.setDefaultTimeout(20_000);
    let missing = true;
    await p.route(`${origin}${shell}`, route => (missing ? route.fulfill({ status: 404, body: 'Not Found' }) : route.fallback()));
    try {
      await p.goto(`${origin}/?tab=lab`);
      await p.getByRole('heading', { name: 'Lab Manager could not load.', level: 1, exact: true }).waitFor();
      assert.match(await p.getByRole('alert').innerText(), /^The connection may have dropped, or a new version .+ Nothing was sent\.$/);
      missing = false;
      await p.getByRole('button', { name: 'Try again', exact: true }).click();
      await shown(p, 'lab');
    } finally {
      await p.close();
    }
  });

  await t.check('A missing add-server dialog chunk: the dialog says so with Close, Reload page and Try again; nothing is sent', async () => {
    const p = await rec.newPage();
    p.setDefaultTimeout(20_000);
    let missing = true;
    await p.route(`${origin}${addServer}`, route => (missing ? route.fulfill({ status: 404, body: 'Not Found' }) : route.fallback()));
    try {
      await p.goto(`${origin}/?tab=inventory`);
      await shown(p, 'inventory');
      const from = rec.requests.length;
      await addServerFrom(p);
      const failed = p.getByRole('alertdialog', { name: 'Add server could not load.' });
      await failed.waitFor();
      for (const name of ['Close', 'Reload page', 'Try again']) await failed.getByRole('button', { name, exact: true }).waitFor();
      await failed.getByRole('button', { name: 'Close', exact: true }).click();
      await failed.waitFor({ state: 'detached' });
      await shown(p, 'inventory');
      await addServerFrom(p);
      await failed.waitFor();
      missing = false;
      await failed.getByRole('button', { name: 'Try again', exact: true }).click();
      const dialog = p.locator('[data-dialog="add-server"]');
      await dialog.waitFor();
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await dialog.waitFor({ state: 'detached' });
      assert.deepEqual(writesSince(rec.requests, from), [], 'nothing is sent');
    } finally {
      await p.close();
    }
  });

  const release = buildRelease(t, 'a');
  const releaseEntry = `/${release.manifest['index.html'].file}`;
  const releasePower = chunkOf(release, PAGES.power.source);
  const ownFiles = new Set(build.files.map(file => file.path));
  assert.ok(!release.files.some(file => ownFiles.has(file.path)), 'release A shares no file name with release B');
  t.measure('releases', { a: releaseEntry, b: entry });

  await t.check('A tab left open across releases (A replaced by B, A\'s files gone): the part says so, nothing is replayed, Reload page opens B', async () => {
    serve(served, { index: release, assets: [release] });
    const p = await rec.newPage();
    p.setDefaultTimeout(20_000);
    const log = scriptLog(p, origin);
    try {
      await p.goto(`${origin}/?tab=lab`);
      await shown(p, 'lab');
      assert.ok(log.some(s => s.path === releaseEntry), 'the page runs release A');
      await search(p).fill('OPT1');
      await mark(banner(p));
      serve(served, { index: build, assets: [build] });
      const from = rec.requests.length;
      await goTo(p, 'power');
      const alert = failedPart(p, 'Power could not load.');
      await alert.waitFor();
      await alert.getByRole('button', { name: 'Try again', exact: true }).click();
      await alert.waitFor();
      await waitFor(() => log.filter(s => s.path === releasePower).length >= 2, 5000, 'A\'s Power chunk was not asked for twice');
      await p.goBack();
      await shown(p, 'lab');
      assert.equal(await search(p).inputValue(), 'OPT1', 'the search of the Lab page is back');
      assert.equal(await p.locator('header[data-chunks-mark="kept"]').count(), 1, 'the bar stays');
      assert.deepEqual(writesSince(rec.requests, from), [], 'nothing is sent again');
      await goTo(p, 'power');
      const reloadedAt = log.length;
      await alert.getByRole('button', { name: 'Reload page', exact: true }).click();
      await shown(p, 'power');
      assert.equal(new URL(p.url()).searchParams.get('tab'), 'power');
      assert.ok(log.slice(reloadedAt).some(s => s.path === entry), 'the reloaded page runs release B');
      assert.deepEqual(writesSince(rec.requests, from), []);
    } finally {
      serve(served, { index: build, assets: [build] });
      await p.close();
    }
  });

  await t.check('A tab left open across releases with A\'s files kept (as the edge does): the old tab keeps working', async () => {
    serve(served, { index: release, assets: [release] });
    const p = await rec.newPage();
    p.setDefaultTimeout(20_000);
    const log = scriptLog(p, origin);
    try {
      await p.goto(`${origin}/?tab=lab`);
      await shown(p, 'lab');
      serve(served, { index: build, assets: [build, release] });
      const from = log.length;
      await goTo(p, 'power');
      await shown(p, 'power');
      await goTo(p, 'monitoring');
      await shown(p, 'monitoring');
      const after = unique(log.slice(from).map(s => s.path));
      assert.ok(after.includes(releasePower), 'A\'s Power chunk');
      assert.deepEqual(after.filter(file => ownFiles.has(file)), [], 'nothing of B is mixed in');
      assert.equal(await failedPart(p, 'could not load').count(), 0);
    } finally {
      serve(served, { index: build, assets: [build] });
      await p.close();
    }
  });

  manifestArtifact.measured = new Date().toISOString();
  saveManifest();
}
