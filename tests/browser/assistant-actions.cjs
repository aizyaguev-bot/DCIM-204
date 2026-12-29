// The actions the assistant proposes, end to end in Microsoft Edge against tests/browser/assistant_fixture.py: its demo
// mode, accounts, made-up data, fake PDUs and a simulated KVM console, no hardware. The assistant only prepares a card.
// A person reads there what changes and what stays, and confirms it in a dialog with the own password, for the whole lab
// also with typed words. Only then the server looks once more and switches.
//
// The runs, in this order. Outlet 1 of PDU 01 (OPT11) is off in the fixture and a reset never switches on what was off,
// so BR1 switches it on before BR2 resets it:
//   BR6  Viewer: a refusal that names the role, and no card
//   BR4  Admin, the whole lab off: what stays on, by name; the typed words; the progress; the result; the way back
//   BR5  Admin, the power back to exactly the outlets that went off; the list of past actions
//   BR1  Operator, OPT11 on: the keyboard in the dialog, a double click, the password and where it must not stay
//   BR2  OPT11 reset: a wrong password changes nothing, the right one does it, and the card offers the console
//   BR3  the console of OPT11 inside the page: only on a click, the port marked and freed; it needs no pop-up; a port
//        somebody works on asks first
//   BR11 a proposal that no longer fits the lab is refused and switches nothing
//   BR7  phone: the card, the dialog as wide as the screen, a proposal taken back, the console over the assistant
//   BR10 OPT21 and OPT22 change places: no password, one confirmation that is really given, the map shows it
// BR8 (actions switched off: no card at all) runs instead of all of them when the fixture was started without
// ASSISTANT_ACTIONS_ENABLED=true.
//
//   node tests/browser/run.mjs assistant-actions      starts the fixture with its settings and runs this (--dist <built frontend>)
//   by hand, also for BR8 (then without the first variable):
//   ASSISTANT_ACTIONS_ENABLED=true POWER_PROTECTED_OUTLETS=pdu1:4 python tests/browser/assistant_fixture.py 8791
//   DCIM_PREVIEW_URL=http://127.0.0.1:8791 DCIM_QA_SCREENS=<folder> node tests/browser/assistant-actions.cjs
//   (DCIM_ACTIONS_EXPECT=on|off makes it fail when the fixture is in the other mode)
//
// Writes this check may send: sign-in, chat, action proposals/execute/cancel and the mark of the console's own port. Any
// other write, and any write under /api/pdus, fails the run (and is aborted).
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:8791';
const screens = process.env.DCIM_QA_SCREENS || os.tmpdir();
const expectMode = (process.env.DCIM_ACTIONS_EXPECT || '').toLowerCase();
const PASSWORD = 'test-password-123';
const MARKER = 'LOCAL PREVIEW - TEST DATA';
const ANSWER_TIMEOUT = 90_000;
const JOB_TIMEOUT = 60_000;
const ACTIONS = '/api/assistant/actions';
const Q = {
  labOff: 'כבה חשמל לכל המעבדה',
  restore: 'תחזיר חשמל',
  powerOn: 'תדליק את OPT11',
  reset: 'תעשה ריסט לשרת OPT11 ותפתח KVM',
  console: 'תפתח לי KVM של OPT11',
  off12: 'כבה את OPT12',
  reset41: 'תעשה ריסט לשרת OPT41',
  off41: 'כבה את OPT41',
  swap: 'תחליף בין OPT21 ל-OPT22',
};
const RESTORE = 'החזר חשמל לאותם שקעים';
const SIX = ['pdu1', 'pdu2', 'pdu3', 'pdu4', 'pdu5', 'pdu6'];      // PDU 07 is not reachable
const ALLOWED_WRITES = [
  /^POST \/api\/auth\/login$/,
  /^POST \/api\/assistant\/chat$/,
  /^POST \/api\/assistant\/actions\/proposals$/,
  /^POST \/api\/assistant\/actions\/proposals\/[0-9a-f]{32}\/(execute|cancel)$/,
  /^POST \/api\/kvms\/kvm1\/ports\/1\/mark-(in-use|free)$/,
];
const HEBREW = /[֐-׿]/;

const passed = [];
const problems = [];
const shots = [];
const check = (name, fn) => fn().then(() => passed.push(name));

{
  const target = new URL(origin);
  assert.equal(target.hostname, '127.0.0.1', 'use the isolated local fixture only');
  assert.notEqual(target.port, '8000', 'port 8000 is reserved for the real site');
}

// noPopups: the browser opens no window; how often the page tried is counted in window.popupsTried.
async function session(browser, {width, height, user, mobile = false, noPopups = false}) {
  const context = await browser.newContext({viewport: {width, height}, isMobile: mobile, hasTouch: mobile,
    deviceScaleFactor: 1, locale: 'he-IL'});
  await context.addInitScript(() => { try { localStorage.setItem('dcim.seenVersion', 'LOCAL PREVIEW - TEST DATA'); } catch {} });
  if (noPopups) await context.addInitScript(() => { window.popupsTried = 0; window.open = () => { window.popupsTried += 1; return null; }; });
  const log = {errors: [], writes: []};
  await context.route('**/*', route => {
    const request = route.request();
    if (!request.url().startsWith(origin + '/')) return route.abort();
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      const line = `${request.method()} ${new URL(request.url()).pathname}`;
      log.writes.push(line);
      if (line.includes(' /api/pdus/') || !ALLOWED_WRITES.some(rule => rule.test(line))) {
        log.errors.push(`unexpected write: ${line}`);
        return route.abort();
      }
    }
    return route.continue();
  });
  const watch = page => {
    page.on('pageerror', e => log.errors.push(`pageerror: ${e.message}`));
    page.on('console', m => { if (m.type() === 'error') log.errors.push(`console: ${m.text()}`); });
  };
  context.on('page', watch);
  const page = await context.newPage();
  await page.goto(origin);
  await page.getByLabel('Username', {exact: true}).fill(user);
  await page.getByLabel('Password', {exact: true}).fill(PASSWORD);
  await page.getByRole('button', {name: 'Sign in', exact: true}).click();
  await page.locator('[data-map]').waitFor();
  const version = await (await context.request.get(origin + '/api/version')).json();
  assert.equal(version.version, MARKER, 'refusing to run against anything but the isolated fixture');
  return {context, page, log};
}

