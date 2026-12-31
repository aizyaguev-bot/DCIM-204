import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ABOUT, addressRows, changedKeys, countedText, filterAddresses, filterUnread, heldRows, howSet, MAX_NAME, namedText, nameless, offeredNames, railOf, roundOf, serverNames,
  tidy, TRIED_LATER, triedLater, unreadRows, vmAddress, whose, whyStopped,
} from "../ssh/serverUseModel.js";
import { PARTS } from "../ssh/settingsModel.js";
import { reasonText, STATES } from "../api/serverUse.js";
import { FILTERS } from "../map/mapModel.js";

const NOW = Date.UTC(2026, 11, 28, 14, 0, 0), at = (hours, minutes = 0, seconds = 0) => new Date(Date.UTC(2026, 11, 28, hours, minutes, seconds)).toISOString();
const time = { now: NOW, timeZone: "UTC" };
const read = (state, more = {}) => ({ state, reason: "", checked_at: at(13, 41), people: [], ...more });
const failed = (reason, more = {}) => ({ state: "unknown", reason, checked_at: at(13, 41), people: [], ...more });
const answer = (servers = {}, more = {}) => ({ enabled: true, interval_minutes: 5, intervals: [2, 5, 10, 15, 30, 60], can_check: true, why_not: "", checking: false, checked_at: at(13, 42), next_at: at(13, 47), servers, ...more });
const words = round => round.tally.map(t => `${t.n} ${t.word}`);

test("how the option is set, and why a VM that cannot check does not", () => {
  assert.equal(howSet(answer()), "The check is on, every 5 minutes.");
  assert.equal(howSet(answer({}, { enabled: false })), "The check is off.");
  assert.equal(whyStopped(answer()), "");
  assert.equal(whyStopped(answer({}, { enabled: false, can_check: false, why_not: "SSH is switched off for this site." })), "It cannot be turned on now. SSH is switched off for this site.");
  assert.equal(whyStopped(answer({}, { can_check: false, why_not: "This VM cannot run the ssh command." })), "Nothing is checked now. This VM cannot run the ssh command.");
  assert.equal(whyStopped(answer({}, { can_check: false })), "Nothing is checked now. This VM cannot check.", "never without a reason");
  assert.equal(whyStopped(null), "");
});

test("the list of parts says off, stopped, or how many servers are in use, and never a 0 that nobody knows", () => {
  assert.equal(railOf(null), null, "not read yet");
  assert.deepEqual(railOf(answer({}, { enabled: false })), { n: "Off" });
  assert.deepEqual(railOf(answer({}, { can_check: false, why_not: "x" })), { n: "Stopped", tone: "error" });
  assert.deepEqual(railOf(answer({ a: read("in_use"), b: read("in_use"), c: read("free") })), { n: "2 in use" });
  assert.deepEqual(railOf(answer({ a: failed("waiting") })), { n: "On" });
  assert.deepEqual(PARTS.slice(0, 2).map(p => p.label), ["Servers", "SSH use"], "it stands after Servers");
});

test("the last round: when it was, when the next one is, and how the servers are", () => {
  const round = roundOf(answer({ a: read("in_use"), b: read("running"), c: read("idle"), d: read("free"), e: read("free"), f: failed("auth_failed"), g: failed("unreachable") }), time);
  assert.equal(round.said, "Last check 13:42, the next one 13:47.");
  assert.equal(round.sofar, "");
  assert.deepEqual(words(round), ["1 in use", "1 running a job", "1 with an idle session", "2 free", "2 not known"]);
  assert.equal(roundOf(answer({}, { checked_at: "2026-12-27T13:42:10.123456+00:00" }), time).said, "Last check 27 Dec 13:42, the next one 13:47.", "the server's own form of a time, on another day");
  assert.equal(roundOf(answer({}, { checked_at: null, next_at: null }), time).said, "No check has ended yet.");
  assert.equal(roundOf(answer({ a: read("free") }, { can_check: false }), time).said, "Last check 13:42.", "no next one is promised while the VM cannot check");
  assert.deepEqual(roundOf(null).tally, []);
});

