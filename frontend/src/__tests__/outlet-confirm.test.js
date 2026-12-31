// node --test src/__tests__/outlet-confirm.test.js
// Outlet switches ask in the app (ConfirmDialog): on the Lab page, the Power page and in the PDU window, and Turn on all
// outlets with the PDU's name typed. Failures and results are said on the page, never in window.alert.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { outletChange, outletQuestion, outletTarget, turnOnAllChange, turnOnAllQuestion, turnOnAllSummary } from "../outletConfirm.js";
import { outletId, outletName } from "../pages/powerModel.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const code = source => source.replace(/^\s*\/\/.*$/gm, "");
const app = read("../App.jsx");
function slice(start, end) {
  const from = app.indexOf(start);
  assert.ok(from >= 0, `App.jsx contains ${start}`);
  const to = app.indexOf(end, from + start.length);
  assert.ok(to > from, `App.jsx contains ${end} after ${start}`);
  return app.slice(from, to);
}
const fn = (names, source, result) => new Function(...names, `${source}\nreturn ${result};`);

const pdu = { id: "pdu1", name: "PDU 01" };
const reading = (outlets, reachable = true) => ({ reachable, outlets: outlets.map(([number, label, state]) => ({ number, label, state })) });
const shown = reading([[1, "OPT11", "on"], [2, "Outlet 2", "off"], [3, "OPT13", "on"], [4, "OPT14", "off"]]);

test("one outlet: the question names the outlet as before, its state and the impact; the action is the button", async () => {
  assert.equal(outletTarget(pdu, shown, 3), "OPT13 (PDU 01 outlet 3)");
  assert.equal(outletTarget(pdu, shown, 2), "PDU 01 outlet 2", "a default outlet name names the PDU and number");
  const off = outletQuestion({ device: pdu, shown, number: 3, action: "off" });
  assert.equal(off.title, "Power off OPT13 (PDU 01 outlet 3)?");
  assert.equal(off.action, "Power off");
  assert.equal(off.tone, "danger");
  assert.deepEqual(off.targets, ["OPT13 (PDU 01 outlet 3), on now"]);
  assert.match(off.impact, /loses power immediately/);
  assert.equal(off.revalidate, undefined, "no re-read given: nothing to compare");
  const on = outletQuestion({ device: pdu, shown, number: 2, action: "on" });
  assert.deepEqual([on.title, on.action, on.tone], ["Power on PDU 01 outlet 2?", "Power on", "primary"]);
  const cycle = outletQuestion({ device: pdu, shown, number: 1, action: "cycle" });
  assert.deepEqual([cycle.title, cycle.tone], ["Power cycle OPT11 (PDU 01 outlet 1)?", "danger"]);
  assert.match(cycle.impact, /switched off and on again/);
  const again = { ...shown, outlets: shown.outlets.map(o => (o.number === 3 ? { ...o, state: "cycling" } : o)) };
  assert.deepEqual(outletQuestion({ device: pdu, shown: again, number: 3, action: "off" }).targets, ["OPT13 (PDU 01 outlet 3), being power-cycled now"]);
});

test("one outlet: a changed label (another server) or state, or a missing outlet, refuses; the same reading passes", async () => {
  assert.equal(outletChange(pdu, shown, shown, 3), null);
  assert.match(outletChange(pdu, shown, reading([[3, "OPT99", "on"]]), 3), /^PDU 01 outlet 3 is OPT99 now, not OPT13\. Nothing was switched/);
  assert.match(outletChange(pdu, shown, reading([[3, "OPT13", "off"]]), 3), /^OPT13 \(PDU 01 outlet 3\) is off now\. Nothing was switched/);
  assert.match(outletChange(pdu, shown, reading([[3, "OPT13", "unknown"]], false), 3), /is without a reading now/);
  assert.match(outletChange(pdu, shown, reading([]), 3), /is not in its latest reading/);
  // The PDU window compares App's reading (before), not the shown one where a removed server reads as "Outlet 4".
  const raw = reading([[4, "OPT74", "off"]]), hidden = reading([[4, "Outlet 4", "off"]]);
  const question = outletQuestion({ device: pdu, shown: hidden, before: raw, number: 4, action: "on", reread: async () => raw });
  assert.equal(question.title, "Power on PDU 01 outlet 4?");
  assert.equal(await question.revalidate(), null);
  const changed = outletQuestion({ device: pdu, shown, number: 3, action: "off", reread: async () => reading([[3, "OPT13", "off"]]) });
  assert.match(await changed.revalidate(), /is off now/);
});

