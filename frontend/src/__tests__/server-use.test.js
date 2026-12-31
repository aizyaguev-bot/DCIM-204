// node --test src/__tests__/server-use.test.js
// Who uses a server over SSH: the requests, the words and the rules (api/serverUse.js), and what the Lab page makes of
// them (map/mapModel.js, map/tableModel.js). The browser half: tests/browser/server-use.cjs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { agoText, cellOf, checkedText, factsOf, foundUse, howKnown, PUT_RIGHT, reasonText, sentenceOf, serverUseApi, sinceText, STATES, usedBy, useOf, whoText, wordsOf } from "../api/serverUse.js";
import { buildMap, FILTERS, findInMap, foundBy, leftBy, seenUse, serverText, whyFound } from "../map/mapModel.js";
import { columnsFor, csvTable, sortRows } from "../map/tableModel.js";
import { unreadRows } from "../ssh/serverUseModel.js";
import { PARTS } from "../ssh/settingsModel.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const now = Date.parse("2026-12-28T13:45:00Z"), at = { timeZone: "Asia/Jerusalem", now };       // 15:45 in the lab
const ago = minutes => new Date(now - minutes * 60000).toISOString();
const dana = { name: "Dana Levi", kind: "named", address: "10.7.12.33", host: "dana-vm.lab.example", user: "root", since: ago(120), idle_minutes: 0, connections: 2, running: ["bringup.py"] };
const noam = { name: "noam-vm", kind: "host", address: "10.7.12.40", host: "noam-vm.lab.example", user: "root", since: ago(50), idle_minutes: 20, connections: 1, running: [] };
const stress = { name: "stress.sh", count: 1, since: ago(300), user: "root", from: "noam-vm", address: "10.7.12.40" };
const entry = change => ({ state: "free", reason: "", checked_at: ago(2), since: ago(300), people: [], jobs: [], jobs_total: 0, load: 0.1, cores: 32, busy: false, busiest: [], last_used: { at: ago(310), by: "Dana Levi" }, ...change });
const none = reason => entry({ state: "unknown", reason, last_used: null, load: null, cores: null });
const answer = (servers, change = {}) => ({ enabled: true, interval_minutes: 5, can_check: true, why_not: "", checking: false, servers, ...change });
const one = (change, rest) => useOf(answer({ opt11: entry(change) }, rest), "OPT11");
// The same server as a Viewer is told about it: given names only, no address and no program.
const viewed = change => { const { people = [], jobs, load, cores, busy, busiest, ...rest } = entry(change); return useOf(answer({ opt11: { ...rest, people: people.map(({ name, kind, since, idle_minutes }) => (["named", "site"].includes(kind) ? { name, kind, since, idle_minutes } : { name: "", kind: kind === "console" ? kind : "other", since, idle_minutes })) } }), "OPT11"); };

// ── the requests ──

test("the requests go to /api/ssh/use and say why one was refused", async t => {
  const calls = [], replies = [];
  const before = globalThis.fetch;
  t.after(() => { globalThis.fetch = before; });
  globalThis.fetch = async (url, { method, body }) => { calls.push([method, url, body ? JSON.parse(body) : undefined]); return replies.shift() || new Response("{}"); };
  await serverUseApi.get(); await serverUseApi.set({ enabled: true }); await serverUseApi.checkAll(); await serverUseApi.check("s-0a1b"); await serverUseApi.addresses();
  await serverUseApi.saveAddress({ address: "10.7.12.40", name: "Noam" });
  assert.deepEqual(calls, [["GET", "/api/ssh/use", undefined], ["PUT", "/api/ssh/use", { enabled: true }], ["POST", "/api/ssh/use/check", undefined], ["POST", "/api/ssh/use/s-0a1b/check", undefined],
    ["GET", "/api/ssh/use/addresses", undefined], ["PUT", "/api/ssh/use/addresses", { address: "10.7.12.40", name: "Noam" }]]);
  replies.push(new Response(JSON.stringify({ detail: "The SSH use is not checked" }), { status: 409 }), new Response("<html>", { status: 502 }));
  await assert.rejects(serverUseApi.check("opt11"), e => e.status === 409 && e.message === "The SSH use is not checked");
  await assert.rejects(serverUseApi.check("opt11"), e => e.status === 502 && e.message === "The request failed (502).");
  globalThis.fetch = async () => { throw new TypeError("Failed to fetch"); };
  await assert.rejects(serverUseApi.get(), e => e.network === true && /did not answer/.test(e.message));
});