test("nobody in use and nothing free are said as 0 only when a server was read", () => {
  assert.deepEqual(words(roundOf(answer({ a: failed("waiting"), b: failed("waiting") }), time)), ["2 not checked yet"]);
  assert.deepEqual(words(roundOf(answer({ a: failed("late"), b: failed("late") }), time)), ["2 not read lately"], "an old reading says nothing about now");
  assert.deepEqual(words(roundOf(answer({ a: failed("refused") }), time)), ["1 not known"]);
  assert.deepEqual(words(roundOf(answer({ a: read("free"), b: failed("waiting") }), time)), ["0 in use", "1 free", "1 not checked yet"]);
  assert.deepEqual(words(roundOf(answer({ a: read("in_use") }), time)), ["1 in use", "0 free"]);
  assert.deepEqual(words(roundOf(answer({ a: { state: "sleeping" }, b: null }), time)), ["2 not known"], "a state nobody knows is not known, never free");
});

test("a number of the result leads to the same servers on the map", () => {
  const { tally } = roundOf(answer({ a: read("in_use"), b: read("running"), c: read("idle"), d: read("free"), e: failed("refused"), f: failed("waiting"), g: failed("late") }), time);
  assert.deepEqual(tally.map(t => t.show), ["inuse", "job", "idle", "free", "", "", ""], "the ones that are not known are listed under the result");
  for (const { id, show } of tally.filter(t => t.show)) assert.ok(FILTERS.find(f => f.key === show)?.test({ use: { state: id }, power: { state: "on" } }), `${id}: the map has the filter ${show} for it`);
  assert.equal(tally.filter(t => t.show).length, Object.keys(STATES).length - 1);
  assert.deepEqual(roundOf(answer({ a: read("free") }), time).tally.map(t => [t.n, t.show]), [[0, ""], [1, "free"]], "0 leads nowhere");
});

test("a round that runs now says how far it is", () => {
  const first = roundOf(answer({ a: read("free"), b: failed("waiting", { checked_at: null }), c: failed("refused") }, { checking: true, checked_at: null }), time);
  assert.equal(first.said, "Reading the servers now.");
  assert.equal(first.sofar, "2 of 3 servers read so far.");
  assert.deepEqual(words(first), ["0 in use", "1 free", "1 not known"], "the ones that wait are said once");
  assert.deepEqual(words(roundOf(answer({ a: failed("waiting") }, { checking: true }), time)), [], "nothing is known, so nothing is counted");
  const later = roundOf(answer({ a: read("free", { checked_at: at(13, 47, 2) }), b: read("in_use") }, { checking: true }), time);
  assert.equal(later.sofar, "1 of 2 servers read so far.", "only what was read after the round before ended");
  assert.equal(roundOf(answer({}, { checking: true }), time).sofar, "", "no server, no count");
  assert.equal(roundOf(answer({ a: read("free") }), time).sofar, "");
});

