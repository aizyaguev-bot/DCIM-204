// Scan & Track's rules (scan/scanSession.js, scan/places.js) against a small inventory that answers like the server:
// every save needs the current revision (409 otherwise), a code is matched to barcode, serial number or id.
import test from "node:test";
import assert from "node:assert/strict";
import { autoType, createScanSession, errorText, keptOf, nextStep } from "../scan/scanSession.js";
import { atPlace, placeGroups, placeName, placeOf, samePlace, unitNames, validPlace } from "../scan/places.js";
import { labelCode, parseLocationCode } from "../api/inventory.js";
import { setStorageRacks } from "../components/racks/floors.js";

setStorageRacks(["Storage shelf"]);
const RACKS = ["Rack-01", "Rack-02", "Rack-04", "Storage shelf", "Storage-Main"];
const unit = (id, rack, u, extra = {}) => ({ id, name: `Unit ${id}`, type: "switch", rack, u, shelf_position: "", barcode: `BC-${id}`, tracking_history: [], ...extra });
const copy = value => JSON.parse(JSON.stringify(value));

function lab(items = [unit("a", "Rack-01", 1), unit("b", "Rack-01", 2), unit("c", "Rack-02", 3, { barcode: "" })]) {
  const server = { items: copy(items), rev: 1, posts: [], gets: 0, hold: null, failNext: null, undone: [] };
  const answer = data => ({ data: copy(data), revision: `"${server.rev}"` });
  const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
  const wait = async () => { if (server.hold) await server.hold; };
  server.api = {
    async loadInventory(code) {
      server.gets++;
      await wait();
      if (server.failNext) { const e = server.failNext; server.failNext = null; throw e; }
      const key = String(code ?? "").toLowerCase();
      return answer({ items: server.items, racks: RACKS, history_limit: 100, matches: code == null ? [] : server.items.filter(i => [i.id, i.barcode, i.serial_number].some(v => v && String(v).toLowerCase() === key)) });
    },
    async updateInventory(path, body, revision) {
      server.posts.push([path, body]);
      await wait();
      if (server.failNext) { const e = server.failNext; server.failNext = null; throw e; }
      if (revision !== `"${server.rev}"`) fail(409, "Equipment changed in another session. Nothing was saved; check its place and try again.");
      let item;
      if (path === "") { item = { ...unit(`n${server.items.length}`, body.rack, body.u, { name: body.name, type: body.type, barcode: body.code, shelf_position: body.position }) }; server.items.push(item); }
      else {
        item = server.items.find(i => path.startsWith(`/${i.id}/`));
        if (path.endsWith("/barcode")) { if (item.barcode) fail(409, "This item already has a barcode. Its existing barcode was kept."); item.barcode = body.code; }
        else { item.rack = body.rack; item.u = body.u; item.shelf_position = body.position; item.last_seen_at = "2026-12-28T08:44:00Z"; }
      }
      server.rev++;
      return answer(item);
    },
    async undoScannedUnit(entry) {
      server.undone.push(entry);
      if (entry.action === "created") server.items = server.items.filter(i => i.id !== entry.item.id);
      else Object.assign(server.items.find(i => i.id === entry.item.id), { rack: entry.before.rack, u: entry.before.u, shelf_position: entry.before.position });
      server.rev++;
      return null;
    },
  };
  return server;
}
const settle = async session => { for (let i = 0; i < 200 && (session.get().busy || session.get().queue.length || i < 3); i++) await new Promise(r => setTimeout(r, 0)); };
async function open(server, options = {}) {
  const session = createScanSession({ api: server.api, operate: true, ...options });
  session.start();
  await settle(session);
  return { session, scan: async code => { session.scan(code); await settle(session); return session.get(); }, state: () => session.get() };
}

test("names of places: floors in a rack, shelves in a storage, old U numbers, and a whole rack", () => {
  assert.equal(placeName({ rack: "Rack-04", u: 2, position: "" }), "Rack-04, floor 2");
  assert.equal(placeName({ rack: "Rack-04", u: 2, position: "left" }), "Rack-04, floor 2, left");
  assert.equal(placeName({ rack: "Rack-04", u: 7 }), "Rack-04, U 7");
  assert.equal(placeName({ rack: "Rack-04", u: 0 }), "Rack-04");
  assert.equal(placeName({ rack: "Rack-04", u: 0 }, { whole: true }), "Rack-04, whole rack");
  assert.equal(placeName({ rack: "Storage shelf", u: 12 }), "Storage shelf, shelf 12");
  assert.equal(placeName({ rack: "Storage-Main", u: 0 }, { whole: true }), "Main storage");
  assert.equal(placeName(null), "no place");
  assert.ok(samePlace({ rack: "R", u: 1, position: " left " }, { rack: "R", u: "1", position: "left" }));
  assert.equal(placeOf({ rack: "R", u: null }).u, 0);
});