// ── the words ──

test("every state and every reason of the server has its words, in plain sentences", () => {
  assert.deepEqual(Object.entries(STATES).map(([key, s]) => [key, s.word, s.short, s.filter]), [["free", "Free", "Free", "free servers"], ["idle", "Idle session", "Idle", "with an idle session"],
    ["running", "Running a job", "Job", "running a job"], ["in_use", "In use", "In use", "in use"], ["unknown", "Not known", "?", "with no SSH reading"]]);
  const known = /REASONS = frozenset\(\{([^}]*)\}\)/.exec(read("../../../backend/app/server_use.py"))[1].match(/\w+/g);
  assert.ok(known.length > 9);
  const said = [...known, "late", "no_address"].map(reasonText);
  assert.equal(new Set(said).size, said.length, "each its own");
  for (const text of said) { assert.notEqual(text, reasonText("something new")); assert.match(text, /^[A-Z][^·—→…]*[^.]$/, text); }
  assert.equal(reasonText("late"), "It was not read lately");
  // Where the settings' own list of these servers sends an Admin, the link of a server's details goes too.
  const rows = unreadRows(answer(Object.fromEntries([...known, "no_address"].map(reason => [reason, none(reason)])))).filter(row => row.part != null);
  assert.ok(rows.length > 3);
  for (const row of rows) assert.equal(PUT_RIGHT[row.reason], row.part, row.reason);
  for (const part of Object.values(PUT_RIGHT)) assert.ok(PARTS.some(p => p.id === part), part);
});

test("who: the names, how many more there are, and nobody without a name is given one", () => {
  assert.deepEqual([whoText([dana]), whoText(dana), whoText([dana, noam]), whoText([dana, noam, { ...noam, name: "lab-vm" }]), whoText([dana, dana])], ["Dana Levi", "Dana Levi", "Dana Levi and noam-vm", "Dana Levi and 2 more", "Dana Levi"]);
  const other = { name: "", kind: "other" };
  assert.deepEqual([whoText([other]), whoText([other, other]), whoText([dana, other]), whoText([]), whoText(null)], ["somebody", "2 people", "Dana Levi and 1 more", "", ""]);
  assert.deepEqual([whoText([{ name: "At its console", kind: "console" }]), whoText([{ name: "", kind: "console" }]), whoText([{ name: "Lab Manager VM", kind: "vm" }])], ["somebody at its own console", "somebody at its own console", "the Lab Manager VM"]);
});

test("times: how long ago and since when, in the lab's time zone", () => {
  assert.deepEqual([agoText(ago(0.5), now), agoText(ago(12), now), agoText(ago(185), now), agoText(ago(60 * 50), now), agoText(null, now)], ["just now", "12 min ago", "3 h ago", "2 d ago", ""]);
  assert.deepEqual([sinceText(ago(120), at), sinceText(ago(60 * 24 * 7), at), sinceText(null, at)], ["since 13:45", "since 21 Dec 15:45", ""]);
});

// ── what a page may say of one server ──

test("nothing is said while the option is off, or before it was read", () => {
  for (const use of [null, undefined, {}, { enabled: false, servers: {} }, { enabled: false, servers: { opt11: entry() } }, { enabled: true }]) assert.equal(useOf(use, "OPT11"), null);
  assert.equal(useOf(answer({}), "Outlet 4"), null, "an outlet without a name is no server");
});

test("a server that was not read is not known, never free", () => {
  const states = [useOf(answer({}), "OPT11"), useOf(answer({ opt11: null }), "OPT11"), useOf(answer({ opt11: {} }), "OPT11"), one({ state: "FREE" }), one({ state: "constructor" }), one({ state: "unknown", reason: "late" })];
  for (const use of states) { assert.equal(use.state, "unknown"); assert.equal(use.word, "Not known"); assert.doesNotMatch([sentenceOf(use, at), factsOf(use, at).head, cellOf(use)].join(), /free/i); }
  assert.match(sentenceOf(useOf(answer({}), "OPT11"), at), /Lab Manager has no address for it$/);
  assert.match(sentenceOf(useOf(answer({}), "OPT11", true), at), /it was not checked yet$/, "it has one: it is newer than the answer");
  const off = one({ state: "unknown", reason: "late" }, { can_check: false, why_not: "SSH is switched off for this site." });
  assert.equal(sentenceOf(off, at), "SSH use not known: SSH is switched off for this site");
});

