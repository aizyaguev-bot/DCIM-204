#!/usr/bin/env node
// Standalone, loopback-only evidence. Never persist raw LHRs, headers or browser profiles.
import { fork } from 'node:child_process';
import { copyFileSync, existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { ROOT, killTree } from './lib/common.mjs';
import { installEgressGuard } from './lib/egress-guard.mjs';
import { PREVIEW_PASSWORD, PREVIEW_VERSION, startPreview } from './lib/preview.mjs';
import { extractRelease } from './lib/release.mjs';
import { PAGES } from './lib/site.mjs';

let blocked = '';
installEgressGuard(() => { blocked = 'node'; });

// The pages of the report, as lib/site.mjs has them. `was` is the page of a release with tabs at the top (up to v2.48.0)
// that did the same, so that both can be compared: its address, its tab and its content (not just the frame of the page).
// Any alert fails, but for the one that says why no monitoring runs: the isolated preview never runs it.
const TABS = {
  lab: { was: ['?tab=dashboard', 'Dashboard', 'main.device-page .device-grid'] },
  inventory: { was: ['?tab=inventory', 'Manage', 'main[data-page="manage"][aria-busy="false"]'] },
  power: { was: ['?tab=power', 'Power', 'main.device-page .device-grid'] },
  consoles: { was: ['?tab=consoles', 'Consoles', 'main.device-page .device-grid'] },
  monitoring: {
    alert: 'Monitoring is switched off in the server configuration, so no checks run. Ask a lab administrator to switch it on.',
    was: ['?tab=monitoring', 'Ping Monitor', 'main h1',
      'Monitoring is turned off in the server configuration, so no checks run. Ask a lab administrator to enable it.'],
  },
};
const MAIN_TABS = Object.keys(TABS);
const TIMEOUT_MS = 240_000;
const BROWSER_FLAGS = [
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost, EXCLUDE [::1]',
  '--proxy-server=http://127.0.0.1:9', '--disable-background-networking',
  '--disable-component-update', '--no-pings', '--disable-domain-reliability', '--disable-sync',
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--disable-quic',
];
const FLAGS = {
  formFactor: 'mobile', throttlingMethod: 'simulate', onlyCategories: ['performance', 'accessibility'],
  // This zero-weight diagnostic would navigate away and back after the measured load.
  skipAudits: ['bf-cache'], disableStorageReset: true, enableErrorReporting: false, logLevel: 'silent', output: 'json',
};

// Only our own diagnostic strings may cross the worker boundary or reach the console.
class EvidenceError extends Error {}
function check(ok, message) {
  if (!ok) throw new EvidenceError(message);
}
function diagnostic(error) {
  if (error instanceof EvidenceError) return error.message;
  const frames = error.stack?.match(/[\w.-]+\.m?js:\d+:\d+/g)?.slice(0, 5);
  return `unexpected ${error.code ?? error.name} (${frames?.join(', ') || 'no location'})`;
}

function loopback(value) {
  const url = new URL(value);
  check(['http:', 'https:'].includes(url.protocol) &&
    ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
    !url.username && !url.password && url.href === `${url.origin}/`,
  '--target-origin must be a bare loopback HTTP(S) origin');
  return url.origin;
}

// Whether a build has the tabs at the top: only then its code names them.
const hasTabs = dist => readdirSync(path.join(dist, 'assets')).some(name =>
  name.endsWith('.js') && readFileSync(path.join(dist, 'assets', name), 'utf8').includes('app-tabs'));

/** What is measured: { search, name (the active tab, or the heading), content, alert }. */
function pageOf(tab, old) {
  const { alert, was: [search, name, content, oldAlert] } = TABS[tab];
  return old ? { search, name, content, alert: oldAlert } : { search: PAGES[tab].search, name: PAGES[tab].h1, content: PAGES[tab].ready, alert };
}

// Runs in the page after the measured load: what is on the screen.
function onScreen({ content, old }) {
  const text = el => el?.innerText.replace(/\s+/g, ' ').trim() ?? '';
  const one = selector => document.querySelector(selector);
  return {
    name: old ? text(one('.app-tabs [aria-current="page"]')) : one('h1 [aria-label]')?.getAttribute('aria-label') ?? text(one('h1')),
    content: text(one(content)).length > 0,
    signedIn: old ? text(one('.account-menu-toggle span')) === 'Admin' : !!one('header.sh-bar'),
    covered: !!one(old ? '.auth-panel, #whats-new-heading' : '#sign-in-title, [role="dialog"], [role="alertdialog"]'),
    alerts: [...document.querySelectorAll('[role="alert"]')].map(alert => alert.textContent.trim()),
  };
}

async function session(preview, target) {
  const options = { redirect: 'error', signal: AbortSignal.timeout(15_000) };
  const version = await fetch(`${target}/api/version`, options);
  check(version.ok && (await version.json()).version === PREVIEW_VERSION, 'target is not the isolated preview');
  // Send credentials only to the preview we started, never to a user-supplied listener.
  const login = await fetch(`${preview}/api/auth/login`, {
    ...options, method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: PREVIEW_PASSWORD, remember: false }),
  });
  const cookie = login.headers.getSetCookie().find(s => s.startsWith('dcim_session='))?.split(';')[0];
  check(login.ok && cookie, 'fixture sign-in failed');
  const status = await fetch(`${target}/api/auth/status`, { ...options, headers: { Cookie: cookie } });
  const auth = await status.json();
  check(status.ok && auth.mode === 'accounts' && auth.user?.username === 'admin' && auth.user.role === 'Admin',
    'target did not recognize the isolated admin session');
  return cookie.slice('dcim_session='.length);
}

