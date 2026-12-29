// The pure helpers of api/serversList.js: the filters in the URL, the "Set outlet counts" candidates, the CSV and the
// Deleted list.
import { TWIN_ENABLED } from "../twinLinks.js";
import test from "node:test";
import assert from "node:assert/strict";
import { KIND_TEXT, TYPE_CHOICES, csvText, entryRole, legacyRemoved, mayRestore, openEntries, outletCountCandidates,
  showParam, typeChoice } from "../api/serversList.js";
import { PROBLEMS } from "../lab/labIndex.js";

test("the Type select and show= in the URL", () => {
  // "3D only" is offered only while the 3D twin is switched on (twinLinks.js TWIN_ENABLED).
  assert.deepEqual(TYPE_CHOICES.map(([l]) => l), ["All", "Servers", "PDUs & KVMs", "PDUs", "KVMs", "Units", "Cooling", "Racks", ...(TWIN_ENABLED ? ["3D only"] : [])]);
  assert.deepEqual(typeChoice(""), { value: "", types: [], label: "All" });
  assert.deepEqual(typeChoice("pdu,kvm"), { value: "pdu,kvm", types: ["pdu", "kvm"], label: "PDUs & KVMs" });
  if (TWIN_ENABLED) assert.deepEqual(typeChoice("other"), { value: "other", types: ["other"], label: "3D only" });
  assert.equal(typeChoice("unit,rack").label, "Custom");
  assert.equal(typeChoice("Server, nonsense").value, "server", "unknown types are dropped");
  assert.equal(showParam("unplaced", PROBLEMS), "no-location", "v1's unplaced");
  assert.equal(showParam("removed", PROBLEMS), "deleted", "v1's removed");
  assert.equal(showParam("all", PROBLEMS), null);
  assert.equal(showParam("maybe-gone", PROBLEMS), "maybe-gone");
  assert.equal(showParam("nonsense", PROBLEMS), null);
  assert.equal(showParam(null, PROBLEMS), null);
});

test("Set outlet counts: PDUs with no count whose status lists outlets", () => {
  const devices = [{ id: "pdu1", kind: "pdu", name: "PDU 01", port_count: 24 }, { id: "pdu8", kind: "pdu", name: "PDU-Rack-08", port_count: 0 },
    { id: "pdu9", kind: "pdu", name: "PDU 09", port_count: 0 }, { id: "pdu10", kind: "pdu", name: "PDU 10" }, { id: "kvm1", kind: "kvm", port_count: 0 }];
  const statuses = { pdu8: { reachable: true, outlets: [{}, {}, {}] }, pdu9: { reachable: false, outlets: [{}] }, pdu10: { requestFailed: true, outlets: [{}] } };
  assert.deepEqual(outletCountCandidates(devices, statuses), [{ id: "pdu8", name: "PDU-Rack-08", count: 3 }]);
  assert.deepEqual(outletCountCandidates(null, null), []);
});

test("CSV: quoted where needed, formulas defused, CRLF lines", () => {
  const text = csvText([["Name", r => r.name], ["Note", r => r.note]], [{ name: "OPT1", note: "a, b" }, { name: "=SUM(A1)", note: "say \"hi\"" }, { name: null, note: "" }]);
  assert.equal(text, "Name,Note\r\nOPT1,\"a, b\"\r\n\"'=SUM(A1)\",\"say \"\"hi\"\"\"\r\n,\r\n");
});

test("the Deleted list: what Restore batch brings back, who may restore", () => {
  const batch = { id: "b1", entries: [{ kind: "twin", id: "ITEM-0044", restorable: true }, { kind: "unit", id: "u1", restored_at: "2026-11-24T10:00:00Z" },
    { kind: "device", id: "pdu8", restorable: false }] };
  assert.deepEqual(openEntries(batch).map(e => e.id), ["ITEM-0044"]);
  assert.deepEqual(["server", "device", "dev", "rack", "cooling", "unit", "twin"].map(entryRole), ["admin", "admin", "admin", "admin", "admin", "operator", "operator"]);
  assert.equal(mayRestore("unit", { operate: true, admin: false }), true);
  assert.equal(mayRestore("device", { operate: true, admin: false }), false);
  assert.equal(mayRestore("device", { operate: true, admin: true }), true);
  assert.equal(mayRestore("twin", { operate: false, admin: false }), false);
  assert.equal(KIND_TEXT.twin, "3D record");
});

test("servers removed before this release show unless an open batch entry covers them", () => {
  const removed = { servers: [{ key: "opt74", name: "OPT74" }, { key: "opt98", name: "OPT98" }, { key: "opt12", name: "OPT12" }] };
  const batches = [{ id: "b1", entries: [{ kind: "server", id: "opt12" }] }, { id: "b2", entries: [{ kind: "server", id: "opt98", restored_at: "2026-11-24T10:00:00Z" }] }];
  assert.deepEqual(legacyRemoved(removed, batches).map(s => s.key), ["opt74", "opt98"]);
  assert.deepEqual(legacyRemoved(null, null), []);
});