test("a server is found by its key, by a name with an ending, and by the name in its entry when its key is another one", () => {
  const use = answer({ opt11: entry({ state: "in_use" }), "s-77": entry({ state: "idle", name: "Dell R760 lab" }) });
  assert.deepEqual([useOf(use, "OPT11").key, useOf(use, "Opt11 (PSU2)").state], ["opt11", "in_use"]);
  assert.deepEqual([useOf(use, "dell r760 LAB").key, useOf(use, "dell r760 LAB").state], ["s-77", "idle"], "the key a check of it takes");
});

test("one sentence says who, since when and what runs", () => {
  const say = (change, rest) => sentenceOf(one(change, rest), at);
  assert.equal(say({ state: "in_use", since: ago(120), people: [dana, noam] }), "In use over SSH by Dana Levi and noam-vm since 13:45, running bringup.py");
  assert.equal(say({ state: "in_use", people: [{ ...dana, running: ["a.py", "b.py", "c.py"] }] }), "In use over SSH by Dana Levi since 10:45, running a.py and 2 more");
  assert.equal(say({ state: "in_use", people: [{ name: "At its console", kind: "console", idle_minutes: 1, running: [] }] }), "In use by somebody at its own console since 10:45", "that is no SSH");
  assert.equal(say({ state: "running", jobs: [stress], jobs_total: 1 }), "Running stress.sh since 10:45, left by noam-vm");
  assert.equal(say({ state: "running", jobs: [stress, { ...stress, name: "fio", from: "", since: ago(3000) }], jobs_total: 2 }), "Running stress.sh and fio since 26 Dec 13:45, left by noam-vm", "since the oldest began");
  assert.equal(say({ state: "running", since: ago(45), busy: true, load: 12.4, cores: 16, busiest: ["qemu-kvm"] }), "Running a job since 15:00: load 12.4 on 16 cores, mostly qemu-kvm");
  assert.equal(say({ state: "idle", people: [{ ...dana, idle_minutes: 1560, running: [] }] }), "Idle SSH session of Dana Levi, last active 1 d ago");
  assert.equal(say({}), "Free, last used by Dana Levi at 10:35");
  assert.equal(say({ last_used: { at: ago(60 * 24 * 7), by: "" } }), "Free, last used on 21 Dec at 15:45");
  assert.equal(say({ last_used: { at: ago(100), by: "At its console" } }), "Free, last used by somebody at its own console at 14:05");
  assert.equal(say({ last_used: null }), "Free, not seen in use yet");
  assert.equal(say({ state: "unknown", reason: "auth_failed" }), "SSH use not known: it did not accept Lab Manager's sign-in");
});

test("where the server tells no time, since when is when a check saw it first, and that is said", () => {
  const both = change => { const use = one({ since: ago(45), since_seen: true, ...change }); return [sentenceOf(use, at), factsOf(use, at).head]; };
  assert.deepEqual(both({ state: "in_use", people: [{ ...dana, since: null }] }), ["In use over SSH by Dana Levi, seen since 15:00, running bringup.py", "In use over SSH, seen since 15:00"]);
  assert.deepEqual(both({ state: "running", busy: true, load: 12.4, cores: 16, busiest: ["qemu-kvm"] }), ["Running a job, seen since 15:00: load 12.4 on 16 cores, mostly qemu-kvm", "Running a job, seen since 15:00"]);
  assert.deepEqual(both({ state: "idle", people: [{ ...dana, idle_minutes: 300, running: [] }] }), ["Idle SSH session of Dana Levi, last active 5 h ago", "Idle SSH session, seen since 15:00"], "the last key was pressed before that");
  assert.deepEqual([both({})[1], both({ state: "in_use", since: null, people: [dana] })[1]], ["Free, no SSH session", "In use over SSH"]);
});