// -- API reads (GET only, with the browser's own session) ---------------------------------------------------------
async function getJson(context, url) {
  const response = await context.request.get(origin + url);
  assert.equal(response.status(), 200, `GET ${url}: ${response.status()}`);
  return response.json();
}
const getProposal = (context, id) => getJson(context, `${ACTIONS}/proposals/${id}`);
async function outletState(context, pdu, outlet) {
  const status = await getJson(context, `/api/pdus/${pdu}/status`);
  return status.outlets.find(o => o.number === outlet)?.state;
}
async function maintenanceIds(context) {
  return Object.keys((await getJson(context, '/api/pdus/maintenance')).pdus).sort();
}
async function portInUse(context) {
  const status = await getJson(context, '/api/kvms/kvm1/status');
  return status.ports.find(p => String(p.number) === '1').in_use === true;
}
async function settle(context, id, timeout = JOB_TIMEOUT) {
  const end = Date.now() + timeout;
  for (;;) {
    const proposal = await getProposal(context, id);
    if (!['pending', 'executing'].includes(proposal.status)) return proposal;
    assert.ok(Date.now() < end, `proposal still ${proposal.status}`);
    await new Promise(resolve => setTimeout(resolve, 250));
  }
}

// -- Panel helpers ------------------------------------------------------------------------------------------------
const panelOf = page => page.locator('#assistant-panel');
const answers = page => panelOf(page).locator('article[data-role="assistant"]');
const cardsIn = scope => scope.locator('section[data-proposal-id]');
const dialogOf = page => page.getByRole('alertdialog');
const passwordIn = dialog => dialog.locator('input[type="password"]');
const phraseIn = dialog => dialog.getByLabel('כדי לאשר, הקלד בדיוק:');
const confirmIn = card => card.getByRole('button', {name: /^בצע/});
const executions = s => s.log.writes.filter(line => line.endsWith('/execute')).length;

// The bar's button, or the entry of the bar's menu where the bar has no room for it.
async function openPanel(page) {
  const button = page.locator('[data-assistant-button]');
  await button.waitFor({state: 'attached'});
  if (await button.isVisible()) await button.click();
  else {
    await page.locator('.sh-bar').getByRole('button', {name: 'Menu', exact: true}).click();
    await page.getByRole('menuitem', {name: 'Lab assistant', exact: true}).click();
  }
  await panelOf(page).waitFor();
  await panelOf(page).getByRole('note').filter({hasText: 'מצב הדגמה'}).first().waitFor();
}

async function askQuestion(page, text) {
  const before = await answers(page).count();
  const box = panelOf(page).getByLabel('שאלה לעוזר המעבדה');
  await box.fill(text);
  await box.press('Enter');
  await answers(page).nth(before).waitFor({timeout: ANSWER_TIMEOUT});
  return answers(page).nth(before);
}

async function proposalCard(page, question, kind) {
  const answer = await askQuestion(page, question);
  const card = cardsIn(answer).first();
  await card.waitFor({timeout: 15_000});
  assert.equal(await cardsIn(answer).count(), 1, `"${question}" should prepare exactly one card`);
  const id = await card.getAttribute('data-proposal-id');
  assert.match(id || '', /^[0-9a-f]{32}$/);
  const proposal = await getProposal(page.context(), id);
  assert.equal(proposal.kind, kind);
  return {answer, card, id, proposal};
}

async function openDialog(page, card) {
  await confirmIn(card).click();
  const dialog = dialogOf(page);
  await dialog.waitFor();
  await page.waitForTimeout(450);      // no answer counts in its first 0.4 s: it may be the second press of a double click
  return dialog;
}

function executeResponse(page) {
  return page.waitForResponse(r => /\/api\/assistant\/actions\/proposals\/[0-9a-f]{32}\/execute$/.test(new URL(r.url()).pathname));
}

// What the card says once it is over: its state, and in one sentence what was done.
async function doneSaying(card, sentence) {
  await card.getByText('בוצע', {exact: true}).first().waitFor();
  await card.getByText(sentence, {exact: true}).waitFor();
}

// The browser logs every 4xx answer as a console error, a moment after it came. The one that is expected is taken out of
// the log; any other stays in it.
async function forgiveRefusal(s, status) {
  const at = () => s.log.errors.findIndex(e => e.includes(`status of ${status}`));
  for (let i = 0; i < 20 && at() < 0; i++) await s.page.waitForTimeout(100);
  if (at() >= 0) s.log.errors.splice(at(), 1);
}

async function noHorizontalOverflow(page, label) {
  const sizes = await page.evaluate(() => {
    const panel = document.getElementById('assistant-panel');
    const dialog = document.querySelector('[role="alertdialog"]');
    return {doc: document.documentElement.scrollWidth, view: window.innerWidth,
      panel: panel ? panel.scrollWidth - panel.clientWidth : 0,
      dialog: dialog ? dialog.scrollWidth - dialog.clientWidth : 0};
  });
  assert.ok(sizes.doc <= sizes.view + 1, `${label}: page scrolls sideways (${sizes.doc} > ${sizes.view})`);
  assert.ok(sizes.panel <= 1, `${label}: panel scrolls sideways (${sizes.panel}px)`);
  assert.ok(sizes.dialog <= 1, `${label}: dialog scrolls sideways (${sizes.dialog}px)`);
}

// The element itself (or its content) is what a press at its centre hits: it is on the screen and nothing covers it.
const hitsItself = locator => locator.evaluate(el => {
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return !!hit && (hit === el || el.contains(hit));
});
const hasFocus = locator => locator.evaluate(el => el === document.activeElement);