test("servers that could not be read: the reason, since when, and the part that puts it right", () => {
  const data = answer({ opt22: failed("unreachable", { name: "OPT22", since: at(13, 5) }), opt9: failed("unreachable", { name: "OPT9" }), opt3: failed("not_allowed", { name: "OPT3" }), opt21: failed("auth_failed", { name: "OPT21" }),
    opt1: failed("outside", { name: "OPT1" }), "s-1f3a": failed("unresolved", { name: "OPT2 Dana" }), x: failed("host_key_changed"), y: failed("waiting"), z: failed("late"), free: read("free") });
  const rows = unreadRows(data, time);
  assert.deepEqual(rows.map(r => [r.name, r.part]), [["OPT21", "keys"], ["x", "host-keys"], ["OPT1", "networks"], ["OPT2 Dana", "networks"], ["OPT9", null], ["OPT22", null], ["OPT3", ""]],
    "what can be put right here first, by name within a reason (9 before 22); without a name the key; waiting and late are no failures");
  assert.equal(rows[0].why, reasonText("auth_failed"));
  assert.deepEqual([rows[5].since, rows[5].full], ["13:05", "28 Dec 2026, 13:05:00"]);
  assert.equal(rows[4].since, "", "no time, no word");
  for (const row of rows) assert.ok(row.part == null || PARTS.some(p => p.id === row.part), `${row.reason}: its part exists`);
  assert.deepEqual([changedKeys(data), changedKeys(null)], [["x"], []], "the part Host keys names them too");
  assert.ok(triedLater(rows));
  // Every reason after which the server waits for an hour (backend server_use.py save(), CheckFailure.pause), and no other.
  assert.deepEqual(["auth_failed", "host_key_changed", "no_answer", "connection_failed", "unreachable", "refused", "not_allowed"].map(reason => triedLater(unreadRows(answer({ a: failed(reason) })))), [true, true, true, true, false, false, false]);
  assert.match(TRIED_LATER, /“Check all now” tries it earlier, but not within two and a half minutes of the last try\.$/);
  assert.match(readFileSync(new URL("../../../backend/app/routers/server_use.py", import.meta.url), "utf8"), /^REFUSED_SECONDS = 150 /m);
  assert.match(ABOUT[0], /signs in to every server that SSH is allowed for,/, "the others are never contacted");
  assert.deepEqual(filterUnread(rows, "opt2").map(r => r.name), ["OPT21", "OPT2 Dana", "OPT22"]);
  assert.deepEqual(filterUnread(rows, "sign-in opt21").map(r => r.name), ["OPT21"]);
  assert.equal(filterUnread(rows, " "), rows);
  assert.deepEqual(unreadRows(answer({ a: failed("something_new") })).map(r => [r.why, r.part]), [["It could not be read", null]]);
});

const ADDRESSES = [
  { address: "10.7.12.99", host: "launchpad.lab.example", name: "", suggested: "", counts: false, last_seen: at(13, 42), servers: ["opt32", "opt4"] },
  { address: "10.7.12.40", host: "noam-vm.lab.example", name: "", suggested: "Noam Bar", counts: true, last_seen: at(13, 41), servers: ["opt11"] },
  { address: "10.7.12.200", host: "", name: "Dana Levi", suggested: "", counts: true, last_seen: at(9), servers: [] },
  { address: "10.7.12.5", host: "lab-manager.lab.example", name: "", suggested: "Admin Person", counts: true, last_seen: at(13, 42), servers: ["opt11"] },
  { address: "10.7.12.201", host: "", name: "", suggested: "", counts: true, last_seen: "2026-12-20T09:00:00+00:00", servers: [] },
];
test("addresses: the connected ones first and in one order, whatever they are called", () => {
  const names = serverNames(answer({ opt32: read("in_use", { name: "OPT32" }), opt11: read("in_use", { name: "OPT11" }), opt4: read("free", { name: "OPT4" }), opt5: read("free") }));
  assert.deepEqual([names.get("opt5"), serverNames(null).size], ["opt5", 0], "without a name its key");
  const rows = addressRows(ADDRESSES, { names, vm: "10.7.12.5", ...time });
  assert.deepEqual(rows.map(r => r.address), ["10.7.12.5", "10.7.12.40", "10.7.12.99", "10.7.12.200", "10.7.12.201"]);
  assert.deepEqual(rows[2].servers, [{ key: "opt4", name: "OPT4" }, { key: "opt32", name: "OPT32" }], "4 before 32");
  const named = addressRows(ADDRESSES.map(a => ({ ...a, name: a.name || "Zoe" })), { names, vm: "10.7.12.5", ...time });
  assert.deepEqual(named.map(r => r.address), rows.map(r => r.address), "a row does not move when it gets a name");
  assert.deepEqual([rows[3].seen, rows[4].seen, rows[3].full], ["09:00", "20 Dec 09:00", "28 Dec 2026, 09:00:00"]);
  const off = addressRows(ADDRESSES, { names, on: false, ...time });
  assert.ok(off.every(r => !r.servers.length), "while the option is off nobody is known to be connected");
  assert.deepEqual(addressRows(null), []);
});

