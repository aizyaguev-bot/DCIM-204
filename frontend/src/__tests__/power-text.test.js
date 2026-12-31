import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { changedMeanwhile, CONSEQUENCE, feedChange, feedName, feedStays, feedTitle, noticeWords, outletName, outletNote, resultTitle, resultWords, scopeNote } from "../components/racks/powerText.js";

// The power question: it names the server, the PDU and the outlet, says what each is now and what happens to it, and what
// one feed of several leaves. An unknown state is said as such, never as off.

const feed = (pdu, outlet, label, state, rack = null) => ({ id: `${pdu}:${outlet}`, pduId: pdu, pduName: pdu, outlet, label, state, rack });
const A = feed("PDU-Rack-04", 1, "OPT99 (PSU1)", "on", "Rack-04"), B = feed("PDU 05", 4, "OPT99 (PSU2)", "on", "Rack-05");
const group = (...feeds) => ({ key: "opt99", name: "OPT99", feeds });

test("an outlet: its PDU and number; its own name and its rack only when they say something new", () => {
  assert.equal(outletName(A), "PDU-Rack-04 outlet 1");
  assert.equal(outletNote(A, "OPT99"), "OPT99 (PSU1)", "the PDU's name says the rack already");
  assert.equal(outletNote(B, "OPT99"), "OPT99 (PSU2), in Rack-05");
  assert.equal(outletNote(feed("PDU-Rack-04", 18, "opt94", "on", "Rack-04"), "Opt94"), "");
});

test("one feed of several is called by its label, or by its outlet when the label is only the server's name", () => {
  const same = feed("PDU-Rack-04", 9, "opt99", "on", "Rack-04");
  assert.deepEqual([feedName(A, "OPT99"), feedName(same, "OPT99")], ["OPT99 (PSU1)", "PDU-Rack-04 outlet 9"]);
  assert.equal(feedTitle("Power off", A, "OPT99"), "Power off feed OPT99 (PSU1) of OPT99?");
  assert.equal(feedTitle("Power off", same, "OPT99"), "Power off one feed of OPT99?");
});

test("what an outlet is now and what happens to it; a missing reading is not off", () => {
  assert.equal(feedChange(A, "off"), "On, goes off");
  assert.equal(feedChange({ ...A, state: "off" }, "on"), "Off, goes on");
  assert.equal(feedChange(A, "cycle"), "On, goes off and on again");
  assert.equal(feedChange({ ...A, state: "unknown" }, "off"), "No reading, goes off");
  assert.equal(feedChange({ ...A, state: "cycling" }, "off"), "Cycling, goes off");
  assert.equal(feedStays({ ...A, state: "off" }), "Off already, stays");
});

test("what is lost names the server", () => {
  assert.equal(CONSEQUENCE.off("OPT99"), "OPT99 loses power at once. Unsaved work on it is lost.");
  assert.equal(CONSEQUENCE.cycle("OPT99"), "OPT99 is switched off and on again. Unsaved work on it is lost.");
  assert.equal(CONSEQUENCE.on, undefined, "switching on loses nothing");
});

test("whom it cuts off, in one line: somebody on the console, the owner, both; nothing when neither is known", () => {
  assert.equal(noticeWords({ inUse: true, owners: ["Eden Levi"] }), "Its console is in use now, and its owner is Eden Levi.");
  assert.equal(noticeWords({ inUse: true }), "Its console is in use now: someone may be working on it.");
  assert.equal(noticeWords({ owners: ["Eden Levi"] }), "Its owner is Eden Levi.");
  assert.equal(noticeWords({ owners: ["Alice Feed", "Bob Feed"] }), "Its owners are Alice Feed and Bob Feed.", "the feeds may name two");
  assert.deepEqual([noticeWords({}), noticeWords()], ["", ""]);
});

