// Whole scan sessions of the "Scan barcode" dialog (units/scanList.js) against a small inventory: a code is matched to
// the barcode, serial number or id of a unit, and nothing is saved before Save.
import test from "node:test";
import assert from "node:assert/strict";
import { createScanList, detailNames, judge, rowWords, savedWords, scanErrorText } from "../units/scanList.js";
import { parseUnitBarcode } from "../api/scanParse.js";
import { setStorageRacks } from "../components/racks/floors.js";

test.before(() => setStorageRacks(["Shelf A"]));
test.after(() => setStorageRacks([]));
const RACKS = ["Rack-01", "Rack-04", "Shelf A", "Storage-Main"], HERE = { rack: "Rack-04", u: 3, position: "" };
const unit = (id, rack, u, extra = {}) => ({ id, name: `Unit ${id}`, type: "switch", rack, u, shelf_position: "", barcode: `BC-${id}`, serial_number: `BC-${id}`, ...extra });
const copy = value => JSON.parse(JSON.stringify(value));
const http = (status, message) => Object.assign(new Error(message), { status });

function lab(items = [unit("a", "Rack-01", 1), unit("b", "Rack-04", 3), unit("c", "Shelf A", 12)]) {
  const s = { items: copy(items), looks: [], saves: [], undone: [], fail: {}, hold: null };
  s.api = {
    async loadInventory(code) {
      s.looks.push(code);
      if (s.hold) await s.hold;
      if (s.fail.look) throw s.fail.look;
      const key = String(code).toLowerCase();
      return { data: { racks: RACKS, matches: copy(s.items.filter(i => [i.id, i.barcode, i.serial_number].some(v => v && String(v).toLowerCase() === key))) } };
    },
    async placeScannedUnit(parsed, place) {
      s.saves.push([parsed.code, place]);
      if (s.hold) await s.hold;
      if (s.fail[parsed.code]) throw s.fail[parsed.code];
      const found = s.items.find(i => [i.barcode, i.serial_number].includes(parsed.code)), before = found && { rack: found.rack, u: found.u, position: found.shelf_position };
      if (!found) { const item = unit(`n${s.items.length}`, place.rack, place.u, { name: parsed.name, type: parsed.type, barcode: parsed.code }); s.items.push(item); return { action: "created", item: copy(item), before: null, after: place, filled: {} }; }
      Object.assign(found, { rack: place.rack, u: place.u, shelf_position: place.position });
      return { action: before.rack === place.rack && before.u === place.u ? "confirmed" : "moved", item: copy(found), before, after: place, filled: {} };
    },
    async undoScannedUnit(result) {
      if (s.fail.undo) throw s.fail.undo;
      s.undone.push(result.item.id);
      if (result.action === "created") { s.items = s.items.filter(i => i.id !== result.item.id); return { list: "the server's" }; }
      Object.assign(s.items.find(i => i.id === result.item.id), { rack: result.before.rack, u: result.before.u });
      return null;
    },
  };
  return s;
}
const settle = async list => { for (let i = 0; i < 300 && (list.get().busy || list.get().waiting || i < 4); i++) await new Promise(r => setTimeout(r, 0)); };
function dialog(server, options = {}) {
  const list = createScanList({ place: HERE, floors: [1, 2, 3, 4], api: server.api, ...options });
  return { list, rows: () => list.get().rows.map(r => rowWords(r)), scan: async (...codes) => { for (const code of codes) list.scan(code); await settle(list); return list.get(); } };
}

test("what was found is said before anything is saved", async () => {
  const s = lab(), d = dialog(s);
  await d.scan("BC-a", "BC-b", "MT2401X00001");
  assert.deepEqual(d.rows().map(r => r.text), ["New, goes to Rack-04, floor 3", "Is in Rack-04, floor 3 already", "Moves to Rack-04, floor 3 from Rack-01, floor 1"]);
  assert.deepEqual(s.saves, []);
  assert.deepEqual(d.list.open().map(r => r.status), ["new", "move"], "a unit that is here already is not work to save");
});

