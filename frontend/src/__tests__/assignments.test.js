// node --test src/__tests__/assignments.test.js
// A server that was given to an engineer (api/assignments.js): the requests, the words, and what the Lab page makes of it.
// The browser half: tests/browser/assign.cjs; the server's: backend/tests/test_assignments.py.
import test from "node:test";
import assert from "node:assert/strict";
import { assignedOf, assignmentsApi, backOf, dayOf, dayText, entryOf } from "../api/assignments.js";
import { factsOf, sentenceOf, useOf } from "../api/serverUse.js";
import { buildMap, findInMap, serverText } from "../map/mapModel.js";
import { columnsFor, csvTable, sortRows } from "../map/tableModel.js";

const now = new Date(2026, 11, 29, 14, 0).getTime();
const eden = { name: "Eden Levi", engineer_id: "e1", since: "2026-12-20", until: "2027-01-05", note: "bring-up", by: "Dana", rev: "r1" };

test("the requests go to /api/assignments, with a key that may hold anything", async t => {
  const calls = [], before = globalThis.fetch;
  t.after(() => { globalThis.fetch = before; });
  globalThis.fetch = async (url, { method, body }) => { calls.push([method, url, body ? JSON.parse(body) : undefined]); return new Response("{}"); };
  await assignmentsApi.get(); await assignmentsApi.set("optn29 zlil z", { name: "Dana", rev: "" }); await assignmentsApi.end("a/b", "r 1");
  assert.deepEqual(calls, [["GET", "/api/assignments", undefined], ["PUT", "/api/assignments/optn29%20zlil%20z", { name: "Dana", rev: "" }], ["DELETE", "/api/assignments/a%2Fb?rev=r%201", undefined]]);
});

test("who has it, since when and until when, in one sentence; a return day that has passed is told", () => {
  assert.equal(dayOf(now), "2026-12-29");
  assert.deepEqual([dayText("2026-12-29", now), dayText("2027-01-05", now), dayText("", now), dayText("soon", now)], ["29 Dec", "5 Jan 2027", "", ""]);
  const said = (change, at = now) => { const a = assignedOf({ opt11: { ...eden, ...change } }, "opt11", at); return [a.text, a.brief, a.late]; };
  assert.deepEqual(said({}), ["Assigned to Eden Levi since 20 Dec, until 5 Jan 2027", "Assigned to Eden Levi until 5 Jan 2027", false]);
  assert.deepEqual(said({ until: "" }), ["Assigned to Eden Levi since 20 Dec", "Assigned to Eden Levi", false]);
  assert.deepEqual(said({ until: "2026-12-29" })[2], false, "the whole day is still theirs");
  assert.deepEqual(said({ until: "2026-12-28" }), ["Assigned to Eden Levi since 20 Dec, was due back 28 Dec", "Assigned to Eden Levi, due back 28 Dec", true]);
  assert.deepEqual([assignedOf(null, "opt11"), assignedOf({}, "opt11"), assignedOf({ opt11: { name: "" } }, "opt11"), assignedOf({}, "constructor")], [null, null, null, null]);
});

test("a change is sent with what stands there now; a free name goes as a name, an engineer as the engineer", () => {
  assert.deepEqual(entryOf(null, { engineer_id: "e2" }), { engineer_id: "e2", name: "", since: null, until: null, note: "", rev: "" });
  assert.deepEqual(entryOf(eden), { engineer_id: "e1", name: "", since: "2026-12-20", until: "2027-01-05", note: "bring-up", rev: "r1" });
  assert.deepEqual(entryOf({ ...eden, engineer_id: null, until: "" }, { rev: "r2" }), { engineer_id: null, name: "Eden Levi", since: "2026-12-20", until: null, note: "bring-up", rev: "r2" });
  // Put back: who left the list of engineers meanwhile goes as a name, which the server takes.
  assert.deepEqual([[{ id: "e1", active: true }], [{ id: "e1", active: false }], null].map(list => { const { engineer_id: id, name, note } = backOf(eden, list); return [id, name, note]; }),
    [["e1", "", "bring-up"], [null, "Eden Levi", "bring-up"], [null, "Eden Levi", "bring-up"]]);
});