test("Turn on all outlets: lists every outlet with its state, counts them and needs the PDU's name typed", async () => {
  const q = turnOnAllQuestion({ device: pdu, status: shown, numbers: [2, 4], reread: async () => shown, blocked: () => "" });
  assert.equal(q.title, "Turn on outlets 2, 4 of PDU 01?");
  assert.equal(q.action, "Turn on 2 outlets");
  assert.deepEqual(q.targets, ["Outlet 2, off now", "Outlet 4, OPT14, off now"]);
  assert.equal(q.noun, "outlet");
  assert.equal(q.phrase, "PDU 01", "a whole-PDU action: the identifier shown is typed");
  assert.match(q.impact, /A failed outlet does not stop the others/);
  assert.equal(await q.revalidate(), null);
  const all = turnOnAllQuestion({ device: pdu, status: reading([[1, "OPT11", "off"]]), numbers: [1], reread: async () => null });
  assert.equal(all.title, "Turn on all outlets of PDU 01?");
  assert.equal(all.action, "Turn on 1 outlet");
  assert.equal(turnOnAllQuestion({ device: pdu, status: shown, numbers: [2], reread: async () => shown }).title, "Turn on outlet 2 of PDU 01?");
});

test("Turn on all outlets: another set of outlets, a PDU that does not answer, maintenance or a lost role refuse", () => {
  assert.equal(turnOnAllChange(pdu, [2, 4], shown), null);
  assert.match(turnOnAllChange(pdu, [2, 4], reading([[1, "OPT11", "off"], [2, "", "off"], [4, "", "off"]])), /^The outlets to turn on changed: now 1, 2, 4, not 2, 4\. Nothing was switched/);
  assert.match(turnOnAllChange(pdu, [2, 4], reading([[2, "", "on"], [4, "", "on"]])), /^Every outlet of PDU 01 is on now\. Nothing was switched\.$/);
  assert.match(turnOnAllChange(pdu, [2, 4], { ...shown, reachable: false }), /^PDU 01 does not answer now/);
  assert.equal(turnOnAllChange(pdu, [2, 4], shown, "PDU is in maintenance mode; use Restore power on this page first"),
    "PDU is in maintenance mode; use Restore power on this page first. Nothing was switched.");
});

test("Turn on all outlets: the result keeps the old failure sentence and adds one line per outlet", () => {
  const ok = turnOnAllSummary(pdu, shown, [{ number: 2, ok: true }, { number: 4, ok: true }]);
  assert.deepEqual(ok, { tone: "status", text: "Turned on 2 outlets of PDU 01: 2, 4.", lines: [] });
  const partial = turnOnAllSummary(pdu, shown, [{ number: 2, ok: true }, { number: 4, ok: false, error: "502: PDU timeout" }]);
  assert.equal(partial.tone, "error");
  assert.equal(partial.text, "Turn on all outlets: 1 of 2 outlets failed (4). 502: PDU timeout");
  assert.deepEqual(partial.lines.map(l => [l.ok, l.text]), [[true, "Outlet 2: switched on"], [false, "Outlet 4, OPT14: failed: 502: PDU timeout"]]);
  const one = turnOnAllSummary(pdu, shown, [{ number: 2, ok: false, error: "x" }]);
  assert.equal(one.text, "Turn on all outlets: 1 of 1 outlet failed (2). x");
  const same = turnOnAllSummary(pdu, shown, [{ number: 2, ok: false, error: "x" }, { number: 4, ok: false, error: "x" }]);
  assert.match(same.text, /failed \(2, 4\)\. x$/, "one reason once");
});