// BR7: RTL, isolated device names, Hebrew accessible names on every button.
async function rtlAndNames(scope, label, isolated = []) {
  const report = await scope.evaluate((root, names) => {
    const own = el => el.closest('[dir]');
    // The device name / phrase is shown at least once as an isolated run (bdi or an explicit direction).
    const isolatedOk = name => [...root.querySelectorAll('bdi, [dir="auto"], [dir="ltr"]')]
      .some(el => el.textContent.includes(name));
    const buttons = [...root.querySelectorAll('button')].map(b => (b.getAttribute('aria-label') || b.textContent || '').trim());
    return {dir: own(root)?.getAttribute('dir'), lang: root.closest('[lang]')?.getAttribute('lang'), buttons,
      isolated: Object.fromEntries(names.map(name => [name, isolatedOk(name)]))};
  }, isolated);
  assert.equal(report.dir, 'rtl', `${label}: not dir=rtl`);
  assert.equal(report.lang, 'he', `${label}: not lang=he`);
  for (const name of report.buttons) assert.match(name, HEBREW, `${label}: button without a Hebrew name: "${name}"`);
  for (const [name, ok] of Object.entries(report.isolated)) assert.ok(ok, `${label}: "${name}" is not isolated (bdi/dir)`);
}

async function focusStaysInDialog(page, presses = 14) {
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press(i % 3 === 2 ? 'Shift+Tab' : 'Tab');
    const inside = await page.evaluate(() => !!document.querySelector('[role="alertdialog"]')?.contains(document.activeElement));
    assert.ok(inside, `focus left the dialog after ${i + 1} key presses`);
  }
}

async function passwordNowhere(page) {
  const leaks = await page.evaluate(secret => {
    const stores = [];
    for (const store of [localStorage, sessionStorage]) {
      for (let i = 0; i < store.length; i++) stores.push(store.getItem(store.key(i)) || '');
    }
    const fields = [...document.querySelectorAll('input')].map(input => input.value);
    return {dom: document.documentElement.outerHTML.includes(secret), storage: stores.some(v => v.includes(secret)),
      fields: fields.some(v => v.includes(secret))};
  }, PASSWORD);
  assert.deepEqual(leaks, {dom: false, storage: false, fields: false}, 'the password stayed in the page');
}

// -- The console ----------------------------------------------------------------------------------------------------
const paneOf = page => page.locator('[data-console-pane]');
const kvmButton = card => card.getByRole('button', {name: 'פתח KVM: KVM 01, פורט 1', exact: true});
const portAnswer = (page, what) => page.waitForResponse(r => new URL(r.url()).pathname === `/api/kvms/kvm1/ports/1/mark-${what}`);

// The console of OPT11, and nothing else, stands in the page; no tab was opened for it.
async function consoleIsOpen(page) {
  await page.getByRole('dialog', {name: 'Console of OPT11', exact: true}).waitFor();
  const viewer = paneOf(page).locator('iframe[title="KVM console viewer"]');
  assert.equal(await viewer.getAttribute('src'), '/api/kvms/kvm1/autologin?port=1');
  await page.frameLocator('iframe[title="KVM console viewer"]').getByRole('heading', {name: 'Console preview'}).waitFor();
  assert.equal(page.context().pages().length, 1, 'a new tab was opened');
}

async function shot(page, name) {
  fs.mkdirSync(screens, {recursive: true});
  const file = path.join(screens, `ai-actions-${name}.png`);
  await page.screenshot({path: file});
  shots.push(file);
}

function clean(s, label) {
  assert.deepEqual(s.log.errors, [], `${label}: console errors or unexpected writes: ${s.log.errors.join(' | ')}`);
  passed.push(`${label}: 0 console errors, only allowed writes`);
}

// -- BR6: Viewer ----------------------------------------------------------------------------------------------------
async function br6Viewer(browser) {
  const s = await session(browser, {width: 1440, height: 1000, user: 'viewer'});
  try {
    await openPanel(s.page);
    for (const question of [Q.reset, Q.labOff]) {
      await check(`BR6 viewer: "${question}" explains the role, no card and no confirm button`, async () => {
        const answer = await askQuestion(s.page, question);
        assert.equal(await cardsIn(answer).count(), 0, 'a Viewer got a proposal card');
        const text = await answer.innerText();
        assert.match(text, /Operator|Admin|הרשא/);
        assert.doesNotMatch(text, /לא צורפו מקורות|מידע חסר/, 'a plain refusal reads like a finding without evidence');
        assert.equal(await confirmIn(panelOf(s.page)).count(), 0);
      });
    }
    await check('BR6 viewer: no list of past actions is offered, which the server shows only from Operator on', async () => {
      assert.deepEqual(await panelOf(s.page).getByRole('tab').allInnerTexts(), ['שיחה', 'טיוטות', 'משימות עבודה']);
    });
    await check('BR6 viewer: the only writes are sign-in and chat', async () => {
      assert.deepEqual([...new Set(s.log.writes)].sort(), ['POST /api/assistant/chat', 'POST /api/auth/login']);
    });
    await shot(s.page, 'br6-viewer');
    clean(s, 'BR6 viewer');
  } finally {
    await s.context.close();
  }
}