test("Save does the rows in the order they were scanned; every row says what was done, and Undo takes it back", async () => {
  const s = lab(), d = dialog(s);
  await d.scan("BC-a", "MT2401X00001");
  const { done, failed } = await d.list.save();
  assert.deepEqual([failed, s.saves.map(([code]) => code)], [0, ["BC-a", "MT2401X00001"]]);
  assert.equal(savedWords(done.map(r => r.result)), "Added 1 unit and moved 1 to Rack-04, floor 3.");
  assert.deepEqual(d.rows().map(r => [r.text, r.tone]), [["Added to Rack-04, floor 3", "ok"], ["Moved to Rack-04, floor 3 from Rack-01, floor 1", "ok"]]);
  assert.deepEqual(d.list.open(), [], "nothing is saved twice");
  const back = await d.list.undo(done.map(r => r.n));
  assert.deepEqual([back.undone, back.error, back.saved], [2, "", null], "the last list the server answered, for the page to keep");
  assert.deepEqual(s.undone, ["n3", "a"], "the last one first");
  assert.deepEqual(d.rows().map(r => r.text), ["Taken out again", "Is in Rack-01, floor 1 again"]);
  assert.equal(d.list.get().rows.some(r => d.list.canUndo(r)), false);
});

test("the same code twice is one row, and it comes to the top", async () => {
  const s = lab(), d = dialog(s);
  await d.scan("BC-a", "MT2401X00001", "bc-A");
  assert.deepEqual(d.list.get().rows.map(r => r.code), ["BC-a", "MT2401X00001"]);
  assert.equal(d.list.get().note.text, "Unit a, BC-a, is in the list already.");
  s.items[0].serial_number = "SN-a";
  await d.scan("SN-a");
  assert.equal(d.list.get().rows.length, 2, "the same unit by its other code is not a second row");
  assert.equal(d.list.get().rows[0].code, "SN-a");
});

test("a pile of switches: the answer to a second scan says which one it was", async () => {
  const d = dialog(lab([]));
  await d.scan("MT2401X00001", "MT2401X00002", "MT2401X00003", "mt2401x00002");
  assert.deepEqual(new Set(d.rows().map(r => r.name)), new Set(["Switch"]));
  assert.equal(d.list.get().note.text, "Switch, MT2401X00002, is in the list already.");
  assert.equal(d.list.get().rows[0].code, "MT2401X00002", "and its row is the first now");
  const named = dialog(lab([unit("a", "Rack-01", 1, { name: "Switch BC-a" })]));
  await named.scan("BC-a", "BC-a");
  assert.equal(named.list.get().note.text, "Switch BC-a is in the list already.", "a name that holds the code says it once");
});

test("codes that come while one is read or saved wait in order", async () => {
  const s = lab(), d = dialog(s);
  let go;
  s.hold = new Promise(r => { go = r; });
  d.list.scan("BC-a"); d.list.scan("BC-b"); d.list.scan("BC-c");
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual([d.list.get().busy, d.list.get().waiting], ["reading", 2]);
  assert.equal(await d.list.save(), null, "no save while a code is read");
  go(); s.hold = null;
  await settle(d.list);
  assert.deepEqual(d.list.get().rows.map(r => r.code), ["BC-c", "BC-b", "BC-a"]);
  s.hold = new Promise(r => { go = r; });
  const saving = d.list.save();
  d.list.scan("MT2401X00009");
  await new Promise(r => setTimeout(r, 0));
  assert.equal(d.list.get().busy, "saving");
  assert.equal(d.list.get().rows.some(r => r.code === "MT2401X00009"), false);
  go(); s.hold = null;
  await saving; await settle(d.list);
  assert.equal(d.list.get().rows[0].code, "MT2401X00009", "it is read as soon as the save is done");
  assert.equal(s.saves.some(([code]) => code === "MT2401X00009"), false, "and waits for the next Save");
});