function metrics(lhr, target, url) {
  check(lhr && !lhr.runtimeError && lhr.finalDisplayedUrl === url, 'Lighthouse navigation failed or redirected');
  const { audits, categories } = lhr;
  const network = audits['network-requests']?.details;
  check(network?.items?.length, 'missing Lighthouse network evidence');
  // Vite inlines small images. data: entries have no network destination or wire bytes.
  const requests = network.items.filter(r => !(r.url.startsWith('data:') && r.transferSize === 0));
  check(requests.every(r => new URL(r.url).origin === target), 'off-origin request in Lighthouse report');
  check(requests.some(r => r.resourceType === 'Document' && r.url === url && r.statusCode === 200) &&
    requests.some(r => new URL(r.url).pathname === '/api/auth/status' && r.statusCode === 200),
  'missing successful document or authentication request');
  check(requests.every(r => r.statusCode >= 200 && r.statusCode < 400), 'HTTP error during measured load');
  const scripts = requests.filter(r => r.resourceType === 'Script');
  // Lighthouse normalizes request times to the first renderer event, not navigationStart.
  // Both absolute timestamps are microseconds; networkRequestTime is relative milliseconds.
  const loadMs = (audits.metrics.details.items[0].observedLoadTs - network.debugData.networkStartTimeTs) / 1000;
  check(loadMs > 0 && scripts.length && scripts.every(r => Number.isFinite(r.networkRequestTime) && r.finished),
    'missing script timing or observed load event');
  const bytes = rows => rows.reduce((sum, r) => sum + r.transferSize, 0);
  const values = {
    performance: Math.round(categories.performance.score * 100),
    lcpMs: audits['largest-contentful-paint'].numericValue,
    fcpMs: audits['first-contentful-paint'].numericValue,
    tbtMs: audits['total-blocking-time'].numericValue,
    cls: audits['cumulative-layout-shift'].numericValue,
    speedIndexMs: audits['speed-index'].numericValue,
    accessibility: Math.round(categories.accessibility.score * 100),
    totalBytes: bytes(requests), scriptBytes: bytes(scripts), requests: requests.length,
    initialJsBytes: bytes(scripts.filter(r => r.networkRequestTime < loadMs)),
  };
  check(Object.values(values).every(Number.isFinite) && categories.performance.score != null &&
    categories.accessibility.score != null && values.initialJsBytes > 0, 'incomplete Lighthouse metrics');
  const a11y = categories.accessibility.auditRefs.map(ref => audits[ref.id]);
  check(a11y.every(a => a && a.scoreDisplayMode !== 'error'), 'accessibility audit error');
  const failingAccessibility = a11y.filter(a => a.score != null && a.score < 1).map(a => a.id).sort();
  return { ...values, failingAccessibility };
}

