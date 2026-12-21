import assert from 'node:assert/strict';
import { launchIsolated } from '../lib/browser.mjs';
import { buildFrontend } from '../lib/build.mjs';
import { waitFor } from '../lib/common.mjs';
import { PREVIEW_PASSWORD, startPreview } from '../lib/preview.mjs';

// Install over Playwright's clock before any application code. Track active registrations
// by identity so a mismatched cleanup cannot appear balanced.
function instrument() {
  let hidden = false;
  Object.defineProperties(document, {
    hidden: { get: () => hidden },
    visibilityState: { get: () => hidden ? 'hidden' : 'visible' },
  });
  window.setHidden = value => {
    hidden = value;
    document.dispatchEvent(new Event('visibilitychange'));
  };
  const timers = new Map();
  const start = window.setInterval, stop = window.clearInterval;
  window.setInterval = (fn, ms, ...args) => {
    const id = start(fn, ms, ...args);
    timers.set(id, ms);
    return id;
  };
  window.clearInterval = id => { timers.delete(id); stop(id); };
  function watch(target, type) {
    const listeners = new Set();
    const add = target.addEventListener, remove = target.removeEventListener;
    target.addEventListener = function (name, fn, options) {
      if (name === type) listeners.add(fn);
      return add.call(this, name, fn, options);
    };
    target.removeEventListener = function (name, fn, options) {
      if (name === type) listeners.delete(fn);
      return remove.call(this, name, fn, options);
    };
    return listeners;
  }
  const visible = watch(document, 'visibilitychange'), focus = watch(window, 'focus');
  window.activePolls = () => ({
    intervals: [...timers.values()].filter(ms => ms === 5000 || ms === 15000).sort(),
    visibility: visible.size, focus: focus.size,
  });
}

const hide = page => page.evaluate(() => window.setHidden(true));
const show = page => page.evaluate(() => {
  window.setHidden(false);
  window.dispatchEvent(new Event('focus'));
});
const nav = (page, name) => page.getByRole('navigation', { name: 'Main navigation' })
  .getByRole('button', { name, exact: true }).click();
const row = (page, n) => page.getByRole('button', { name: `View history for Probe ${n}`, exact: true });
const active = page => page.evaluate(() => window.activePolls());
const fail = { status: 503, json: { detail: 'Fixture unavailable' } };

