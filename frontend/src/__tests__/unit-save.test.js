// Saving a unit's window (units/unitSave.js) against a small list of units that answers like the server: a save that was
// not made on the latest list is refused.
import test from "node:test";
import assert from "node:assert/strict";
import { addTask, editTask, moveTask, saveList, undoAddTask, undoEditTask, undoMoveTask } from "../units/unitSave.js";
import { editBefore } from "../units/unitDraft.js";
import { setStorageRacks } from "../components/racks/floors.js";

test.before(() => setStorageRacks(["Shelf A"]));
test.after(() => setStorageRacks([]));
const copy = value => JSON.parse(JSON.stringify(value));
const unit = { id: "u1", name: "Switch A", type: "switch", u: 3, notes: "", shelf_position: "" }, other = { id: "u2", name: "Tray", type: "other", u: 1 };

function server(list = { "Rack-01": [unit, other], "Shelf A": [] }) {
  const s = { list: copy(list), rev: 1, loads: 0, puts: 0, fail: null,
    others(edit) { edit(s.list); s.rev++; },
    async load() { s.loads++; return { data: copy(s.list), etag: s.rev }; },
    async put(next, etag) {
      s.puts++;
      if (s.fail) throw s.fail;
      if (etag !== s.rev) throw Object.assign(new Error("Changed in another session"), { stale: true });
      s.list = copy(next); s.rev++;
      return copy(s.list);
    } };
  return s;
}
const seenBy = s => ({ list: copy(s.list), etag: s.rev, load: s.load, put: s.put });
const at = (s, id) => { for (const [rack, items] of Object.entries(s.list)) { const item = items.find(i => i.id === id); if (item) return [rack, item.u, item.shelf_position || ""]; } return null; };
const refused = words => error => error.refused === true && words.test(error.message);

test("a save is made on the list the person sees, in one request", async () => {
  const s = server();
  await saveList(editTask(unit, { notes: "left side" }), seenBy(s));
  assert.deepEqual([s.loads, s.puts, s.list["Rack-01"][0].notes], [0, 1, "left side"]);
  assert.deepEqual(s.list["Rack-01"][1], other, "no other unit is touched");
});

test("without the list it is read first", async () => {
  const s = server();
  await saveList(editTask(unit, { notes: "x" }), { load: s.load, put: s.put });
  assert.deepEqual([s.loads, s.puts, s.list["Rack-01"][0].notes], [1, 1, "x"]);
});

test("another session saved another unit meanwhile: both changes stay", async () => {
  const s = server(), seen = seenBy(s);
  s.others(list => { list["Rack-01"][1].name = "Tray 2"; });
  await saveList(editTask(unit, { name: "Switch B" }), seen);
  assert.deepEqual(s.list["Rack-01"].map(i => i.name), ["Switch B", "Tray 2"]);
  assert.deepEqual([s.loads, s.puts], [1, 2]);
});

test("another session saved the same field: nothing is saved and the new text is told", async () => {
  const s = server(), seen = seenBy(s);
  s.others(list => { list["Rack-01"][0].notes = "theirs"; });
  await assert.rejects(saveList(editTask(unit, { notes: "mine" }), seen), refused(/^Nothing was saved: the notes are "theirs" now, saved in another session\. Check it and save again\.$/));
  assert.equal(s.list["Rack-01"][0].notes, "theirs");
  const s1 = server(), seen1 = seenBy(s1);
  s1.others(list => { list["Rack-01"][0].mac = "00:1A:2B:3C:4D:5E"; });
  await assert.rejects(saveList(editTask(unit, { mac: "00:1A:2B:3C:4D:5F" }), seen1), refused(/the MAC address is "00:1A:2B:3C:4D:5E" now/));
  const s2 = server(), seen2 = seenBy(s2);
  s2.others(list => { list["Rack-01"].shift(); });
  await assert.rejects(saveList(editTask(unit, { notes: "mine" }), seen2), refused(/Switch A was deleted in another session, so nothing was saved/));
});

test("a refusal of the server or a broken connection is not tried again", async () => {
  const s = server();
  s.fail = Object.assign(new Error("Another unit has this serial number"), { duplicate: true });
  await assert.rejects(saveList(editTask(unit, { serial_number: "SN" }), seenBy(s)), error => error.duplicate === true && !error.refused);
  assert.deepEqual([s.loads, s.puts], [0, 1]);
});