test("a place is valid inside the inventory's racks, 0 to 42; Main storage has 16 shelves and no positions", () => {
  assert.ok(validPlace({ rack: "Rack-01", u: 42, position: "x" }, RACKS));
  assert.ok(!validPlace({ rack: "Rack-01", u: 43, position: "" }, RACKS));
  assert.ok(!validPlace({ rack: "Rack-09", u: 1, position: "" }, RACKS));
  assert.ok(!validPlace({ rack: "Rack-01", u: 1.5, position: "" }, RACKS));
  assert.ok(validPlace({ rack: "Storage-Main", u: 16, position: "" }, RACKS));
  assert.ok(!validPlace({ rack: "Storage-Main", u: 17, position: "" }, RACKS));
  assert.ok(!validPlace({ rack: "Storage-Main", u: 3, position: "left" }, RACKS));
  assert.ok(!validPlace(null, RACKS));
});

test("the small map holds every rack of the inventory, with the units recorded there and the map's servers", () => {
  const server = { name: "opt94" };
  const groups = placeGroups({ racks: RACKS, items: [unit("a", "Rack-01", 2), unit("z", "Rack-01", 9), unit("s", "Storage shelf", 16)],
    map: { racks: [{ name: "Rack-01", floors: [{}, { server }, {}, {}] }], storages: [] } });
  assert.deepEqual(groups.racks.map(r => r.name), ["Rack-01", "Rack-02", "Rack-04"]);
  assert.deepEqual(groups.storages.map(r => [r.name, r.floors.length]), [["Storage shelf", 16], ["Storage-Main", 16]]);
  assert.equal(groups.racks[0].floors.length, 4);
  assert.deepEqual([groups.racks[0].floors[1].server, groups.racks[0].floors[1].units.length, groups.racks[0].loose.map(u => u.id)], [server, 1, ["z"]]);
  assert.deepEqual(atPlace(groups, { rack: "Rack-01", u: 2 }).units.map(u => u.id), ["a"]);
  assert.deepEqual(atPlace(groups, { rack: "Rack-01", u: 0 }).units, []);
  assert.equal(atPlace(groups, null).rack, null);
  const known = map => placeGroups({ racks: RACKS, items: [], map }).known;
  assert.deepEqual([known(null), known({ ready: false, racks: [], storages: [] }), known({ ready: true, racks: [], storages: [] })], [false, false, true], "no floor is called free before the servers are read");
});

test("a place label, then known units: they wait in a list, a second place starts the next group, one Save saves all", async () => {
  const server = lab(), { session, scan, state } = await open(server);
  assert.deepEqual(nextStep(state(), true), { text: "Scan a place, then the equipment in it" });
  await scan(labelCode({ rack: "Rack-04", u: 2, position: "" }));
  assert.deepEqual(state().place, { rack: "Rack-04", u: 2, position: "" });
  assert.equal(nextStep(state(), true).text, "Scan what lies in");
  await scan("BC-a");
  assert.equal(state().result.tone, "wait");
  assert.match(state().result.text, /Save to move it here from Rack-01, floor 1\./);
  await scan(labelCode({ rack: "Rack-01", u: 2, position: "" }));
  await scan("BC-b");
  assert.match(state().result.text, /recorded here\. Save to confirm it/);
  assert.equal(server.posts.length, 0, "nothing is saved before Save");
  assert.deepEqual(state().waiting.map(w => [w.id, placeName(w.to)]), [["b", "Rack-01, floor 2"], ["a", "Rack-04, floor 2"]]);
  await session.save();
  assert.deepEqual(server.posts.map(p => p[0]), ["/a/location", "/b/location"]);
  assert.deepEqual(server.posts[0][1], { rack: "Rack-04", u: 2, position: "" });
  assert.equal(state().waiting.length, 0);
  assert.deepEqual([state().result.tone, state().result.title, state().result.text], ["ok", "2 units saved", "1 moved, 1 confirmed."]);
  assert.deepEqual(state().log.map(e => [e.kind, e.id, !!e.undo]), [["confirmed", "b", false], ["moved", "a", true]]);
  assert.equal(placeName(state().place), "Rack-01, floor 2", "the place stays for the next units");
});

