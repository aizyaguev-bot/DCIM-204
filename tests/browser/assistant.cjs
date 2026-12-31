// The lab assistant's panel (components/assistant/*), end to end in Microsoft Edge against tests/browser/assistant_fixture.py:
// its demo mode, made-up data, no hardware, no language model. The panel opens from the bar's Assistant button; where the
// bar has no room for it, from the bar's menu.
//   desktop 1440, Viewer: the panel stands beside the page and is not modal; two owner questions with facts, guesses,
//     ordered checks, sources and what is missing; the number of a source opens the list at that source; a name in an
//     answer opens what it names, also from another page, and the panel stays; a question can be about what is open in the
//     lab; a draft is read only (AM-3); Tab, Escape and Enter; a new conversation, and deleting one
//   desktop, Operator: a draft is changed, looked at, saved into the fixture, and listed with the work items; the second
//     press of a double click never answers the question that the first one brought up
//   the bar's button: it says when an answer waits; it comes when an Admin saved a key and goes when the key is removed,
//     without a reload
//   phones 390 and 375: the panel is the whole screen and modal (AM-4); a name closes it and shows the thing; Back closes it
//   low screens: the conversation keeps its height, the question field and Send stay on the screen (AM-1)
//   tablets: a name closes the panel, which would cover what it opens (AM-2)
// Everywhere: nothing scrolls sideways, no console errors, and no writes but the sign-in and the assistant's own.
//
//   node tests/browser/run.mjs assistant      starts the fixture and runs this (--dist <built frontend> for new UI code)
//   DCIM_PREVIEW_URL=http://127.0.0.1:8791 DCIM_QA_SCREENS=<folder> node tests/browser/assistant.cjs      against one that runs
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:8791';
const screens = process.env.DCIM_QA_SCREENS || os.tmpdir();
const PASSWORD = 'test-password-123';
const MARKER = 'LOCAL PREVIEW - TEST DATA';
const ANSWER_TIMEOUT = 90_000;
const Q_DOWN = 'מה נפל במעבדה?';
const Q_CAPACITY = 'האם אפשר להוסיף שרת לארון Rack-01?';
// Writes this check may send: sign-in and the assistant's own endpoints.
const ALLOWED_WRITES = [/^POST \/api\/auth\/login$/, /^POST \/api\/assistant\/chat$/, /^POST \/api\/assistant\/work-items$/,
  /^DELETE \/api\/assistant\/conversations\/[0-9a-f]{32}$/];

const passed = [];
const problems = [];
const shots = [];
const check = (name, fn) => fn().then(() => passed.push(name));

