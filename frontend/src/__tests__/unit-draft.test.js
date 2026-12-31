import test from "node:test";
import assert from "node:assert/strict";
import { changedElsewhere, editBefore, editedWords, isLinked, newUnit, newUnitForm, takenField, takenText, unitEdit, untouchedSince } from "../units/unitDraft.js";

// Made-up units only.
const item = { id: "u1", name: "Switch A", type: "switch", u: 3, part_number: "PN-1", serial_number: "SN-1", barcode: "SN-1", notes: "", shelf_position: "" };
const plain = { id: "u2", name: "Unit", type: "other", u: 1 };

test("only what differs from the saved unit is sent, and a field that was not touched follows it", () => {
  const same = unitEdit(item, { name: "Switch A ", notes: " " });
  assert.deepEqual([same.changes, same.errors, same.dirty], [{}, {}, false]);
  const edit = unitEdit(item, { name: " Switch B ", notes: "left side", shelf_position: "slot 2" });
  assert.deepEqual(edit.changes, { name: "Switch B", notes: "left side", shelf_position: "slot 2" });
  assert.deepEqual([edit.value("name"), edit.value("part_number")], [" Switch B ", "PN-1"]);
  assert.equal(unitEdit({ ...item, part_number: "PN-2" }, { name: "Switch B" }).value("part_number"), "PN-2", "what somebody else saved shows at once");
  assert.deepEqual(unitEdit(item, { part_number: "" }).changes, { part_number: "" }, "a value can be cleared");
});

test("a unit needs a name, and a MAC address must be one", () => {
  const edit = unitEdit(item, { name: "  ", mac: "00:1A:2B" });
  assert.equal(edit.errors.name, "A unit needs a name.");
  assert.match(edit.errors.mac, /six pairs of hex digits/);
  assert.equal("name" in edit.changes, false);
  assert.equal(edit.dirty, true, "something wrong is typed text too: closing asks");
});

test("a linked barcode never changes; a unit without one can be given one", () => {
  assert.equal(isLinked(item), true);
  assert.equal("barcode" in unitEdit(item, { barcode: "OTHER" }).changes, false);
  assert.deepEqual(unitEdit(plain, { barcode: " BC-9 ", type: "other" }).changes, { barcode: "BC-9" });
});

test("a serial number makes a unit without a name of its own a switch, unless something says otherwise", () => {
  const auto = unitEdit(plain, { serial_number: "SN-7" });
  assert.deepEqual([auto.auto, auto.changes.type, auto.changes.serial_number], [true, "switch", "SN-7"]);
  assert.equal(unitEdit(plain, { serial_number: "SN-7", type: "other" }).auto, false, "a type chosen by hand stays");
  assert.equal(unitEdit({ ...plain, name: "Fan tray" }, { serial_number: "SN-7" }).auto, false, "a unit that has a name keeps its type");
  assert.equal(unitEdit({ ...plain, serial_number: "SN-1" }, { serial_number: "SN-7" }).auto, false, "a corrected serial number changes nothing else");
});

test("text that somebody else saved meanwhile is told, and only for a field that would replace it", () => {
  const from = { name: "Switch A", notes: "" };
  const edit = unitEdit({ ...item, name: "Theirs" }, { name: "Mine", notes: "" }, { from });
  assert.deepEqual(edit.moved, { name: "Theirs" });
  assert.deepEqual(unitEdit({ ...item, name: "Mine" }, { name: "Mine" }, { from }).moved, {}, "they saved the same: nothing to tell");
  assert.deepEqual(changedElsewhere(item, { ...item, notes: "x", part_number: "PN-2" }, { notes: "y", name: "z" }), ["notes"]);
});

test("a value that another unit has stays wrong until it is typed again", () => {
  const taken = { field: "serial_number", value: "SN-2", text: "Switch B in Rack-01, floor 2 has this serial number." };
  assert.equal(unitEdit(item, { serial_number: "SN-2" }, { taken }).errors.serial_number, taken.text);
  assert.equal(unitEdit(item, { serial_number: "SN-3" }, { taken }).errors.serial_number, undefined);
});

test("which field a refusal is about, and which unit has the value", () => {
  const duplicate = message => Object.assign(new Error(message), { duplicate: true });
  assert.equal(takenField(duplicate("Another unit has this MAC address")), "mac");
  assert.equal(takenField(duplicate("Another unit has it"), { barcode: "x" }), "barcode");
  assert.equal(takenField(duplicate("Another unit has it"), { barcode: "x", serial_number: "x" }), "serial_number");
  assert.equal(takenField(new Error("No connection")), "");
  const list = { "Rack-01": [item, { id: "u3", name: "Tray", u: 2, mac: "00:1A:2B:3C:4D:5E" }], "Rack-02": null };
  assert.equal(takenText(list, "u9", "serial_number", " sn-1 ", "said"), "Switch A in Rack-01, floor 3 has this serial number.");
  assert.equal(takenText(list, "u9", "mac", "001a.2b3c.4d5e", "said"), "Tray in Rack-01, floor 2 has this MAC address.", "every spelling of a MAC address is the same address");
  assert.equal(takenText(list, "u1", "serial_number", "SN-1", "said"), "said", "never the unit itself");
  assert.equal(takenText(list, "u9", "serial_number", "SN-404", "The server's words"), "The server's words");
});

test("what is not saved yet, in words", () => {
  assert.deepEqual([{}, { serial_number: 1 }, { mac: 1 }, { name: 1, notes: 1 }, { name: 1, notes: 1, type: 1 }].map(editedWords), ["", "the serial number", "the MAC address", "the name and another field", "the name and 2 other fields"]);
});

test("Undo of an edit: what the fields said before, while the unit still says what was saved", () => {
  assert.deepEqual(editBefore(item, { name: "B", model: "M" }), { name: "Switch A", model: "" });
  assert.equal(editBefore(plain, { barcode: "BC-9" }), null, "a linked barcode stays linked");
  assert.equal(untouchedSince({ ...item, name: "B" }, { name: "B" }), true);
  assert.equal(untouchedSince({ ...item, name: "C" }, { name: "B" }), false);
  assert.equal(untouchedSince(null, { name: "B" }), false);
});

test("a new unit: its name is needed, empty fields are not sent, its place is", () => {
  const { unit, errors } = newUnit("n1", { ...newUnitForm(), name: " Switch C ", type: "switch", serial_number: " SN-9 ", notes: " spare " }, { rack: "Rack-01", u: 2, position: "left" });
  assert.deepEqual(errors, {});
  assert.deepEqual(unit, { id: "n1", name: "Switch C", type: "switch", u: 2, shelf_position: "left", notes: "spare", serial_number: "SN-9" });
  assert.equal(newUnit("n1", newUnitForm(), { u: 0 }).errors.name, "Type a name for the unit.");
  assert.match(newUnit("n1", { ...newUnitForm(), name: "x", mac: "zz" }, { u: 0 }).errors.mac, /six pairs/);
});
