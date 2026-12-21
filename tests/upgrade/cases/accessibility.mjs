// Step 2.1 (F15/F16): same screens, data and axe rules before and after. No live accounts or lab writes.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { launchIsolated } from '../lib/browser.mjs';
import { buildFrontend } from '../lib/build.mjs';
import { PREVIEW_PASSWORD, portFree, startPreview } from '../lib/preview.mjs';

const BASE = '7d145e0ef38ae7049ba8a724e432baabf8c7cccc';
const PORT = 47816;
const TABS = { dashboard: 'Dashboard', racks: 'Racks', inventory: 'Manage', power: 'Power',
  consoles: 'Consoles', monitoring: 'Ping Monitor' };
const widths = [390, 1440];
const severe = impact => impact === 'serious' || impact === 'critical';

// Extract just the tracked build inputs. No stash, worktree registration, dependency downloads or frontend/dist.
function baseline(t) {
  const cwd = path.join(t.tmp, 'frontend');
  const archive = path.join(t.tmp, 'before.tar');
  const options = { cwd: t.root, timeout: 60_000, windowsHide: true };
  execFileSync('git', ['archive', '--format=tar', '-o', archive, BASE, 'frontend', ':(exclude)frontend/dist'], options);
  execFileSync('tar', ['-xf', archive, '-C', t.tmp], options);
  const frontend = path.join(t.root, 'frontend');
  const lock = dir => readFileSync(path.join(dir, 'package-lock.json'), 'utf8').replaceAll('\r\n', '\n');
  assert.ok(lock(cwd) === lock(frontend), 'baseline needs the same pinned dependencies');
  const modules = path.join(cwd, 'node_modules');
  const dist = path.join(t.tmp, 'before');
  symlinkSync(path.join(frontend, 'node_modules'), modules, 'junction');
  try {
    execFileSync(process.execPath, [path.join(modules, 'vite/bin/vite.js'), 'build', '--outDir', dist],
      { ...options, cwd, timeout: 120_000, stdio: 'pipe' });
  } finally { unlinkSync(modules); }
  return dist;
}

async function get(context, origin, endpoint) {
  const response = await context.request.get(`${origin}/api/${endpoint}`);
  assert.equal(response.status(), 200, endpoint);
  return response.json();
}

async function signIn(context, origin) {
  const login = await context.request.post(`${origin}/api/auth/login`, {
    data: { username: 'admin', password: PREVIEW_PASSWORD, remember: false },
  });
  assert.equal(login.status(), 200);
  const overview = await get(context, origin, 'monitoring');
  const [incident] = await get(context, origin, 'monitoring/incidents');
  const sample = overview.targets.find(target => target.id === incident.target_id);
  assert.ok(sample);
  const locations = await get(context, origin, 'devices/locations');
  const targets = Array.from({ length: 100 }, (_, i) => {
    const name = `Fixture-${i + 1}`;
    return { ...sample, id: name, name, inventory_name: name, host: name, server_key: null,
      rack: '', rtt_ms: null, pdu: [], kvm: [] };
  });
  return {
    empty: {
      'devices/': [], 'rack-items': {}, chillers: { units: [] }, 'twin-data': {},
      'devices/locations': { ...locations, servers: [], racks: [], empty_ports: { pdu: [], kvm: [] } },
      monitoring: { ...overview, service: 'scheduled', targets: [] }, 'monitoring/incidents': [],
    },
    hundred: {
      monitoring: { ...overview, service: 'scheduled', targets },
      'monitoring/incidents': [{ ...incident, target_id: targets[0].id, name: targets[0].name, host: targets[0].host }],
    },
  };
}