test("a move to a floor that holds other units names them and asks to check the room", async () => {
  const items = [unit("a", "Rack-01", 1), unit("b", "Rack-01", 2, { shelf_position: "left" }), unit("c", "Rack-02", 3)], { scan, state } = await open(lab(items));
  await scan("LOC:Rack-01:2:");
  await scan("BC-a");
  assert.equal(state().result.text, "Save to move it here from Rack-01, floor 1. Also here: Unit b (left). Check that there is room.");
  await scan("BC-b");
  assert.equal(state().result.text, "Save to move it here from Rack-01, floor 2, left.", "a unit is not in its own way");
  await scan("LOC:Rack-04:1:");
  await scan("BC-c");
  assert.equal(state().result.text, "Save to move it here from Rack-02, floor 3.", "an empty floor needs no warning");
  assert.equal(unitNames(["1", "2", "3", "4", "5"].map(id => unit(id, "Rack-01", 1))), "Unit 1, Unit 2, Unit 3 and 2 more");
});

test("a unit first, then its place; scanning it again changes only its row", async () => {
  const { session, scan, state } = await open(lab());
  await scan("bc-A");
  assert.deepEqual([state().shown, state().takes, state().waiting.length, state().result.tone], ["a", "next", 0, "info"]);
  await scan("LOC:Rack-04:1:left");
  assert.deepEqual(state().waiting.map(w => [w.id, placeName(w.was), placeName(w.to)]), [["a", "Rack-01, floor 1", "Rack-04, floor 1, left"]]);
  await scan("BC-a");
  assert.equal(state().waiting.length, 1);
  assert.match(state().result.text, /^Already in the list\./);
  await scan("RACK:Rack-02");
  assert.deepEqual(state().waiting.map(w => placeName(w.to)), ["Rack-04, floor 1, left"], "a new place starts the next group");
  await scan("BC-a");
  assert.deepEqual(state().waiting.map(w => placeName(w.to)), ["Rack-02"]);
  session.drop("a");
  assert.deepEqual([state().waiting.length, state().log[0].kind], [0, "found"]);
});

test("a new barcode is registered at the chosen place at once; without a place it waits for one, scanned or tapped", async () => {
  const server = lab(), { session, scan, state } = await open(server);
  await scan("MT2614X00001");
  assert.deepEqual([state().unknown, server.posts.length], ["MT2614X00001", 0]);
  assert.equal(nextStep(state(), true).text, "Now scan the place where it lies");
  session.choose({ rack: "Storage shelf", u: 3, position: "" });
  await settle(session);
  assert.deepEqual(server.posts[0], ["", { code: "MT2614X00001", name: "MT2614X00001", type: "switch", rack: "Storage shelf", u: 3, position: "" }]);
  assert.deepEqual([state().unknown, state().result.tone, state().result.text], ["", "ok", "New switch. Registered and saved here."]);
  await scan("MCP1650-H003E26");
  assert.equal(server.posts[1][1].type, "cable", "a code that names another product keeps its own type");
  assert.equal(state().log.filter(e => e.kind === "new").length, 2);
  await session.undo(state().result.undo);
  assert.deepEqual([server.undone[0].action, server.items.length, state().log[0].undone], ["created", 4, true]);
  assert.match(state().result.text, /The new unit was removed again/);
});

test("with automatic registration off a new barcode is linked or registered by hand", async () => {
  const server = lab(), { session, scan, state } = await open(server);
  session.setAuto(false);
  await scan("RACK:Rack-04");
  await scan("NEW-1");
  assert.deepEqual([state().unknown, server.posts.length], ["NEW-1", 0]);
  await session.link("c");
  assert.deepEqual(server.posts[0], ["/c/barcode", { code: "NEW-1" }]);
  assert.match(state().result.text, /Barcode linked\. Save to record it here; its saved place has not changed yet/);
  assert.deepEqual(state().waiting.map(w => w.id), ["c"]);
  await scan("NEW-2");
  await session.register({ name: " Test tray ", type: "other" });
  assert.deepEqual(server.posts[1][1], { code: "NEW-2", name: "Test tray", type: "other", rack: "Rack-04", u: 0, position: "" });
  assert.equal(state().unknown, "");
  await scan("NEW-3");
  await session.registerHere();
  assert.equal(server.posts.length, 2, "Register here follows the automatic setting");
  session.setAuto(true);
  await session.registerHere();
  assert.equal(server.posts[2][1].code, "NEW-3");
});