test("the power question knows both from the lab data, only when the server loses its power, and never calls one's own console somebody else's", () => {
  const read = name => readFileSync(new URL(name, import.meta.url), "utf8");
  const hook = read("../server/useServerPower.js"), dialog = read("../components/racks/PowerConfirmDialog.jsx");
  assert.match(hook, /const \{ kvm, owner \} = useServerRecord\(serverKey\), lab = useLabWindow\(\);/);
  assert.match(hook, /inUse: !own && kvm\.some\(p => p\.inUse\), owners: \[\.\.\.new Set\(Object\.values\(owner\.perKey\)\)\]/);
  assert.match(hook, /own: !!dialog\.opener\?\.closest\?\.\("\[data-console-pane\]"\)/);
  assert.match(read("../console/ConsolePane.jsx"), /data-console-pane=""/, "the open console is found by this mark");
  assert.match(dialog, /notice = loses && noticeWords\(\{ inUse, owners \}\);/);
  assert.match(hook, /createElement\(PowerConfirmDialog, \{ \.\.\.question, lab,/);
  assert.match(dialog, /\{loses \? <SshNotice lab=\{lab\} name=\{serverName\}\/> : <StartNotices /, "and who it was given to, and who is connected to it over SSH");
});

test("one feed of several: what keeps the server running, or that it is the last one with power", () => {
  assert.deepEqual(scopeNote("OPT99", group(A, B), A.id, "off"), { text: "OPT99 keeps its power from PDU 05 outlet 4.", last: false });
  assert.deepEqual(scopeNote("OPT99", group(A, B), A.id, "cycle"), { text: "OPT99 keeps its power from PDU 05 outlet 4, so it does not restart.", last: false });
  const offB = { ...B, state: "off" };
  assert.deepEqual(scopeNote("OPT99", group(A, offB), A.id, "off"), { text: "This is the last feed with power.", last: true }, "what is lost follows it");
  assert.deepEqual(scopeNote("OPT99", group({ ...A, state: "off" }, offB), A.id, "on"), { text: "Only this feed is switched on. PDU 05 outlet 4 stays off.", last: false });
  assert.equal(scopeNote("OPT99", group({ ...A, state: "off" }, B), A.id, "on"), null);
  assert.equal(scopeNote("OPT99", group(A), A.id, "off"), null, "a server with one feed needs no note");
  assert.equal(scopeNote("OPT99", group(A, { ...B, state: "unknown" }), A.id, "off").last, true, "a feed nobody could read is not counted as power");
});

test("an outlet that is not what the question showed is not switched: another name, another state, no reading", () => {
  const targets = [{ pduId: "p1", pduName: "PDU-01", outlet: 5, label: "OPT99 (PSU1)", state: "on" }, { pduId: "p2", pduName: "PDU-02", outlet: 7, label: "OPT99 (PSU2)", state: "on" }];
  const read = (a, b, rest = {}) => ({ p1: { reachable: true, outlets: [{ number: 5, ...a }] }, p2: { reachable: true, outlets: [{ number: 7, ...b }], ...rest } });
  const one = { label: "OPT99 (PSU1)", state: "on" }, two = { label: "OPT99 (PSU2)", state: "on" };
  assert.equal(changedMeanwhile(targets, read(one, two)), null);
  assert.equal(changedMeanwhile(targets, read(one, { ...two, label: "OPT60 (PSU2)" })), "PDU-02 outlet 7 is OPT60 (PSU2) now, not OPT99 (PSU2): somebody changed it while this question was open.");
  assert.equal(changedMeanwhile(targets, read({ ...one, label: "" }, two)), "PDU-01 outlet 5 is without a name now, not OPT99 (PSU1): somebody changed it while this question was open.");
  assert.equal(changedMeanwhile(targets, read({ ...one, state: "off" }, two)), "PDU-01 outlet 5 is off now: it changed while this question was open.");
  assert.equal(changedMeanwhile(targets, read({ ...one, state: "unknown" }, two)), "PDU-01 outlet 5 is without a reading now: it changed while this question was open.");
  assert.equal(changedMeanwhile(targets, read({ ...one, state: "cycling" }, two)), "PDU-01 outlet 5 is being power-cycled now: it changed while this question was open.");
  const silent = "PDU-02 outlet 7 gives no reading now, so it is not switched. Try again when the PDU answers.";
  assert.equal(changedMeanwhile(targets, read(one, two, { reachable: false })), silent, "a PDU that does not answer refuses all of them");
  assert.equal(changedMeanwhile(targets, { p1: read(one, two).p1 }), silent, "and so does one that was not read");
});

test("after a switch that failed: what happened to each outlet, and no claim that all of them failed", () => {
  const results = [{ ok: true }, { ok: false, error: "The PDU did not answer" }, { ok: false, notAttempted: true }];
  assert.equal(resultTitle({ results }), "Some outlets were not switched");
  assert.equal(resultTitle({ results: results.slice(1) }), "The outlets were not switched");
  assert.equal(resultTitle({ results: results.slice(1, 2) }), "The outlet was not switched");
  assert.equal(resultTitle({ results: [], error: "The outlet mapping changed" }), "Not switched");
  assert.deepEqual(results.map(resultWords), ["Switched", "The PDU did not answer", "Not tried, because an outlet before it failed"]);
});

test("PowerConfirmDialog: Cancel has the focus, a double click switches nothing, the plan is what is sent", () => {
  const source = readFileSync(new URL("../components/racks/PowerConfirmDialog.jsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(source, /export const ARM_MS = 400;/);
  assert.match(source, /if \(!touched\.current \|\| e\.detail > 1\) return false;/);
  assert.match(source, /return at - openedAt\.current >= ARM_MS;/);
  assert.match(source, /if \(busyRef\.current \|\| !armed\(e\)\) return;/);
  assert.match(source, /if \(plan\.disabledReason\) return;/, "one blocked feed refuses the whole request");
  assert.match(source, /"data-dialog": "power", role: "alertdialog", initialRef: cancelRef, busyRef,/);
  assert.match(source, /<Btn ref=\{cancelRef\} disabled=\{!!busy\} onClick=\{\(\) => onClose\(false\)\}>Cancel<\/Btn>\n\s*\{actions\.map/, "Cancel comes first");
  assert.match(source, /const changed = changedMeanwhile\(plan\.targets, await readNow\(plan\.targets\)\);\n\s*if \(changed\) throw new Error\(changed\);\n\s*const results = await onConfirm\(\{ action: a, scope: scopeOf\(a\), feedId, plan \}\)/, "the PDUs are read again before anything is switched");
  assert.match(source, /ids\.map\(id => api\.getPduStatus\(id\)\)/);
  assert.doesNotMatch(source.replace(/^\s*\/\/.*$/gm, ""), /window\.confirm|window\.alert/);
});