export default async function visibility(t) {
  const { origin } = await startPreview(t, {
    port: 47817, accounts: true, dist: buildFrontend(t).dir, env: { DCIM_FIXTURE_ONE_PLACE: '1' },
  });
  const { context, newPage } = await launchIsolated(t, {
    engine: 'msedge', origin, allowWrites: [/^POST \/api\/auth\/login$/],
    expectConsole: [/^Failed to load resource: the server responded with a status of 503\b/],
  });
  const login = await context.request.post(`${origin}/api/auth/login`, {
    data: { username: 'operator', password: PREVIEW_PASSWORD },
  });
  assert.equal(login.status(), 200);
  async function fixture(path) {
    const response = await context.request.get(`${origin}/api/${path}`);
    assert.equal(response.status(), 200, path);
    return response.json();
  }
  const auth = await fixture('auth/status');
  const overview = await fixture('monitoring');
  const [incident] = await fixture('monitoring/incidents');
  const target = overview.targets.find(item => item.id === incident.target_id);
  assert.ok(target, 'fixture incident needs a matching monitor');
  const historyPath = `monitoring/targets/${encodeURIComponent(target.id)}/history`;
  const [sample] = await fixture(historyPath);
  assert.ok(sample, 'fixture monitor must have history');
  const devices = (await fixture('devices/')).filter(d => ['pdu1', 'pdu2', 'kvm1', 'storage-rack'].includes(d.id));
  assert.equal(devices.length, 4);
  const pdu1 = await fixture('pdus/pdu1/status');
  const pdu2 = await fixture('pdus/pdu2/status');
  const kvm = await fixture('kvms/kvm1/status');
  const maintenance = await fixture('pdus/maintenance');
  const items = await fixture('rack-items');
  const [spare] = items['Storage shelf'];
  assert.ok(spare, 'fixture storage shelf needs an item');
  await context.clock.install();
  await context.clock.pauseAt(new Date(Date.now() + 60000));

  async function scenario(title, tab, run) {
    await t.check(title, async () => {
      const page = await newPage();
      page.setDefaultTimeout(7000);
      await page.addInitScript(instrument);
      const state = { seconds: 5, posts: 0, failures: new Set(), hold: new Set() };
      const gate = Promise.withResolvers();
      const reads = { monitor: 0, incidents: 0 };
      const routes = new Map([
        ['/api/monitoring', ['monitor', n => ({ ...overview, service: 'scheduled',
          targets: [{ ...target, name: `Probe ${n}`, server_key: null }] })]],
        ['/api/monitoring/incidents', ['incidents', n => [{ ...incident, name: `Probe ${n}` }]]],
        [`/api/${historyPath}`, ['history', n => [{ ...sample, detail: `History ${n}` }]]],
      ]);
      if (tab === 'dashboard') {
        await page.route(`${origin}/api/devices/`, route => route.request().method() === 'GET'
          ? route.fulfill({ json: devices }) : route.fallback());
        routes.set('/api/pdus/pdu1/status', ['pdu1', n => ({ ...pdu1, total_watts: n * 1000, watts_complete: true })]);
        routes.set('/api/pdus/pdu2/status', ['pdu2', () => pdu2]);
        routes.set('/api/kvms/kvm1/status', ['kvm', n => ({ ...kvm,
          ports: kvm.ports.map(port => ({ ...port, label: `Port ${n}-${port.number}` })) })]);
        routes.set('/api/pdus/maintenance', ['maintenance', () => maintenance]);
        routes.set('/api/rack-items', ['storage', n => ({ ...items, 'Storage shelf': [{ ...spare, name: `Spare ${n}` }] })]);
      }
      await page.route(`${origin}/api/auth/status`, route => {
        if (route.request().method() !== 'GET') return route.fallback();
        const user = { ...auth.user, preferences: { ...auth.user.preferences, refresh_seconds: state.seconds } };
        return route.fulfill({ json: { ...auth, user } });
      });
      await page.route(url => url.origin === origin && routes.has(url.pathname), async route => {
        if (route.request().method() !== 'GET') return route.fallback();
        const [key, body] = routes.get(new URL(route.request().url()).pathname);
        const n = reads[key] = (reads[key] || 0) + 1;
        const reply = state.failures.has(key) ? fail : { json: body(n) };
        if (state.hold.has(key)) {
          state.held = route.request();
          await gate.promise;
        }
        return route.fulfill(reply);
      });
      await page.route(`${origin}/api/monitoring/check`, route => {
        if (route.request().method() !== 'POST') return route.fallback();
        state.posts++;
        return route.fulfill({ status: 202, json: { queued: true } });
      });
      const tick = () => page.clock.fastForward(state.seconds * 1000);
      const changeSeconds = async seconds => {
        state.seconds = seconds;
        await page.evaluate(() => window.dispatchEvent(new Event('dcim-session-check')));
        await page.locator('.app-footer').filter({ hasText: `every ${seconds}s` }).waitFor();
      };
      try {
        await page.goto(`${origin}/?tab=${tab}`);
        await page.waitForLoadState('networkidle');
        await run({ page, state, reads, tick, changeSeconds, release: gate.resolve });
      } finally {
        gate.resolve();
        await page.unrouteAll({ behavior: 'wait' });
        await page.close();
      }
    });
  }

  // Ping Monitor: coverage belongs with its polling owner.

  // Check history: coverage belongs with its polling owner.

  // Device statuses and maintenance: coverage belongs with its polling owner.

  // Dashboard storage: coverage belongs with its polling owner.

  await scenario('Visible wall display stays live across two 15-second cycles', 'display',
    async ({ page, reads }) => {
      for (let n = 1; n <= 3; n++) {
        if (n > 1) await page.clock.fastForward(15000);
        // The display schedules its next read only after every source in this cycle settles.
        await page.locator('.ld-changes').filter({ hasText: `Probe ${n}` }).waitFor();
        assert.equal(await page.locator('.ld-conn-state').innerText(), 'Live');
        assert.deepEqual(reads, { monitor: n, incidents: n });
      }
      t.measure('wallDisplay', reads);
    });
}