// -- BR4: Admin shuts the lab down ----------------------------------------------------------------------------------
async function br4LabOff(browser, state) {
  const s = await session(browser, {width: 1440, height: 1000, user: 'admin'});
  try {
    await openPanel(s.page);
    let answer, card, impact;
    await check('BR4 admin: "כבה חשמל לכל המעבדה" prepares one lab-wide card and switches nothing', async () => {
      const before = await maintenanceIds(s.context);
      const made = await proposalCard(s.page, Q.labOff, 'lab_shutdown');
      ({answer, card} = made);
      ({impact} = made.proposal);
      state.labId = made.id;
      state.outlets = impact.counts.outlets;
      assert.equal(made.proposal.status, 'pending');
      assert.equal(made.proposal.phrase, 'LAB OFF');
      assert.ok(impact.excluded.some(e => e.pdu_id === 'pdu7' && e.outlet === null && e.reason === 'unreachable'));
      assert.ok(impact.excluded.some(e => e.pdu_id === 'pdu1' && e.outlet === 4 && e.reason === 'protected'));
      assert.deepEqual(await maintenanceIds(s.context), before);
      await rtlAndNames(card, 'BR7 lab card', ['PDU 07', 'OPT12']);
    });
    await check('BR4 dialog: per-PDU impact, PDU 07 not included, PDU 01 outlet 4 kept on, exact phrase shown', async () => {
      const dialog = await openDialog(s.page, card);
      const text = await dialog.innerText();
      assert.match(text, /PDU 07 \(כל ה-PDU\)\s+ה-PDU לא זמין\. ייתכן שהשקעים שלו דולקים\./);
      assert.match(text, /PDU 01: שקע 4 \(OPT14\)\s+מוגן/);
      assert.match(text, /LAB OFF/);
      // The sums first, then every PDU with its outlets, by the names of what hangs on them: the server's own list.
      const {counts, targets} = impact;
      assert.ok(text.includes(`הפעולה תעביר ${counts.pdus} PDU לתחזוקה ותכבה בהם ${counts.outlets} שקעים (${counts.servers} שרתים). לא ייכללו: PDU אחד ושקע אחד.`), text.slice(0, 300));
      assert.deepEqual([...new Set(targets.map(t => t.pdu_id))].sort(), SIX);
      for (const id of SIX) {
        const own = targets.filter(t => t.pdu_id === id);
        assert.match(text, new RegExp(`${own[0].pdu_name}\\s+${own.length} שקעים, ${own[0].rack}\\s+${own.map(t => t.server).join(', ')}\\s`), `${own[0].pdu_name} is not listed with its ${own.length} outlets`);
      }
      assert.ok(await hasFocus(phraseIn(dialog)), 'focus does not start in the phrase field');
      await rtlAndNames(dialog, 'BR7 lab dialog', ['LAB OFF', 'PDU 07']);
      await focusStaysInDialog(s.page);
      await noHorizontalOverflow(s.page, 'BR4 dialog');
      await shot(s.page, 'br4-dialog');
    });
    await check('BR4 dialog: nothing is sent with wrong words, without the password, or by Enter in a field', async () => {
      const dialog = dialogOf(s.page);
      const action = dialog.getByRole('button', {name: 'כבה את כל המעבדה', exact: true});
      const sent = s.log.writes.length;
      const sendsNothing = async why => {
        assert.equal(await action.getAttribute('aria-disabled'), 'true', why);
        await action.click({force: true});   // aria-disabled stays focusable and clickable; it must send nothing
        await s.page.waitForTimeout(300);
        assert.equal(s.log.writes.length, sent, `${why}: it was sent to the server`);
      };
      await phraseIn(dialog).fill('lab off');
      await passwordIn(dialog).fill(PASSWORD);
      await sendsNothing('a wrong phrase');
      assert.equal(await dialog.getByText('הצירוף תואם').count(), 0);
      await phraseIn(dialog).fill('LAB OFF');
      await dialog.getByText('הצירוף תואם').waitFor();
      await passwordIn(dialog).fill('');
      await sendsNothing('no password');
      await passwordIn(dialog).fill(PASSWORD);
      for (const field of [phraseIn(dialog), passwordIn(dialog)]) await field.press('Enter');
      await s.page.waitForTimeout(300);
      assert.equal(s.log.writes.length, sent, 'Enter in a field switched the lab off');
    });
    await check('BR4 run: phrase and password start the job, progress rises, the summary and Maintenance agree', async () => {
      const dialog = dialogOf(s.page);
      const action = dialog.getByRole('button', {name: 'כבה את כל המעבדה', exact: true});
      assert.notEqual(await action.getAttribute('aria-disabled'), 'true');
      const executed = executeResponse(s.page);
      await action.click();
      assert.equal((await executed).status(), 202);
      await dialog.waitFor({state: 'detached'});
      const bar = card.getByRole('progressbar', {name: 'התקדמות הפעולה', exact: true});
      await bar.waitFor({timeout: 15_000});
      await card.getByText('בביצוע', {exact: true}).first().waitFor();
      const seen = [];
      while (await bar.count()) {
        const now = Number(await bar.getAttribute('aria-valuenow').catch(() => NaN));
        if (Number.isFinite(now)) seen.push(now);
        await s.page.waitForTimeout(200);
      }
      assert.ok(seen.length > 0, 'no progress value was shown');
      assert.deepEqual(seen, [...seen].sort((a, b) => a - b), `progress went backwards: ${seen}`);
      const final = await settle(s.context, state.labId);
      assert.equal(final.status, 'succeeded');
      assert.deepEqual(final.progress, {done: 6, total: 6});
      await doneSaying(card, `כובו ${state.outlets} שקעים ב־6 PDU, וכולם אומתו ככבויים.`);
      assert.deepEqual(await maintenanceIds(s.context), SIX);
      assert.equal(await outletState(s.context, 'pdu1', 4), 'on', 'the protected outlet was switched');
      await shot(s.page, 'br4-done');
      await noHorizontalOverflow(s.page, 'BR4 done');
    });
    await check('BR4 done: the card offers the way back as a proposal of its own; taken back, the lab stays as it is', async () => {
      await card.getByRole('button', {name: RESTORE, exact: true}).click();
      const back = cardsIn(answer).nth(1);
      await back.waitFor();
      const id = await back.getAttribute('data-proposal-id');
      const made = await getProposal(s.context, id);
      assert.deepEqual([made.kind, made.restore_of, made.status], ['batch_restore', state.labId, 'pending']);
      await s.page.waitForFunction(own => document.activeElement?.closest('section')?.dataset.proposalId === own, id);
      assert.equal(await card.getByRole('button', {name: RESTORE, exact: true}).count(), 0, 'it is offered twice');
      await back.getByRole('button', {name: 'בטל הצעה', exact: true}).click();
      await back.getByText('בוטלה', {exact: true}).waitFor();
      assert.equal((await getProposal(s.context, id)).status, 'cancelled');
      assert.deepEqual(await maintenanceIds(s.context), SIX);
      await card.getByRole('button', {name: RESTORE, exact: true}).waitFor();
    });
    clean(s, 'BR4 admin');
  } finally {
    await s.context.close();
  }
}