async function openPage(page, origin, tab, width, routes) {
  page.setDefaultTimeout(10_000);
  await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
  for (const [endpoint, json] of Object.entries(routes || {})) {
    await page.route(`${origin}/api/${endpoint}`, route => route.request().method() === 'GET'
      ? route.fulfill({ json }) : route.fallback());
  }
  await page.goto(tab === 'signin' ? origin : `${origin}/?tab=${tab}`);
  await page.waitForLoadState('networkidle');
  if (tab === 'signin') await page.locator('input[name="remember"]').waitFor();
  else {
    const empty = !!routes?.['devices/'];
    const ready = {
      dashboard: '.device-count', inventory: '[data-page="manage"][aria-busy="false"]',
      racks: empty ? '.racks-empty' : '.rack-card-name', power: empty ? 'text=No power data.' : '.pdu-outlet-cell',
      consoles: empty ? 'text=No devices yet' : '.kvm-port-tile', monitoring: 'text=Ping failure & recovery log',
    };
    await page.locator(ready[tab]).first().waitFor();
    if (['dashboard', 'power', 'consoles'].includes(tab)) {
      assert.equal((await page.locator('.device-card').count()) === 0, empty, `${tab}: device fixture`);
    }
    if (empty && tab === 'inventory') await page.locator('.manage-empty').waitFor();
    if (tab === 'monitoring') {
      if (empty) await page.getByText('No failed ICMP checks recorded yet.').waitFor();
      const count = await page.getByRole('button', { name: /^View history for / }).count();
      if (routes) assert.equal(count, routes.monitoring.targets.length);
      else assert.ok(count > 0);
    }
  }
}

async function scan(t, page, key) {
  await image(page, 'NVIDIA');
  const { violations, testEngine } = await new AxeBuilder({ page }).options({ resultTypes: ['violations'] }).analyze();
  const summary = violations.map(({ id, impact, nodes }) => ({ id, impact, count: nodes.length }));
  t.measure(key, summary);
  const findings = violations.filter(rule => severe(rule.impact)).flatMap(({ id, impact, nodes }) =>
    nodes.map(({ target, failureSummary, html }) => ({ id, impact, target, failureSummary, html })));
  writeFileSync(t.artifact(`${key}.json`), JSON.stringify({ testEngine, summary, findings }, null, 2));
  await page.screenshot({ path: t.artifact(`${key}.png`), animations: 'disabled' });
  return findings;
}

async function image(page, name) {
  const img = page.getByRole('img', { name, exact: true });
  await img.waitFor();
  await img.evaluate(el => el.decode());
  assert.equal(await img.getAttribute('alt'), name);
  assert.equal(await page.locator('img:not([alt])').count(), 0);
}