async function measure({ target, tab, old, token, profileDir }) {
  const want = pageOf(tab, old);
  const { default: lighthouse } = await import('lighthouse');
  const { launch } = await import('puppeteer-core');
  const executablePath = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA]
    .filter(Boolean).map(dir => path.join(dir, 'Microsoft', 'Edge', 'Application', 'msedge.exe')).find(existsSync);
  check(executablePath, 'Microsoft Edge not installed');
  process.send({ stage: 'launching Edge' });
  const pattern = target.replace('[::1]', '[\\:\\:1]');
  const browser = await launch({
    executablePath, userDataDir: profileDir, headless: true, pipe: true, defaultViewport: null,
    args: [...BROWSER_FLAGS], allowlist: [`${pattern}/*`, 'about:*', 'data:*'],
  });
  try {
    // The UA reduces the version to 159.0.0.0; CDP's product retains the exact build.
    const product = await browser.version();
    const version = product.replace(/^Edg\//, '');
    process.send({ stage: 'preparing page' });
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    const cdp = await page.createCDPSession();
    let unexpected = false;
    page.on('request', request => {
      const u = request.url();
      if (!u.startsWith('data:') && u !== 'about:blank' && new URL(u).origin !== target) unexpected = true;
    });
    page.on('pageerror', () => { unexpected = true; });
    process.send({ stage: 'setting session' });
    await page.setBypassServiceWorker(true);
    await cdp.send('Network.setCookie', {
      url: target, name: 'dcim_session', value: token, httpOnly: true, sameSite: 'Lax', path: '/',
      secure: target.startsWith('https:'),
    });
    await page.evaluateOnNewDocument((origin, version) => {
      if (location.origin === origin) localStorage.setItem('dcim.seenVersion', version);
    }, target, PREVIEW_VERSION);
    const url = `${target}/${want.search}`;
    // A newly created incognito context has no disk cache or prior navigations.
    // Evict the in-memory HTTP cache as Lighthouse does, then allow normal
    // deduplication within this single load. Do not clear other browser contexts.
    process.send({ stage: 'clearing HTTP cache' });
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: false });
    process.send({ stage: 'measuring navigation' });
    const { lhr } = await lighthouse(url, { ...FLAGS }, undefined, page);
    process.send({ stage: 'validating evidence' });
    const sample = metrics(lhr, target, url);
    const now = await page.evaluate(onScreen, { content: want.content, old });
    const named = want.name instanceof RegExp ? want.name.test(now.name) : now.name === want.name;
    check(named && now.content && now.signedIn && !now.covered && now.alerts.every(alert => alert === want.alert) && page.url() === url,
      'expected signed-in tab not rendered, or modal/error visible');
    check(!unexpected && !blocked, 'unexpected browser request, page error or blocked egress');
    const { formFactor, screenEmulation, throttlingMethod, throttling, emulatedUserAgent } = lhr.configSettings;
    const profile = {
      browser: 'Microsoft Edge', version, product, executablePath,
      flags: browser.process().spawnargs.slice(1).filter(arg => !arg.startsWith('--user-data-dir=')),
      lighthouse: lhr.lighthouseVersion, formFactor, screenEmulation, throttlingMethod, throttling, emulatedUserAgent,
      storage: 'fresh incognito context, HTTP cache cleared, dcim.seenVersion seeded',
      audits: FLAGS,
    };
    return { sample, profile };
  } finally {
    process.send({ stage: 'closing Edge' });
    await browser.close();
  }
}