test("the details: each person and each job on a line, with the address, and who has no name yet", () => {
  const facts = factsOf(one({ state: "in_use", since: ago(120), people: [dana, noam], jobs: [stress], jobs_total: 1 }), at);
  assert.deepEqual([facts.head, facts.notes, facts.read], ["In use over SSH since 13:45", [], "Read at 15:43"]);
  assert.deepEqual(facts.people.map(p => [p.name, p.address, p.text, p.more, p.unnamed]), [
    ["Dana Levi", "10.7.12.33", "runs bringup.py", "dana-vm.lab.example, connected since 13:45, 2 connections, as root", ""],
    ["noam-vm", "10.7.12.40", "last active 20 min ago", "noam-vm.lab.example, connected since 14:55, as root", "10.7.12.40"]]);
  assert.deepEqual(facts.jobs.map(j => [j.name, j.text, j.more]), [["stress.sh", "left running by noam-vm since 10:45", "From 10.7.12.40, as root"]]);
  const line = change => factsOf(one({ state: "in_use", people: [{ ...noam, ...change }] }), at).people[0];
  assert.deepEqual([line({ name: "10.7.12.77", kind: "address", address: "10.7.12.77", host: "" })].map(p => [p.name, p.address, p.unnamed]), [["10.7.12.77", "", "10.7.12.77"]], "an address is not said twice");
  assert.deepEqual([line({ idle_minutes: 2 }).text, line({ idle_minutes: null }).text, line({ running: ["fio"], idle_minutes: 75 }).text], ["active now", "connected", "runs fio, last active 1 h ago"]);
  assert.deepEqual([line({ kind: "console", name: "At its console", address: "" }).name, line({ kind: "vm", name: "Lab Manager VM" }).unnamed], ["Somebody at its own console", ""], "neither can be given a name");
  assert.equal(new Set(factsOf(one({ state: "in_use", people: [dana, noam, { ...noam, kind: "vm" }], jobs: [stress, { ...stress }] }), at).people.map(p => p.id)).size, 3);
  assert.equal(factsOf(one({ state: "running", jobs: [{ ...stress, count: 4 }], jobs_total: 4 }), at).jobs[0].text, "4 of them, left running by noam-vm since 10:45");
});

test("the details of the other states: the load, who was there last, and why nothing is known", () => {
  const facts = change => { const f = factsOf(one(change), at); return [f.head, f.notes, f.read]; };
  assert.deepEqual(facts({ state: "running", since: ago(45), busy: true, load: 12.4, cores: 16, busiest: ["qemu-kvm"] }), ["Running a job since 15:00", ["Load 12.4 on 16 cores, mostly qemu-kvm"], "Read at 15:43"]);
  assert.deepEqual(facts({}), ["Free, no SSH session", ["Last used by Dana Levi at 10:35"], "Read at 15:43"]);
  assert.deepEqual(facts({ last_used: null })[1], ["Not seen in use yet"]);
  assert.deepEqual(facts({ state: "unknown", reason: "refused", last_used: null }), ["SSH use not known", ["Its SSH port is closed"], "Tried at 15:43"], "nothing was read then");
  assert.deepEqual(facts({ state: "unknown", reason: "late", checked_at: ago(60) }), ["SSH use not known", ["It was not read lately", "Last used by Dana Levi at 10:35"], "Last read at 14:45"]);
  assert.deepEqual(facts({ state: "unknown", reason: "waiting", checked_at: null, last_used: null }), ["SSH use not known", ["It was not checked yet"], ""]);
});

test("a Viewer reads the state and the given names, and no address, program or load anywhere", () => {
  const busy = { state: "in_use", people: [dana, noam], jobs: [stress], jobs_total: 1, busy: true, load: 12.4, cores: 16, busiest: ["qemu-kvm"] };
  const use = viewed(busy), facts = factsOf(use, at), said = JSON.stringify([sentenceOf(use, at), facts, cellOf(use), usedBy(use), wordsOf(use)]);
  assert.doesNotMatch(said, /10\.7\.|noam|lab\.example|bringup|stress|qemu|12\.4|root/);
  assert.equal(sentenceOf(use, at), "In use over SSH by Dana Levi and 1 more since 10:45");
  assert.deepEqual(facts.people.map(p => [p.name, p.text, p.unnamed]), [["Dana Levi", "active now", ""], ["Somebody", "last active 20 min ago", ""]]);
  assert.deepEqual(facts.notes, ["1 program was left running"]);
  assert.deepEqual([sentenceOf(viewed({ state: "running", jobs_total: 3 }), at), factsOf(viewed({ state: "running", jobs_total: 3 }), at).notes, factsOf(viewed({ state: "running" }), at).notes],
    ["Running a job since 10:45", ["3 programs were left running"], ["Its processor is busy"]]);
});

