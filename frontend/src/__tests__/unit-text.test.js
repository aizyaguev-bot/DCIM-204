import test from "node:test";
import assert from "node:assert/strict";
import { MAIN_STORAGE } from "../api/inventory.js";
import { setStorageRacks } from "../components/racks/floors.js";
import { TYPE_CHOICES, mapTarget, placeWords, seenWords, typeWords, unitEvents, unitWhere, whenWords } from "../units/unitText.js";
import { NOT_SEEN_DAYS } from "../units/unitModel.js";

const NOW = new Date(2026, 11, 28, 12, 0).getTime(), day = 86400000;
test.before(() => setStorageRacks(["Shelf A"]));
test.after(() => setStorageRacks([]));

test("a place in words: a floor, a shelf, a position, the whole rack and main storage", () => {
  assert.equal(placeWords("Rack-04", 3), "Rack-04, floor 3");
  assert.equal(placeWords("Rack-04", 3, "left"), "Rack-04, floor 3, left");
  assert.equal(placeWords("Shelf A", 4), "Shelf A, shelf 4");
  assert.equal(placeWords("Rack-04"), "Rack-04, whole rack");
  assert.equal(placeWords(MAIN_STORAGE), "Main storage");
  assert.match(placeWords("Rack-04", 17), /17/, "a saved place outside the floors is told, not hidden");
  assert.equal(unitWhere({ u: "2", shelf_position: "back" }, "Rack-04"), "Rack-04, floor 2, back", "an old record keeps its floor as a text");
});

test("Show on the map goes to the exact floor or shelf, else to the rack", () => {
  assert.deepEqual(mapTarget("Rack-04", 3), { kind: "floor", id: "Rack-04.3" });
  assert.deepEqual(mapTarget("Shelf A", 12), { kind: "floor", id: "Shelf A.12" });
  assert.deepEqual(mapTarget("Shelf A", 12, 7), { kind: "floor", id: "Shelf A.12", unit: "7" }, "which of the units on that shelf");
  assert.deepEqual(mapTarget("Rack-04", 0, "u7"), { kind: "rack", id: "Rack-04" });
  assert.deepEqual(mapTarget("Rack-04", 0), { kind: "rack", id: "Rack-04" });
  assert.deepEqual(mapTarget("Rack-04", 12), { kind: "rack", id: "Rack-04" }, "a rack has no floor 12");
});

test("the types of a unit: each once, in the words of Scan & Track", () => {
  assert.deepEqual([typeWords("patchpanel"), typeWords("switch"), typeWords("something new")], ["Patch panel", "Switch", "Other"]);
  assert.equal(new Set(TYPE_CHOICES.map(([id]) => id)).size, TYPE_CHOICES.length);
  assert.ok(TYPE_CHOICES.every(([id, label]) => id && label === typeWords(id)));
});

test("when a unit was last scanned; old is said in days", () => {
  assert.deepEqual(seenWords({}, NOW), { text: "Never scanned", old: false });
  assert.deepEqual(seenWords({ last_seen_at: new Date(NOW - 3600000).toISOString() }, NOW), { text: "Last seen 11:00", old: false });
  assert.deepEqual(seenWords({ last_seen_at: new Date(NOW - (NOT_SEEN_DAYS + 11) * day).toISOString() }, NOW), { text: `Not seen for ${NOT_SEEN_DAYS + 11} days`, old: true });
  assert.equal(whenWords(NOW / 1000 - 3600, NOW), "11:00", "seconds, milliseconds and texts are all times");
  assert.equal(whenWords(NOW - 3600000, NOW), "11:00");
  assert.equal(whenWords("", NOW), "");
  assert.equal(whenWords("nothing", NOW), "");
});

test("the history: newest first, places in words, the site's own notes left out", () => {
  const events = unitEvents({ tracking_history: [
    { at: "a", action: "registered", to: { rack: "Rack-01", u: 2, position: "" } },
    { at: "b", action: "moved", from: { rack: "Rack-01", u: 2, position: "" }, to: { rack: "Shelf A", u: 4, position: "left" }, note: "Edited in DCIM or 3D Twin" },
    { at: "c", action: "moved", from: "Rack-01 · floor 2", to: "Rack-02 · floor 1", note: "Moved with its server in DCIM or 3D Twin" },
    { at: "d", action: "details updated", note: "Details from vendor list: part number, model" },
    { at: "e", action: "details updated", note: "typed by hand" },
    { at: "f", action: "barcode linked" }, { at: "g", action: "confirmed", to: { rack: "Rack-01", u: 1 } }, null, "x",
  ] });
  assert.deepEqual(events.map(e => [e.at, e.text, e.detail]), [
    ["g", "Confirmed in Rack-01, floor 1", ""], ["f", "Barcode linked", ""], ["e", "Details changed", "typed by hand"], ["d", "Details filled in from its serial number", "part number, model (vendor list)"],
    ["c", "Moved from Rack-01, floor 2 to Rack-02, floor 1", "Together with its server"], ["b", "Moved from Rack-01, floor 2 to Shelf A, shelf 4, left", ""], ["a", "Registered in Rack-01, floor 2", ""]]);
  assert.deepEqual(unitEvents({}), []);
  assert.deepEqual(unitEvents({ tracking_history: [{ action: "swapped", from: { rack: "Rack-01", u: 1 }, to: { rack: "Rack-02", u: 1 } }] })[0].text, "Swapped from Rack-01, floor 1 to Rack-02, floor 1", "an action that is not known is told as it is");
});