test("a linked unit without a chosen place keeps its place and takes the next one", async () => {
  const { session, scan, state } = await open(lab());
  await scan("NEW-9");
  await session.link("c");
  assert.match(state().result.text, /Its serial number and place were kept/);
  await scan("LOC:Rack-01:4:");
  assert.deepEqual(state().waiting.map(w => [w.id, placeName(w.to)]), [["c", "Rack-01, floor 4"]]);
});

test("one code of several units changes nothing: the person picks, and the scans behind it are named", async () => {
  const server = lab([unit("a", "Rack-01", 1, { barcode: "X" }), unit("b", "Rack-02", 1, { barcode: "Y", serial_number: "X" })]);
  const { session, state } = await open(server);
  session.scan("RACK:Rack-04"); session.scan("X"); session.scan("Z1"); session.scan("Z2");
  await settle(session);
  assert.deepEqual(state().choices.ids, ["a", "b"]);
  assert.match(state().result.text, /fits 2 units.*nothing has been changed\. Not processed, scan again: Z1, Z2\./);
  assert.deepEqual(state().log.filter(e => e.kind === "missed").map(e => e.code).sort(), ["Z1", "Z2"]);
  session.pick("b");
  assert.deepEqual([state().choices, state().waiting.map(w => w.id), server.posts.length], [null, ["b"], 0]);
});

test("scans wait in order while a request runs; a failure drops the ones behind it and names them", async () => {
  const server = lab();
  let release; server.hold = new Promise(r => { release = r; });
  const session = createScanSession({ api: server.api, operate: true });
  session.start();
  for (const code of ["RACK:Rack-04", "BC-a", "BC-b"]) session.scan(code);
  assert.equal(session.get().queue.length, 3);
  release(); server.hold = null;
  await settle(session);
  assert.deepEqual(session.get().waiting.map(w => w.id), ["b", "a"]);
  server.hold = new Promise(r => { release = r; });
  server.failNext = new TypeError("Failed to fetch");
  session.scan("BC-c1"); session.scan("BC-c2"); session.scan("LOC:Rack-01:1:");
  release(); server.hold = null;
  await settle(session);
  assert.equal(session.get().result.text, "Could not reach the server. Check the connection, then scan again. Not processed, scan again: BC-c2, Rack-01, floor 1.");
  assert.equal(session.get().result.tone, "bad");
  assert.equal(placeName(session.get().place), "Rack-04", "a dropped place is not taken");
});

test("a save refused by the server keeps the new barcode open", async () => {
  const server = lab(), { scan, state } = await open(server);
  await scan("RACK:Rack-04");
  const post = server.api.updateInventory;
  server.api.updateInventory = async () => { throw Object.assign(new Error("Unknown rack."), { status: 422 }); };
  const again = createScanSession({ api: server.api, operate: true, kept: keptOf(state()) });
  again.start(); await settle(again);
  again.scan("NEW-5"); await settle(again);
  assert.deepEqual([again.get().unknown, again.get().result.tone, again.get().result.title, again.get().result.text], ["NEW-5", "bad", "NEW-5", "Unknown rack."]);
  server.api.updateInventory = post;
});

test("labels and codes that cannot be used say why", async () => {
  const { scan, state } = await open(lab());
  await scan("RACK:Rack-99");
  assert.match(state().result.text, /This rack is not in the inventory/);
  await scan("LOC:Rack-01:2");
  assert.equal(state().result.text, "This label is incomplete. Print a new one under Location labels.");
  await scan("LOC:Rack-01:99:");
  assert.match(state().result.text, /cannot be read\. Choose the place on the map/);
  await scan("STORE:OTHER");
  assert.match(state().result.text, /not the Main storage label/);
  await scan("x".repeat(201));
  assert.match(state().result.text, /at most 200 characters/);
  assert.equal(state().place, null);
  assert.equal(errorText(new Error("")), "Something went wrong. Scan again.");
  assert.deepEqual(parseLocationCode(labelCode({ rack: "Rack 7:b", u: 3, position: "slot A" })), { rack: "Rack 7:b", u: 3, position: "slot A" });
});