test("a floor label chooses the floor, the label of another place is refused", async () => {
  const s = lab(), d = dialog(s);
  await d.scan("LOC:Rack-04:2:", "MT2401X00001");
  assert.deepEqual(d.list.get().place, { rack: "Rack-04", u: 2, position: "" });
  assert.equal(d.rows()[0].text, "New, goes to Rack-04, floor 2");
  await d.scan("LOC:Rack-01:2:");
  assert.deepEqual([d.list.get().note.tone, d.list.get().place.rack], ["bad", "Rack-04"]);
  assert.match(d.list.get().note.text, /^This is the label of Rack-01, floor 2\. Scan the units themselves; they go to Rack-04, floor 2\.$/);
  const fixed = dialog(s, { floors: null });
  await fixed.scan("LOC:Rack-04:2:");
  assert.equal(fixed.list.get().place.u, 3, "a dialog opened for one floor keeps it");
});

test("a code scanned again for another floor goes to the new floor only", async () => {
  const s = lab(), d = dialog(s);
  await d.scan("BC-a");
  d.list.setPlace({ rack: "Rack-04", u: 1, position: "" });
  await d.scan("BC-a");
  assert.deepEqual(d.rows().map(r => r.text), ["Moves to Rack-04, floor 1 from Rack-01, floor 1"]);
});

test("codes that cannot be saved say why and are never sent", async () => {
  const twins = [unit("a", "Rack-01", 1, { barcode: "SAME", serial_number: "" }), unit("b", "Rack-01", 2, { barcode: "", serial_number: "SAME" }), unit("c", "Rack-01", 3, { serial_number: "SN-1" })];
  const s = lab(twins), d = dialog(s);
  await d.scan("SAME");
  assert.equal(d.list.get().rows[0].status, "several");
  assert.match(d.rows()[0].text, /^This code fits 2 units\./);
  assert.deepEqual(d.list.get().rows[0].matches.map(m => [m.serial, m.place]), [["", "Rack-01, floor 1"], ["SAME", "Rack-01, floor 2"]]);
  assert.equal(judge(parseUnitBarcode("SN: SN-2; PN: X"), [twins[2]], HERE, RACKS).status, "conflict", "a label that contradicts the unit it found");
  assert.equal(judge(parseUnitBarcode("X1"), [], { rack: "Gone", u: 1 }, RACKS).status, "bad");
  await d.list.save();
  assert.deepEqual(s.saves, []);
  assert.equal(d.list.scan("   "), false, "an empty scan is no scan");
});

test("a code that cannot be read keeps its row, once, and the next scan does not hide it", async () => {
  const s = lab(), d = dialog(s);
  await d.scan("MQM8790-HS2F", "BC-a", "mqm8790-hs2f");
  assert.deepEqual(d.list.get().rows.map(r => [r.code, r.status]), [["mqm8790-hs2f", "bad"], ["BC-a", "move"]]);
  assert.match(d.rows()[0].text, /^This barcode only names the product, not this unit\./);
  assert.deepEqual([s.looks, d.list.open().length], [["BC-a"], 1], "it is not looked up and not saved");
});

test("a failed look-up says why; what was typed can be scanned again", async () => {
  const s = lab(), d = dialog(s);
  s.fail.look = new TypeError("Failed to fetch");
  await d.scan("BC-a");
  assert.deepEqual([d.rows()[0].text, d.rows()[0].tone, d.list.open().length], ["The server did not answer. Check the connection, then try again.", "bad", 0]);
  s.fail.look = null;
  await d.scan("BC-a");
  assert.deepEqual(d.rows().map(r => r.text), ["Moves to Rack-04, floor 3 from Rack-01, floor 1"], "in place of the refusal, not above it");
});