test("the table's cell, the file's names and what the search reads", () => {
  assert.deepEqual([one({ state: "in_use", people: [dana] }), one({ state: "running", jobs: [stress] }), one({ state: "running", busy: true, busiest: ["qemu-kvm"] }), one({ state: "idle", people: [noam] }), one({}), one(none("refused"))].map(cellOf),
    ["In use, Dana Levi", "Running a job, stress.sh", "Running a job, qemu-kvm", "Idle session, noam-vm", "Free", "Not known"]);
  assert.deepEqual([one({ state: "in_use", people: [dana, noam, dana] }), one({ state: "running", jobs: [stress, { ...stress, name: "fio" }], people: [dana] }), one({})].map(usedBy), ["Dana Levi; noam-vm", "noam-vm", ""]);
  assert.deepEqual(wordsOf(one({ state: "in_use", people: [noam], jobs: [stress] })), ["noam-vm", "noam-vm.lab.example", "10.7.12.40", "stress.sh", "noam-vm", "10.7.12.40"]);
});

test("what a check came out with, and what a text found in the use of a server", () => {
  assert.deepEqual([entry(), entry({ state: "in_use" }), none("unreachable"), none("host_key_changed"), none("not_allowed"), null].map(server => checkedText({ server, again_at: null }, at)), ["Checked just now: free", "Checked just now: in use", "Checked just now: it did not answer",
    "Checked just now: its host key changed", "Checked just now: SSH is not allowed for it", "Checked just now: it could not be read"]);
  // Refused two minutes ago, so it was not asked: whoever has just put its key right reads that, and from which full minute it is.
  const again = checkedText({ server: { ...none("auth_failed"), checked_at: "2026-12-28T13:43:20Z" }, again_at: "2026-12-28T13:45:50Z" }, at);
  assert.equal(again, "Tried at 15:43. It can be checked again from 15:46.");
  const found = (change, q) => foundUse(one(change), value => !!value && String(value).toLowerCase().includes(q));
  const both = { state: "in_use", people: [dana, noam] }, job = { state: "running", jobs: [stress] };
  assert.deepEqual([found(both, "levi"), found(both, "10.7.12.33"), found(both, "bringup"), found(both, "noam-vm.lab"), found({ ...both, state: "idle" }, "noam")],
    ["Used by Dana Levi", "Used by Dana Levi (10.7.12.33)", "Dana Levi runs bringup.py", "Used by noam-vm (noam-vm.lab.example)", "Idle session of noam-vm"]);
  assert.deepEqual([found(job, "stress"), found(job, "12.40"), found({ state: "running", jobs: [{ ...stress, from: "" }] }, "stress"), found(job, "dana"), found({}, "levi")], ["Runs stress.sh, left by noam-vm", "Runs stress.sh, left by noam-vm (10.7.12.40)", "Runs stress.sh", "", ""]);
});

test("a server's window says how it is known, in one sentence; the band has no room for it", () => {
  assert.equal(howKnown(5), "Lab Manager signs in to the server every 5 minutes and asks which SSH sessions are open. It knows a person by the address (IP) of the computer or VM they come from.");
  assert.match(howKnown(), /every few minutes/);
  const block = read("../server/sections/UseBlock.jsx"), own = block.slice(block.indexOf("export function UseBlock"), block.indexOf("export function UseOff"));
  assert.match(own, /use\.state !== "unknown" && !use\.why && <p [^>]*>\{howKnown\(data\.use\?\.interval_minutes\)\}/, "not for a server that is not read");
  assert.equal(block.match(/howKnown\(/g).length, 1);
  assert.match(block, /const answer = await serverUseApi\.check\(use\.key\);[^}]*said: checkedText\(answer, time\)/, "the whole answer: it tells when the server was not asked");
});

// ── the Lab page: map, filters, search and table ──