test("a list that changes again during the second try is refused, never forced", async () => {
  const s = server(), seen = seenBy(s);
  s.rev++;
  const load = async () => { const fresh = await s.load(); s.rev++; return fresh; };
  await assert.rejects(saveList(editTask(unit, { notes: "x" }), { ...seen, load }), error => error.stale === true);
  assert.equal(s.puts, 2);
  assert.equal(s.list["Rack-01"][0].notes, "");
});

test("Undo of an edit puts the old text back, but not over a newer change", async () => {
  const s = server(), changes = { name: "Switch B", notes: "x" };
  await saveList(editTask(unit, changes), seenBy(s));
  await saveList(undoEditTask(unit, changes, editBefore(unit, changes)), { load: s.load, put: s.put });
  assert.deepEqual([s.list["Rack-01"][0].name, s.list["Rack-01"][0].notes], ["Switch A", ""]);
  await saveList(editTask(unit, changes), seenBy(s));
  s.others(list => { list["Rack-01"][0].notes = "newer"; });
  await assert.rejects(saveList(undoEditTask(unit, changes, editBefore(unit, changes)), { load: s.load, put: s.put }), refused(/^Not undone: Switch A was changed again meanwhile\.$/));
  assert.equal(s.list["Rack-01"][0].notes, "newer");
});

test("a move takes the unit and its position, and Undo brings both back", async () => {
  const s = server(), from = { rack: "Rack-01", u: 3, position: "" }, to = { rack: "Shelf A", u: 12, position: "left" };
  await saveList(moveTask(unit, from, to), seenBy(s));
  assert.deepEqual(at(s, "u1"), ["Shelf A", 12, "left"]);
  assert.equal(Object.values(s.list).flat().length, 2, "never a second copy");
  await saveList(undoMoveTask(unit, from, to), { load: s.load, put: s.put });
  assert.deepEqual(at(s, "u1"), ["Rack-01", 3, ""]);
});

test("a unit that somebody else moved or deleted meanwhile is not moved", async () => {
  const from = { rack: "Rack-01", u: 3, position: "" }, to = { rack: "Shelf A", u: 12, position: "" };
  const s = server(), seen = seenBy(s);
  s.others(list => { list["Rack-01"][0].u = 2; });
  await assert.rejects(saveList(moveTask(unit, from, to), seen), refused(/^Switch A is in Rack-01, floor 2 now, moved in another session\. Nothing was moved; choose again\./));
  assert.deepEqual(at(s, "u1"), ["Rack-01", 2, ""]);
  await assert.rejects(saveList(undoMoveTask(unit, from, to), { load: s.load, put: s.put }), refused(/^Not undone: Switch A was moved or deleted again meanwhile\.$/));
  s.others(list => { list["Rack-01"].shift(); });
  await assert.rejects(saveList(moveTask(unit, from, to), { load: s.load, put: s.put }), refused(/was deleted in another session, so nothing was moved/));
});

test("a new unit, and its Undo only while it is exactly what was added", async () => {
  const s = server(), added = { id: "n1", name: "New", type: "other", u: 2, shelf_position: "" };
  await saveList(addTask("Rack-01", added), seenBy(s));
  assert.deepEqual(at(s, "n1"), ["Rack-01", 2, ""]);
  await saveList(undoAddTask("Rack-01", added), { load: s.load, put: s.put });
  assert.equal(at(s, "n1"), null);
  assert.equal(Object.values(s.list).flat().length, 2, "only the new unit goes");
  await assert.rejects(saveList(undoAddTask("Rack-01", added), { load: s.load, put: s.put }), refused(/^New was already removed\.$/));
  await saveList(addTask("Rack-01", added), { load: s.load, put: s.put });
  s.others(list => { list["Rack-01"].find(i => i.id === "n1").notes = "in use"; list["Rack-01"].find(i => i.id === "n1").u = 4; });
  await assert.rejects(saveList(undoAddTask("Rack-01", added), { load: s.load, put: s.put }), refused(/^Not undone: New was changed in Rack-01, floor 4 meanwhile\./));
  assert.ok(at(s, "n1"), "a unit that somebody worked on is kept");
});
