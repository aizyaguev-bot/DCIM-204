// Isolated browsers: one fixed loopback origin; every other destination fails closed (route abort, no DNS, dead
// proxy). Service workers are blocked. Console errors, page errors, native dialogs, unexpected writes and foreign
// WebSockets become unexpected events, so the case fails unless it declared them.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { MissingFixture, ROOT } from './common.mjs';

export const SEEN_VERSION = 'LOCAL PREVIEW - TEST DATA';
const require = createRequire(path.join(ROOT, 'tests', 'upgrade', 'package.json'));

// A package of tests/upgrade/package.json. Looked up from that folder, then in NODE_PATH.
export function pinned(name) {
  try {
    return require(name);
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    throw new MissingFixture(`tests/upgrade/node_modules/${name} (npm --prefix tests/upgrade ci)`);
  }
}

export const playwright = () => pinned('playwright');

const CHROMIUM_ISOLATION = [
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost, EXCLUDE [::1]',
  '--proxy-server=http://127.0.0.1:9',
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-domain-reliability',
  '--disable-sync',
  '--no-pings',
  '--disable-client-side-phishing-detection',
];

const FIREFOX_ISOLATION = {
  'network.proxy.type': 1,
  'network.proxy.http': '127.0.0.1',
  'network.proxy.http_port': 9,
  'network.proxy.ssl': '127.0.0.1',
  'network.proxy.ssl_port': 9,
  'network.proxy.no_proxies_on': '127.0.0.1, localhost',
  'network.dns.disablePrefetch': true,
  'network.prefetch-next': false,
  'network.captive-portal-service.enabled': false,
  'network.connectivity-service.enabled': false,
  'browser.safebrowsing.malware.enabled': false,
  'browser.safebrowsing.phishing.enabled': false,
  'app.update.auto': false,
  'extensions.update.enabled': false,
  'datareporting.healthreport.uploadEnabled': false,
  'toolkit.telemetry.enabled': false,
};

function loopbackOrigin(value) {
  const url = new URL(value);
  if (!['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) && !url.hostname.endsWith('.test')) {
    throw new Error(`fixture origin must be loopback or a *.test name mapped to loopback: ${value}`);
  }
  return url.origin;
}

/**
 * engine: 'msedge' (default, repo convention), 'chromium' or 'firefox'.
 * allowWrites: optional regexes for "METHOD /path" lines; any other write is aborted and recorded.
 * expectConsole: regexes for console/page errors the case provokes on purpose.
 * onDialog: handler for native dialogs; without it a native dialog is dismissed and recorded.
 * launchOptions.firefoxUserPrefs are added to the Firefox isolation prefs (a case may name its loopback fixture host).
 */
export async function launchIsolated(t, {
  engine = 'msedge', origin, allowOrigins = [], viewport = { width: 1440, height: 1000 },
  seenVersion = SEEN_VERSION, expectConsole = [], allowWrites = null, onDialog = null,
  contextOptions = {}, launchOptions = {},
} = {}) {
  if (!origin) throw new Error('launchIsolated needs the fixture origin');
  const allowed = new Set([origin, ...allowOrigins].map(loopbackOrigin));
  const { chromium, firefox } = playwright();
  if (engine === 'firefox' && !launchOptions.executablePath && !existsSync(firefox.executablePath())) {
    throw new MissingFixture("Playwright's Firefox (npx --prefix tests/upgrade playwright install firefox)");
  }
  const browser = engine === 'firefox'
    ? await firefox.launch({ headless: true, ...launchOptions, firefoxUserPrefs: { ...FIREFOX_ISOLATION, ...launchOptions.firefoxUserPrefs } })
    : await chromium.launch({
      headless: true, channel: engine === 'chromium' ? undefined : engine, ...launchOptions,
      args: [...CHROMIUM_ISOLATION, ...(launchOptions.args ?? [])],
    });
  t.defer(() => browser.close());
  const context = await browser.newContext({ viewport, serviceWorkers: 'block', ...contextOptions });
  if (seenVersion) {
    await context.addInitScript(value => {
      try { localStorage.setItem('dcim.seenVersion', value); } catch { /* storage may be unavailable */ }
    }, seenVersion);
  }
  const requests = [];
  await context.route('**/*', route => {
    const request = route.request();
    const url = request.url();
    if (url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
    let parsed = null;
    try { parsed = new URL(url); } catch { /* recorded below */ }
    if (!parsed || !allowed.has(parsed.origin)) {
      t.unexpected('network', `${request.method()} ${url}`);
      return route.abort('blockedbyclient');
    }
    const line = `${request.method()} ${parsed.pathname}`;
    if (allowWrites && !['GET', 'HEAD', 'OPTIONS'].includes(request.method()) && !allowWrites.some(rule => rule.test(line))) {
      t.unexpected('write', line);
      return route.abort('blockedbyclient');
    }
    requests.push({ at: Date.now(), method: request.method(), url, type: request.resourceType() });
    return route.continue();
  });
  await context.routeWebSocket(/.*/, ws => {
    let origin = null;
    try { origin = new URL(ws.url().replace(/^ws/, 'http')).origin; } catch { /* recorded below */ }
    if (!origin || !allowed.has(origin)) {
      t.unexpected('websocket', ws.url());
      return ws.close({ code: 1008, reason: 'blocked by verification isolation' });
    }
    ws.connectToServer();
  });

  const expected = text => expectConsole.some(rule => rule.test(text));
  const watched = new WeakSet();
  const watch = page => {
    if (watched.has(page)) return;
    watched.add(page);
    page.on('console', message => {
      if (message.type() === 'error' && !expected(message.text())) t.unexpected('console', message.text());
    });
    page.on('pageerror', error => {
      if (!expected(error.message)) t.unexpected('pageerror', error.message);
    });
    page.on('dialog', dialog => {
      if (onDialog) return onDialog(dialog);
      t.unexpected('native-dialog', `${dialog.type()}: ${dialog.message()}`);
      return dialog.dismiss().catch(() => {});
    });
  };
  context.on('page', watch);
  return {
    browser, context, requests,
    async newPage() {
      const page = await context.newPage();
      watch(page);
      return page;
    },
  };
}