function outletHarness({ confirmPower = true, answer = true, fail = null } = {}) {
  const calls = { asked: [], power: [], loaded: [] };
  const deps = {
    canOperate: true, preferences: { confirm_power: confirmPower },
    pduStatuses: { pdu1: shown },
    confirm: async question => { calls.asked.push(question); return answer; },
    outletQuestion, rereadPdu: async () => shown,
    api: { outletPower: async (id, n, action) => { calls.power.push([id, n, action]); if (fail) throw fail; } },
    loadPduStatus: async id => calls.loaded.push(id),
  };
  const run = fn(Object.keys(deps), slice("  async function handleOutletAction(", "  // Racks power: the page asked first"), "handleOutletAction")(...Object.values(deps));
  return { run, calls };
}

test("App: every switch asks, on, off and cycle, whatever the account's confirm_power says; only a confirmed one does not; Cancel sends nothing", async () => {
  let h = outletHarness({ answer: false });
  assert.equal(await h.run(pdu, 3, "off"), undefined);
  assert.equal(h.calls.asked[0].title, "Power off OPT13 (PDU 01 outlet 3)?");
  assert.equal(typeof h.calls.asked[0].revalidate, "function", "the outlet is read again before it is switched");
  assert.deepEqual(h.calls.power, [], "Cancel: nothing sent");
  h = outletHarness();
  assert.deepEqual(await h.run(pdu, 1, "cycle"), { ok: true });
  assert.deepEqual([h.calls.asked.length, h.calls.power, h.calls.loaded], [1, [["pdu1", 1, "cycle"]], ["pdu1"]]);
  h = outletHarness();
  await h.run(pdu, 2, "on");
  assert.deepEqual([h.calls.asked.length, h.calls.power], [1, [["pdu1", 2, "on"]]], "Power on asks too");
  h = outletHarness();
  await h.run(pdu, 3, "off", true);
  assert.deepEqual([h.calls.asked.length, h.calls.power.length], [0, 1], "confirmed: the PDU window asked already, no second question");
  h = outletHarness({ confirmPower: false });
  await h.run(pdu, 3, "off");
  assert.deepEqual([h.calls.asked.length, h.calls.power.length], [1, 1], "confirm_power off: it asks all the same");
  h = outletHarness({ fail: Object.assign(new Error("502"), { detail: "PDU did not answer" }) });
  assert.deepEqual(await h.run(pdu, 2, "on"), { ok: false, error: "Action failed: PDU did not answer" }, "the failure goes to the notice");
  assert.deepEqual(h.calls.loaded, [], "a failed switch is not followed by a reading, as before");
});

test("App: Turn on all outlets switches every outlet at once, a failure stops nothing, and returns one result each", async () => {
  const calls = [];
  const turnOnAll = fn(["canOperate", "api", "loadPduStatus", "errorMessage"], slice("  async function handleTurnOnAll(", "  // A confirmation's re-check"), "handleTurnOnAll")(
    true, { outletPower: async (id, n) => { calls.push(n); if (n === 3) throw new Error("502: timeout"); } }, async id => calls.push(`load ${id}`), e => e.message);
  assert.deepEqual(await turnOnAll(pdu, [2, 3, 4]), [{ number: 2, ok: true }, { number: 3, ok: false, error: "502: timeout" }, { number: 4, ok: true }]);
  assert.deepEqual(calls, [2, 3, 4, "load pdu1"]);
  assert.equal(await turnOnAll(pdu, []), undefined, "nothing to turn on: nothing sent");
});