const LONG = "switch-bringup-automation-vm-0231";
// Two racks. OPT12 is switched off: its last reading was made before that. OPT24 has no address.
function lab(use, change = {}) {
  const names = ["OPT11", "OPT12", "OPT13", "OPT14", "OPT21", "OPT22", "OPT23", "OPT24"];
  return { devices: [{ id: "p1", kind: "pdu", name: "PDU-Rack-01", rack: "Rack-01", labels: { 1: "OPT11", 2: "OPT12" } }], kvmStatuses: {},
    pduStatuses: { p1: { reachable: true, outlets: [{ number: 1, label: "OPT11", state: "on", watts: 100 }, { number: 2, label: "OPT12", state: "off", watts: 0 }] } },
    locations: { servers: names.map(name => { const rack = `Rack-0${name[3]}`, u = Number(name[4]), n = names.indexOf(name) + 1; return { key: name.toLowerCase(), name, rack, slot: u, kvm: [], pdu: n < 3 ? [{ device_id: "p1", device_name: "PDU-Rack-01", port: String(n), label: name }] : [], drawn: { rack, u, auto: false } }; }), racks: ["Rack-01", "Rack-02"] },
    monitoring: { timezone: "Asia/Jerusalem", targets: names.map(name => ({ id: name, server_key: name.toLowerCase(), name, host: name === "OPT24" ? "" : `${name.toLowerCase()}.lab`, status: name === "OPT24" ? "unconfigured" : "up", enabled: true, pdu: [], kvm: [] })) },
    owners: {}, assigned: {}, rackItems: {}, use, ...change };
}
const USE = answer({ opt11: entry({ state: "in_use", people: [dana, noam] }), opt12: entry(), opt13: entry(), opt14: entry({ state: "idle", people: [{ ...noam, name: LONG, host: `${LONG}.lab.example`, address: "10.237.112.140", idle_minutes: 300 }] }),
  opt21: entry({ state: "running", jobs: [stress], jobs_total: 1 }), opt22: entry({ state: "in_use", people: [{ ...dana, name: "At its console", kind: "console", address: "", host: "", running: [] }] }), opt23: none("auth_failed") });
const map = buildMap(lab(USE), { operate: true }), keys = list => list.map(s => s.key), USES = ["inuse", "job", "free", "idle", "nossh"];

test("the option off, or not read yet: nothing of it on the map, in the filters, the search or the table", () => {
  const plain = buildMap(lab(undefined), { operate: true });
  for (const [use, known] of [[null, null], [{ enabled: false, servers: {} }, false], [{ ...USE, enabled: false }, false]]) {
    const off = buildMap(lab(use), { operate: true });
    assert.equal(off.known.use, known);
    assert.ok(off.servers.every(s => s.use === null && seenUse(s) === null));
    assert.deepEqual(off.filters, plain.filters);
    assert.deepEqual(off.servers.map(serverText), plain.servers.map(serverText));
    for (const show of USES) assert.equal(findInMap(off, { show }), null, "an old address with its filter shows the whole lab");
    assert.equal(leftBy(off, "free"), known === false ? 0 : null, "off: that filter is gone; not read yet: it may come");
    assert.equal(csvTable(off.servers, true, off.known.use), csvTable(plain.servers, true));
  }
  assert.ok(!columnsFor(true).some(c => ["use", "usedby"].includes(c.key)));
});

test("the filters: in use, jobs and free as soon as there is one, the others in More, each with what it shows", () => {
  const shown = show => keys(findInMap(map, { show }).servers), of = key => map.filters.find(f => f.key === key);
  assert.deepEqual(USES.map(shown), [["opt11", "opt22"], ["opt21"], ["opt13"], ["opt14"], ["opt23", "opt24"]], "one that is switched off is in none of them, whatever was read before");
  for (const key of USES) assert.equal(of(key).n, shown(key).length, key);
  assert.deepEqual(USES.map(key => [of(key).word, of(key).brief, of(key).some]), [["in use", null, true], ["running a job", "job", true], ["free server", "free", true], ["with an idle session", null, false], ["with no SSH reading", null, false]]);
  assert.deepEqual(map.filters.map(f => f.key), FILTERS.map(f => f.key));
  assert.equal(leftBy(map, "free"), 1);
  assert.equal(buildMap(lab(answer({ opt11: entry(), opt13: entry() }))).filters.find(f => f.key === "free").word, "free servers");
  assert.deepEqual(whyFound(map.byKey.get("opt21"), "", "job"), { text: map.byKey.get("opt21").use.text, tone: null }, "the list under the map says who and what");
  assert.match(map.byKey.get("opt21").use.text, /^Running stress\.sh since .*, left by noam-vm$/);
});