async function session(browser, {width, height, user, mobile = false, writes = ALLOWED_WRITES}) {
  const context = await browser.newContext({viewport: {width, height}, isMobile: mobile, hasTouch: mobile,
    deviceScaleFactor: 1, locale: 'he-IL'});
  await context.addInitScript(() => { try { localStorage.setItem('dcim.seenVersion', 'LOCAL PREVIEW - TEST DATA'); } catch {} });
  await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
  const page = await context.newPage();
  const log = {errors: [], writes: []};
  page.on('pageerror', e => log.errors.push(`pageerror: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') log.errors.push(`console: ${m.text()}`); });
  page.on('request', r => {
    if (['GET', 'HEAD'].includes(r.method())) return;
    const line = `${r.method()} ${new URL(r.url()).pathname}`;
    log.writes.push(line);
    if (!writes.some(rule => rule.test(line))) log.errors.push(`unexpected write: ${line}`);
  });
  await page.goto(origin);
  await page.getByLabel('Username', {exact: true}).fill(user);
  await page.getByLabel('Password', {exact: true}).fill(PASSWORD);
  await page.getByRole('button', {name: 'Sign in', exact: true}).click();
  await page.locator('[data-map]').waitFor();
  const version = await (await context.request.get(origin + '/api/version')).json();
  assert.equal(version.version, MARKER, 'refusing to run against anything but the isolated fixture');
  return {context, page, log};
}

const panelOf = page => page.locator('#assistant-panel');
const answers = page => panelOf(page).locator('article[data-role="assistant"]');
const questionField = page => panelOf(page).getByLabel('שאלה לעוזר המעבדה');
// The band under the map: what is selected in the lab.
const band = page => page.locator('[data-dock]');
const bandTitle = (page, name) => band(page).getByRole('heading', {name, exact: true});
const openedThing = page => new URL(page.url()).searchParams.get('open');
const partOf = (answer, title) => answer.locator('section').filter({has: answer.page().getByRole('heading', {name: title})});

// The bar's button, or the entry of its menu. The button is in the page as soon as the assistant is offered at all.
async function pressAssistant(page) {
  const button = page.locator('[data-assistant-button]');
  await button.waitFor({state: 'attached'});
  if (await button.isVisible()) { await button.click(); return; }
  await page.locator('.sh-bar').getByRole('button', {name: 'Menu', exact: true}).click();
  await page.getByRole('menuitem', {name: 'Lab assistant', exact: true}).click();
}

async function openPanel(page) {
  await pressAssistant(page);
  await panelOf(page).waitFor();
  await panelOf(page).getByRole('note').filter({hasText: 'מצב הדגמה'}).first().waitFor();
}

async function askQuestion(page, text) {
  const before = await answers(page).count();
  await questionField(page).fill(text);
  await questionField(page).press('Enter');
  await answers(page).nth(before).waitFor({timeout: ANSWER_TIMEOUT});
  return answers(page).nth(before);
}

async function noHorizontalOverflow(page, label) {
  const sizes = await page.evaluate(() => {
    const panel = document.getElementById('assistant-panel');
    return {doc: document.documentElement.scrollWidth, view: window.innerWidth,
      panel: panel ? panel.scrollWidth - panel.clientWidth : 0};
  });
  assert.ok(sizes.doc <= sizes.view + 1, `${label}: page scrolls sideways (${sizes.doc} > ${sizes.view})`);
  assert.ok(sizes.panel <= 1, `${label}: panel scrolls sideways (${sizes.panel}px)`);
}

// Sizes of the open panel: the conversation, the question field, the keyboard hint, whether the panel itself overflows,
// and whether Send is fully on the screen and not covered.
async function panelLayout(page) {
  return page.evaluate(() => {
    const panel = document.getElementById('assistant-panel');
    const log = panel.querySelector('[role="log"]');
    const input = panel.querySelector('form textarea');
    const hint = document.getElementById(input.getAttribute('aria-describedby').split(' ')[0]);
    const send = panel.querySelector('form button[type="submit"]');
    const r = send.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return {log: log.clientHeight, overflow: panel.scrollHeight - panel.clientHeight, input: input.offsetHeight,
      hintPresent: !!hint, hint: hint ? hint.getBoundingClientRect().height : 0, send: [r.left, r.top, r.right, r.bottom].map(Math.round),
      sendVisible: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth && !!hit && (hit === send || send.contains(hit))};
  });
}

// A screen with room: a long conversation, and a question field that grows with the text and pushes nothing off the
// screen. The keyboard hint is only for a keyboard: a touch screen has no Shift+Enter.
async function roomyLayout(page, label, {touch = false} = {}) {
  const m = await panelLayout(page);
  assert.ok(m.log >= 400, `${label}: conversation only ${m.log}px`);
  assert.ok(m.overflow <= 1, `${label}: panel overflows by ${m.overflow}px`);
  assert.ok(m.sendVisible, `${label}: Send not fully visible ${m.send}`);
  assert.ok(m.hintPresent && (m.hint > 1) === !touch, `${label}: the keyboard hint is ${m.hint}px high`);
  await questionField(page).fill(Array(6).fill('שורה של שאלה ארוכה').join('\n'));
  const long = await panelLayout(page);
  assert.ok(m.input >= 44 && long.input >= 120, `${label}: the question field is ${m.input}px, with six lines ${long.input}px`);
  assert.ok(long.log >= 300 && long.overflow <= 1 && long.sendVisible, `${label}: a long question breaks the panel ${JSON.stringify(long)}`);
  await questionField(page).fill('');
}

// The element itself (or its content) is what a click at its centre hits: it is on the screen and nothing covers it.
const hitsItself = locator => locator.evaluate(el => {
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return !!hit && (hit === el || el.contains(hit));
});
const focusInside = locator => locator.evaluate(el => el.contains(document.activeElement));
const focusComesTo = (page, selector) => page.waitForFunction(s => !!document.activeElement?.matches(s), selector);
const rootOverflow = page => page.evaluate(() => document.documentElement.style.overflow);
// A dialog or a question hears no press in its first 0.4 s: that one was meant for the button that brought it up.
const readIt = page => page.waitForTimeout(450);

async function shot(page, name) {
  fs.mkdirSync(screens, {recursive: true});
  const file = path.join(screens, `ai-assistant-${name}.png`);
  await page.screenshot({path: file});
  shots.push(file);
}

async function desktopViewer(browser) {
  const {context, page, log} = await session(browser, {width: 1440, height: 1000, user: 'viewer'});
  try {
    await check('desktop: the panel opens with the demo note and the focus in the question field', async () => {
      await openPanel(page);
      await focusComesTo(page, '#assistant-panel form textarea');
      assert.equal(await panelOf(page).getAttribute('dir'), 'rtl');
      assert.equal(await panelOf(page).getAttribute('lang'), 'he');
      await panelOf(page).getByText('הדגמה', {exact: true}).waitFor();
    });

    await check('desktop: the panel stands beside the page, is not modal, and has room for the conversation', async () => {
      assert.equal(await panelOf(page).getAttribute('role'), 'complementary');
      assert.equal(await panelOf(page).getAttribute('aria-modal'), null);
      assert.notEqual(await rootOverflow(page), 'hidden', 'the page beside the panel was locked');
      assert.ok(await hitsItself(page.locator('[data-assistant-button]')), 'the panel covers the bar');
      assert.ok(await hitsItself(page.locator('[data-map] [data-floor]').first()), 'the map cannot be used beside the panel');
      await roomyLayout(page, 'desktop 1440x1000');
    });

    let first;
    await check('desktop: "מה נפל במעבדה?" gives facts, a guess, ordered checks, sources and what is missing', async () => {
      first = await askQuestion(page, Q_DOWN);
      for (const title of ['עובדות', 'השערות', 'מה לבדוק קודם', 'מקורות', 'מידע חסר']) {
        await first.getByRole('heading', {name: title}).first().waitFor();
      }
      assert.ok((await partOf(first, 'מה לבדוק קודם').locator('ol > li').count()) >= 1, 'no ordered checks');
      assert.match(await first.innerText(), /מצב הדגמה/);
      assert.match(await first.innerText(), /OPT11/);
      assert.match(await first.innerText(), /שקע 1/);
      assert.ok((await first.locator('li[id^="assistant-src-"]').count()) >= 3, 'sources list too short');
      assert.equal(await first.getByText('ללא מקור', {exact: true}).count(), 0, 'a fact without a source');
    });

    await check('desktop: the number of a source opens the list at that source', async () => {
      assert.equal(await first.locator('li[id^="assistant-src-"]').first().isVisible(), false, 'the list is closed until it is asked for');
      const chip = first.getByRole('button', {name: /^מקור:/}).first();
      const [, number, name] = /^מקור: (\d+), (.+), [^,]+$/.exec(await chip.getAttribute('aria-label'));
      await chip.click();
      await focusComesTo(page, '[id^="assistant-src-"]');
      const line = page.locator(':focus');
      assert.match(await line.getAttribute('id'), new RegExp(`-${Number(number) - 1}$`), 'another source was opened');
      assert.ok((await line.innerText()).includes(name), 'the line names another source');
      assert.ok(await hitsItself(line), 'the source is not in view');
    });

    await shot(page, 'desktop-answer');
    await noHorizontalOverflow(page, 'desktop answer');

    await check('desktop: the name of a PDU opens it, and the panel stays open', async () => {
      const name = first.getByRole('link', {name: 'PDU 01', exact: true}).first();
      assert.equal(await name.getAttribute('title'), 'הצג את הפרטים של PDU 01');
      await name.click();
      await bandTitle(page, 'PDU 01').waitFor();
      assert.equal(openedThing(page), 'dev:pdu1');
      await panelOf(page).waitFor();
      assert.equal(await answers(page).count(), 1, 'the conversation was lost');
    });

    await check('desktop: a question is about what is open in the lab, until the person says no', async () => {
      const about = panelOf(page).getByText(/^בהקשר:/);
      assert.equal(await about.innerText(), 'בהקשר: PDU 01');
      const answer = await askQuestion(page, 'מה המצב של ה-PDU הזה?');
      assert.match(await answer.innerText(), /PDU 01: /);
      assert.match(await answer.innerText(), /התשובה מתייחסת לרכיב מהמסך שבו אתה צופה: PDU 01/);
      await panelOf(page).getByRole('button', {name: 'הסר את ההקשר מהשאלות', exact: true}).click();
      await about.waitFor({state: 'detached'});
    });

    let capacity;
    await check('desktop: the capacity question gives a recommendation with missing information', async () => {
      capacity = await askQuestion(page, Q_CAPACITY);
      await capacity.getByRole('heading', {name: 'המלצות'}).waitFor();
      await capacity.getByText('מידע חסר להחלטה').first().waitFor();
      assert.match(await capacity.innerText(), /Rack-01/);
      assert.match(await capacity.innerText(), /מותנה|conditional|אין כאן אישור סופי/);
    });

    await check('desktop: a Viewer reads the draft as a text and cannot change or save it', async () => {
      await capacity.getByRole('button', {name: 'הצג טיוטת עבודה', exact: true}).first().click();
      const dialog = page.getByRole('dialog', {name: 'טיוטת עבודה'});
      await dialog.waitFor();
      await dialog.getByText('נדרשת הרשאת Operator כדי לשמור').waitFor();
      await dialog.getByText('הצעה מהעוזר, לקריאה בלבד. היא לא נשמרה.').waitFor();
      assert.doesNotMatch(await dialog.innerText(), /להעביר|אפשר לערוך/, 'the Viewer is still invited to edit or hand on the draft');
      const draft = await dialog.locator('.dlg-body').innerText();
      assert.match(draft, /בדיקת היתכנות להוספת שרת לארון Rack-01/);
      assert.ok((await dialog.locator('ol > li').count()) >= 1, 'the draft shows no steps');
      // Nothing to type in or to press: no field, no way to add, move or delete a step.
      assert.equal(await dialog.locator('input, textarea, select, [contenteditable]').count(), 0, 'the Viewer has a field to change');
      assert.deepEqual(await dialog.getByRole('button').evaluateAll(all => all.map(b => [b.getAttribute('aria-label') || b.textContent, b.disabled])),
        [['סגור', false], ['סגור', false], ['המשך לשמירה', true]]);
      await page.keyboard.press('Enter');
      await page.keyboard.type('xyz');
      assert.equal(await dialog.locator('.dlg-body').innerText(), draft, 'typing changed the draft');
      assert.equal(await dialog.getByText('לסגור בלי לשמור?').count(), 0);
      await shot(page, 'desktop-draft-viewer');
      await readIt(page);
      await dialog.getByRole('button', {name: 'סגור', exact: true}).last().click();   // closes at once, nothing to discard
      await dialog.waitFor({state: 'detached'});
      await panelOf(page).waitFor();
    });

    await check('desktop: Escape closes only the Viewer draft dialog', async () => {
      await capacity.getByRole('button', {name: 'הצג טיוטת עבודה', exact: true}).first().click();
      const dialog = page.getByRole('dialog', {name: 'טיוטת עבודה'});
      await dialog.waitFor();
      await page.keyboard.press('Escape');
      await dialog.waitFor({state: 'detached'});
      await panelOf(page).waitFor();   // Escape closed the dialog only
      assert.equal(await page.locator(':focus').innerText(), 'הצג טיוטת עבודה', 'the focus did not come back to the button');
    });

    await check('desktop: from another page the name of a rack leads to the rack', async () => {
      await page.getByRole('navigation', {name: 'Main', exact: true}).getByText('Power', {exact: true}).click();
      await page.waitForFunction(() => new URL(location.href).searchParams.get('tab') === 'power');
      await page.locator('[data-map]').waitFor({state: 'detached'});
      const name = capacity.getByRole('link', {name: 'Rack-01', exact: true}).first();
      assert.equal(await name.getAttribute('title'), 'הצג את Rack-01 במפת המעבדה');
      await name.click();
      await bandTitle(page, 'Rack-01').waitFor();
      assert.equal(openedThing(page), 'rack:Rack-01');
      assert.equal(new URL(page.url()).searchParams.get('tab'), 'lab');
      await panelOf(page).waitFor();
    });

    await check('desktop: Tab reaches the panel from the page and Escape closes only the panel', async () => {
      await bandTitle(page, 'Rack-01').click();
      assert.equal(await focusInside(panelOf(page)), false);
      let inside = false;
      for (let i = 0; i < 80 && !inside; i++) {
        await page.keyboard.press('Tab');
        inside = await page.evaluate(() => !!document.getElementById('assistant-panel')?.contains(document.activeElement));
      }
      assert.ok(inside, 'Tab never reached the assistant panel');
      const url = page.url();
      await page.keyboard.press('Escape');
      await panelOf(page).waitFor({state: 'detached'});
      assert.equal(page.url(), url, 'Escape changed the page');
      await bandTitle(page, 'Rack-01').waitFor();
      await focusComesTo(page, '[aria-controls="assistant-panel"]');
    });

    await check('desktop: keyboard reopens the panel with the conversation kept', async () => {
      await page.keyboard.press('Enter');
      await panelOf(page).waitFor();
      await page.waitForFunction(() => document.getElementById('assistant-panel')?.contains(document.activeElement));
      await answers(page).nth(1).waitFor({timeout: 30_000});
    });

    await check('desktop: "new conversation" clears the log; delete removes it from the saved ones', async () => {
      await panelOf(page).getByRole('button', {name: 'שיחה חדשה'}).click();
      assert.equal(await panelOf(page).locator('[data-message]').count(), 0);
      const past = panelOf(page).getByRole('button', {name: 'שיחות קודמות', exact: true});
      await past.click();
      assert.equal(await past.getAttribute('aria-pressed'), 'true');
      const removes = panelOf(page).getByRole('button', {name: /^מחק את השיחה:/});
      await removes.first().waitFor();
      const before = await removes.count();
      const deleted = page.waitForResponse(r => r.request().method() === 'DELETE' && r.url().includes('/api/assistant/conversations/'));
      await removes.first().click();
      await panelOf(page).getByText('למחוק?', {exact: true}).waitFor();
      await readIt(page);
      await panelOf(page).getByRole('button', {name: 'מחק', exact: true}).click();
      assert.equal((await deleted).status(), 200);
      await panelOf(page).getByText('השיחה נמחקה.').waitFor();
      assert.equal(await removes.count(), before - 1);
    });

    await noHorizontalOverflow(page, 'desktop end');
    assert.deepEqual(log.errors, [], 'desktop errors');
    passed.push('desktop: 0 console errors, only assistant writes');
  } finally {
    await context.close();
  }
}

async function desktopOperator(browser) {
  const {context, page, log} = await session(browser, {width: 1440, height: 1000, user: 'operator'});
  try {
    await openPanel(page);
    const capacity = await askQuestion(page, Q_CAPACITY);
    const dialog = page.getByRole('dialog', {name: 'טיוטת עבודה'});
    const button = name => dialog.getByRole('button', {name, exact: true});
    const leave = dialog.getByText('לסגור בלי לשמור?');
    const lastLook = dialog.getByRole('heading', {name: 'לשמור משימה חדשה?'});

    await check('operator: the second press of a double click never answers the question that the first one brought up', async () => {
      const staysAfter = async (press, question, label) => {
        await readIt(page);
        await press.dblclick();
        await question.waitFor();
        await page.waitForTimeout(300);
        assert.ok(await question.isVisible(), label);
      };
      await staysAfter(capacity.getByRole('button', {name: 'צור טיוטת עבודה', exact: true}).first(), dialog, 'the draft closed at once');
      await dialog.getByLabel('כותרת', {exact: true}).fill('כותרת אחרת');
      await staysAfter(button('ביטול'), leave, 'the question about the changes was answered');
      await page.keyboard.press('Escape');
      await leave.waitFor({state: 'detached'});
      await staysAfter(button('המשך לשמירה'), lastLook, 'the last look was closed');
      assert.equal(await leave.count(), 0, 'the last look asks whether to close');
      await page.keyboard.press('Escape');
      await lastLook.waitFor({state: 'detached'});
      await page.keyboard.press('Escape');
      await leave.waitFor();
      await readIt(page);
      await button('סגור בלי לשמור').click();
      await dialog.waitFor({state: 'detached'});
      const past = panelOf(page).getByRole('button', {name: 'שיחות קודמות', exact: true});
      await past.click();
      const bin = panelOf(page).getByRole('button', {name: /^מחק את השיחה:/}).first();
      await staysAfter(bin, panelOf(page).getByText('למחוק?', {exact: true}), 'the conversation was opened or deleted');
      await past.click();
      await answers(page).first().waitFor();
      assert.deepEqual(log.writes.filter(w => !/^POST .*(login|chat)$/.test(w)), [], 'a double click wrote something');
    });

    await check('operator: a draft is changed, looked at once more and saved into the fixture', async () => {
      await capacity.getByRole('button', {name: 'צור טיוטת עבודה', exact: true}).first().click();
      await dialog.waitFor();
      // Regression for AM-3: an Operator still edits the draft, and closing an edited draft asks first.
      assert.equal(await dialog.getByText('לקריאה בלבד').count(), 0, 'the Operator sees the read-only note');
      await dialog.getByText('הצעה', {exact: true}).waitFor();
      const title = dialog.getByLabel('כותרת', {exact: true});
      const named = `${await title.inputValue()} (נבדק)`;
      await title.fill(named);
      await dialog.getByText('טיוטה', {exact: true}).waitFor();
      const high = dialog.getByRole('group', {name: 'עדיפות'}).getByRole('button', {name: 'גבוהה', exact: true});
      await high.click();
      assert.equal(await high.getAttribute('aria-pressed'), 'true');
      const steps = dialog.getByRole('textbox', {name: /^שלב \d+$/});
      const stepCount = await steps.count();
      assert.ok(stepCount >= 1, 'the draft has no steps to check');
      await steps.first().press('Enter');
      assert.equal(await steps.count(), stepCount + 1, 'Enter in a step did not add a step');
      assert.ok(await steps.nth(1).evaluate(el => el === document.activeElement), 'the new step is not where one types');
      await page.keyboard.type('צעד שנוסף');
      await readIt(page);
      await button('ביטול').click();
      await leave.waitFor();
      await readIt(page);
      await button('המשך לערוך').click();
      await leave.waitFor({state: 'detached'});
      await readIt(page);
      await button('המשך לשמירה').click();
      await lastLook.waitFor();
      // Exactly what will be stored, before anything was sent.
      const stored = await dialog.locator('.dlg-body').innerText();
      for (const part of [named, 'גבוהה', 'צעד שנוסף']) assert.ok(stored.includes(part), `the last look does not show "${part}"`);
      assert.ok(!log.writes.includes('POST /api/assistant/work-items'), 'the draft was saved before it was confirmed');
      await shot(page, 'desktop-draft-confirm');
      await readIt(page);
      await button('שמור משימה').click();
      await dialog.waitFor({state: 'detached'});
      await panelOf(page).getByText(`המשימה "${named}" נשמרה.`).waitFor();
      await panelOf(page).getByRole('button', {name: 'הצג משימות עבודה', exact: true}).click();
      const tab = panelOf(page).getByRole('tab', {name: /^משימות עבודה/});
      assert.equal(await tab.getAttribute('aria-selected'), 'true');
      await panelOf(page).getByRole('button', {name: named, exact: true}).first().waitFor();
      await shot(page, 'desktop-work-items');
    });
    assert.deepEqual(log.errors, [], 'operator errors');
    assert.equal(log.writes.filter(w => w === 'POST /api/assistant/work-items').length, 1, 'one draft is one save');
    passed.push('operator: 0 console errors');
  } finally {
    await context.close();
  }
}

// The bar's button: what goes on in a closed panel is seen on it.
async function barButton(browser) {
  const {context, page, log} = await session(browser, {width: 1440, height: 900, user: 'viewer'});
  const mark = value => page.waitForFunction(v => document.documentElement.dataset.assistantMark === v, value);
  try {
    let release;
    const held = new Promise(done => { release = done; });
    await context.route('**/api/assistant/chat', async route => { const response = await route.fetch(); await held; await route.fulfill({response}); });

    await check('bar: an answer that comes while the panel is closed is marked on the button, and waits in the panel', async () => {
      await openPanel(page);
      await questionField(page).fill(Q_DOWN);
      const sent = page.waitForRequest(r => new URL(r.url()).pathname === '/api/assistant/chat');
      await questionField(page).press('Enter');
      await sent;
      await page.keyboard.press('Escape');
      await panelOf(page).waitFor({state: 'detached'});
      await mark('busy');
      release();
      await mark('done');
      await page.getByRole('status').filter({hasText: 'התשובה של עוזר המעבדה מוכנה'}).waitFor({state: 'attached'});
      await pressAssistant(page);
      await answers(page).first().waitFor();
      assert.match(await answers(page).first().innerText(), /OPT11/);
      await mark(undefined);
    });
    assert.deepEqual(log.errors, [], 'bar errors');
    passed.push('bar: 0 console errors');
  } finally {
    await context.unrouteAll({behavior: 'ignoreErrors'});      // an answer may still be on its way through the route above
    await context.close();
  }
}

// The assistant is offered where it adds something, so the button follows the key of Admin, AI assistant. The answers
// about the key are made up here: the fixture cannot keep one, and nothing may go to Anthropic.
async function keyAndButton(browser) {
  const {context, page, log} = await session(browser, {width: 1440, height: 900, user: 'admin', writes: [/^POST \/api\/auth\/login$/, /^(PUT|DELETE) \/api\/assistant\/key$/]});
  const button = page.locator('[data-assistant-button]'), password = page.getByLabel('Your password', {exact: true});
  try {
    let stored = false;
    const mode = () => (stored ? 'llm' : 'demo');
    await context.route('**/api/assistant/key', route => {
      const method = route.request().method();
      if (method !== 'GET') stored = method === 'PUT';
      return route.fulfill({json: {source: stored ? 'site' : 'none', hint: stored ? 'xxxx' : null, set_by: stored ? 'admin' : null, set_at: null, master_key_configured: true,
        mode: mode(), reason: null, reason_code: stored ? null : 'no_api_key', stored_key_unreadable: false}});
    });
    await context.route('**/api/assistant/status', async route => {
      const response = await route.fetch();
      await route.fulfill({response, json: {...await response.json(), mode: mode(), show_in_demo: false}});
    });

    await check('bar: the button comes when a key was saved, without a reload', async () => {
      await page.goto(origin + '/?tab=admin&section=assistant');
      await page.evaluate(() => { window.sameLoad = true; });
      await page.getByLabel('Anthropic API key').fill('sk-ant-' + 'x'.repeat(40));
      await password.fill('typed-by-the-check');
      assert.equal(await button.count(), 0, 'the button is there without a key');
      await page.getByRole('button', {name: 'Save the key', exact: true}).click();
      await button.waitFor();
      await button.click();
      await panelOf(page).waitFor();
    });

    await check('bar: the button goes when the key was removed, and an open panel with it', async () => {
      await page.getByRole('button', {name: 'Remove the site key', exact: true}).click();
      await password.last().fill('typed-by-the-check');
      await page.getByRole('button', {name: 'Remove the key', exact: true}).click();
      await button.waitFor({state: 'detached'});
      assert.equal(await panelOf(page).count(), 0, 'the panel stayed without its button');
      assert.equal(await page.evaluate(() => window.sameLoad), true, 'the page was loaded again');
      assert.deepEqual(log.writes.slice(1), ['PUT /api/assistant/key', 'DELETE /api/assistant/key']);
    });
    assert.deepEqual(log.errors, [], 'key errors');
    passed.push('key: 0 console errors');
  } finally {
    await context.unrouteAll({behavior: 'ignoreErrors'});
    await context.close();
  }
}

async function phoneViewer(browser) {
  const {context, page, log} = await session(browser, {width: 390, height: 844, user: 'viewer', mobile: true});
  try {
    await check('phone: the panel is the whole screen without sideways scrolling', async () => {
      await openPanel(page);
      const box = await panelOf(page).boundingBox();
      assert.ok(box && box.width >= 385 && box.x <= 1 && box.y <= 1 && box.height >= 840, `panel box ${JSON.stringify(box)}`);
      await noHorizontalOverflow(page, 'phone open');
      await roomyLayout(page, 'phone 390x844', {touch: true});
    });
    await check('phone: a suggested question is sent with one press; the answer fits', async () => {
      await panelOf(page).getByRole('group', {name: 'שאלות לדוגמה'}).getByRole('button', {name: Q_DOWN, exact: true}).click();
      const answer = answers(page).first();
      await answer.getByRole('heading', {name: 'עובדות', exact: true}).waitFor({timeout: ANSWER_TIMEOUT});
      await noHorizontalOverflow(page, 'phone answer');
      await shot(page, 'phone-answer');
    });
    await check('phone: the name of a PDU closes the sheet and shows the PDU', async () => {
      await answers(page).last().getByRole('link', {name: 'PDU 01', exact: true}).first().click();
      await panelOf(page).waitFor({state: 'detached'});
      await bandTitle(page, 'PDU 01').waitFor();
      assert.equal(openedThing(page), 'dev:pdu1');
      assert.ok(await hitsItself(bandTitle(page, 'PDU 01')), 'the PDU is not on the screen');
    });
    assert.deepEqual(log.errors, [], 'phone errors');
    passed.push('phone: 0 console errors');
  } finally {
    await context.close();
  }
}

// AM-1: a phone or small tablet in landscape. The fixed parts get compact so the conversation keeps at least 7rem
// (112 px) and the question field and Send stay on screen.
async function shortScreens(browser) {
  for (const [width, height, user, mobile] of [[812, 375, 'viewer', false], [740, 360, 'operator', false], [568, 320, 'viewer', true]]) {
    const tag = `landscape ${width}x${height} ${user}`;
    const {context, page, log} = await session(browser, {width, height, user, mobile});
    try {
      await check(`${tag}: the conversation keeps >=112 px, the panel fits and Send is fully visible`, async () => {
        await openPanel(page);
        const m = await panelLayout(page);
        assert.ok(m.log >= 112, `conversation only ${m.log}px`);
        assert.ok(m.overflow <= 1, `panel overflows by ${m.overflow}px`);
        assert.ok(m.sendVisible, `Send not fully visible ${m.send}`);
        assert.ok(m.hintPresent && m.hint <= 1, 'the keyboard hint should stay for screen readers only');
        await noHorizontalOverflow(page, tag);
      });
      if (width === 812) {
        await check(`${tag}: after an answer the conversation still has >=112 px`, async () => {
          await askQuestion(page, Q_DOWN);
          const m = await panelLayout(page);
          assert.ok(m.log >= 112, `conversation only ${m.log}px`);
          assert.ok(m.sendVisible, `Send not fully visible ${m.send}`);
          await shot(page, 'landscape-812x375');
        });
      }
      assert.deepEqual(log.errors, [], `${tag} errors`);
      passed.push(`${tag}: 0 console errors`);
    } finally {
      await context.close();
    }
  }
}

// AM-2: up to 1023 px the name of a thing closes the panel, which would otherwise cover what it opens.
async function tabletLinks(browser) {
  for (const [width, height, user] of [[768, 1024, 'viewer'], [600, 960, 'operator']]) {
    const tag = `tablet ${width}x${height}`;
    const {context, page, log} = await session(browser, {width, height, user});
    const shows = async (name, thing) => {
      await panelOf(page).waitFor({state: 'detached'});
      await bandTitle(page, name).waitFor();
      assert.equal(openedThing(page), thing);
      const close = band(page).getByRole('button', {name: 'Close the details', exact: true});
      assert.ok(await hitsItself(bandTitle(page, name)) && await hitsItself(close), `${name} is covered or not on the screen`);
    };
    try {
      await openPanel(page);
      await check(`${tag}: the name of a PDU closes the panel and nothing covers the PDU`, async () => {
        const answer = await askQuestion(page, Q_DOWN);
        await answer.getByRole('link', {name: 'PDU 01', exact: true}).first().click();
        await shows('PDU 01', 'dev:pdu1');
      });
      await check(`${tag}: reopening keeps the answer; the name of a rack closes the panel`, async () => {
        await pressAssistant(page);
        await panelOf(page).waitFor();
        await answers(page).first().waitFor();
        assert.match(await answers(page).first().innerText(), /OPT11/);
        const capacity = await askQuestion(page, Q_CAPACITY);
        await capacity.getByRole('link', {name: 'Rack-01', exact: true}).first().click();
        await shows('Rack-01', 'rack:Rack-01');
      });
      await noHorizontalOverflow(page, tag);
      assert.deepEqual(log.errors, [], `${tag} errors`);
      passed.push(`${tag}: 0 console errors`);
    } finally {
      await context.close();
    }
  }
}

// AM-4: on a phone the panel is a modal dialog over the whole screen: the page under it does not scroll, Tab stays inside,
// Back closes it, and a reload does not reopen it over the page.
const onPowerPage = async (page, label) => {
  await page.getByRole('heading', {name: 'Power', exact: true}).waitFor();
  assert.equal(new URL(page.url()).search, '?tab=power', `${label}: another page`);
  assert.equal(await rootOverflow(page), '', `${label}: the page still does not scroll`);
};
async function phoneSheet(browser) {
  const {context, page, log} = await session(browser, {width: 375, height: 812, user: 'viewer', mobile: true});
  try {
    await check('phone 375: a reload with the panel remembered open leaves the sheet closed', async () => {
      await page.evaluate(() => localStorage.setItem('dcim-assistant-open', '1'));
      await page.goto(origin + '/?tab=power');          // a page that is longer than the screen
      await page.getByRole('heading', {name: 'Power', exact: true}).waitFor();
      await page.locator('[data-assistant-button]').waitFor({state: 'attached'});
      assert.equal(await panelOf(page).count(), 0, 'the sheet reopened by itself');
    });

    await check('phone 375: the sheet is a modal dialog and a wheel does not scroll the page under it', async () => {
      await page.waitForFunction(() => document.documentElement.scrollHeight > innerHeight + 100);      // its outlets are read
      await page.evaluate(() => window.scrollTo(0, 0));
      await openPanel(page);
      assert.equal(await panelOf(page).getAttribute('role'), 'dialog');
      assert.equal(await panelOf(page).getAttribute('aria-modal'), 'true');
      assert.equal(await rootOverflow(page), 'hidden');
      for (const y of [30, 400, 760]) {
        await page.mouse.move(187, y);
        await page.mouse.wheel(0, 2500);
      }
      await page.waitForTimeout(500);
      assert.equal(await page.evaluate(() => window.scrollY), 0, 'the page under the sheet scrolled');
    });

    await check('phone 375: Tab and Shift+Tab stay inside the sheet', async () => {
      for (const key of ['Tab', 'Shift+Tab']) {
        for (let i = 0; i < 30; i++) {
          await page.keyboard.press(key);
          assert.ok(await focusInside(panelOf(page)), `${key} #${i + 1} left the sheet`);
        }
      }
    });

    await check('phone 375: the draft dialog over the sheet traps Tab; Escape closes only the dialog', async () => {
      const capacity = await askQuestion(page, Q_CAPACITY);
      await capacity.getByRole('button', {name: 'הצג טיוטת עבודה', exact: true}).first().click();
      const dialog = page.getByRole('dialog', {name: 'טיוטת עבודה'});
      await dialog.waitFor();
      await page.waitForFunction(() => document.querySelector('[role="dialog"][aria-modal="true"]:not(#assistant-panel)')?.contains(document.activeElement));
      for (const key of ['Tab', 'Shift+Tab']) {
        for (let i = 0; i < 20; i++) {
          await page.keyboard.press(key);
          assert.ok(await focusInside(dialog), `${key} #${i + 1} left the draft dialog`);
        }
      }
      await page.keyboard.press('Escape');
      await dialog.waitFor({state: 'detached'});
      await panelOf(page).waitFor();
    });

    await check('phone 375: a name closes the sheet, one Back closes what it opened, and the page scrolls again', async () => {
      const answer = await askQuestion(page, Q_DOWN);
      await answer.getByRole('link', {name: 'PDU 01', exact: true}).first().click();
      await panelOf(page).waitFor({state: 'detached'});
      const pdu = page.getByRole('dialog', {name: 'PDU 01', exact: true});      // off the Lab page it is a window over the page
      await pdu.waitFor();
      assert.equal(openedThing(page), 'dev:pdu1');
      await page.goBack();
      await pdu.waitFor({state: 'detached'});
      await onPowerPage(page, 'after the window');
    });

    await check('phone 375: the conversation is kept, and Back closes the sheet', async () => {
      await pressAssistant(page);
      await panelOf(page).waitFor();
      await answers(page).nth(1).waitFor();
      await page.goBack();
      await panelOf(page).waitFor({state: 'detached'});
      await onPowerPage(page, 'after the sheet');
    });

    await noHorizontalOverflow(page, 'phone 375 end');
    assert.deepEqual(log.errors, [], 'phone 375 errors');
    passed.push('phone 375: 0 console errors');
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await chromium.launch({headless: true, channel: 'msedge'});
  try {
    for (const run of [desktopViewer, desktopOperator, barButton, keyAndButton, phoneViewer, phoneSheet, shortScreens, tabletLinks]) {
      try { await run(browser); } catch (e) { problems.push(`${run.name}: ${e.message.split('\n')[0]}`); }
    }
  } finally {
    console.log(JSON.stringify({passed, problems, screenshots: shots}, null, 1));
    if (problems.length) process.exitCode = 1;
    await Promise.race([browser.close(), new Promise(done => setTimeout(done, 15_000))]);      // Edge can take two minutes to close
  }
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => process.exit());