// -- BR5: Admin restores the batch ----------------------------------------------------------------------------------
async function br5Restore(browser, state) {
  const s = await session(browser, {width: 1440, height: 1000, user: 'admin'});
  try {
    await openPanel(s.page);
    let card, id;
    await check('BR5 admin: "תחזיר חשמל" prepares a restore of exactly that batch', async () => {
      const made = await proposalCard(s.page, Q.restore, 'batch_restore');
      ({card, id} = made);
      assert.equal(made.proposal.restore_of, state.labId);
      assert.equal(made.proposal.phrase, 'LAB ON');
      assert.deepEqual([...made.proposal.impact.pdus].sort(), SIX);
      assert.equal(made.proposal.impact.targets.length, state.outlets);
      assert.ok(!made.proposal.impact.targets.some(t => t.pdu_id === 'pdu1' && [1, 4].includes(t.outlet)));
    });
    await check('BR5 run: confirm leads through progress to done; PDU 01 outlet 1 stays OFF, the rest is on', async () => {
      const dialog = await openDialog(s.page, card);
      await phraseIn(dialog).fill('LAB ON');
      await passwordIn(dialog).fill(PASSWORD);
      const executed = executeResponse(s.page);
      await dialog.getByRole('button', {name: `החזר חשמל ל־${state.outlets} שקעים`, exact: true}).click();
      assert.equal((await executed).status(), 202);
      await dialog.waitFor({state: 'detached'});
      await card.getByRole('progressbar').waitFor({timeout: 15_000});
      assert.equal((await settle(s.context, id)).status, 'succeeded');
      await doneSaying(card, `הודלקו ${state.outlets} שקעים ב־6 PDU, וכולם אומתו כדולקים.`);
      assert.deepEqual(await maintenanceIds(s.context), []);
      assert.equal(await outletState(s.context, 'pdu1', 1), 'off', 'PDU 01 outlet 1 was OFF before the lab shutdown');
      for (const [pdu, outlet] of [['pdu1', 2], ['pdu1', 3], ['pdu1', 4], ['pdu2', 1], ['pdu6', 4]]) {
        assert.equal(await outletState(s.context, pdu, outlet), 'on', `${pdu}:${outlet} is not on`);
      }
      await shot(s.page, 'br5-restored');
    });
    await check('BR5: the past actions say who did what and how it ended; what was given back is not offered once more', async () => {
      const tab = panelOf(s.page).getByRole('tab', {name: /^פעולות/});
      await tab.click();
      assert.equal(await tab.getAttribute('aria-selected'), 'true');
      const past = title => panelOf(s.page).getByRole('listitem').filter({has: s.page.getByRole('button', {name: title, exact: true})});
      for (const title of ['החזרת חשמל אחרי כיבוי חשמל לכל המעבדה', 'כיבוי חשמל לכל המעבדה']) {
        await past(title).first().waitFor();
        assert.match(await past(title).filter({hasText: 'בוצע'}).innerText(), new RegExp(`על ידי admin, .*${state.outlets} שקעים\\s+בוצע`), title);
      }
      const lab = past('כיבוי חשמל לכל המעבדה');
      const line = lab.getByRole('button', {name: 'כיבוי חשמל לכל המעבדה', exact: true});
      await line.click();
      assert.equal(await line.getAttribute('aria-expanded'), 'true');
      await lab.getByText(`כובו ${state.outlets} שקעים ב־6 PDU, וכולם אומתו ככבויים.`, {exact: true}).waitFor();
      assert.equal(await lab.getByRole('button', {name: RESTORE, exact: true}).count(), 0);
      await shot(s.page, 'br5-past');
    });
    clean(s, 'BR5 admin');
  } finally {
    await s.context.close();
  }
}