const free = { state: "free", reason: "", checked_at: "2026-12-29T11:55:00Z", since: null, people: [], jobs: [], jobs_total: 0, busy: false, busiest: [], last_used: null };
const server = name => ({ key: name.toLowerCase(), name, pdu: [], kvm: [], dcim_ids: [name.toLowerCase()] });
const lab = assigned => buildMap({ devices: [], devicesRead: true, pduStatuses: {}, kvmStatuses: {}, maintenance: null, locations: { servers: [server("OPT11"), server("OPT12")] }, rackItems: {}, chillers: { units: [] },
  owners: { opt11: "Noam Bar" }, switches: {}, engineers: [], removed: { servers: [] }, hidden: new Set(), monitoring: { targets: [] }, use: { enabled: true, can_check: true, servers: { opt11: free, opt12: free } }, assigned });

test("an assigned server is a filter of its own, is found by the person and the note, and is not free", () => {
  const map = lab({ opt11: eden }), n = key => map.filters.find(f => f.key === key).n;
  assert.deepEqual([n("assigned"), n("free")], [1, 1]);
  assert.deepEqual(["assigned", "free"].map(show => findInMap(map, { show }).servers.map(s => s.key)), [["opt11"], ["opt12"]]);
  for (const q of ["eden", "assigned", "bring-up", "noam"]) assert.deepEqual(findInMap(map, { q }).servers.map(s => s.key), ["opt11"], q);
  assert.equal(map.byKey.get("opt11").use.word, "Not in use");
  assert.doesNotMatch(serverText(map.byKey.get("opt11")), /\bfree\b/);
  assert.equal(map.byKey.get("opt12").assigned, null);
  const unread = lab(null);
  assert.deepEqual(["assigned", "free"].map(key => unread.filters.find(f => f.key === key).n), [null, null], "not read yet is no answer, also to how many are free");
  assert.deepEqual([unread.byKey.get("opt11").use.word, map.byKey.get("opt12").use.word], ["Not in use", "Free"], "nor is a server called free then");
  assert.equal(lab({ opt99: eden }).filters.find(f => f.key === "assigned").n, 0, "a server that is gone counts nowhere");
});

test("nobody connected to it is told without the word free", () => {
  const use = given => useOf({ enabled: true, servers: { opt11: free } }, "OPT11", true, given);
  assert.match(sentenceOf(use(false)), /^Free, /);
  assert.equal(sentenceOf(use(true)), "No SSH session, not seen in use yet");
  assert.deepEqual([factsOf(use(false)).head, factsOf(use(true)).head], ["Free, no SSH session", "No SSH session"]);
  assert.equal(useOf({ enabled: true, servers: { opt11: { ...free, state: "in_use" } } }, "OPT11", true, true).word, "In use");
});

test("the table and its file have a column for it only while a server is assigned", () => {
  const keys = (given, tight = false) => columnsFor(true, false, given, tight).map(c => c.key);
  assert.ok(!keys(false).includes("assigned") && keys(true).includes("assigned"));
  assert.deepEqual([keys(true).includes("switch"), keys(true, true).includes("switch"), keys(false, true).includes("switch")], [true, false, true], "a narrow window gives it the room of the switch port");
  const rows = lab({ opt12: eden }).servers, file = csvTable(rows, true);
  assert.match(file, /"?Assigned to"?/); assert.match(file, /"Eden Levi, since 20 Dec/);
  assert.doesNotMatch(csvTable(lab({}).servers, true), /Assigned/);
  assert.deepEqual(sortRows(rows, { key: "assigned", dir: 1 }).map(s => s.key), ["opt12", "opt11"], "nobody goes last");
});