async function imageContexts(t, page, origin) {
  page.setDefaultTimeout(10_000);
  await page.goto(`${origin}/?tab=display`);
  await image(page, 'NVIDIA');
  // No job creation or console. A saved, completed job and its screen are both in-memory GET responses.
  const job = { id: 'a'.repeat(32), state: 'completed', computer_name: 'Fixture-100', driver: 'simulated',
    version: 1, screenshot_seq: 1, can: {}, events: [] };
  const jobs = `${origin}/api/pxe/jobs`;
  const reply = response => route => route.request().method() === 'GET' ? route.fulfill(response) : route.fallback();
  await page.route(jobs, reply({ json: [job] }));
  await page.route(`${jobs}/${job.id}`, reply({ json: job }));
  await page.route(`${jobs}/${job.id}/screenshot?seq=1`, reply({ contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90"/></svg>' }));
  await page.goto(`${origin}/?tab=pxe`);
  await page.getByRole('button', { name: /Fixture-100 · #aaaaaaaa/ }).click();
  await image(page, 'Screen of Fixture-100');
  t.measure('meaningful images', { signIn: 'NVIDIA', header: 'NVIDIA', display: 'NVIDIA', simulatedScreen: 'Screen of Fixture-100' });
}

// Axe skips short strings like “—” and “0”. Measure them too, compositing translucent panels over the body.
async function contrast(t, page, key, tab, state, after) {
  const values = {};
  async function check(label, locator) {
    const ratios = await locator.evaluateAll(elements => elements.map(el => {
      const rgb = css => css.match(/[\d.]+/g).map(Number);
      const luminance = channels => channels.slice(0, 3).reduce((sum, channel, i) => {
        const v = channel / 255;
        return sum + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      }, 0);
      if (!el.getClientRects().length || getComputedStyle(el).visibility !== 'visible') throw Error('hidden contrast target');
      const layers = [];
      for (let node = el; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.opacity !== '1' || style.backgroundImage !== 'none') throw Error('unexpected compositing');
        layers.unshift(rgb(style.backgroundColor));
      }
      const over = (base, [r, g, b, a = 1]) => [r, g, b].map((c, i) => a * c + (1 - a) * base[i]);
      const bg = layers.reduce(over, [255, 255, 255]);
      const front = luminance(over(bg, rgb(getComputedStyle(el).color)));
      const back = luminance(bg);
      return (Math.max(front, back) + 0.05) / (Math.min(front, back) + 0.05);
    }));
    assert.ok(ratios.length, `missing ${label}`);
    values[label] = +Math.min(...ratios).toFixed(3);
    if (after) assert.ok(Math.min(...ratios) >= 4.5, `${label}: ${values[label]}:1`);
  }
  const exact = text => page.getByText(text, { exact: true });
  if (tab === 'signin') {
    await check('persistence', page.locator('.account-fields p').first());
    await check('reset', page.getByText(/^Forgot your password/));
    await page.getByRole('tab', { name: 'Create account' }).click();
    await check('registration', page.getByText(/^New accounts start/));
  }
  if (tab === 'dashboard') await check('device count', page.locator('.device-count'));
  if (tab === 'power' && state === 'empty') await check('no power', exact('No power data.'));
  if (tab === 'power' && state === 'populated') {
    await check('no watts', page.locator('main .space-y-3').getByText('—', { exact: true }));
    await check('rated amps', exact('/ 16 A'));
    await check('zero free', page.locator('tbody td:last-child span:first-child').filter({ hasText: /^0$/ }));
    await check('outlet totals', exact('/ 4'));
    await check('offline outlets', page.locator('.pdu-outlet-cell[data-state="unknown"]'));
    await check('offline device', exact('Cannot reach device'));
    await check('no maintenance', exact('No maintenance actions yet.'));
  }
  if (tab === 'consoles' && state === 'populated') {
    await check('unmapped ports', page.locator('.kvm-port-tile').getByText('—', { exact: true }));
    await check('port numbers', page.locator('.kvm-port-tile').getByText(/^P\d+$/));
    await check('offline device', exact('Cannot reach device'));
  }
  if (tab === 'monitoring' && state === 'hundred') {
    await check('unreported rack and RTT', page.locator('tbody td').filter({ hasText: /^—$/ }));
  }
  if (Object.keys(values).length) t.measure(`${key} contrast minima`, values);
}

async function details(t, page, key, origin, tab, state) {
  if (state === 'empty' || !['dashboard', 'power', 'consoles', 'monitoring'].includes(tab)) return;
  const monitor = tab === 'monitoring';
  const controls = page.locator(monitor ? 'tbody tr td:last-child button' : '.device-details');
  const pairs = await controls.evaluateAll((buttons, monitor) => buttons.map(button => ({
    label: button.innerText.trim(), name: button.getAttribute('aria-label'),
    subject: monitor ? button.closest('tr').querySelector('button').innerText.trim()
      : button.closest('section').querySelector('.device-name').innerText.trim(),
  })), monitor);
  assert.ok(pairs.length);
  for (const { label, name, subject } of pairs) {
    assert.match(label, /^Details\b/);
    assert.ok(subject && name?.includes(label) && name.includes(subject), `${label}: ${name} (${subject})`);
  }
  t.measure(`${key} named Details`, pairs.length);
  if (state !== 'hundred') return;
  assert.equal(pairs.length, 100);
  await page.route(`${origin}/api/monitoring/targets/Fixture-100/history`, route => route.request().method() === 'GET'
    ? route.fulfill({ json: [] }) : route.fallback());
  const last = page.getByRole('button', { name: 'Details for Fixture-100', exact: true });
  await page.getByRole('button', { name: 'View history for Fixture-100', exact: true }).focus();
  await page.keyboard.press('Tab');
  await visibleFocus(last);
  await page.keyboard.press('Enter');
  await page.locator('[data-panel-heading]:focus').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('[data-panel-heading]').waitFor({ state: 'detached' });
  await visibleFocus(last);
  t.measure(`${key} keyboard`, 'Tab → Details for Fixture-100 → Enter → panel heading → Escape → Details');
}

async function visibleFocus(control) {
  assert.ok(await control.evaluate(el => {
    const style = getComputedStyle(el);
    return el.matches(':focus-visible') && el.getClientRects().length &&
      ((parseFloat(style.outlineWidth) > 0 && style.outlineColor !== 'rgba(0, 0, 0, 0)') ||
        style.boxShadow !== 'none' || style.textDecorationLine === 'underline' ||
        (el.matches('select') && parseFloat(style.borderWidth) > 0 && style.borderColor === 'rgb(118, 185, 0)'));
  }), `expected a visible focus indicator on ${control}`);
}

// Start immediately before the control, then require actual keyboard entry (not just programmatic focus).
async function tabTo(page, control) {
  await control.focus();
  await page.keyboard.press('Shift+Tab');
  assert.equal(await control.evaluate(el => el === document.activeElement), false);
  await page.keyboard.press('Tab');
  await visibleFocus(control);
}

async function scrollRight(t, page, region, label) {
  const size = await region.evaluate(el => ({ width: el.clientWidth, content: el.scrollWidth, before: el.scrollLeft }));
  assert.ok(size.content > size.width, `${label} must overflow`);
  assert.equal(await region.evaluate(el => el === document.activeElement), true, `${label} receives Tab`);
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => document.activeElement.scrollLeft > 0);
  await page.waitForTimeout(400); // record the resting position after smooth keyboard scrolling
  const after = await region.evaluate(el => el.scrollLeft);
  t.measure(label, { version: page.context().browser().version(), ...size, focused: true, after });
  await page.screenshot({ path: t.artifact(`${label}.png`) });
  assert.ok(after > size.before);
  return after;
}

const button = (scope, name) => scope.getByRole('button', { name, exact: true });

async function rackDialogs(t, page, origin, width) {
  await page.goto(`${origin}/?tab=racks&rack=Rack-01`);
  await button(page, 'All racks').waitFor();
  const edit = page.locator('button.edit-toggle');
  if (await edit.getAttribute('aria-pressed') !== 'true') {
    await tabTo(page, edit);
    await page.keyboard.press('Space');
  }
  for (const [label, name, last] of [['Equipment', 'Add Equipment — Rack-01', 'Cancel'],
    ['Edit rack', 'Edit Rack-01', 'Save Changes']]) {
    const opener = button(page, label);
    const dialog = page.getByRole('dialog', { name, exact: true });
    await tabTo(page, opener);
    for (const key of ['Enter', 'Space']) {
      await page.keyboard.press(key);
      await dialog.waitFor();
      assert.equal(await dialog.getAttribute('aria-modal'), 'true');
      const first = button(dialog, 'Close');
      await visibleFocus(first);
      await page.keyboard.press('Shift+Tab');
      await visibleFocus(button(dialog, last));
      await page.keyboard.press('Tab');
      await visibleFocus(first);
      const count = await dialog.locator('button:enabled, input:enabled, select:enabled').count();
      assert.ok(count >= 5);
      for (let i = 0; i < count; i++) {
        await page.keyboard.press('Tab');
        await visibleFocus(dialog.locator(':focus'));
      }
      await visibleFocus(first);
      if (key === 'Enter') await page.screenshot({ path: t.artifact(`dialog-${label}-${width}.png`) });
      await page.keyboard.press(key === 'Enter' ? 'Escape' : 'Space');
      await dialog.waitFor({ state: 'detached' });
      await visibleFocus(opener);
      t.measure(`${label} ${width} ${key}`, { initial: 'Close', focusStops: count, forwardAndReverseWrap: true,
        closedBy: key === 'Enter' ? 'Escape' : 'Space on Close', focusReturned: true });
    }
  }
}

async function openWindow(page, opener, key, kind, visit) {
  await tabTo(page, opener);
  await page.keyboard.press(key);
  const panel = page.locator(`[data-window="${kind}"]`);
  await panel.locator('h2.lab-window-name').waitFor();
  if (visit) await visit(panel);
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
  await opener.and(page.locator(':focus')).waitFor();
  await visibleFocus(opener);
}

async function rackRows(t, page, origin) {
  await openPage(page, origin, 'racks', 1440);
  const rack = page.locator('[data-rack-id="Rack-01"]');
  const unit = rack.locator('[data-item-id="ci-1"]');
  for (const key of ['Enter', 'Space']) await openWindow(page, unit, key, 'unit');
  const more = page.getByRole('button', { name: /^\+1 server on floor / }).first();
  await tabTo(page, more);
  await page.keyboard.press('Space');
  assert.equal(await more.getAttribute('aria-expanded'), 'true');
  await page.keyboard.press('Escape');
  assert.equal(await more.getAttribute('aria-expanded'), 'false');
  await visibleFocus(more);
  t.measure('extra servers', '+1 server: Tab, Space expands, Escape collapses and returns focus');
  const edit = page.locator('button.edit-toggle');
  if (await edit.getAttribute('aria-pressed') !== 'true') {
    await tabTo(page, edit);
    await page.keyboard.press('Enter');
  }
  const row = rack.locator('.server-cell[data-server="OPT11"]');
  await row.locator('.shelf-grip[aria-hidden="true"]').waitFor();
  assert.equal(await row.locator('.shelf-grip[role], .shelf-grip[tabindex], .server-actions[tabindex]').count(), 0);
  assert.equal(await row.getAttribute('tabindex'), null);
  const ssh = row.getByRole('button', { name: /^SSH to OPT11 unavailable/ });
  await tabTo(page, ssh);
  assert.equal(await ssh.getAttribute('aria-disabled'), 'true');
  await page.keyboard.press('Space');
  assert.equal(await page.locator('[data-window]').count(), 0);
  await openWindow(page, row.locator('button.server-open'), 'Enter', 'server', async panel => {
    await tabTo(page, panel.locator('[data-action="move-to"]'));
    const swap = panel.locator('[data-action="swap-with"]');
    await tabTo(page, swap);
    await page.keyboard.press('Space');
    const dialog = page.locator('[data-dialog="server-move"][data-mode="swap"]');
    await dialog.waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    await visibleFocus(swap);
  });
  t.measure('rack keyboard', 'Enter/Space → unit; unavailable SSH inert; server → Move to / Swap with → Escape twice, focus restored');
}

async function escapeMenu(page, toggle, item, key) {
  await tabTo(page, toggle);
  await page.keyboard.press(key);
  await page.keyboard.press('Tab');
  await visibleFocus(page.getByRole('menuitem', { name: item, exact: true }));
  await page.keyboard.press('Escape');
  await page.getByRole('menu').waitFor({ state: 'detached' });
  await visibleFocus(toggle);
}

async function dashboard(t, page, origin) {
  await openPage(page, origin, 'dashboard', 1440);
  await escapeMenu(page, page.locator('.account-menu-toggle'), 'Account settings', 'Enter');
  const add = page.locator('button.device-add');
  await tabTo(page, add);
  await page.keyboard.press('Space');
  const dialog = page.getByRole('dialog', { name: 'Add device' });
  await dialog.getByLabel('Display name').waitFor();
  assert.ok(await dialog.getByLabel('Display name').evaluate(el => el === document.activeElement));
  await button(dialog, 'Close').focus();
  await page.keyboard.press('Shift+Tab');
  await visibleFocus(button(dialog, 'Add device'));
  await page.keyboard.press('Tab');
  await visibleFocus(button(dialog, 'Close'));
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await visibleFocus(add);
  await openWindow(page, button(page, 'Details → KVM 01'), 'Space', 'kvm');
  await openWindow(page, button(page, 'Details → PDU 01'), 'Enter', 'pdu');
  const outlet = page.locator('section[aria-label="PDU 01"] .pdu-outlet-cell').first();
  await tabTo(page, outlet);
  await page.keyboard.press('Enter');
  await visibleFocus(page.getByRole('menuitem', { name: 'Power cycle' }));
  await page.keyboard.press('ArrowDown');
  await visibleFocus(page.getByRole('menuitem', { name: 'Turn off' }));
  await page.keyboard.press('Escape');
  await visibleFocus(outlet);
  await tabTo(page, button(page, 'Details → Storage rack'));
  await page.keyboard.press('Enter');
  await button(page, 'All racks').waitFor();
  assert.equal(new URL(page.url()).searchParams.get('rack'), 'Storage shelf');
  t.measure('dashboard keyboard', 'Account menu, Add device, KVM and PDU Details and outlet menu: Tab, Enter/Space, Escape and return. Storage Details opens its rack. No writes.');
}

async function manage(t, page, origin) {
  await openPage(page, origin, 'inventory', 1440);
  await escapeMenu(page, page.locator('.manage-add > button'), 'Server…', 'Enter');
  const row = page.locator('tr[data-uid="server:opt11"]');
  const opener = row.locator('button.manage-name');
  await escapeMenu(page, row.locator('.manage-dots'), 'Open', 'Space');
  await openWindow(page, opener, 'Enter', 'server');
  await page.getByLabel('Type', { exact: true }).selectOption('server');
  await page.locator('table[data-list="servers"]').waitFor();
  await openWindow(page, opener, 'Space', 'server');
  await tabTo(page, page.locator('button.edit-toggle'));
  await page.keyboard.press('Enter');
  const owner = row.getByLabel('Owner for OPT11', { exact: true }).and(page.locator('select:enabled'));
  await tabTo(page, owner);
  await page.keyboard.press('Escape');
  const ssh = row.getByRole('button', { name: /^SSH to OPT11 unavailable/ });
  await tabTo(page, ssh);
  assert.equal(await ssh.getAttribute('aria-disabled'), 'true');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('[data-window]').count(), 0);
  assert.equal(await page.locator('tr[tabindex], td[tabindex], .manage-rowmenu[tabindex]').count(), 0);
  t.measure('manage keyboard', 'All/Servers name buttons open; menus Escape to toggle; owner and unavailable SSH do not open a row');
}

// No focus() on the scrollers and no artificial tabindex. Axe does not infer a browser's native tab stops.
async function emptyTables(t, page, engine) {
  const servers = page.locator('section').filter({ has: page.getByLabel('Filter server status') });
  const log = page.locator('section').filter({ hasText: 'Ping failure & recovery log' });
  const moves = {};
  for (const [name, previous, section] of [
    ['incident log', log.getByRole('link', { name: 'Export CSV' }), log],
    ['servers', page.getByLabel('Filter server status'), servers],
  ]) {
    const region = section.locator('.overflow-x-auto');
    await previous.focus();
    await page.keyboard.press('Tab');
    await visibleFocus(region);
    moves[name] = await scrollRight(t, page, region, `${engine} blank ${name}`);
  }
  return moves;
}

export default async function accessibility(t) {
  t.measure('main tabs', TABS);
  t.measure('baseline', BASE);
  const before = new Map();
  const scrolling = {};
  let flagged = [];
  for (const phase of ['before', 'after']) {
    const dist = phase === 'before' ? baseline(t) : buildFrontend(t).dir;
    const { origin, stop } = await startPreview(t, { port: PORT, dist, label: `preview-${phase}`,
      env: { DCIM_FIXTURE_ONE_PLACE: '1', ACCOUNTS_REGISTRATION_ENABLED: 'true', TEMP: t.tmp, TMP: t.tmp } });
    const lab = await launchIsolated(t, { origin, allowWrites: [] });
    t.measure(`${phase} Edge`, lab.browser.version());
    let fixtures;
    for (const state of ['signed-out', 'populated', 'empty', 'hundred']) {
      if (state === 'populated') fixtures = await signIn(lab.context, origin);
      const tabs = state === 'signed-out' ? ['signin'] : state === 'hundred' ? ['monitoring'] : Object.keys(TABS);
      for (const tab of tabs) for (const width of widths) {
        const id = `${tab}-${state}-${width}`;
        const key = `${phase}-${id}`;
        await t.check(key, async () => {
          const page = await lab.newPage();
          try {
            await openPage(page, origin, tab, width, fixtures?.[state]);
            const findings = await scan(t, page, key);
            await contrast(t, page, key, tab, state, phase === 'after');
            if (phase === 'before') before.set(id, findings);
            else {
              await details(t, page, key, origin, tab, state);
              if (tab === 'monitoring' && state === 'empty' && width === 390) {
                flagged = findings.filter(f => f.id === 'scrollable-region-focusable').map(f => f.target);
                scrolling.msedge = await emptyTables(t, page, 'msedge');
              }
              if (tab === 'racks') {
                assert.equal(findings.length, 0, `${key} serious/critical`);
                if (state === 'populated' && width === 1440) {
                  const rack = page.locator('[data-rack-id="Rack-01"]');
                  await rack.getByRole('button', { name: /View.*Switch 01.*P\/N.*S\/N.*TEST-001/ }).waitFor();
                  await rack.getByRole('button', { name: /Cooling unit.*Cooling.*P\/N.*S\/N.*Rack-01/ }).waitFor();
                }
              }
              if (tab === 'power') {
                assert.equal(findings.length, 0, `${key} serious/critical`);
                if (state === 'populated' && width === 390) {
                  const region = page.getByRole('region', { name: 'Amperage per PDU' });
                  await tabTo(page, region);
                  await scrollRight(t, page, region, 'Edge power table');
                }
              }
              if (['signin', 'power', 'dashboard', 'consoles'].includes(tab)) {
                assert.equal(findings.filter(f => f.id === 'color-contrast').length, 0, key);
              }
              assert.ok(before.has(id));
              const existing = before.get(id).slice();
              for (const finding of findings) {
                const index = existing.findIndex(old => old.id === finding.id && old.impact === finding.impact &&
                  JSON.stringify(old.target) === JSON.stringify(finding.target));
                assert.ok(index !== -1, `new ${finding.impact} ${finding.id} on ${finding.target}`);
                existing.splice(index, 1);
              }
            }
          } finally { await page.close(); }
        });
      }
    }
    if (phase === 'after') for (const [title, run] of [
      ['Rack cells and keyboard alternative to the drag grip', rackRows],
      ['Dashboard menus, Add device and Details by keyboard', dashboard],
      ['Manage: both tables, owner, SSH and menus by keyboard', manage],
      ['Wall brand and simulated install screen identify their subjects', imageContexts],
    ]) {
      await t.check(title, async () => {
        const page = await lab.newPage();
        try { await run(t, page, origin); } finally { await page.close(); }
      });
    }
    if (phase === 'after') for (const width of widths) {
      await t.check(`Racks: keyboard and modal focus at ${width}px`, async () => {
        const page = await lab.newPage();
        page.setDefaultTimeout(8000);
        try {
          await page.setViewportSize({ width, height: 844 });
          await rackDialogs(t, page, origin, width);
        } finally { await page.close(); }
      });
    }
    await lab.browser.close();
    if (phase === 'after') await t.check('Firefox: Tab then ArrowRight on both blank Ping Monitor tables', async () => {
      const firefox = await launchIsolated(t, { engine: 'firefox', origin, allowWrites: [] });
      try {
        const { empty } = await signIn(firefox.context, origin);
        const page = await firefox.newPage();
        await openPage(page, origin, 'monitoring', 390, empty);
        scrolling.firefox = await emptyTables(t, page, 'firefox');
        assert.ok(scrolling.msedge);
        if (flagged.length) {
          t.measure('scrollable-region-focusable exception', { page: 'Ping Monitor empty 390px', flagged, scrolling });
          t.note('Axe flags the empty tables. In Edge and Firefox at 390px, Tab from Filter server status or Export CSV focuses the next scroller; ArrowRight increases scrollLeft. No rule or target is excluded.');
        }
      } finally { await firefox.browser.close(); }
    });
    await stop();
    assert.ok(await portFree(PORT), 'guarded preview stopped');
  }
}
