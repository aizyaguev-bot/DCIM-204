// Scan & Track's equipment list (scan/unitList.js) and the words of its serial numbers part (scan/serials.js).
import test from "node:test";
import assert from "node:assert/strict";
import { LAUNCHER } from "../api/webpeStatus.js";
import { setStorageRacks } from "../components/racks/floors.js";
import { OVERWRITE_LABEL, STATUS_WORDS, keptNotes, reportText, unitPlace, webpeLine } from "../scan/serials.js";
import { UNIT_COLUMNS, UNIT_FILTERS, UNIT_TYPES, findUnits, typeLabel } from "../scan/unitList.js";

setStorageRacks(["Storage shelf"]);
const unit = (id, name, rack, u, extra = {}) => ({ id, name, type: "switch", rack, u, shelf_position: "", barcode: "", serial_number: "", part_number: "", last_seen_at: null, ...extra });
const UNITS = [
  unit("1", "Rosalind", "Rack-02", 3, { barcode: "BC-1", serial_number: "MT2612X00077", part_number: "920-9K42W", last_seen_at: "2026-12-28T06:00:00Z" }),
  unit("2", "Salamandra", "Rack-10", 1, { barcode: "BC-2", part_number: "920-9N64K", last_seen_at: "2026-12-21T06:00:00Z" }),
  unit("3", "Quantum-2", "Rack-02", 0, { serial_number: "MT1", model: "MQM9700-NS2F", mac: "AA:BB:CC:00:00:01" }),
  unit("4", "Spare cable", "Storage shelf", 3, { type: "cable", barcode: "000777" }),
  unit("5", "Old record", "Rack-02", 7, { type: "somebody's own type", shelf_position: "left" }),
];
const ids = options => findUnits(UNITS, options).map(u => u.id).join("");

test("the equipment list stands by place: racks in their order, a whole rack before its floors, storage last", () => {
  assert.equal(ids(), "31524");
  assert.equal(ids({ sort: null }), "31524");
  assert.equal(ids({ sort: { key: "nonsense", dir: -1 } }), "31524", "a column that does not exist changes nothing");
  assert.equal(ids({ sort: { key: "place", dir: -1 } }), "42513");
  assert.deepEqual(findUnits([unit("6", "Kept", "Storage-Main", 0), ...UNITS]).map(u => u.id).slice(-2), ["4", "6"], "Main storage does not stand before the racks");
});

test("a column orders both ways, numbers as numbers and dates as dates, and what is empty stays last", () => {
  assert.equal(ids({ sort: { key: "name", dir: 1 } }), "53124");
  assert.equal(ids({ sort: { key: "name", dir: -1 } }), "42135");
  assert.equal(ids({ sort: { key: "part", dir: 1 } }).slice(0, 2), "12");
  assert.equal(ids({ sort: { key: "part", dir: -1 } }).slice(0, 2), "21", "units without a part number do not come first");
  assert.equal(ids({ sort: { key: "seen", dir: 1 } }).slice(0, 2), "21");
  assert.equal(ids({ sort: { key: "seen", dir: -1 } }).slice(0, 2), "12", "never confirmed goes last both ways");
  assert.equal(ids({ sort: { key: "serial", dir: 1 } }), "42315", "the serial number, else the barcode; none goes last");
  assert.deepEqual(UNIT_COLUMNS.map(c => c.label), ["Unit", "Type", "Place", "Serial or barcode", "Part number", "Confirmed"]);
  assert.deepEqual(UNITS.map(u => u.id), ["1", "2", "3", "4", "5"], "the inventory's own list is not touched");
});

test("the search needs every word, in any of the unit's fields", () => {
  assert.equal(ids({ q: "rosalind" }), "1");
  assert.equal(ids({ q: "mt2612x00077" }), "1");
  assert.equal(ids({ q: "aa:bb:cc" }), "3");
  assert.equal(ids({ q: "mqm9700" }), "3");
  assert.equal(ids({ q: "rack-02 floor 3" }), "1");
  assert.equal(ids({ q: "rack-02, u 7, left" }), "5");
  assert.equal(ids({ q: "  cable   SHELF  " }), "4");
  assert.equal(ids({ q: "rosalind cable" }), "");
  assert.equal(ids({ q: "   " }), "31524");
});