test("one refused unit does not stop the others; a lost session does", async () => {
  const s = lab(), d = dialog(s);
  await d.scan("BC-a", "MT2401X00001", "MT2401X00002");
  s.fail["BC-a"] = http(409, "Equipment changed in another session.");
  assert.equal((await d.list.save()).failed, 1);
  assert.deepEqual(d.rows().map(r => r.tone), ["ok", "ok", "bad"]);
  assert.deepEqual(d.list.open().map(r => r.code), ["BC-a"], "the refused one can be saved again");
  const t = lab(), e = dialog(t);
  await e.scan("BC-a", "MT2401X00001");
  t.fail["BC-a"] = http(401, "Sign in");
  await e.list.save();
  assert.equal(t.saves.length, 1, "the next one would be refused too");
  assert.match(e.rows()[1].text, /^Your session ended\./);
});

test("an Undo that the server refuses says so and leaves the row", async () => {
  const s = lab(), d = dialog(s);
  await d.scan("BC-a");
  const { done } = await d.list.save();
  s.fail.undo = new Error("Someone else changed the unit after the scan.");
  const back = await d.list.undo([done[0].n]);
  assert.deepEqual([back.undone, back.error], [0, "Not undone: Someone else changed the unit after the scan."]);
  assert.equal(d.list.get().rows[0].status, "saved");
});

test("the type of a new unit; a name that is only the word for the type follows it", async () => {
  const s = lab(), d = dialog(s);
  await d.scan("MT2401X00001");
  const [row] = d.list.get().rows, before = row.parsed;
  d.list.setType(row.n, "pdu");
  assert.deepEqual([before.name, d.list.get().rows[0].parsed.name, d.list.get().rows[0].parsed.type], ["Switch", "PDU", "pdu"]);
  await d.scan("BC-a");
  d.list.setType(d.list.get().rows[0].n, "pdu");
  assert.equal(d.list.get().rows[0].item.type, "switch", "a known unit keeps its type");
  d.list.drop(row.n);
  assert.deepEqual(d.list.get().rows.map(r => r.code), ["BC-a"]);
});

test("words: details, errors and what was saved", () => {
  assert.equal(detailNames(["mac", "serial_number", "model"]), "serial number, model and MAC address");
  assert.equal(scanErrorText(http(403, "x")), "Your account cannot add units. An Operator or Admin can.");
  assert.equal(scanErrorText(new Error("Said by the server")), "Said by the server");
  const at = (rack, u) => ({ rack, u, position: "" }), created = (name, to) => ({ action: "created", item: { name }, after: to }), moved = (name, to) => ({ action: "moved", item: { name }, after: to });
  assert.equal(savedWords([created("Switch", at("Rack-04", 3))]), "Added Switch to Rack-04, floor 3.");
  assert.equal(savedWords([moved("Tray", at("Shelf A", 12))]), "Moved Tray to Shelf A, shelf 12.");
  assert.equal(savedWords([created("A", at("Rack-04", 3)), created("B", at("Rack-04", 2))]), "Added 2 units.", "two places: none is named");
  assert.equal(savedWords([{ action: "confirmed", item: { name: "Tray" }, after: at("Rack-04", 1) }]), "Saved what the label of Tray says.");
});

test("a unit that is here already gets the details it does not have yet", async () => {
  const s = lab([unit("a", "Rack-04", 3, { barcode: "SN-1", serial_number: "SN-1", mac: "" })]), d = dialog(s);
  await d.scan("SN: SN-1\nMAC: 00:1A:2B:3C:4D:5E\nMODEL: SN2700");
  assert.equal(d.rows()[0].text, "Is in Rack-04, floor 3 already and gets its model and MAC address");
  assert.equal(d.list.open().length, 1);
  const bare = dialog(lab([unit("a", "Rack-01", 1, { serial_number: "" })]));
  await bare.scan("BC-a");
  assert.equal(bare.rows()[0].text, "Moves to Rack-04, floor 3 from Rack-01, floor 1 and gets its serial number", "a plain code is the serial number of a unit that has none");
});
