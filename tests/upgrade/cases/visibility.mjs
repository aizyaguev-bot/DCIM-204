// What a page reads by itself, and when. A tab that nobody looks at sends nothing; the first look back reads at once, and
// once; a read that hangs holds up no other and overwrites nothing newer; a failed one says so and is tried again; a page
// that is left takes its timers and listeners with it. The clock is Playwright's: nothing here waits for real minutes.
import assert from 'node:assert/strict';
import { launchIsolated } from '../lib/browser.mjs';
import { buildFrontend } from '../lib/build.mjs';
import { sleep, waitFor } from '../lib/common.mjs';
import { PREVIEW_PASSWORD, startPreview } from '../lib/preview.mjs';
import { goTo, PAGES, shown, VIEWS } from '../lib/site.mjs';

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
    intervals: [...timers.values()].sort((a, b) => a - b),
    visibility: visible.size, focus: focus.size,
  });
}

const hide = page => page.evaluate(() => window.setHidden(true));
const show = page => page.evaluate(() => {
  window.setHidden(false);
  window.dispatchEvent(new Event('focus'));
});
// What the change feed tells the page: these parts of the data changed somewhere.
const told = (page, ...domains) => page.evaluate(detail => window.dispatchEvent(new CustomEvent('dcim-data-changed', { detail })), { domains });
const active = page => page.evaluate(() => window.activePolls());
// The refresh preference is 5 or 30 seconds here: no other timer of the pages below runs at either.
const every = (polls, seconds) => polls.intervals.filter(ms => ms === seconds * 1000).length;
const slower = polls => ({ ...polls, intervals: polls.intervals.map(ms => ms === 5000 ? 30_000 : ms).sort((a, b) => a - b) });
const plus = (polls, n) => ({ intervals: [...polls.intervals, 5000].sort((a, b) => a - b), visibility: polls.visibility + n, focus: polls.focus + n });
const fail = { status: 503, json: { detail: 'Fixture unavailable' } };