test("a server that was not read is never counted, sorted or written as free", () => {
  const [denied, bare] = ["opt23", "opt24"].map(key => map.byKey.get(key));
  assert.deepEqual([denied.use.state, bare.use.state], ["unknown", "unknown"]);
  assert.match(bare.use.text, /Lab Manager has no address for it$/);
  assert.match(buildMap(lab(answer({}))).byKey.get("opt11").use.text, /it was not checked yet$/, "a new server, until the next round");
  assert.doesNotMatch(csvTable([denied, bare], true, true), /free/i);
  const off = map.byKey.get("opt12");
  assert.equal(off.power.state, "off");
  assert.deepEqual([seenUse(off), off.use.state], [null, "free"], "its details still say what was read, and when");
});

test("the search finds a server by who is on it: name, DNS name, address and program; a Viewer's by the given name only", () => {
  const find = q => keys(findInMap(map, { q }).servers), by = (key, q) => foundBy(map.byKey.get(key), q);
  assert.deepEqual([find("dana"), find("10.7.12.33"), find("noam-vm.lab.example"), find("10.237.112.140"), find("stress.sh")], [["opt11"], ["opt11"], ["opt11"], ["opt14"], ["opt21"]]);
  assert.deepEqual([by("opt11", "dana"), by("opt11", "10.7.12.33"), by("opt14", "10.237.112.140"), by("opt21", "stress")], ["Used by Dana Levi", "Used by Dana Levi (10.7.12.33)", `Idle session of ${LONG} (10.237.112.140)`, "Runs stress.sh, left by noam-vm"]);
  assert.equal(by("opt13", "free"), map.byKey.get("opt13").use.text, "a word of the state itself: the sentence");
  assert.deepEqual(find("last used"), [], "the site's own sentences are not searched");
  const told = answer({ opt11: { state: "in_use", people: [{ name: "Dana Levi", kind: "named", since: ago(120), idle_minutes: 0 }, { name: "", kind: "other", since: ago(50), idle_minutes: 20 }], jobs_total: 0, last_used: null } });
  const viewer = buildMap(lab(told));
  assert.deepEqual([keys(findInMap(viewer, { q: "dana" }).servers), keys(findInMap(viewer, { q: "10.7.12" }).servers)], [["opt11"], []]);
  assert.equal(foundBy(viewer.byKey.get("opt11"), "dana"), "Used by Dana Levi");
});

test("the table: a column after the status, free first, and what is not known last in both directions", () => {
  const labels = (operate, use) => columnsFor(operate, use).map(c => c.label);
  assert.deepEqual(labels(true, true).slice(0, 4), ["Server", "Status", "SSH use", "Owner"]);
  assert.deepEqual(labels(true, true).filter(l => l !== "SSH use"), labels(true, false));
  assert.deepEqual([keys(sortRows(map.servers, { key: "use", dir: 1 })), keys(sortRows(map.servers, { key: "use", dir: -1 }))],
    [["opt13", "opt14", "opt21", "opt11", "opt22", "opt12", "opt23", "opt24"], ["opt22", "opt11", "opt21", "opt14", "opt13", "opt12", "opt23", "opt24"]]);
});

test("the file has the word and everybody by name; a name in it is never a formula", () => {
  const lines = (servers, use = true) => csvTable(servers, true, use).replace(/^\ufeff/, "").trim().split(/\r?\n/), cells = line => line.split(",").slice(0, 4).map(cell => cell.replace(/^"|"$/g, ""));
  assert.deepEqual(lines(map.servers).map(cells), [["Server", "Status", "SSH use", "Used by"], ["OPT11", "Up", "In use", "Dana Levi; noam-vm"], ["OPT12", "Off", "", ""], ["OPT13", "Up", "Free", ""], ["OPT14", "Up", "Idle session", LONG],
    ["OPT21", "Up", "Running a job", "noam-vm"], ["OPT22", "Up", "In use", "somebody at its own console"], ["OPT23", "Up", "Not known", ""], ["OPT24", "No address", "Not known", ""]]);
  const odd = buildMap(lab(answer({ opt11: entry({ state: "in_use", people: [{ ...dana, name: "=HYPERLINK(\"x\")" }] }) })), { operate: true });
  assert.doesNotMatch(lines([odd.byKey.get("opt11")])[1], /(^|,)"?=/);
});