test("callers: the PDU window always asks and passes confirmed; the details ask with the PDU's name; no native dialogs", () => {
  const windowSource = read("../devices/PduWindow.jsx");
  assert.match(windowSource, /if \(!\(await confirm\(question\)\)\) return;\n    return act\.app\.outletAction\(device, n, a, true\);/);
  assert.match(windowSource, /before: data\.pduStatuses\?\.\[device\.id\]/);
  const detail = read("../pages/PduDetail.jsx");
  assert.match(detail, /async function turnOnAll\(\) \{\n    if \(turnOnBlocked\) return;/, "the guard is checked again on click");
  assert.match(detail, /turnOnAllQuestion\(\{ device, status, numbers: toTurnOn, reread: \(\) => api\.getPduStatus\(device\.id\)/);
  assert.match(detail, /<Notice tone=\{turnOnResult\.tone\} data-notice-for="turn-on-all"/);
  assert.match(detail, /<Notice tone="error" [^>]*data-notice-for="outlet"[^>]*>\{outletError\}<\/Notice>/);
  for (const [name, source] of [["App", slice("  async function handleOutletAction(", "  async function rereadPdu(")], ["PduWindow", windowSource], ["PduDetail", detail]]) {
    assert.doesNotMatch(code(source), /window\.(confirm|alert)|\b(confirm|alert)\(`/, `${name} has no native dialog`);
  }
});

// power() of both pages, run as it is written: on the Lab page power(action), on the Power page power(pdu, outlet, action).
for (const [file, call] of [["../map/DockDevice.jsx", (power, p, o, action) => power(action)], ["../pages/PowerPage.jsx", (power, p, o, action) => power(p, o, action)]]) {
  test(`${file.slice(3)}: a switch asks first, is sent only after a yes, and says what the outlet did or why it did not`, async () => {
    const source = read(file), start = source.indexOf("  async function power("), body = source.slice(start, source.indexOf("\n  }\n", start) + 4);
    assert.ok(start > 0, `${file} has power()`);
    const press = async (action, { yes = true, result = { ok: true } } = {}) => {
      const seen = { asked: [], sent: [], said: [], busy: [] }, server = { key: "opt13", name: "OPT13" }, o = { n: 3, label: "OPT13", serverKey: "opt13" };
      const p = { id: pdu.id, name: pdu.name, device: pdu, status: shown }, busy = change => seen.busy.push(change);
      const env = { outletQuestion, sshNote: () => () => null, outletId, outletName, api: {}, lab: {}, data: { pduStatuses: { pdu1: shown } }, map: { byKey: new Map([["opt13", server]]) }, pdu: p, n: 3, o, server, setBusy: busy, setRunning: busy,
        confirm: async question => { seen.asked.push([question.title, typeof question.revalidate]); return yes; },
        act: { app: { outletAction: async (device, ...what) => { seen.sent.push([device.id, ...what]); return result; } }, toast: (text, { tone }) => seen.said.push([text, tone]) } };
      await call(fn(Object.keys(env), body, "power")(...Object.values(env)), p, o, action);
      return seen;
    };
    const no = await press("off", { yes: false });
    assert.deepEqual([no.asked, no.sent, no.said, no.busy], [[["Power off OPT13 (PDU 01 outlet 3)?", "function"]], [], [], []], "Cancel: nothing sent");
    const off = await press("off");
    assert.deepEqual([off.sent, off.said, off.busy.length], [[["pdu1", 3, "off", true]], [["PDU 01 outlet 3 (OPT13) is off.", "ok"]], 2], "sent once, asked once, and the button is free again");
    assert.deepEqual((await press("cycle")).said, [["PDU 01 outlet 3 (OPT13) is cycled.", "ok"]]);
    const refused = await press("on", { result: { ok: false, error: "Action failed: PDU did not answer" } });
    assert.deepEqual([refused.said, refused.busy.length], [[["Action failed: PDU did not answer", "error"]], 2], "a refusal is said, not lost");
    assert.doesNotMatch(code(source), /window\.(confirm|alert)|\balert\(/, "no native dialog");
  });
}
