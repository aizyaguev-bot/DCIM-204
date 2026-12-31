import test from "node:test";
import assert from "node:assert/strict";
import { serverVisualState, rackSummary, midSplit } from "../components/racks/rackView.js";
import { setStorageRacks, storageRacksFromDevices, isStorageRack, rackHasFloors, floorsFor, validFloor, placeWord, placesWord } from "../components/racks/floors.js";
import { describePlace } from "../components/racks/chillers.js";

const server = (name, state = "on", pduId = "pdu4") => ({ id: name.toLowerCase(), name, state, pduId, pduName: `PDU ${pduId.slice(3)}`, outlet: 1, watts: 100 });

test("serverVisualState precedence: loading, unreachable, on/off, unknown; maintenance is its own flag", () => {
  assert.equal(serverVisualState(server("OPT41"), undefined).state, "loading");
  assert.equal(serverVisualState(server("OPT41"), undefined).word, "Reading…");
  const failed = serverVisualState(server("OPT41"), { requestFailed: true });
  assert.deepEqual([failed.state, failed.word, failed.title], ["unreachable", "No reading", "No reading from PDU 4"]);
  assert.equal(serverVisualState(server("OPT41"), { reachable: false }).state, "unreachable");
  assert.equal(serverVisualState(server("OPT41", "on"), { reachable: true }).word, "ON");
  assert.equal(serverVisualState(server("OPT41", "off"), { reachable: true }).word, "OFF");
  const unknown = serverVisualState(server("OPT41", "unknown"), { reachable: true });
  assert.deepEqual([unknown.state, unknown.word, unknown.title], ["unknown", "Unknown", "PDU 4 did not report this outlet"]);
  assert.equal(serverVisualState(server("OPT41", "off"), { reachable: true }, { since: 1 }).maintenance, true);
  assert.equal(serverVisualState(server("OPT41", "off"), { reachable: false }, { since: 1 }).maintenance, true);
  assert.equal(serverVisualState(server("OPT41", "off"), { reachable: true }, null).maintenance, false);
});

test("rackSummary: status for every case, counts, partial, cooling", () => {
  const rack = (extra = {}) => ({ rack: "Rack-04", rackType: "compute", wattsComplete: true,
    pduData: [{ id: "pdu4", name: "PDU 4" }], servers: [server("OPT41"), server("OPT42", "off"), server("OPT43", "unknown")], ...extra });
  const ok = { pdu4: { reachable: true } };
  assert.equal(rackSummary(rack({ rackType: "storage" }), { pduStatuses: ok }).status, "storage");
  assert.equal(rackSummary(rack({ pduData: [] }), { pduStatuses: ok }).statusText, "No PDU");
  assert.equal(rackSummary(rack(), { pduStatuses: {} }).statusText, "Loading…");
  assert.equal(rackSummary(rack(), { pduStatuses: { pdu4: { reachable: false } } }).status, "offline");
  assert.equal(rackSummary(rack(), { pduStatuses: { pdu4: { requestFailed: true } } }).statusText, "No reading");
  const s = rackSummary(rack(), { pduStatuses: ok, maintenance: { pdus: { pdu4: {} } }, cooling: { placed: {}, unplaced: [{ id: "x" }] } });
  assert.deepEqual([s.status, s.total, s.on, s.off, s.noReading, s.partial, s.coolingUnplaced], ["online", 3, 1, 1, 1, false, 1]);
  assert.deepEqual(s.maintenancePdus, ["PDU 4"]);
  assert.equal(rackSummary(rack({ wattsComplete: false }), { pduStatuses: ok }).partial, true);
  // loading servers are not counted as off or no reading
  const loading = rackSummary(rack(), { pduStatuses: {} });
  assert.deepEqual([loading.on, loading.off, loading.noReading], [0, 0, 0]);
});

test("floorsFor: 4 floors in a rack, 16 shelves in Main storage", () => {
  assert.deepEqual([floorsFor("Rack-01"), floorsFor(null), floorsFor("Storage-Main")], [4, 4, 16]);
});

test("midSplit: a long value is cut in the middle, its last characters always stay", () => {
  assert.deepEqual(midSplit("PN-S1"), { head: "PN-S1", tail: "" }, "short values are not split");
  assert.deepEqual(midSplit("MCX75310AAS-NEAT-1"), { head: "MCX75310AAS-N", tail: "EAT-1" });
  assert.notEqual(midSplit("MCX75310AAS-NEAT-1").tail, midSplit("MCX75310AAS-NEAT-2").tail, "-1 and -2 stay apart");
  const a = midSplit("Spare ConnectX-7 adapter long name 1", 6), b = midSplit("Spare ConnectX-7 adapter long name 2", 6);
  assert.deepEqual([a.tail, b.tail], ["name 1", "name 2"]);
  assert.equal(a.head + a.tail, "Spare ConnectX-7 adapter long name 1", "head + tail is the whole value");
  const he = midSplit("ספק כוח חלופי 12", 6);
  assert.deepEqual([he.head, he.tail], ["ספק כוח חל", "ופי 12"], "a Hebrew name keeps its number too");
  assert.deepEqual(midSplit("🔌🔌🔌🔌🔌🔌🔌🔌🔌🔌", 5), { head: "🔌🔌🔌🔌🔌", tail: "🔌🔌🔌🔌🔌" }, "characters, not UTF-16 units");
  assert.deepEqual([midSplit("").head, midSplit(null).head, midSplit(12345678901).tail], ["", "", "78901"]);
});

test("storage typing: every rack whose type is Storage has 16 shelves, by type and not by name", () => {
  const typed = (rack, model) => ({ kind: "rack", rack, model });
  const racks = storageRacksFromDevices([typed("Rack-01", "Compute"), typed("Storage shelf", "Storage"), typed("Cold room", "Storage")]);
  assert.deepEqual(racks, ["Storage-Main", "Storage shelf", "Cold room"], "Main storage always; the others by their type");
  try {
    setStorageRacks(racks);
    assert.deepEqual(["Rack-01", "Storage shelf", "Cold room", "Storage-Main", null].map(floorsFor), [4, 16, 16, 16, 4]);
    assert.deepEqual(["Rack-01", "Storage shelf"].map(isStorageRack), [false, true]);
    assert.deepEqual([placeWord("Storage shelf"), placesWord("Storage shelf"), placeWord("Rack-01")], ["shelf", "shelves", "floor"]);
    assert.deepEqual([1, 4, 5, 16, 17].map(u => validFloor(u, "Storage shelf")), [true, true, true, true, false]);
    assert.equal(describePlace({ rack: "Storage shelf", u: 12 }), "Storage shelf · Shelf 12");
    // A rack whose type changed back to compute has floors again; Main storage always has shelves.
    setStorageRacks(storageRacksFromDevices([typed("Storage shelf", "Compute")]));
    assert.deepEqual([floorsFor("Storage shelf"), rackHasFloors("Storage shelf"), floorsFor("Storage-Main")], [4, true, 16]);
  } finally { setStorageRacks([]); }
});