// One supervised process per navigation. Even a wedged audit cannot stall the
// parent's deadline. The session is passed only over IPC, not argv or environment.
function timedSample(input) {
  return new Promise((resolve, reject) => {
    const child = fork(import.meta.filename, [], {
      detached: process.platform !== 'win32', stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    let result;
    let stage = 'starting worker';
    const stop = () => killTree(child);
    process.once('exit', stop);
    const timer = setTimeout(() => {
      stop();
      reject(new EvidenceError(`Lighthouse exceeded ${TIMEOUT_MS / 1000}s while ${stage}`));
    }, TIMEOUT_MS);
    child.on('message', message => {
      if (message.stage) {
        stage = message.stage;
        console.log(`  ${stage}`);
      } else result = message;
    });
    child.once('error', reject);
    child.once('close', code => {
      clearTimeout(timer);
      process.off('exit', stop);
      if (code === 0 && result?.sample) resolve(result);
      else reject(new EvidenceError(result?.error || 'Lighthouse worker failed'));
    });
    child.send(input);
  });
}

function medians(samples) {
  const entries = Object.keys(samples[0]).filter(key => key !== 'failingAccessibility').map(key => {
    const values = samples.map(s => s[key]).sort((a, b) => a - b);
    return [key, (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2];
  });
  return Object.fromEntries(entries);
}

function markdown(report) {
  const { label, runs, profile, tabs } = report;
  const lines = [
    `# Lighthouse: ${label}`, '',
    `${profile.browser} ${profile.version}, Lighthouse ${profile.lighthouse}, mobile simulated; ${runs} cold run(s) per tab.`,
    `Main tabs: ${MAIN_TABS.join(', ')}. Target: ${report.target}. App: ${report.app ?? 'this checkout'}.`, '',
    '| Tab | Perf | LCP ms | FCP ms | TBT ms | CLS | SI ms | A11y | Total B | Script B | Requests | Initial JS B | Failed accessibility audits (any run) |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|',
  ];
  for (const [tab, { address, median: m, samples }] of Object.entries(tabs)) {
    const failed = [...new Set(samples.flatMap(s => s.failingAccessibility))].sort();
    lines.push(`| ${tab} (${address}) | ${m.performance} | ${m.lcpMs.toFixed(1)} | ${m.fcpMs.toFixed(1)} | ${m.tbtMs.toFixed(1)} | ${m.cls.toFixed(4)} | ${m.speedIndexMs.toFixed(1)} | ${m.accessibility} | ${m.totalBytes} | ${m.scriptBytes} | ${m.requests} | ${m.initialJsBytes} | ${failed.join(', ') || '—'} |`);
  }
  return lines.join('\n') + '\n';
}

async function run(args) {
  const { values } = parseArgs({ args, options: Object.fromEntries(
    ['label', 'dist', 'release', 'runs', 'tabs', 'port', 'target-origin', 'out'].map(key => [key, { type: 'string' }])) });
  const { label } = values;
  // --dist: a built frontend served by this checkout's backend. --release <commit>: that release's own backend and
  // committed frontend/dist (today's VM: v2.47.1), extracted byte for byte.
  check(label && /^[\w.-]+$/.test(label) && (values.dist || values.release) && !(values.dist && values.release),
    'run requires --label <name> and either --dist <built directory> or --release <full commit SHA>');
  check(!values.release || /^[0-9a-f]{40}$/.test(values.release), '--release must be a full commit SHA');
  check(!values.dist || (existsSync(path.join(path.resolve(values.dist), 'index.html')) && existsSync(path.join(path.resolve(values.dist), 'assets'))),
    'missing built frontend');
  check(!existsSync(path.join(ROOT, '.env')), 'refusing to run with a .env');
  const runs = Number(values.runs ?? 3);
  const port = Number(values.port ?? 47830);
  const tabs = values.tabs?.split(',') ?? MAIN_TABS;
  check(Number.isSafeInteger(runs) && runs > 0, '--runs must be a positive integer');
  check(Number.isInteger(port) && port >= 47830 && port <= 47839, '--port must be 47830-47839');
  check(tabs.every(t => MAIN_TABS.includes(t)) && new Set(tabs).size === tabs.length, 'invalid or duplicate tab');
  const target = loopback(values['target-origin'] ?? `http://127.0.0.1:${port}`);
  const started = new Date().toISOString();
  const out = path.resolve(values.out ?? path.join(ROOT, '.verify-upgrade', 'lighthouse',
    `${label}-${started.replace(/[:.]/g, '-')}`));
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'verify-lighthouse-'));
  const release = values.release ? extractRelease(values.release, path.join(tmp, 'release')) : null;
  const dist = release ? release.dist : path.resolve(values.dist);
  const old = hasTabs(dist);
  const report = { label, started, app: release ? `release ${values.release}` : 'this checkout', dist: release ? 'committed frontend/dist' : dist,
    target, fixture: PREVIEW_VERSION, mainTabs: MAIN_TABS, runs, tabs: {} };
  const cleanup = [];
  let cleaned = false;
  const t = {
    tmp, artifact: name => path.join(tmp, name), defer: fn => cleanup.push(fn),
    unexpected: (kind, detail) => {
      const operation = detail.match(/"kind":\s*"(\w+)"/)?.[1];
      blocked = `preview ${kind} ${operation ?? ''}`;
    },
  };
  try {
    const { origin } = await startPreview(t, { port, accounts: true, dist, root: release?.root, env: { TEMP: tmp, TMP: tmp, TMPDIR: tmp } });
    const token = await session(origin, target);
    for (const tab of tabs) {
      const samples = [];
      for (let i = 1; i <= runs; i++) {
        console.log(`${tab} ${i}/${runs}`);
        const result = await timedSample({ target, tab, old, token, profileDir: path.join(tmp, `${tab}-${i}`) });
        report.profile ??= result.profile;
        check(isDeepStrictEqual(report.profile, result.profile), 'browser or Lighthouse profile changed mid-run');
        samples.push(result.sample);
      }
      report.tabs[tab] = { address: pageOf(tab, old).search, samples, median: medians(samples) };
    }
  } finally {
    try {
      for (const stop of cleanup.reverse()) await stop();
      const egress = path.join(tmp, `preview-${port}-egress.jsonl`);
      if (existsSync(egress)) {
        await mkdir(out, { recursive: true });
        copyFileSync(egress, path.join(out, 'blocked-egress.jsonl'));
        console.error(`Blocked preview egress: ${out}`);
      }
    } finally {
      try {
        rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
        cleaned = true;
      } catch {
        console.error(`Failed to remove temporary profile: ${tmp}`);
      }
    }
  }
  check(!blocked, `blocked egress during verification (${blocked})`);
  check(cleaned, 'temporary profile cleanup failed');
  await mkdir(out, { recursive: true });
  await writeFile(path.join(out, 'summary.json'), JSON.stringify(report, null, 2) + '\n');
  await writeFile(path.join(out, 'summary.md'), markdown(report));
  console.log(path.join(out, 'summary.json'));
}

async function compare(paths) {
  check(paths.length === 2, 'compare requires two summary.json paths');
  const [before, after] = await Promise.all(paths.map(async file => JSON.parse(await readFile(file, 'utf8'))));
  check(before.profile && isDeepStrictEqual(before.profile, after.profile) && before.runs === after.runs &&
    before.fixture === after.fixture && isDeepStrictEqual(Object.keys(before.tabs), Object.keys(after.tabs)),
  'comparison requires the same browser, Lighthouse profile, fixture, run count and tab sequence');
  console.log(`## ${before.label} → ${after.label} (medians, ${before.runs} run(s) per tab)\n`);
  console.log('| Tab | Initial JS B (Δ) | LCP ms (Δ) | Performance (Δ) | Accessibility (Δ) | Review |');
  console.log('|---|---:|---:|---:|---:|---|');
  for (const [tab, { median }] of Object.entries(before.tabs)) {
    const next = after.tabs[tab].median;
    const regressions = [];
    function cell(key, name, higherIsBetter = false) {
      const a = median[key], b = next[key], delta = b - a;
      check(Number.isFinite(a) && Number.isFinite(b), 'missing comparison metric');
      if (higherIsBetter ? delta < 0 : delta > 0) regressions.push(name);
      const format = n => Number(n.toFixed(2));
      return `${format(a)} → ${format(b)} (${delta > 0 ? '+' : ''}${format(delta)})`;
    }
    const cells = [cell('initialJsBytes', 'transfer'), cell('lcpMs', 'LCP'),
      cell('performance', 'performance', true), cell('accessibility', 'accessibility', true)];
    const review = regressions.length ? `**REGRESSION: ${regressions.join(', ')}**` : 'No regression';
    const unchanged = next.initialJsBytes === median.initialJsBytes ? '; transfer unchanged' : '';
    console.log(`| ${tab} | ${cells.join(' | ')} | ${review}${unchanged} |`);
  }
}

if (process.send && process.argv.length === 2) {
  process.once('message', async input => {
    try {
      process.send(await measure(input));
    } catch (error) {
      process.send({ error: diagnostic(error) });
      process.exitCode = 1;
    }
  });
} else {
  try {
    const [command, ...args] = process.argv.slice(2);
    if (command === 'run') await run(args);
    else if (command === 'compare') await compare(args);
    else throw new EvidenceError('expected run or compare; see tests/upgrade/README.md');
  } catch (error) {
    console.error(`Lighthouse: ${diagnostic(error)}`);
    process.exitCode = 1;
  }
}