test("Save checks every row first: a unit moved elsewhere stops it, nothing is written, and the row is corrected", async () => {
  const server = lab(), { session, scan, state } = await open(server);
  await scan("RACK:Rack-04"); await scan("BC-a"); await scan("BC-b");
  Object.assign(server.items.find(i => i.id === "b"), { rack: "Rack-02", u: 4 }); server.rev++;
  await session.save();
  assert.equal(server.posts.length, 0);
  assert.match(state().result.text, /Unit b was moved to Rack-02, floor 4 in another session\. Nothing was saved\./);
  assert.deepEqual(state().waiting.map(w => [w.id, placeName(w.was)]), [["b", "Rack-02, floor 4"], ["a", "Rack-01, floor 1"]]);
  await session.save();
  assert.deepEqual([server.posts.length, state().waiting.length], [2, 0]);
});

test("a list that changed between two saves is read again; a failure half way says what is saved and what waits", async () => {
  const server = lab(), { session, scan, state } = await open(server);
  await scan("RACK:Rack-04"); await scan("BC-a"); await scan("BC-b");
  const post = server.api.updateInventory;
  let calls = 0;
  server.api.updateInventory = (...args) => { if (++calls === 1) server.rev++; return post(...args); };   // somebody saved another unit
  const again = createScanSession({ api: server.api, operate: true, kept: keptOf(state()) });
  again.start(); await settle(again);
  await again.save();
  assert.equal(again.get().result.title, "2 units saved");
  server.api.updateInventory = post;

  again.choose({ rack: "Rack-01", u: 3, position: "" }); await settle(again);
  again.scan("BC-a"); again.scan("BC-b"); await settle(again);
  let n = 0;
  server.api.updateInventory = (...args) => { if (++n === 2) throw new TypeError("Failed to fetch"); return post(...args); };
  const half = createScanSession({ api: server.api, operate: true, kept: keptOf(again.get()) });
  half.start(); await settle(half);
  await half.save();
  assert.match(half.get().result.text, /Could not reach the server.*1 unit is saved, 1 still waits\./);
  assert.deepEqual(half.get().waiting.map(w => w.id), ["b"]);
  assert.equal(session.get().waiting.length, 2);
});

test("Undo takes back the whole last Save, the last unit first", async () => {
  const server = lab(), { session, scan, state } = await open(server);
  await scan("RACK:Rack-04"); await scan("BC-a"); await scan("BC-b");
  await session.save();
  await session.undo(state().result.undo);
  assert.deepEqual(server.undone.map(u => [u.action, u.item.id, u.before.rack, u.before.u, u.seen]), [["moved", "b", "Rack-01", 2, ""], ["moved", "a", "Rack-01", 1, ""]], "and that neither was confirmed before");
  assert.deepEqual(state().items.filter(i => i.id !== "c").map(i => [i.id, i.rack, i.u]), [["a", "Rack-01", 1], ["b", "Rack-01", 2]]);
  assert.ok(state().log.every(e => e.undone && !e.undo));
  assert.match(state().result.text, /Undone\. It is back here/);
});

test("a unit picked from the list goes to a place tapped on the map, never to a label scanned later for something else", async () => {
  const { session, scan, state } = await open(lab());
  await scan("RACK:Rack-04");
  session.pick("a");
  assert.deepEqual([state().shown, state().waiting.length], ["a", 0]);
  await scan("RACK:Rack-02");
  assert.equal(state().waiting.length, 0);
  session.pick("a");
  session.choose({ rack: "Rack-01", u: 4, position: "" }); await settle(session);
  assert.deepEqual(state().waiting.map(w => placeName(w.to)), ["Rack-01, floor 4"]);
  session.pick("b"); session.putHere("b");
  assert.deepEqual(state().waiting.map(w => w.id), ["b", "a"]);
});