test("the filters: units without a barcode, units that nobody confirmed; the count is in words", () => {
  assert.equal(ids({ show: "nobarcode" }), "35");
  assert.equal(ids({ show: "unconfirmed" }), "354");
  assert.equal(ids({ show: "nobarcode", q: "quantum" }), "3");
  assert.equal(ids({ show: "made up" }), "31524", "an unknown filter hides nothing");
  assert.equal(findUnits([unit("6", "Space", "Rack-01", 1, { barcode: "   " })], { show: "nobarcode" }).length, 1, "spaces are no barcode");
  assert.deepEqual(UNIT_FILTERS.map(f => [1, 2].map(n => `${n} ${f.word(n)}`)), [["1 unit", "2 units"], ["1 without a barcode", "2 without a barcode"], ["1 never confirmed", "2 never confirmed"]]);
});

test("a unit's type in words; what nobody knows is Other", () => {
  assert.deepEqual([typeLabel("other"), typeLabel(""), typeLabel(null)], ["Other", "Other", "Other"]);
  assert.equal(typeLabel("switch"), "Switch");
  assert.deepEqual(UNIT_TYPES.map(([type]) => type), ["switch", "computer", "patchpanel", "cable", "pdu", "kvm", "ups", "other"]);
  assert.ok(UNIT_TYPES.every(([, label]) => label && label === label.trim()));
});

test("the automatic lookup in one sentence: running, with a problem, signed out, stopped", () => {
  const now = new Date(2026, 11, 28, 10, 6).getTime(), at = (h, m, day = 28) => new Date(2026, 11, day, h, m).toISOString();
  const status = { active: true, last_check: at(10, 5), seen_at: at(10, 5), looked_up_today: 3, pending: 0, last_error: null };
  assert.deepEqual(webpeLine(status, { now }), { state: "active", text: "The automatic webpe lookup runs: last check 10:05, 3 looked up today." });
  assert.equal(webpeLine({ ...status, pending: 2, looked_up_today: 0 }, { now }).text, "The automatic webpe lookup runs: last check 10:05, 0 looked up today, 2 waiting.");
  assert.deepEqual(webpeLine({ ...status, last_error: "webpe answered 500" }, { now }), { state: "problem", text: "The automatic webpe lookup runs: last check 10:05, 3 looked up today. Problem: webpe answered 500" });
  assert.deepEqual(webpeLine({ ...status, last_error: "webpe sign-in needed: sign in" }, { now }), { state: "signin", text: "The automatic webpe lookup needs a sign-in on the lab laptop." });
  assert.deepEqual(webpeLine({ active: false, seen_at: at(9, 12, 21) }, { now }), { state: "stopped", text: `The automatic webpe lookup does not run, last seen 21 Dec 09:12. Start ${LAUNCHER} on the lab laptop.` });
  assert.equal(webpeLine({ active: false, seen_at: null }, { now }).text, `The automatic webpe lookup does not run. Start ${LAUNCHER} on the lab laptop.`);
  assert.equal(webpeLine(null), null, "a status that could not be read is not shown as stopped");
});

test("the import's report: what will change or has changed, and why a value stayed", () => {
  const counts = { updated: 3, unchanged: 1, not_found: 2, ambiguous: 0 };
  assert.equal(reportText(counts, false), "3 will change, 1 unchanged, 2 not found");
  assert.equal(reportText({ ...counts, not_found: 0, ambiguous: 1 }, true), "3 updated, 1 unchanged, 1 ambiguous");
  assert.deepEqual(STATUS_WORDS.updated, ["Will change", "Updated"]);
  assert.deepEqual(keptNotes({}), []);
  assert.deepEqual(keptNotes({ name_kept: true, type_kept: "type kept: it is a cable" }), [`Name kept: the unit already has its own name. Turn on "${OVERWRITE_LABEL}" to replace it.`, "Type kept: it is a cable."]);
  assert.deepEqual([unitPlace({ rack: "Rack-02", u: 3, position: "left" }), unitPlace({ rack: "Rack-02", u: null }), unitPlace({ rack: "" }), unitPlace(null)], ["Rack-02, floor 3, left", "Rack-02", "", ""]);
});