// The nth answer of the Ping monitor's own pair of reads: the failures carry its number, the list the monitors of it.
const answered = async (page, n) => {
  await page.getByRole('region', { name: 'Latest failures', exact: true }).getByText(`Probe ${n}`, { exact: true }).waitFor();
  await monitorRow(page).waitFor();
};
const monitorRow = page => page.locator('.pm-list [data-row]:not([data-row^="server:"]) [data-focus]').filter({ hasText: /^Probe \d+/ });
// The monitors are read once more for the places and the owners beside them: when the page opens, and at a live change.
const pairs = (n, places = 1) => ({ monitor: n + places, incidents: n });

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
  const changes = await fixture('changes');
  await context.clock.install();
  await context.clock.pauseAt(new Date(Date.now() + 60000));

  async function scenario(title, search, run) {
    await t.check(title, async () => {
      const page = await newPage();
      page.setDefaultTimeout(7000);
      await page.addInitScript(instrument);
      const state = { seconds: 5, posts: 0, rev: 0, failures: new Set(), hold: new Set() };
      const gate = Promise.withResolvers();
      const reads = { monitor: 0, incidents: 0 };
      const routes = new Map([
        ['/api/monitoring', ['monitor', n => ({ ...overview, service: 'scheduled',
          targets: [{ ...target, name: `Probe ${n}`, server_key: null }] })]],
        ['/api/monitoring/incidents', ['incidents', n => [{ ...incident, name: `Probe ${n}` }]]],
        [`/api/${historyPath}`, ['history', n => [{ ...sample, detail: `History ${n}` }]]],
      ]);
      const lab = search.startsWith(PAGES.lab.search);
      if (lab) {
        await page.route(`${origin}/api/devices/`, route => route.request().method() === 'GET'
          ? route.fulfill({ json: devices }) : route.fallback());
        routes.set('/api/pdus/pdu1/status', ['pdu1', n => ({ ...pdu1, total_watts: n * 1000, watts_complete: true })]);
        routes.set('/api/pdus/pdu2/status', ['pdu2', () => pdu2]);
        routes.set('/api/kvms/kvm1/status', ['kvm', n => ({ ...kvm,
          ports: [...kvm.ports, { ...kvm.ports[0], number: 9, label: `Reading ${n}` }] })]);
        routes.set('/api/pdus/maintenance', ['maintenance', () => maintenance]);
        routes.set('/api/rack-items', ['units', n => ({ ...items, 'Storage shelf': [{ ...spare, name: `Spare ${n}` }] })]);
        routes.set('/api/changes', ['changes', () => ({ ...changes, rev: changes.rev + state.rev,
          domains: { ...changes.domains, inventory: (changes.domains.inventory || 0) + state.rev } })]);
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
      // The preference changed in another tab: the account is read again and every timer that follows it starts anew.
      const changeSeconds = async seconds => {
        const { intervals } = await active(page), n = every({ intervals }, state.seconds);
        state.seconds = seconds;
        await page.evaluate(() => window.dispatchEvent(new Event('dcim-session-check')));
        await waitFor(async () => every(await active(page), seconds) === n, 7000, `${n} timers of ${seconds} s`);
      };
      try {
        await page.goto(`${origin}/${search}`);
        await page.waitForLoadState('networkidle');
        await run({ page, state, reads, tick, changeSeconds, release: gate.resolve });
      } finally {
        gate.resolve();
        await page.unrouteAll({ behavior: 'wait' });
        await page.close();
      }
    });
  }

  await scenario('Ping monitor: three hidden ticks skip both reads; one resume, visible failure and retry', PAGES.monitoring.search,
    async ({ page, reads, state, tick }) => {
      await answered(page, 1);
      await hide(page);
      for (let i = 0; i < 3; i++) await tick();
      t.measure('hidden', { monitor: reads.monitor - 2, incidents: reads.incidents - 1 });
      assert.deepEqual(reads, pairs(1));
      await show(page);
      await answered(page, 2);
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await page.clock.fastForward(4999);
      assert.deepEqual(reads, pairs(2));
      t.measure('resume', { monitor: reads.monitor - 2, incidents: reads.incidents - 1 });
      state.failures.add('incidents');
      await page.clock.fastForward(1);
      const alert = page.getByRole('main').getByRole('alert').filter({ hasText: 'Fixture unavailable' });
      await alert.waitFor();
      await answered(page, 2);
      state.failures.clear();
      await tick();
      await answered(page, 4);
      await alert.waitFor({ state: 'detached' });
      assert.deepEqual(reads, pairs(4));
      t.measure('afterRetry', reads);
    });

  await scenario('Ping monitor: Check all now and live changes still refresh while hidden', PAGES.monitoring.search,
    async ({ page, state, reads }) => {
      await hide(page);
      await page.getByRole('button', { name: 'Check all now', exact: true }).click();
      await answered(page, 2);
      assert.equal(state.posts, 1);
      assert.deepEqual(reads, pairs(2));
      await told(page, 'monitoring');
      await answered(page, 3);
      await page.waitForLoadState('networkidle');
      assert.deepEqual(reads, pairs(3, 2));
      t.measure('explicitWhileHidden', { posts: state.posts, ...reads });
    });

  await scenario('Ping monitor: busy polls never overlap; only the return to visible queues a follow-up', PAGES.monitoring.search,
    async ({ page, state, reads, tick, release }) => {
      state.hold = new Set(['monitor', 'incidents']);
      await tick();
      await waitFor(() => reads.monitor === 3 && reads.incidents === 2, 5000, 'poll not held');
      await hide(page);
      await show(page);
      await tick();
      await tick();
      assert.deepEqual(reads, pairs(2));
      state.hold.clear();
      release();
      await answered(page, 3);
      await page.waitForLoadState('networkidle');
      assert.deepEqual(reads, pairs(3));
      t.measure('coalesced', reads);
    });

  await scenario('Going to another page and a live refresh preference replace timers and listeners', PAGES.consoles.search,
    async ({ page, reads, changeSeconds, tick }) => {
      await shown(page, 'consoles');
      const base = await active(page);
      assert.equal(every(base, 5), 2);               // device list + device statuses
      await goTo(page, 'monitoring');
      await answered(page, 1);
      await page.waitForLoadState('networkidle');
      const mounted = await active(page);
      assert.equal(every(mounted, 5), 3);
      assert.deepEqual([mounted.visibility, mounted.focus], [base.visibility + 1, base.focus + 1]);
      await changeSeconds(30);
      await answered(page, 2);
      assert.deepEqual(await active(page), slower(mounted));
      await page.clock.fastForward(29_999);
      assert.equal(reads.incidents, 2);
      await page.clock.fastForward(1);
      await answered(page, 3);
      await goTo(page, 'consoles');
      await shown(page, 'consoles');
      await changeSeconds(5);
      await tick();
      assert.deepEqual(await active(page), base, 'every timer and listener of the page is gone');
      assert.equal(reads.incidents, 3);
      await goTo(page, 'monitoring');
      await answered(page, 4);
      assert.deepEqual(await active(page), mounted);
      t.measure('registrations', { base, mounted, remounted: await active(page) });
    });

  await scenario('Recent checks of a monitor pause, take hidden live changes, retry and clean up on close', PAGES.monitoring.search,
    async ({ page, reads, state, tick, changeSeconds, release }) => {
      const base = await active(page);
      const panel = page.locator('[data-monitor-details]');
      const history = n => panel.getByText(`History ${n}`, { exact: true }).waitFor();
      await monitorRow(page).click();
      await panel.getByRole('button', { name: 'List the last 1 checks', exact: true }).click();
      await history(1);
      const mounted = await active(page);
      assert.deepEqual(mounted, plus(base, 1));
      await hide(page);
      for (let i = 0; i < 3; i++) await tick();
      const hidden = reads.history - 1;
      assert.equal(hidden, 0);
      await told(page, 'monitoring');
      await history(2);
      await show(page);
      await history(3);
      const resume = reads.history - 2;
      assert.equal(resume, 1);
      state.failures.add('history');
      await tick();
      await panel.getByRole('alert').filter({ hasText: 'The checks could not be read: Fixture unavailable' }).waitFor();
      await history(3);
      state.failures.clear();
      await tick();
      await history(5);
      assert.equal(await panel.getByRole('alert').count(), 0);
      await changeSeconds(30);
      await history(6);
      assert.deepEqual(await active(page), slower(mounted));
      state.hold.add('history');
      await tick();
      await waitFor(() => reads.history === 7, 5000, 'history request not held');
      await hide(page);
      await show(page);
      await page.getByRole('button', { name: 'Close the details', exact: true }).click();
      await panel.waitFor({ state: 'detached' });
      release();
      await tick();
      await page.waitForLoadState('networkidle');
      assert.deepEqual(await active(page), slower(base));
      assert.equal(reads.history, 7);
      t.measure('history', { hidden, resume, mounted, afterClose: await active(page), total: reads.history });
    });

  // The Lab page with the band of KVM 01: the power of PDU 01 on the map, a port with the number of the reading in the band.
  const power = (page, n) => page.locator('[data-device="pdu1"]').getByText(`${n}.00 kW`, { exact: true });
  const port = (page, n) => page.locator('[data-dock="kvm"]').getByText(`Reading ${n}`, { exact: true });
  const withKvm = `${PAGES.lab.search}&open=dev:kvm1`;

  await scenario('Lab page: all device statuses and maintenance pause, resume once and recover after a failed poll', withKvm,
    async ({ page, reads, state, tick, changeSeconds }) => {
      const base = await active(page);
      const counts = n => ({ pdu1: n, pdu2: n, kvm: n, maintenance: n });
      const statuses = () => Object.fromEntries(Object.keys(counts()).map(key => [key, reads[key]]));
      const all = async n => { await power(page, n).waitFor(); await port(page, n).waitFor(); };
      await all(1);
      await hide(page);
      for (let i = 0; i < 3; i++) await tick();
      const delta = () => Object.fromEntries(Object.entries(statuses()).map(([key, count]) => [key, count - 1]));
      const hidden = delta();
      assert.deepEqual(hidden, counts(0));
      await show(page);
      await all(2);
      await page.clock.fastForward(4999);
      const resume = delta();
      assert.deepEqual(resume, counts(1));
      state.failures.add('pdu1');
      await page.clock.fastForward(1);
      await page.locator('[data-device="pdu1"]').getByText('No reading', { exact: true }).waitFor();
      await port(page, 3).waitFor();
      state.failures.clear();
      await tick();
      await all(4);
      assert.deepEqual(statuses(), counts(4));
      await changeSeconds(30);
      await all(5);
      assert.equal(every(base, 5), 2);
      assert.deepEqual(await active(page), slower(base));
      await tick();
      await all(6);
      assert.deepEqual(statuses(), counts(6));
      t.measure('deviceReads', { hidden, resume, total: statuses() });
    });

  await scenario('Lab page: a slow PDU does not block others or overwrite a hidden live refresh', withKvm,
    async ({ page, reads, state, tick, release }) => {
      state.hold.add('pdu1');
      await tick();
      await port(page, 2).waitFor();
      await tick();
      await port(page, 3).waitFor();
      assert.equal(reads.pdu1, 2);
      assert.equal(reads.pdu2, 3);
      assert.equal(reads.maintenance, 3);
      await hide(page);
      state.hold.clear();
      await told(page, 'power');
      await power(page, 3).waitFor();
      release();
      assert.equal(await (await state.held.response()).finished(), null);
      await tick();
      assert.equal(await power(page, 3).count(), 1);
      assert.equal(reads.pdu1, 3);
      t.measure('slowDevice', reads);
    });

  // The Dashboard read the storage again every few seconds. The lab's lists (places, units, owners ...) have no timer now:
  // the change feed asks every two seconds, while somebody looks, whether anything changed, and only then they are read.
  await scenario('Lab page: units are read when the change feed names them, also after a hidden time; a failed read says so', PAGES.lab.search,
    async ({ page, state, reads, tick, release }) => {
      const unit = n => page.getByRole('region', { name: 'Storage shelf', exact: true }).getByTitle(`Spare ${n}`, { exact: true });
      const change = () => { state.rev += 1; return page.clock.fastForward(2000); };       // somebody saved a unit elsewhere
      const alert = page.getByRole('main').getByRole('alert').filter({ hasText: 'Could not be read: units (Fixture unavailable).' });
      await unit(1).waitFor();
      const mounted = await active(page);
      await change();
      await unit(2).waitFor();
      await hide(page);
      let asked = reads.changes;
      for (let i = 0; i < 3; i++) await change();
      const hidden = { changes: reads.changes - asked, units: reads.units - 2 };
      assert.deepEqual(hidden, { changes: 0, units: 0 });
      asked = reads.changes;
      await show(page);
      await unit(3).waitFor();
      const resume = reads.units - 2;
      assert.equal(resume, 1, 'the changes of a hidden time are read once');
      assert.ok(reads.changes > asked, 'the return asks at once');
      await tick();
      assert.equal(reads.units, 3, 'nothing changed, nothing is read');
      state.failures.add('units');
      await change();
      await alert.waitFor();
      await unit(3).waitFor();                       // the last answer stays
      state.failures.clear();
      // It is read again by itself within 15 seconds; Try again beside the note does it at once.
      await alert.getByRole('button', { name: 'Try again', exact: true }).waitFor();
      await page.clock.fastForward(15000);
      await unit(5).waitFor();
      await alert.waitFor({ state: 'detached' });
      state.hold.add('units');
      await change();
      await waitFor(() => reads.units === 6, 5000, 'the read of the units is not held');
      await goTo(page, 'help');
      await shown(page, 'help');
      state.hold.clear();
      await goTo(page, 'lab');
      await unit(7).waitFor();
      release();
      assert.equal(await (await state.held.response()).finished(), null);
      await page.clock.runFor(100);
      assert.equal(await unit(7).count(), 1, 'the late answer does not come back');
      await goTo(page, 'help');
      await shown(page, 'help');
      await change();
      await tick();
      assert.equal(reads.units, 7, 'a page without the lab does not read it');
      await goTo(page, 'lab');
      await unit(8).waitFor();
      assert.deepEqual(await active(page), mounted);
      t.measure('units', { hidden, resume, mounted, total: reads.units });
    });

  await scenario('A tab that nobody looks at sends nothing for four minutes, whatever page it shows', PAGES.lab.search,
    async ({ page }) => {
      const sent = [];
      page.on('request', request => sent.push(`${request.method()} ${new URL(request.url()).pathname}`));
      for (const key of ['lab', 'inventory', 'power', 'consoles', 'scan', 'monitoring', 'pxe', 'help', 'changelog', 'account']) {
        await page.goto(`${origin}/${PAGES[key].search}`);
        await shown(page, key);
        await page.waitForLoadState('networkidle');
        await hide(page);
        sent.length = 0;
        for (let i = 0; i < 4; i++) await page.clock.fastForward(60_000);
        await sleep(200);
        assert.deepEqual(sent, [], key);
        await show(page);
        await waitFor(() => sent.includes('GET /api/changes'), 5000, `${key}: the return asks what changed`);
      }
    });

  // Off until an Admin turns it on, so its answers are made up here. The change feed tells when a round ended; a reading also
  // gets old by itself: the lab asks again every five minutes, the settings when the next round is due.
  await scenario('SSH use: a tab that nobody looks at does not ask who uses the servers; a change and an old reading do while it is looked at', PAGES.lab.search,
    async ({ page }) => {
      const asked = [], at = ms => new Date(ms).toISOString();
      await page.route(url => /^\/api\/ssh\/use(\/addresses)?$/.test(url.pathname), async route => {
        const { pathname } = new URL(route.request().url()), now = await page.evaluate(() => Date.now());
        asked.push(pathname);
        return route.fulfill({ json: pathname.endsWith('/addresses') ? { addresses: [] } : { enabled: true, interval_minutes: 2, intervals: [2, 5], can_check: true, why_not: '',
          checking: false, checked_at: at(now), next_at: at(now + 120_000), servers: { opt11: { name: 'OPT11', state: 'free', people: [], jobs: [] } } } });
      });
      const minutes = async n => { for (let i = 0; i < n; i++) await page.clock.fastForward(60_000); await sleep(200); };
      for (const [name, { search, ready }] of [['lab', PAGES.lab], ['SSH use', VIEWS['SSH use']]]) {
        await page.goto(`${origin}/${search}`);
        await page.locator(ready).first().waitFor();
        await page.waitForLoadState('networkidle');
        assert.ok(asked.includes('/api/ssh/use'), `${name} reads it`);
        await hide(page);
        asked.length = 0;
        await minutes(6);
        assert.deepEqual(asked, [], `${name}: what the hidden tab asked for`);
        await show(page);
        await told(page, 'use');
        await waitFor(() => asked.includes('/api/ssh/use'), 5000, `${name}: a round that ended is read`);
        await page.waitForLoadState('networkidle');
        asked.length = 0;
        await minutes(6);
        assert.ok(asked.includes('/api/ssh/use'), `${name}: an old reading is read again`);
      }
    });

  await scenario('Visible wall display stays live across two 15-second cycles', '?tab=display',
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