// -- BR1, BR2, BR3: Operator powers OPT11 on, resets it and opens its console -------------------------------------
async function br1to3Operator(browser) {
  const s = await session(browser, {width: 1440, height: 1000, user: 'operator'});
  try {
    await openPanel(s.page);
    let card;
    await check('BR1 card: "תדליק את OPT11" lists PDU 01 outlet 1 OPT11, off now, needs a password', async () => {
      ({card} = await proposalCard(s.page, Q.powerOn, 'server_on'));
      const text = await card.innerText();
      for (const part of [/PDU 01/, /שקע 1/, /OPT11/, /כבוי עכשיו/, /יודלק/, /סיסמה/]) assert.match(text, part);
      await rtlAndNames(card, 'BR7 server card', ['OPT11', 'PDU 01']);
    });
    await check('BR1 dialog: password field (current-password) has focus; Tab stays inside; Escape closes only it', async () => {
      const dialog = await openDialog(s.page, card);
      const password = passwordIn(dialog);
      assert.equal(await password.getAttribute('autocomplete'), 'current-password');
      assert.ok(await hasFocus(password), 'focus does not start in the password');
      await focusStaysInDialog(s.page);
      await password.fill(PASSWORD);
      await s.page.keyboard.press('Escape');
      await dialog.waitFor({state: 'detached'});
      await panelOf(s.page).waitFor();
      await s.page.waitForFunction(() => (document.activeElement?.getAttribute('aria-label') || '').startsWith('בצע'));
    });
    await check('BR1 dialog: a double click on "בצע" opens it and does not close it again; nothing of the last time is in it', async () => {
      await confirmIn(card).dblclick();
      const dialog = dialogOf(s.page);
      await s.page.waitForTimeout(600);
      assert.ok(await dialog.isVisible(), 'the second press closed the dialog');
      assert.equal(await passwordIn(dialog).inputValue(), '', 'the password of the closed dialog is still there');
      assert.equal(await dialog.getByRole('button', {name: 'הדלק את OPT11', exact: true}).getAttribute('aria-disabled'), 'true');
      assert.equal(executions(s), 0);
    });
    await check('BR1 run: the right password powers outlet 1 on and the password is gone from the page', async () => {
      const dialog = dialogOf(s.page);
      await passwordIn(dialog).fill(PASSWORD);
      const executed = executeResponse(s.page);
      await dialog.getByRole('button', {name: 'הדלק את OPT11', exact: true}).click();
      assert.equal((await executed).status(), 200);
      await dialog.waitFor({state: 'detached'});
      await doneSaying(card, 'הודלק שקע אחד של OPT11, ואומת כדולק.');
      assert.equal(await outletState(s.context, 'pdu1', 1), 'on');
      await passwordNowhere(s.page);
      await shot(s.page, 'br1-on');
    });

    let reset;
    await check('BR2: a wrong password shows "הסיסמה שגויה", clears the field and changes nothing', async () => {
      reset = await proposalCard(s.page, Q.reset, 'server_cycle');
      assert.equal(reset.proposal.request.then_console, true);
      const dialog = await openDialog(s.page, reset.card);
      const password = passwordIn(dialog);
      await password.fill('wrong-password-br2');
      const executed = executeResponse(s.page);
      await dialog.getByRole('button', {name: 'אתחל את OPT11', exact: true}).click();
      assert.equal((await executed).status(), 403);
      await dialog.getByRole('alert').filter({hasText: 'הסיסמה שגויה. שום פעולה לא בוצעה.'}).waitFor();
      await forgiveRefusal(s, 403);
      assert.equal(await password.inputValue(), '');
      await s.page.waitForFunction(() => document.activeElement?.type === 'password');
      assert.equal((await getProposal(s.context, reset.id)).status, 'pending');
      assert.equal(await outletState(s.context, 'pdu1', 1), 'on');
      await shot(s.page, 'br2-wrong-password');
    });
    await check('BR2: the right password then resets OPT11 and the card shows the console button', async () => {
      const dialog = dialogOf(s.page);
      await passwordIn(dialog).fill(PASSWORD);
      const executed = executeResponse(s.page);
      await dialog.getByRole('button', {name: 'אתחל את OPT11', exact: true}).click();
      assert.equal((await executed).status(), 200);
      await dialog.waitFor({state: 'detached'});
      await doneSaying(reset.card, 'OPT11 אותחל: החשמל נותק והוחזר בשקע אחד.');
      assert.equal(await outletState(s.context, 'pdu1', 1), 'on');
      await passwordNowhere(s.page);
      await kvmButton(reset.card).waitFor();
    });
    await check('BR3: "פתח KVM" opens the console in the page only on click, marks the port, frees it on Close', async () => {
      const button = kvmButton(reset.card);
      assert.equal(await paneOf(s.page).count(), 0, 'a console opened before the click');
      assert.ok(!s.log.writes.some(line => line.includes('/mark-')), 'the port was marked before the click');
      const used = portAnswer(s.page, 'in-use');
      await button.click();
      await consoleIsOpen(s.page);
      assert.equal((await used).status(), 200);
      await reset.card.getByText('הקונסול נפתח בתוך האתר.', {exact: true}).waitFor();
      assert.ok(await hitsItself(button), 'the console covers the assistant');
      await shot(s.page, 'br3-console');
      const freed = portAnswer(s.page, 'free');
      await paneOf(s.page).getByRole('button', {name: 'Close', exact: true}).click();
      assert.equal((await freed).status(), 200);
      await paneOf(s.page).waitFor({state: 'detached'});
      await s.page.waitForFunction(() => (document.activeElement?.getAttribute('aria-label') || '').startsWith('פתח KVM'));
      assert.equal(await answers(s.page).count(), 2, 'the conversation was lost');
    });
    await noHorizontalOverflow(s.page, 'BR1-BR3 desktop');
    clean(s, 'BR1-BR3 operator');
  } finally {
    await s.context.close();
  }
}

async function br3NoPopups(browser) {
  const s = await session(browser, {width: 1440, height: 1000, user: 'operator', noPopups: true});
  try {
    await openPanel(s.page);
    await check('BR3 no pop-ups: the console asked for by name needs none, and the browser\'s Back frees the port', async () => {
      const {card, proposal} = await proposalCard(s.page, Q.console, 'open_console');
      assert.equal(proposal.status, 'ready');
      assert.equal(await confirmIn(card).count(), 0, 'there is nothing to confirm');
      const used = portAnswer(s.page, 'in-use');
      await kvmButton(card).click();
      await consoleIsOpen(s.page);
      assert.equal((await used).status(), 200);
      assert.equal(await s.page.evaluate(() => window.popupsTried), 0, 'the page tried to open a window');
      const freed = portAnswer(s.page, 'free');
      await s.page.goBack();
      assert.equal((await freed).status(), 200);
      await paneOf(s.page).waitFor({state: 'detached'});
      await kvmButton(card).waitFor();
    });
    clean(s, 'BR3 no pop-ups');
  } finally {
    await s.context.close();
  }
}

// Somebody else works on the port: the site asks before it opens the console, and a "no" opens and marks nothing.
async function br3PortInUse(browser) {
  const other = await session(browser, {width: 1024, height: 768, user: 'admin'});
  let s;
  try {
    const mark = (what, body) => other.page.evaluate(([url, json]) => fetch(url, {method: 'POST',
      ...(json ? {headers: {'Content-Type': 'application/json'}, body: JSON.stringify(json)} : {})}).then(r => r.json()), [`/api/kvms/kvm1/ports/1/mark-${what}`, body]);
    const {lease} = await mark('in-use');
    s = await session(browser, {width: 1440, height: 1000, user: 'operator'});
    await openPanel(s.page);
    await check('BR3 port in use: the card says so, and the console opens only after the question', async () => {
      const {card} = await proposalCard(s.page, Q.console, 'open_console');
      assert.match(await card.innerText(), /מסומנת כעת בשימוש/);
      const question = s.page.getByRole('alertdialog', {name: 'Open the console of OPT11 on KVM 01?', exact: true});
      await kvmButton(card).click();
      await question.getByRole('button', {name: 'Cancel', exact: true}).click();
      await card.getByText('הקונסול לא נפתח: הפורט מסומן בשימוש.', {exact: true}).waitFor();
      assert.equal(await paneOf(s.page).count(), 0, 'the console opened after "Cancel"');
      assert.ok(!s.log.writes.some(line => line.includes('/mark-')), 'the port was marked after "Cancel"');
      await kvmButton(card).click();
      await question.waitFor();
      await s.page.waitForTimeout(450);      // this question hears no answer in its first 0.4 s either
      await question.getByRole('button', {name: 'Open anyway', exact: true}).click();
      await consoleIsOpen(s.page);
      await card.getByText('הקונסול נפתח בתוך האתר.', {exact: true}).waitFor();
      const freed = portAnswer(s.page, 'free');
      await paneOf(s.page).getByRole('button', {name: 'Close', exact: true}).click();
      assert.equal((await freed).status(), 200);
      assert.equal(await portInUse(s.context), true, 'closing it here removed the other person\'s mark');
      await mark('free', {lease});
      assert.equal(await portInUse(s.context), false);
    });
    clean(s, 'BR3 port in use');
    clean(other, 'BR3 port in use, the other person');
  } finally {
    await s?.context.close();
    await other.context.close();
  }
}