test("addresses: whose they are, who is offered, what still needs a name", () => {
  const rows = addressRows(ADDRESSES, { vm: "10.7.12.5", ...time }), by = address => rows.find(r => r.address === address);
  assert.equal(by("10.7.12.40").suggested, "Noam Bar");
  assert.deepEqual([by("10.7.12.5").vm, by("10.7.12.5").suggested], [true, ""], "nobody's name is offered for the VM itself");
  assert.deepEqual(rows.filter(nameless).map(r => r.address), ["10.7.12.40", "10.7.12.99", "10.7.12.201"], "the VM needs none");
  assert.deepEqual([whose(by("10.7.12.200")), whose(by("10.7.12.40")), whose(by("10.7.12.5"))], ["Dana Levi, 10.7.12.200", "10.7.12.40", "the Lab Manager VM, 10.7.12.5"]);
  assert.deepEqual(offeredNames([{ name: "Rina" }, { name: "Dana Levi", active: true }, { name: "Gone", active: false }, { name: " " }], "Rina"), ["Rina", "Dana Levi"], "the likely one first and once, nobody who left");
  assert.deepEqual(offeredNames(null), []);
  assert.deepEqual([tidy("  Dana   Levi "), tidy(null)], ["Dana Levi", ""]);
  assert.equal(MAX_NAME, 60);
  assert.deepEqual(filterAddresses(rows, "launchpad").map(r => r.address), ["10.7.12.99"]);
  assert.deepEqual(filterAddresses(rows, "tool").map(r => r.address), ["10.7.12.99"]);
  assert.deepEqual(filterAddresses(rows, "opt11 noam").map(r => r.address), ["10.7.12.40"]);
  assert.equal(filterAddresses(rows, ""), rows);
});

test("while a name is typed its row stays and no row changes its place", () => {
  const row = (address, name = "") => ({ address, name }), a = row("a"), b = row("b"), c = row("c"), d = row("d"), list = rows => rows.map(r => r.address).join("");
  assert.equal(heldRows([a, b], [b, a], [b, a], []).map(r => r.address).join(""), "ba", "nothing is typed: the newest order");
  assert.equal(list(heldRows([a, b, c], [c, d, a, b], [c, d, a, b], ["b"])), "abcd", "the order of before, a new one at the end");
  assert.equal(list(heldRows([a, b, c], [a], [a, b, c], ["b"])), "ab", "the filter hides the others, not the row of the field");
  assert.equal(list(heldRows([a, b], [a], [a], ["b"])), "ab", "also when the server does not list it any more");
  assert.equal(heldRows([a, b], [row("b", "Dana"), a], [row("b", "Dana"), a], ["b"])[1].name, "Dana", "the row itself is the newest one");
  assert.equal(list(heldRows([], [c], [a, b, c], ["a"])), "ac", "back on the page with a name that was being typed");
});

test("the VM's own address is where the site's own terminals come from", () => {
  assert.equal(vmAddress(answer({ a: read("in_use", { people: [{ kind: "address", address: "10.7.12.40" }, { kind: "site", name: "Dana", address: "10.7.12.5" }] }) })), "10.7.12.5");
  assert.equal(vmAddress(answer({ a: read("in_use", { people: [{ kind: "vm", address: "10.7.12.5" }] }) })), "10.7.12.5");
  assert.equal(vmAddress(answer({ a: read("in_use", { people: [{ kind: "named", address: "10.7.12.40" }] }), b: null })), "");
  assert.equal(vmAddress(null), "");
});

test("what is said after a save", () => {
  assert.equal(namedText("10.7.12.33", "Dana Levi"), "10.7.12.33 is Dana Levi now.");
  assert.equal(namedText("10.7.12.33", ""), "10.7.12.33 has no name now.");
  assert.equal(countedText({ name: "", address: "10.7.12.99" }, false), "Connections from 10.7.12.99 do not count as use now.");
  assert.equal(countedText({ name: "LaunchPad", address: "10.7.12.99" }, true), "Connections from LaunchPad count as use now.");
});

test("the words keep the site's rules", () => {
  const source = ["serverUseModel.js"].map(file => readFileSync(new URL(`../ssh/${file}`, import.meta.url), "utf8")).join("\n");
  for (const said of [...ABOUT, TRIED_LATER]) assert.ok(!/ [·—] |→|…/.test(said) && /[.]$/.test(said), said);
  assert.ok(!/[\u0590-\u05ff]/.test(source), "no Hebrew in the code");
});