test("Confirm saves one unit where it is recorded, and refuses when it was moved meanwhile", async () => {
  const server = lab(), { session, scan, state } = await open(server);
  await scan("BC-a");
  await session.confirm("a");
  assert.deepEqual(server.posts, [["/a/location", { rack: "Rack-01", u: 1, position: "" }]]);
  assert.deepEqual([state().result.text, state().log[0].kind], ["Confirmed and saved.", "confirmed"]);
  await scan("BC-b");
  Object.assign(server.items.find(i => i.id === "b"), { rack: "Rack-02", u: 1 }); server.rev++;
  await session.confirm("b");
  assert.equal(server.posts.length, 1);
  assert.match(state().result.text, /Unit b was moved to Rack-02, floor 1 in another session\. Nothing was saved/);
});

test("changes made elsewhere are said about the shown and the waiting units, and never move the chosen place", async () => {
  const server = lab(), { session, scan, state } = await open(server);
  await scan("RACK:Rack-04"); await scan("BC-a");
  const n = state().result.n;
  await session.elsewhere();
  assert.equal(state().result.n, n, "the same revision changes nothing");
  server.items.find(i => i.id === "a").rack = "Rack-02"; server.rev++;
  await session.elsewhere();
  assert.match(state().notes[0], /Unit a was moved to Rack-02, floor 1 in another session/);
  assert.match(state().result.text, /changed in another session\. Check its saved place before you save/);
  assert.equal(placeName(state().place), "Rack-04");
  server.items = server.items.filter(i => i.id !== "a"); server.rev++;
  await session.elsewhere();
  assert.deepEqual([state().waiting.length, state().result.text], [0, "This unit was removed in another session."]);
});

test("a viewer looks up and chooses places; nothing waits and nothing is sent", async () => {
  const server = lab(), { session, scan, state } = await open(server, { operate: false });
  await scan("RACK:Rack-04"); await scan("BC-a");
  assert.deepEqual([state().shown, state().waiting.length, state().result.text], ["a", 0, "Found. This is its saved place."]);
  const only = { text: "Scan equipment to look it up" };
  assert.deepEqual(nextStep(state(), false), only, "the chosen place takes nothing, so the sentence does not name it");
  await scan("NEW-7");
  assert.equal(state().result.text, "New barcode. No unit has it.");
  assert.deepEqual(nextStep(state(), false), only, "never told to link or to register");
  session.pick("a"); session.putHere("a"); session.choose({ rack: "Rack-01", u: 1, position: "" }); await settle(session);
  assert.equal(session.save(), false);
  assert.equal(session.confirm("a"), false);
  assert.deepEqual([server.posts.length, state().waiting.length], [0, 0]);
});

test("a reload keeps the place, the waiting units and the session's list; a list that cannot be read is read again by the next scan", async () => {
  const server = lab(), { scan, state } = await open(server);
  await scan("RACK:Rack-04"); await scan("BC-a"); await scan("NEW-8");
  const kept = JSON.parse(JSON.stringify(keptOf(state())));
  server.items = server.items.filter(i => i.id !== "b"); server.rev++;
  server.failNext = new TypeError("Failed to fetch");
  const session = createScanSession({ api: server.api, operate: true, kept });
  session.start(); await settle(session);
  assert.deepEqual([session.get().ready, session.get().result.title], [false, "The equipment list could not be read"]);
  session.scan("BC-c"); await settle(session);
  assert.deepEqual([session.get().ready, placeName(session.get().place), session.get().waiting.map(w => w.id)], [true, "Rack-04", ["a"]]);
  assert.deepEqual(session.get().log.map(e => [e.kind, e.code]), [["new", "BC-c"], ["new", "NEW-8"]]);
  assert.equal(createScanSession({ kept: { place: { rack: 5 }, waiting: "x", log: null } }).get().waiting.length, 0);
});

test("switched off before a reload, the automatic registration stays off after it: the kept place takes no new unit by surprise", async () => {
  const server = lab(), first = await open(server);
  first.session.setAuto(false);
  await first.scan("RACK:Rack-04");
  const kept = JSON.parse(JSON.stringify(keptOf(first.state())));
  const again = await open(server, { kept });
  await again.scan("NEW-9");
  assert.deepEqual([again.state().auto, again.state().unknown, server.posts.length], [false, "NEW-9", 0]);
  assert.equal(createScanSession({ kept: { place: null, waiting: [], log: [] } }).get().auto, true, "what an older version kept knows nothing of it: on, as always");
});

test("the type of a new unit: a plain serial number is a switch", () => {
  assert.equal(autoType("MT2614X00001"), "switch");
  assert.equal(autoType("MCP1650-H003E26"), "cable");
});