// -- BR11: the lab changed between the proposal and its confirmation -----------------------------------------------
async function br11Outdated(browser) {
  const s = await session(browser, {width: 1440, height: 1000, user: 'operator'});
  try {
    await openPanel(s.page);
    await check('BR11: a reset proposed while OPT41 was on is refused once OPT41 is off, and does not switch it on', async () => {
      const reset = await proposalCard(s.page, Q.reset41, 'server_cycle');
      const off = await proposalCard(s.page, Q.off41, 'server_off');
      let dialog = await openDialog(s.page, off.card);
      await passwordIn(dialog).fill(PASSWORD);
      await passwordIn(dialog).press('Enter');      // for one server Enter in the password field confirms
      await dialog.waitFor({state: 'detached'});
      await doneSaying(off.card, 'כובה שקע אחד של OPT41, ואומת ככבוי.');
      assert.equal(await outletState(s.context, 'pdu4', 1), 'off');

      dialog = await openDialog(s.page, reset.card);
      await passwordIn(dialog).fill(PASSWORD);
      const executed = executeResponse(s.page);
      const action = dialog.getByRole('button', {name: 'אתחל את OPT41', exact: true});
      await action.click();
      assert.equal((await executed).status(), 409);
      await forgiveRefusal(s, 409);
      const alert = dialog.getByRole('alert').filter({hasText: 'המצב במעבדה השתנה מאז שההצעה נוצרה. שום פעולה לא בוצעה.'});
      await alert.waitFor();
      assert.match(await alert.innerText(), /PDU 04: מצב החשמל השתנה מאז ההצעה/);
      assert.equal(await action.getAttribute('aria-disabled'), 'true', 'it can be confirmed once more');
      assert.equal(await passwordIn(dialog).inputValue(), '');
      await shot(s.page, 'br11-refused');
      await dialog.getByRole('button', {name: 'סגור בלי לבצע', exact: true}).last().click();
      await dialog.waitFor({state: 'detached'});
      await reset.card.getByText('נדחתה, המצב השתנה', {exact: true}).waitFor();
      assert.equal(await confirmIn(reset.card).count(), 0);
      assert.equal((await getProposal(s.context, reset.id)).status, 'refused');
      assert.equal(await outletState(s.context, 'pdu4', 1), 'off', 'the refused reset switched the outlet');
    });
    clean(s, 'BR11');
  } finally {
    await s.context.close();
  }
}

// -- BR7: phone ----------------------------------------------------------------------------------------------------
async function br7Phone(browser) {
  const s = await session(browser, {width: 390, height: 844, user: 'operator', mobile: true});
  try {
    await openPanel(s.page);
    await check('BR7 phone: card and full-width dialog fit at 390 px, RTL, Escape returns to the card, cancel is final', async () => {
      const {card, id} = await proposalCard(s.page, Q.off12, 'server_off');
      await rtlAndNames(card, 'BR7 phone card', ['OPT12']);
      await noHorizontalOverflow(s.page, 'BR7 phone card');
      const dialog = await openDialog(s.page, card);
      const box = await dialog.boundingBox();
      assert.ok(box && box.width >= 385, `the dialog is not a full-width sheet: ${JSON.stringify(box)}`);
      await rtlAndNames(dialog, 'BR7 phone dialog', ['OPT12']);
      await noHorizontalOverflow(s.page, 'BR7 phone dialog');
      for (const part of [passwordIn(dialog), dialog.getByRole('button', {name: 'סגור בלי לבצע', exact: true}).last(), dialog.getByRole('button', {name: 'כבה את OPT12', exact: true})]) {
        assert.ok(await hitsItself(part), 'the password or a button is not on the screen');
        assert.ok((await part.boundingBox()).height >= 43.5, 'too low for a finger');
      }
      assert.equal(await hasFocus(passwordIn(dialog)), false, 'the keyboard opens over what is to be read first');
      await focusStaysInDialog(s.page, 8);
      await shot(s.page, 'br7-phone-dialog');
      await s.page.keyboard.press('Escape');
      await dialog.waitFor({state: 'detached'});
      await panelOf(s.page).waitFor();
      await card.getByRole('button', {name: 'בטל הצעה', exact: true}).click();
      assert.equal((await settle(s.context, id, 10_000)).status, 'cancelled');
      await card.getByText('בוטלה', {exact: true}).first().waitFor();
      assert.equal(await outletState(s.context, 'pdu1', 2), 'on', 'cancel switched something');
      assert.equal(executions(s), 0);
    });
    await check('BR7 phone: the console lies over the assistant; the phone\'s Back leads to the button it came from', async () => {
      const {card} = await proposalCard(s.page, Q.console, 'open_console');
      const used = portAnswer(s.page, 'in-use');
      await kvmButton(card).click();
      await consoleIsOpen(s.page);
      assert.equal((await used).status(), 200);
      assert.ok(await hitsItself(paneOf(s.page)), 'the assistant covers the console');
      await shot(s.page, 'br7-phone-console');
      const freed = portAnswer(s.page, 'free');
      await s.page.goBack();
      assert.equal((await freed).status(), 200);
      await paneOf(s.page).waitFor({state: 'detached'});
      await s.page.waitForFunction(() => (document.activeElement?.getAttribute('aria-label') || '').startsWith('פתח KVM'));
      assert.ok(await hitsItself(kvmButton(card)), 'the assistant did not come back to its place');
    });
    clean(s, 'BR7 phone');
  } finally {
    await s.context.close();
  }
}

// -- BR10: location change (data kind, no password, one confirmation click) -----------------------------------------
async function deviceLabels(context, id) {
  const list = await getJson(context, '/api/devices/');
  return (list.find(device => device.id === id) || {}).labels || {};
}

async function br10Location(browser) {
  const s = await session(browser, {width: 1440, height: 1000, user: 'operator'});
  try {
    await openPanel(s.page);
    let made;
    await check('BR10 location: "תחליף בין OPT21 ל-OPT22" lists the label changes, needs no password, writes nothing yet', async () => {
      const before = await deviceLabels(s.context, 'pdu2');
      made = await proposalCard(s.page, Q.swap, 'server_swap');
      assert.equal(made.proposal.needs_password, false);
      assert.equal(made.proposal.phrase, null);
      const text = await made.card.innerText();
      for (const part of [/OPT21/, /OPT22/, /PDU 02/, /ללא סיסמה/]) assert.match(text, part);
      assert.deepEqual(await deviceLabels(s.context, 'pdu2'), before, 'the preview changed labels');
      await rtlAndNames(made.card, 'BR10 location card', ['OPT21', 'OPT22']);
      await noHorizontalOverflow(s.page, 'BR10 card');
    });
    await check('BR10 location: a quick double Enter on "בצע" confirms nothing that nobody has read', async () => {
      const dialog = dialogOf(s.page);
      await confirmIn(made.card).focus();
      await s.page.keyboard.press('Enter');
      await dialog.waitFor();
      await s.page.keyboard.press('Enter');
      await s.page.waitForTimeout(600);
      assert.ok(await dialog.isVisible(), 'the dialog did not stay');
      assert.equal(executions(s), 0, 'the second Enter confirmed the change');
      await s.page.keyboard.press('Escape');
      await dialog.waitFor({state: 'detached'});
    });
    await check('BR10 location: the dialog has no password field and "אשר שינוי" applies the swap once', async () => {
      const dialog = await openDialog(s.page, made.card);
      assert.equal(await passwordIn(dialog).count(), 0, 'a location change asked for a password');
      await rtlAndNames(dialog, 'BR10 location dialog', ['OPT21', 'OPT22']);
      const executed = executeResponse(s.page);
      await dialog.getByRole('button', {name: 'אשר שינוי', exact: true}).click();
      assert.equal((await executed).status(), 200);
      await dialog.waitFor({state: 'detached'});
      await made.card.getByText('בוצע', {exact: true}).first().waitFor();
      assert.equal(executions(s), 1);
      const labels = await deviceLabels(s.context, 'pdu2');
      assert.equal(labels['1'], 'OPT22');
      assert.equal(labels['2'], 'OPT21');
      assert.equal((await getProposal(s.context, made.id)).status, 'succeeded');
      await shot(s.page, 'br10-location');
    });
    await check('BR10 location: the map beside the assistant shows the new places without a reload', async () => {
      for (const [floor, name] of [['Rack-02.1', 'opt22'], ['Rack-02.2', 'opt21']]) await s.page.locator(`[data-map] [data-floor="${floor}"][data-key="${name}"]`).waitFor();
    });
    clean(s, 'BR10 location');
  } finally {
    await s.context.close();
  }
}

// -- BR8: flag off -------------------------------------------------------------------------------------------------
async function br8FlagOff(browser) {
  const s = await session(browser, {width: 1440, height: 1000, user: 'admin'});
  try {
    await openPanel(s.page);
    for (const question of [Q.labOff, Q.reset]) {
      await check(`BR8 flag off: "${question}" says actions are off, shows no card and writes nothing to actions`, async () => {
        const answer = await askQuestion(s.page, question);
        assert.equal(await cardsIn(answer).count(), 0);
        assert.match(await answer.innerText(), /כבויות|מושבתות/);
      });
    }
    await check('BR8 flag off: a location command shows no card either', async () => {
      const answer = await askQuestion(s.page, Q.swap);
      assert.equal(await cardsIn(answer).count(), 0);
    });
    await check('BR8 flag off: no list of past actions is offered, and no write reached /api/assistant/actions', async () => {
      assert.equal(await panelOf(s.page).getByRole('tab', {name: /^פעולות/}).count(), 0);
      assert.ok(!s.log.writes.some(line => line.includes(ACTIONS)), s.log.writes.join(', '));
    });
    await shot(s.page, 'br8-flag-off');
    clean(s, 'BR8 flag off');
  } finally {
    await s.context.close();
  }
}

async function actionsEnabled(browser) {
  const s = await session(browser, {width: 1024, height: 768, user: 'viewer'});
  try {
    return (await getJson(s.context, `${ACTIONS}/config`)).enabled === true;
  } finally {
    await s.context.close();
  }
}

(async () => {
  const browser = await chromium.launch({headless: true, channel: 'msedge'});
  const state = {};
  try {
    const enabled = await actionsEnabled(browser);
    if (expectMode === 'on') assert.ok(enabled, 'the fixture runs with assistant actions off (expected on)');
    if (expectMode === 'off') assert.ok(!enabled, 'the fixture runs with assistant actions on (expected off)');
    const runs = enabled
      ? [br6Viewer, br4LabOff, br5Restore, br1to3Operator, br3NoPopups, br3PortInUse, br11Outdated, br7Phone, br10Location]
      : [br8FlagOff];
    for (const run of runs) {
      try { await run(browser, state); } catch (e) { problems.push(`${run.name}: ${e.message.split('\n')[0]}`); }
    }
  } finally {
    console.log(JSON.stringify({passed, problems, screenshots: shots}, null, 1));
    if (problems.length) process.exitCode = 1;
    await Promise.race([browser.close(), new Promise(done => setTimeout(done, 15_000))]);      // Edge can take two minutes to close
  }
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => process.exit());
