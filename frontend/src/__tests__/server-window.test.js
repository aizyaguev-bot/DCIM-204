import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { NON_SERVER_LABEL, isServerLabel, windowKey } from "../server/serverKey.js";
import { ownerOf, ownerReadKeys, ownerWriteKeys, switchOf, withSwitch } from "../server/ownerKey.js";
import { buildRecord, dcimIdsOf, drawnOf, placeText, renamedTo, serverList } from "../server/serverRecord.js";
import { ADD_SERVER_KIND, isDocked, legacyViewTarget, parseWindow, sameWindow, windowHref, windowId, windowSearch, windowTarget } from "../window/windowUrl.js";
import { buildLabIndex, PROBLEMS, TYPES } from "../lab/labIndex.js";
import { storageRacksFromDevices } from "../components/racks/floors.js";
import { conflictOf, placeConflicts, placePowerBlock } from "../api/shelves.js";

// The server window's foundation (v1 WP-0 / v2 WP-0): keys, owners and switch across feeds, the record, the URL and
// the roles every action needs.
const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("windowKey: placeholders and default port names open nothing; every feed of a server is one window", () => {
  for (const label of ["KVM Power", "kvm_power", "kvm-power", "Empty", " Empty ", "spare", "FREE", "PDU", "-", "--", "---", "N/A", "OptXXX", "OPTXX", "optnxxx", "OPT-XXX", "optn_x", "Outlet 3", "Port 3", "port 12", "Kvm-Power", "KVM  power", "  EMPTY  ", "Pdu", "", "  ", null, undefined]) {
    assert.equal(windowKey(label), null, `${JSON.stringify(label)} is not a server`);
    assert.equal(isServerLabel(label), false);
  }
  // A placeholder word counts only when it is the whole name.
  for (const label of ["OPT64", " Opt106 ", "empty box", "KVM-01 host", "PDU2-node", "OPTX1", "Opt", "OPTN", "pdu2", "empty1", "free-opt", "n/a box", "-opt-", "kvm power 2", "spares"]) assert.equal(isServerLabel(label), true, label);
  assert.equal(windowKey("OPTN45 (PSU2)"), "optn45");
  assert.equal(windowKey("OPTN45 (PSU1)"), "optn45");
  assert.equal(windowKey("  OPT11 "), "opt11");
  assert.equal(windowKey("Spare 2"), "spare 2", "a name that only starts with a placeholder word is a server name");
  assert.equal(windowKey("Lab printer"), "lab printer");
});

test("NON_SERVER_LABEL is byte for byte the regex of the backend and the 3D twin", () => {
  const text = NON_SERVER_LABEL.source;
  const py = read("../../../backend/app/ping_monitor.py").match(/_NON_SERVER_LABEL = re\.compile\(r"([^"]+)", re\.I\)/)?.[1];
  assert.equal(py, text);
  const twin = read("../../../lab-twin/app.js").match(/const NON_SERVER_LABEL = \/(.+)\/i;/)?.[1];
  assert.equal(twin, text);
  assert.equal(NON_SERVER_LABEL.flags, "i");
});

test("ownerKey: read every key, show one owner, say when feeds disagree, write every key", () => {
  const record = { key: "opt53", dcim_ids: ["opt53 (psu1)", "opt53 (psu2)", "opt53 (psu1)"] };
  assert.deepEqual(ownerReadKeys(record), ["opt53", "opt53 (psu1)", "opt53 (psu2)"]);
  assert.deepEqual(ownerWriteKeys(record), ["opt53", "opt53 (psu1)", "opt53 (psu2)"]);
  assert.deepEqual(ownerOf(record, { "opt53 (psu1)": "Alice", "opt53 (psu2)": "Bob" }),
    { value: "Alice", perKey: { "opt53 (psu1)": "Alice", "opt53 (psu2)": "Bob" }, disagree: true });
  assert.deepEqual(ownerOf(record, { opt53: "Carol", "opt53 (psu2)": "Carol" }), { value: "Carol", perKey: { opt53: "Carol", "opt53 (psu2)": "Carol" }, disagree: false });
  assert.deepEqual(ownerOf(record, { opt53: " ", other: "X" }), { value: "", perKey: {}, disagree: false });
  assert.deepEqual(ownerOf({ key: "opt11", dcim_ids: ["opt11"] }, null), { value: "", perKey: {}, disagree: false });
});

test("switch: read from the DCIM ids, written under every one of them", () => {
  const record = { key: "opt53", dcim_ids: ["opt53 (psu1)", "opt53 (psu2)"] };
  const doc = { "opt53 (psu1)": { switch: "SW-1", port: "7" }, "opt53 (psu2)": { switch: "SW-2", port: "7" }, keep: { switch: "X" } };
  assert.deepEqual(switchOf(record, doc).disagree, true);
  assert.deepEqual(switchOf(record, doc).value, { switch: "SW-1", port: "7" });
  const next = withSwitch(doc, record, { switch: "SW-9", port: 3 });
  assert.deepEqual([next["opt53 (psu1)"], next["opt53 (psu2)"], next.keep], [{ switch: "SW-9", port: "3" }, { switch: "SW-9", port: "3" }, { switch: "X" }]);
  assert.equal(doc["opt53 (psu1)"].switch, "SW-1", "the input is not changed");
  const cleared = withSwitch(doc, record, { switch: "", port: "" });
  assert.equal("opt53 (psu1)" in cleared, false);
  assert.deepEqual(switchOf({ key: "opt9", dcim_ids: [] }, { opt9: { switch: "S" } }).value, { switch: "S", port: "" }, "no DCIM id: the identity key");
});

// A /locations body like the fixture's (DCIM_FIXTURE_ONE_PLACE=1), with WP-B's fields on some rows and not on others.
const data = {
  locations: { servers: [
    { key: "opt11", name: "OPT11", rack: "Rack-01", slot: null, kept_position: { rack: null, slot: null },
      pdu: [{ device_id: "pdu1", device_name: "PDU 01", port: "1", label: "OPT11" }], kvm: [{ device_id: "kvm1", device_name: "KVM 01", port: "1", label: "OPT11" }],
      dcim_ids: ["opt11"], drawn: { rack: "Rack-01", u: 1, auto: true }, removed: false },
    { key: "opt12", name: "OPT12", rack: "Rack-01", slot: null, kept_position: null,
      pdu: [{ device_id: "pdu1", device_name: "PDU 01", port: "2", label: "OPT12" }], kvm: [], drawn: { rack: "Rack-01", u: 1, auto: false } },
    { key: "opt53", name: "OPT53 (PSU1)", rack: "Rack-05", slot: 3, kept_position: { rack: "Rack-05", slot: 3 },
      pdu: [{ device_id: "pdu5", device_name: "PDU 05", port: "3", label: "OPT53 (PSU1)" }, { device_id: "pdu5", device_name: "PDU 05", port: "4", label: "OPT53 (PSU2)" }], kvm: [] },
    { key: "opt90", name: "OPT90", rack: "Rack-02", slot: null, kept_position: { rack: null, slot: null }, pdu: [],
      kvm: [{ device_id: "kvm2", device_name: "KVM 02", port: "2", label: "OPT90" }], drawn: null },
    { key: "opt96", name: "opt96", rack: null, slot: null, kept_position: { rack: null, slot: null }, pdu: [], kvm: [], drawn: null },
    { key: "optn85", name: "optn85", rack: null, slot: null, kept_position: { rack: null, slot: null }, pdu: [], kvm: [], drawn: null },
  ], empty_ports: { pdu: [], kvm: [] }, racks: [] },
  devices: [{ id: "pdu1", kind: "pdu", name: "PDU 01", ip: "192.0.2.1", rack: "Rack-01", labels: { 1: "OPT11", 2: "OPT12" } },
    { id: "pdu5", kind: "pdu", name: "PDU 05", ip: "192.0.2.5", rack: "Rack-05", labels: { 3: "OPT53 (PSU1)", 4: "OPT53 (PSU2)" } }],
  pduStatuses: { pdu1: { reachable: true, outlets: [{ number: 1, label: "OPT11", state: "on", watts: 100 }, { number: 2, label: "OPT12", state: "off", watts: 0 }] },
    pdu5: { reachable: true, outlets: [{ number: 3, label: "OPT53 (PSU1)", state: "on", watts: 90 }, { number: 4, label: "OPT53 (PSU2)", state: "on", watts: 95 }] } },
  kvmStatuses: { kvm1: { ports: [{ number: 1, label: "OPT11", in_use: true }] } },
  maintenance: { pdus: {} },
  rackItems: { "Rack-01": [{ id: "ci-1", name: "Switch 01", type: "switch", u: 1 }, { id: "ci-9", name: "Rack level", u: 0 }],
    "Rack-05": [{ id: "u-5", name: "", model: "Tray X", u: 3 }] },
  owners: { opt11: "Fixture owner", "opt53 (psu1)": "Alice", "opt53 (psu2)": "Bob" },
  switches: { opt11: { switch: "SW-01", port: "1" } },
  monitoring: { targets: [{ id: "t11", server_key: "opt11", status: "up", host: "opt11", enabled: true, last_up_at: new Date().toISOString() },
    { id: "tn85", server_key: "optn85", status: "down", host: "optn85", enabled: true, last_up_at: null }] },
  removed: { servers: [{ key: "opt98", name: "OPT98", removed_at: 1700000000, active: true, position: { rack: "Rack-06", slot: 4 },
    ports: [{ device_id: "pdu6", device_name: "PDU 06", kind: "pdu", port: "4", label: "OPT98" }] }], hidden: ["opt98"] },
};

test("buildRecord: a drawn server with its ports, owner, switch, monitor, floor units and the server sharing the floor", () => {
  const r = buildRecord("opt11", data);
  assert.equal(r.name, "OPT11");
  assert.deepEqual(r.dcim_ids, ["opt11"]);
  assert.deepEqual(r.drawn, { rack: "Rack-01", u: 1, auto: true });
  assert.deepEqual(r.pdu, [{ device_id: "pdu1", device_name: "PDU 01", port: "1", label: "OPT11", state: "on", watts: 100, pduIp: "192.0.2.1", place: null }]);
  assert.deepEqual(r.kvm, [{ device_id: "kvm1", device_name: "KVM 01", port: "1", label: "OPT11", inUse: true, place: null }]);
  assert.equal(r.owner.value, "Fixture owner");
  assert.deepEqual(r.switch.value, { switch: "SW-01", port: "1" });
  assert.equal(r.monitor.id, "t11");
  assert.deepEqual(r.units.map(u => u.id), ["ci-1"], "the rack level (u 0) is no floor");
  assert.deepEqual(r.floorShared, ["OPT12"]);
  assert.equal(r.project, "Switch 01");
  assert.equal(r.powerGroup.state, "on");
  assert.deepEqual([r.removed, r.missing, r.loading], [null, false, false]);
  assert.equal(placeText(r), "Rack-01 · floor 1");
});

test("buildRecord: a two-PSU server without WP-B's fields (an older backend): ids and place are derived", () => {
  const r = buildRecord("opt53", data);
  assert.deepEqual(r.dcim_ids, ["opt53 (psu1)", "opt53 (psu2)"]);
  assert.deepEqual(r.drawn, { rack: "Rack-05", u: 3, auto: false });
  assert.equal(r.pdu.length, 2);
  assert.deepEqual(r.owner, { value: "Alice", perKey: { "opt53 (psu1)": "Alice", "opt53 (psu2)": "Bob" }, disagree: true });
  assert.equal(r.powerGroup.feeds.length, 2, "one power group with both feeds");
  assert.equal(r.project, "Tray X", "a unit with no name: its model");
  const old = { "Rack-05": [{ id: "text", name: "Old tray", u: "3" }, { id: "level", name: "Rack PDU", u: 0 }, { id: "high", name: "High", u: 99 }] };
  assert.deepEqual(buildRecord("opt53", { ...data, rackItems: old }).units.map(u => u.id), ["text"], "an old record can have its floor as text");
  assert.deepEqual(dcimIdsOf({ name: "OPT7", pdu: [], kvm: [] }), ["opt7"]);
  assert.equal(drawnOf({ rack: "Rack-01", slot: null, pdu: [], kvm: [{}] }), null, "no PDU outlet: not drawn");
});

test("a number above the floors is a place only when somebody saved it; one that is counted on is no floor", () => {
  const drawn = (u, auto, rack = "Rack-06") => placeText({ rack, drawn: { rack, u, auto } });
  assert.deepEqual([drawn(5, true), drawn(5, false), drawn(null, true), drawn(3, true), drawn(0, false)],
    ["Rack-06 · no floor", "Rack-06 · U 5, above the floors", "Rack-06 · no floor", "Rack-06 · floor 3", "Rack-06 · rack level"]);
});

test("a renamed server: its ping monitor, which it keeps, says its new name", () => {
  const targets = [{ id: "m1", server_key: "optn147", name: "Optn147" }, { id: "m2", server_key: "opt60", name: "Opt60" }, { id: "m3", server_key: null, name: "Printer" }];
  assert.deepEqual(renamedTo("m1", "optn146", targets), { key: "optn147", name: "Optn147" });
  assert.deepEqual([renamedTo("m2", "opt60", targets), renamedTo("m3", "x", targets), renamedTo("m9", "x", targets), renamedTo(undefined, "optn146", targets), renamedTo("m1", "optn146", null)], [null, null, null, null, null],
    "the same name, no server, no such monitor, a server that was not shown, a list that was not read");
});

test("buildRecord: KVM-only, unplaced and monitor-only servers open too", () => {
  const kvmOnly = buildRecord("opt90", data);
  assert.deepEqual([kvmOnly.drawn, kvmOnly.rack, kvmOnly.pdu.length, kvmOnly.kvm.length, kvmOnly.units.length], [null, "Rack-02", 0, 1, 0]);
  assert.equal(placeText(kvmOnly), "Rack-02 · not drawn");
  const unplaced = buildRecord("opt96", data);
  assert.deepEqual([unplaced.drawn, unplaced.rack, unplaced.missing], [null, null, false]);
  assert.equal(placeText(unplaced), "Not on a rack");
  const monitorOnly = buildRecord("optn85", data);
  assert.equal(monitorOnly.monitor.status, "down");
  assert.equal(monitorOnly.powerGroup, null);
});

test("buildRecord: a removed server whose labels are gone is built from its removal record (read-only)", () => {
  const r = buildRecord("opt98", data);
  assert.equal(r.name, "OPT98");
  assert.equal(r.removed.active, true);
  assert.equal(r.missing, false);
  assert.equal(r.rack, "Rack-06");
  assert.deepEqual(r.pdu.map(p => [p.device_id, p.port, p.label]), [["pdu6", "4", "OPT98"]]);
  assert.equal(r.drawn, null, "not drawn anywhere");
  const gone = buildRecord("opt77", data);
  assert.deepEqual([gone.missing, gone.name], [true, "opt77"]);
  assert.equal(buildRecord("opt11", { ...data, locations: null }).loading, true, "no list yet: loading, never missing");
  assert.equal(buildRecord("opt11", { ...data, locations: null }).missing, false);
});

test("buildRecord: WP-B's removed flag makes a removed server read-only before the removal list arrives", () => {
  const row = { key: "opt74", name: "OPT74", rack: "Rack-07", slot: null, kept_position: null, dcim_ids: ["opt74"], drawn: null, removed: true,
    pdu: [{ device_id: "pdu7", device_name: "PDU 07", port: "4", label: "OPT74" }], kvm: [] };
  const locations = { ...data.locations, servers: [...data.locations.servers, row] };
  const early = buildRecord("opt74", { ...data, locations, removed: null });
  assert.deepEqual([early.removed, early.missing, early.loading], [{ record: { key: "opt74", name: "OPT74" }, active: true }, false, false]);
  const later = buildRecord("opt74", { ...data, locations, removed: { servers: [{ key: "opt74", name: "OPT74", removed_at: 1700000000, active: true }] } });
  assert.equal(later.removed.record.removed_at, 1700000000, "the removal record wins once it has loaded");
  assert.equal(buildRecord("opt11", { ...data, removed: null }).removed, null, "removed: false (or no flag) is not removed");
});

test("the server list for pickers leaves removed servers out unless the viewer is an Admin", () => {
  const withRemoved = { servers: [...data.locations.servers, { key: "opt44", name: "OPT44", rack: "Rack-04", pdu: [], kvm: [], removed: true }] };
  assert.equal(serverList(withRemoved).some(s => s.key === "opt44"), false);
  assert.equal(serverList(withRemoved, { admin: true }).find(s => s.key === "opt44").removed, true);
  assert.equal(serverList(data.locations, { hidden: new Set(["opt12"]) }).some(s => s.key === "opt12"), false);
});

test("server rows of the Manage index: badges, problems and who may select them", () => {
  const items = { ...data.rackItems, "Rack-03": [{ id: "u-pc300", type: "computer", name: "OPT300", u: 2 }] };
  const locations = { ...data.locations, servers: [...data.locations.servers, { key: "opt300", name: "opt300", rack: null, pdu: [], kvm: [], kept_position: null }] };
  const { rows: everyRow, counts } = buildLabIndex({ ...data, rackItems: items, locations }, "operator");
  const rows = everyRow.filter(r => r.kind === "server");   // WP-M adds rows of the other kinds
  const row = key => rows.find(r => r.id === key);
  assert.deepEqual(TYPES, ["server", "pdu", "kvm", "unit", "cooling", "rack", "other"]);
  assert.equal(PROBLEMS.length, 9);
  assert.deepEqual(row("optn85").badges, ["Monitor only"]);
  assert.ok(row("optn85").problems.has("not-in-lm") && row("optn85").problems.has("maybe-gone") && row("optn85").problems.has("unreachable"));
  assert.deepEqual(row("opt300").badges, ["Unit"]);
  assert.deepEqual(row("opt300").open, { kind: "unit", id: "u-pc300" }, "a pinged computer unit opens the unit window");
  assert.equal(row("opt300").bulkBlockedWhy, "", "an Operator may delete a unit");
  assert.equal(row("opt11").bulkBlockedWhy, "Admin only");
  assert.ok(row("opt53").problems.has("missing-kvm") && !row("opt53").problems.has("single-feed"));
  assert.ok(row("opt12").problems.has("single-feed"));
  assert.ok(row("opt96").problems.has("no-location"));
  assert.equal(row("opt11").address, "opt11", "Operators see the server address");
  assert.equal(buildLabIndex(data, "viewer").rows.find(r => r.id === "opt11").address, "", "Viewers do not");
  // WP-M adds rows of the other kinds (PDUs, KVMs, units, racks …) with the same shape: these checks are about servers.
  const serverRows = rows.filter(r => r.type === "server");
  assert.equal(counts.types.server, serverRows.length);
  assert.deepEqual(serverRows.filter(r => r.problems.has("no-location")).map(r => r.id).sort(), ["opt96", "optn85"]);
  assert.deepEqual(serverRows.filter(r => r.searchText.includes("fixture owner")).map(r => r.id), ["opt11"]);
  assert.deepEqual(serverRows.filter(r => r.rack === "Rack-05").map(r => r.id), ["opt53"]);
});

test("storage racks come from the device list too (Main storage and racks whose first device is Storage)", () => {
  assert.deepEqual(storageRacksFromDevices([{ kind: "rack", rack: "Storage shelf", model: "Storage" }, { kind: "pdu", rack: "Rack-01", model: "PX4" },
    { kind: "rack", rack: "Rack-01", model: "Storage" }, { kind: "kvm", rack: "Rack-02", model: "Storage" }]), ["Storage-Main", "Storage shelf"]);
});

// ── v3 shelves (CONTRACT.md §11): place, placeConflict, each port's place; whole-server power off on a conflict ──
// The UI word is the rack's (floors.js placeWord) until the WP-8 sweep, so texts match floor or shelf.
const W = "(?:floor|shelf)", WS = "(?:floors|shelves)";
const v3 = () => {
  const servers = data.locations.servers.map(row => {
    if (row.key === "opt11") return { ...row, place: { rack: "Rack-01", shelf: 1, seat: 1, source: "shelf" },
      pdu: row.pdu.map(p => ({ ...p, place: { rack: "Rack-01", shelf: 1, seat: 1, feed: 1 } })), kvm: row.kvm.map(p => ({ ...p, place: null })) };
    if (row.key === "opt53") return { ...row, place: { rack: "Rack-05", shelf: 3, seat: 1, source: "conflict",
      places: [{ rack: "Rack-05", shelf: 3, seat: 1 }, { rack: "Rack-05", shelf: 4, seat: 1 }] } };
    return { ...row, place: null };
  });
  const devices = data.devices.map(d => (d.id === "pdu5" ? { ...d, places: { 3: { rack: "Rack-05", shelf: 3, seat: 1, feed: 1 }, 4: { rack: "Rack-05", shelf: 4, seat: 1, feed: 1 } } } : d));
  return { ...data, devices, locations: { ...data.locations, shelves_revision: "r1", servers } };
};

test("buildRecord v3: the place of a server and of each of its ports; without the shelf backend nothing changes", () => {
  const r = buildRecord("opt11", v3());
  assert.deepEqual(r.place, { rack: "Rack-01", shelf: 1, seat: 1, source: "shelf" });
  assert.deepEqual(r.pdu[0].place, { rack: "Rack-01", shelf: 1, seat: 1, feed: 1 }, "the row's own port place");
  assert.equal(r.kvm[0].place, null, "the row says this KVM port is not a shelf port");
  assert.deepEqual([r.placeConflict, r.shelfSeat], [null, null]);
  assert.match(placeText(r), new RegExp(`^Rack-01 · ${W} 1$`));
  assert.equal("wholeServerBlocked" in r.powerGroup, false);
  // Before v3 (no place on the rows, no shelves): the record is what it was.
  const old = buildRecord("opt11", data);
  assert.deepEqual([old.place, old.placeConflict, old.shelfSeat, old.pdu[0].place, old.kvm[0].place], [null, null, null, null, null]);
  assert.deepEqual(Object.keys(old.powerGroup).sort(), ["feeds", "key", "name", "state"]);
  assert.equal(placeText(old), "Rack-01 · floor 1");
  const unavailable = buildRecord("opt53", { ...data, shelves: { unavailable: true, racks: [], problems: [] } });
  assert.deepEqual([unavailable.place, unavailable.placeConflict, unavailable.shelfSeat], [null, null, null]);
});

test("buildRecord v3: a second seat reads its letter; a legacy server says its outlets are not assigned to the shelf", () => {
  const rows = [
    { key: "opt61", name: "OPT61", rack: "Rack-06", slot: 1, pdu: [], kvm: [], drawn: { rack: "Rack-06", u: 1, auto: false }, place: { rack: "Rack-06", shelf: 1, seat: 1, source: "shelf" } },
    { key: "opt62", name: "OPT62", rack: "Rack-06", slot: 1, pdu: [], kvm: [], drawn: { rack: "Rack-06", u: 1, auto: false }, place: { rack: "Rack-06", shelf: 1, seat: 2, source: "shelf" } },
  ];
  const base = { ...data, locations: { ...data.locations, shelves_revision: "r1", servers: [...data.locations.servers, ...rows] } };
  assert.match(placeText(buildRecord("opt62", base)), new RegExp(`^Rack-06 · ${W} 1 · B$`));
  assert.match(placeText(buildRecord("opt61", base)), new RegExp(`^Rack-06 · ${W} 1$`), "seat 1 without the shelves document");
  const shelves = { racks: [
    { rack: "Rack-06", shelves: [{ shelf: 1, seats: [{ seat: 1, status: "used", mapped: true, server: { key: "opt61", name: "OPT61" }, pdu: [{ device_id: "pdu6", port: "1" }] },
      { seat: 2, status: "used", mapped: true, server: { key: "opt62", name: "OPT62" }, pdu: [{ device_id: "pdu6", port: "2" }] }] }] },
    { rack: "Rack-01", shelves: [{ shelf: 1, seats: [{ seat: 1, status: "used", mapped: false, server: { key: "opt12", name: "OPT12" }, pdu: [], kvm: null }] }] },
  ], problems: [] };
  const opt61 = buildRecord("opt61", { ...base, shelves });
  assert.deepEqual(opt61.shelfSeat, { rack: "Rack-06", shelf: 1, seat: 1, seats: 2, status: "used", mapped: true, kvm_only: false });
  assert.match(placeText(opt61), new RegExp(`^Rack-06 · ${W} 1 · A$`), "seat A of a shared shelf");
  assert.match(placeText(buildRecord("opt12", { ...base, shelves })), new RegExp(`^Rack-01 · ${W} 1 · outlets not assigned to this ${W}$`));
});

test("buildRecord v3: an empty map reads exactly as today (decision 3); a storage shelf never says its outlets are not assigned", () => {
  // WP-S with nothing in shelf_ports: /locations names shelves_revision, every place is null, and GET /api/shelves lists each
  // drawn server as seat 1 `used, mapped: false` (spec §4.2). Nothing on screen may change (server-window-shell.cjs asserts
  // the exact "Rack-01 · floor 1").
  const legacySeat = (key, name) => ({ seat: 1, status: "used", mapped: false, server: { key, name }, kvm_only: false, stale_names: [], pdu: [], kvm: null });
  const empty = { revision: "e0", racks: [{ rack: "Rack-01", storage: false, shelf_count: 4, shelves: [{ shelf: 1, seats: [legacySeat("opt11", "OPT11")] }] }],
    unmapped: { pdu: [], kvm: [] }, off_shelf: [], problems: [] };
  const base = { ...data, locations: { ...data.locations, shelves_revision: "e0", servers: data.locations.servers.map(row => ({ ...row, place: null })) } };
  const r = buildRecord("opt11", { ...base, shelves: empty });
  assert.deepEqual([r.place, r.placeConflict, r.shelfSeat], [null, null, null], "no shelf map yet: no seat either");
  assert.equal(placeText(r), "Rack-01 · floor 1", "exactly today's text");
  // A map exists (Rack-06 has mapped outlets), and a server sits on Storage-Main shelf 3: storage shelves have no outlets by
  // nature (decision 6), so it is not "outlets not assigned".
  const storageRow = { key: "opt200", name: "OPT200", rack: "Storage-Main", slot: 3, kept_position: null, pdu: [], kvm: [],
    drawn: { rack: "Storage-Main", u: 3, auto: false }, place: null };
  const mapped = { revision: "m1", unmapped: { pdu: [], kvm: [] }, off_shelf: [], problems: [], racks: [
    { rack: "Rack-06", storage: false, shelf_count: 4, shelves: [{ shelf: 1, seats: [{ seat: 1, status: "used", mapped: true,
      server: { key: "opt61", name: "OPT61" }, pdu: [{ device_id: "pdu6", device_name: "PDU 06", port: "1", feed: 1 }], kvm: null }] }] },
    { rack: "Storage-Main", storage: true, shelf_count: 16, shelves: [{ shelf: 3, seats: [legacySeat("opt200", "OPT200")] }] },
    { rack: "Rack-01", storage: false, shelf_count: 4, shelves: [{ shelf: 1, seats: [legacySeat("opt11", "OPT11")] }] }] };
  const withStorage = { ...base, locations: { ...base.locations, servers: [...base.locations.servers, storageRow] }, shelves: mapped };
  const storage = buildRecord("opt200", withStorage);
  assert.equal(storage.shelfSeat.mapped, false);
  assert.equal(placeText(storage), "Main storage · shelf 3");
  assert.match(placeText(buildRecord("opt11", withStorage)), new RegExp(`^Rack-01 · ${W} 1 · outlets not assigned to this ${W}$`), "a compute shelf with a map does");
});

test("buildRecord v3: a server on two seats has placeConflict, the banner text and whole-server power off", () => {
  const d = v3();
  const r = buildRecord("opt53", d);
  assert.equal(r.place.source, "conflict");
  assert.deepEqual(r.pdu.map(p => p.place), [{ rack: "Rack-05", shelf: 3, seat: 1, feed: 1 }, { rack: "Rack-05", shelf: 4, seat: 1, feed: 1 }], "device.places of GET /api/devices");
  assert.deepEqual(r.placeConflict.places, [{ rack: "Rack-05", shelf: 3, seat: 1 }, { rack: "Rack-05", shelf: 4, seat: 1 }]);
  assert.match(r.placeConflict.text, new RegExp(`^OPT53's name is on outlets of two ${WS} \\(Rack-05 · ${W} 3 and Rack-05 · ${W} 4\\)\\. Whole-server power is off until this is fixed: open the PDU and assign or clear the outlet\\.$`));
  assert.match(r.placeConflict.reason, new RegExp(`^Its outlets are on two ${WS}; switch single outlets from the PDU window\\.$`));
  assert.equal(r.powerGroup.wholeServerBlocked, r.placeConflict.reason, "the menus read the reason from the power group");
  assert.equal(r.powerGroup.feeds.length, 2, "both feeds stay listed (one outlet stays switchable)");
  assert.equal(placeText(r), "Rack-05 · floor 3", "a conflict keeps the drawn place; the banner explains");
  // useServerPower's rule: whole-server requests are refused with that reason, one feed is not.
  const conflicts = placeConflicts(d.locations, null);
  assert.equal(placePowerBlock(conflictOf(conflicts, "opt53"), "server"), r.placeConflict.reason);
  assert.equal(placePowerBlock(conflictOf(conflicts, "opt53"), "feed"), null);
  assert.equal(placePowerBlock(conflictOf(conflicts, "opt11"), "server"), null);
  // A conflict listed only by GET /api/shelves (problem "split") counts too.
  const viaShelves = buildRecord("opt12", { ...data, shelves: { racks: [], problems: [{ code: "split", key: "opt12",
    places: [{ rack: "Rack-01", shelf: 1 }, { rack: "Rack-01", shelf: 2 }] }] } });
  assert.match(viaShelves.placeConflict.reason, /^Its outlets are on two/);
});

test("useServerPower: whole-server power is refused for a server on two seats, before asking and again before switching", () => {
  const hook = read("../server/useServerPower.js");
  assert.match(hook, /import \{ conflictOf, placePowerBlock, withPlaceConflict \} from "\.\.\/api\/shelves\.js";/);
  const run = hook.slice(hook.indexOf("const run = useCallback("), hook.indexOf("const request = useCallback("));
  const request = hook.slice(hook.indexOf("const request = useCallback("), hook.indexOf("const groupNow"));
  assert.match(request, /const placeBlock = placePowerBlock\(conflictOf\(conflictsRef\.current, group\.key\), scope\);\n\s*if \(placeBlock\) \{ toast\?\.\(`\$\{serverDisplayName\(name\)\}: \$\{placeBlock\}`, \{ tone: "info", timeout: 8000 \}\); return "blocked"; \}\n\s*setDialog\(/,
    "no confirmation opens: the reason is a toast");
  assert.ok(run.indexOf("placePowerBlock(") > 0 && run.indexOf("placePowerBlock(") < run.indexOf("planServerPower("), "checked on the latest map first");
  assert.match(run, /if \(placeBlock\) throw new Error\(`\$\{placeBlock\} — nothing was switched\.`\);/);
  assert.match(hook, /const groupFor = useCallback\(name => withPlaceConflict\(serverPowerGroup\(name, ctx\), conflictOf\(conflicts, serverIdentity\(name\)\)\), \[ctx, conflicts\]\);/);
  assert.match(hook, /return \{ enabled, groupFor, pending, request, blocked, element \};/);
  const provider = read("../window/LabWindowProvider.jsx");
  assert.match(provider, /const conflicts = useMemo\(\(\) => placeConflicts\(stores\.locations, stores\.shelves\), \[stores\.locations, stores\.shelves\]\);/);
  assert.match(provider, /useServerPower\(\{ devices, pduStatuses, maintenance, canOperate, toast, conflicts,/);
  assert.match(provider, /request: power\.request, blocked: power\.blocked \}/);
});

test("provider v3: data.shelves only after /locations names shelves_revision; act.openAddServer opens WP-5S's dialog", () => {
  const provider = read("../window/LabWindowProvider.jsx");
  assert.match(provider, /shelves: \{ domains: \["devices", "layout"\], load: \(\{ locations \}\) => \(locations == null \? Promise\.resolve\(undefined\)\n\s*: shelvesAvailable\(locations\) \? loadShelves\(\) : Promise\.resolve\(unavailableShelves\(\)\)\) \},/);
  assert.match(provider, /shelves: stores\.shelves \?\? null,/);
  assert.match(provider, /const SHELVES_ONLY = \["locations", "shelves"\];/);
  assert.match(provider, /level === "shelves" \? "shelves"/);
  // One lazy part for the dialog, shared with Racks (server/lazyAddServerDialog.js; it brings its own boundary).
  assert.match(provider, /import AddServerDialog from "\.\.\/server\/lazyAddServerDialog\.js";/);
  assert.match(provider, /\{adding && can\.operate && <AddServerDialog key=\{adding\.seq\}/);
  assert.match(provider, /<AddServerDialog key=\{adding\.seq\} rack=\{adding\.rack\} u=\{adding\.shelf\} name=\{adding\.name \?\? ""\}/);
  assert.match(provider, /onClose=\{closeAddServer\}/);
  assert.match(provider, /onAdded=\{result => \{ const added = adding\.onAdded; added\?\.\(result\);/);
  assert.match(provider, /showResult, showOnRacks, openAddServer,/);
  assert.match(provider, /apiRef\.current = \{ open, openServer, close, current, openAddServer, toast \}/);
  assert.match(read("../server/AddServerDialog.jsx"), /export default function AddServerDialog\(/, "the dialog the provider loads");
  assert.match(read("../window/labWindowContext.js"), /openAddServer: noop, adding: null,/);
});

test("URL rules: srv= opens a server window over any tab; the window components keep their names", () => {
  assert.deepEqual(parseWindow("?tab=dashboard&srv=opt11"), { kind: "server", id: "opt11" });
  assert.equal(windowSearch("?tab=inventory", { kind: "server", id: "opt12x" }), "?tab=inventory&srv=opt12x");
  const provider = read("../window/LabWindowProvider.jsx");
  assert.match(provider, /server: ServerWindow, dev: DeviceWindow, rack: RackWindow, unit: UnitWindow, cooling: CoolingWindow, twin: TwinItemWindow/);
  const shell = read("../window/WindowShell.jsx");
  assert.match(shell, /role="dialog" aria-modal="true"/);
  assert.match(shell, /data-window=\{kind\}/);
  assert.match(shell, /read only/i, "a Viewer is told why there are no actions");
  assert.match(read("../window/window.css"), /z-index: 55/);
});

// The provider's own open, close and Back, run on a pretend history whose Back arrives later, as in a browser.
function pageWithWindows(search, { dock = false } = {}) {
  const provider = read("../window/LabWindowProvider.jsx");
  const part = (from, to) => { const at = provider.indexOf(from), end = provider.indexOf(to, at); assert.ok(at >= 0 && end > at, `LabWindowProvider.jsx has ${from}`); return provider.slice(at, end); };
  const source = `${part("const locationTarget = ", "// The one place every lab window lives")}\n${part("  const [current, setCurrent] = useState(locationTarget);", "  // Show on the map: the Lab page")}`;
  const entries = [{ state: { tab: "the page's own" }, search }], effects = [], listeners = [], timers = [], calls = { back: 0 }, shown = {};
  let at = 0;
  const entry = (state, href) => ({ state, search: new URL(href, "https://lab.test/").search });
  const window = {
    location: { get search() { return entries[at].search; }, get href() { return `https://lab.test/${entries[at].search}`; } },
    history: { get state() { return entries[at].state; }, back() { calls.back++; },
      pushState(state, _, href) { entries.splice(++at, Infinity, entry(state, href)); }, replaceState(state, _, href) { entries[at] = entry(state, href); } },
    addEventListener: (type, fn) => { if (type === "popstate") listeners.push(fn); },
  };
  const deps = { window, dock, ADD_SERVER_KIND, isDocked, legacyViewTarget, parseWindow, sameWindow, windowHref, windowId, windowTarget, useCallback: fn => fn, useEffect: fn => effects.push(fn), useRef: current => ({ current }),
    useState: init => [shown.now = init(), value => { shown.now = value; }], setTimeout: (fn, ms) => timers.push({ fn, ms }) };
  const page = new Function(...Object.keys(deps), `${source}\nreturn { open, openServer, close };`)(...Object.values(deps));
  effects.forEach(run => run());
  return { ...page, calls, timers, entries, shown: () => shown.now && windowId(shown.now), search: () => entries[at].search, state: () => entries[at].state, arrive() { at--; listeners.forEach(fn => fn()); } };
}

test("messages: a confirmation goes after 7 seconds, one with an Undo after 15, an error only when it is dismissed", () => {
  const provider = read("../window/LabWindowProvider.jsx"), at = provider.indexOf("  const [toasts, setToasts]"), end = provider.indexOf("  const [changes, setChanges]", at);
  assert.ok(at >= 0 && end > at);
  const list = { now: [] }, timers = [];
  const deps = { UNDO_MS: Number(/UNDO_MS = (\d+)/.exec(provider)[1]), NOTE_MS: Number(/NOTE_MS = (\d+)/.exec(provider)[1]), useRef: current => ({ current }), useCallback: fn => fn,
    useState: init => { list.now = init; return [init, next => { list.now = next(list.now); }]; }, setTimeout: (fn, ms) => timers.push({ fn, ms }) };
  const { toast, dismissToast } = new Function(...Object.keys(deps), `${provider.slice(at, end)}\nreturn { toast, dismissToast };`)(...Object.values(deps));
  const seen = () => list.now.map(t => t.text), wait = () => timers.splice(0).map(t => t.ms);
  toast("Saved.");
  assert.deepEqual(wait(), [7000]);
  toast("Moved.", { undo: () => {} });
  assert.deepEqual([seen(), wait()], [["Moved."], [15000]], "a plain confirmation makes room for the next message");
  const failed = toast("Action failed.", { tone: "error" });
  assert.deepEqual([seen(), wait()], [["Moved.", "Action failed."], []], "nobody misses that a switch failed");
  toast("Outlet 4 is protected.", { tone: "info", timeout: 8000 });
  assert.deepEqual(wait(), [8000], "a time of its own");
  dismissToast(failed);
  assert.deepEqual(seen(), ["Moved.", "Outlet 4 is protected."]);
  toast("Deleted OPT11", { undo: () => {}, about: "delete:7" });
  dismissToast("delete:8");
  assert.deepEqual(seen(), ["Moved.", "Deleted OPT11"]);
  dismissToast("delete:7");
  assert.deepEqual(seen(), ["Moved."], "restored on Deleted items: its message with the Undo goes");
  for (const n of [1, 2, 3, 4]) toast(`Fault ${n}`, { tone: "error" });
  assert.deepEqual(seen(), ["Fault 2", "Fault 3", "Fault 4"], "never more than three");
});

test("a window is a history step: Back closes it, a second Close does not leave the page, and what is asked for meanwhile opens after it", () => {
  const p = pageWithWindows("?tab=monitoring");
  p.openServer("opt11");
  assert.deepEqual([p.shown(), p.search(), p.state()], ["server:opt11", "?tab=monitoring&srv=opt11", { tab: "the page's own", labWindow: "server:opt11#1" }]);
  assert.deepEqual([p.close(), p.close(), p.calls.back], ["back", "back", 1], "Close pressed twice goes back once");
  p.openServer("opt12");
  assert.equal(p.search(), "?tab=monitoring&srv=opt11", "nothing is opened over a Back that is still under way");
  p.arrive();
  assert.deepEqual([p.shown(), p.search(), p.entries.length], ["server:opt12", "?tab=monitoring&srv=opt12", 2]);
  p.close(); p.arrive();
  assert.deepEqual([p.shown(), p.search(), p.state()], [null, "?tab=monitoring", { tab: "the page's own" }], "the page as it was");
  // Opened by its address (a shared link, a reload): there is no step to go back to, only the address loses the window.
  const link = pageWithWindows("?tab=monitoring&srv=opt11");
  assert.equal(link.shown(), "server:opt11");
  assert.deepEqual([link.close(), link.calls.back, link.shown(), link.search()], ["replaced", 0, null, "?tab=monitoring"]);
  // The page was loaded again while the window was open: the step is still the window's own, so Close leaves no second one.
  const again = pageWithWindows("?tab=monitoring&srv=opt11"); again.entries[0].state = { labWindow: "server:opt11#1" };
  assert.deepEqual([again.close(), again.calls.back], ["back", 1]);
  // A Back that never arrives does not hold the page for ever.
  const stuck = pageWithWindows("?tab=monitoring");
  stuck.openServer("opt11"); stuck.close();
  assert.equal(stuck.timers[0].ms, 3000);
  stuck.timers[0].fn(); stuck.close();
  assert.equal(stuck.calls.back, 2);
  // On the Lab page a selection takes the place of the last one, so Back clears it instead of walking through them all.
  const lab = pageWithWindows("?tab=lab", { dock: true });
  lab.openServer("opt11"); lab.openServer("opt12"); lab.open({ kind: "rack", id: "Rack-02" });
  assert.deepEqual([lab.entries.length, lab.shown(), lab.search()], [2, "rack:Rack-02", "?tab=lab&open=rack:Rack-02"]);
});

test("a dialog goes with the window it was opened in, and Back does not bring it up over another one", () => {
  const provider = read("../window/LabWindowProvider.jsx"), at = provider.indexOf("  const [asked, setAsked]"), end = provider.indexOf("  const [deleting, setDeleting]", at);
  assert.ok(at >= 0 && end > at);
  const currentRef = { current: null }, leaving = { current: null }, state = { now: null };
  const show = target => {       // one render with this window: that part of the provider, then its effects
    currentRef.current = target;
    const effects = [], deps = { windowId, leaving, currentRef, current: target, useCallback: fn => fn, useEffect: fn => effects.push(fn),
      useState: () => [state.now, next => { state.now = typeof next === "function" ? next(state.now) : next; }] };
    const part = new Function(...Object.keys(deps), `${provider.slice(at, end)}\nreturn { dialog, openDialog, closeDialog };`)(...Object.values(deps));
    effects.forEach(run => run());
    return part;
  };
  const pdu = { kind: "dev", id: "pdu1" }, kvm = { kind: "dev", id: "kvm1" }, server = { kind: "server", id: "opt11" };
  show(kvm).openDialog("edit-device");
  assert.equal(show(kvm).dialog.type, "edit-device");
  assert.equal(show({ ...kvm, port: 3 }).dialog.type, "edit-device", "another port of the same window");
  assert.equal(show(pdu).dialog, null, "Back shows another device: not its form");
  assert.equal(show(kvm).dialog, null, "and it does not come back later");
  // A server is chosen and its dialog opened in the same moment (a drag on the map), before the page shows the new one.
  const page = show(pdu);
  currentRef.current = server;
  page.openDialog("move", { key: "opt11" });
  assert.equal(show(server).dialog.key, "opt11");
  // … also while a Back is still under way: the server is opened when it has arrived.
  const late = show(kvm);
  leaving.current = { next: [server, {}] };
  late.openDialog("move", { key: "opt11" });
  assert.equal(show(kvm).dialog, null);
});

test("a rename keeps the whole window open; a selection on the map stays a selection", () => {
  const parts = read("../server/serverParts.jsx");
  assert.match(parts, /const whole = lab\.current\?\.kind === "server" && lab\.current\.id === key && !isDocked\(lab\.current\) \? lab\.current\.sec : undefined;/);
  assert.match(parts, /rekey: newKey => lab\.openServer\(newKey, \{ replace: true, sec: whole \}\)/);
  const lab = pageWithWindows("?tab=lab&srv=opt11&sec=full", { dock: true });
  lab.openServer("opt12", { replace: true, sec: "full" });
  assert.equal(lab.search(), "?tab=lab&srv=opt12&sec=full");
});

// ── roles: every action the windows offer, read from the backend's reviewed route table ──
const routeRoles = (() => {
  const source = read("../../../backend/tests/test_gap_accounts.py");
  const roles = {};
  for (const m of source.matchAll(/"((?:GET|PUT|POST|PATCH|DELETE) \/api\/[^"]+)": "(Viewer|Operator|Admin)"/g)) roles[m[1]] = m[2];
  return roles;
})();

test("role map: window actions are Operator, removing and restoring are Admin, the unkeyed owner map is Admin", () => {
  const operator = ["POST /api/devices/move-server", "POST /api/devices/rename-opt", "PATCH /api/devices/direct-label",
    "PUT /api/opt-owners/{asset_key:path}", "PUT /api/switch-assignments", "POST /api/pdus/{device_id}/outlets/{outlet_number}/power",
    "POST /api/monitoring/targets", "PUT /api/monitoring/targets/{target_id}", "POST /api/inventory"];
  for (const route of operator) assert.equal(routeRoles[route], "Operator", route);
  for (const route of ["POST /api/removed-servers", "POST /api/removed-servers/restore", "PUT /api/opt-owners"]) assert.equal(routeRoles[route], "Admin", route);
  for (const route of ["GET /api/devices/locations", "GET /api/rack-items", "GET /api/opt-owners", "GET /api/switch-assignments", "GET /api/monitoring",
    "GET /api/chillers", "GET /api/twin-data", "GET /api/removed-servers"]) assert.equal(routeRoles[route], "Viewer", `${route}: every role can open a window`);
});

test("no window file writes the unkeyed owner map (PUT /api/opt-owners is Admin and replaces every owner)", () => {
  const files = [];
  const walk = dir => {
    for (const name of readdirSync(dir)) {
      const path = new URL(`${name}`, dir);
      if (statSync(path).isDirectory()) walk(new URL(`${name}/`, dir));
      else if (/\.(js|jsx)$/.test(name)) files.push(path);
    }
  };
  for (const dir of ["../server/", "../window/", "../devices/", "../units/", "../lab/"]) walk(new URL(dir, import.meta.url));
  assert.ok(files.length >= 20, "the window files are found");
  // Every way this code base writes a whole document: fetch(path, { method: "PUT" }), req("PUT", path),
  // accountRequest(path, "PUT", body) and saveLayout(path, edit) (api/layout.js, a PUT with If-Match).
  const wholeMap = [
    /["'`](?:\/api)?\/opt-owners["'`]\s*,\s*\{[^}]*method:\s*["']PUT/,
    /req\(\s*["']PUT["']\s*,\s*["'`](?:\/api)?\/opt-owners["'`]/,
    /["'`](?:\/api)?\/opt-owners["'`]\s*,\s*["']PUT["']/,
    /saveLayout\(\s*["'`](?:\/api)?\/opt-owners["'`]/,
  ];
  for (const sample of ['fetch("/api/opt-owners", { method: "PUT", body })', 'req("PUT", "/api/opt-owners", map)',
    'accountRequest("/opt-owners", "PUT", map)', 'saveLayout("/api/opt-owners", doc => doc)']) {
    assert.ok(wholeMap.some(re => re.test(sample)), `the check catches ${sample}`);
  }
  for (const keyed of ['accountRequest(`/opt-owners/${encodeURIComponent(key)}`, "PUT", body)', 'loadLayout("/api/opt-owners")']) {
    assert.ok(!wholeMap.some(re => re.test(keyed)), `a keyed write or a read is allowed: ${keyed}`);
  }
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const re of wholeMap) assert.doesNotMatch(text, re, `${file.pathname} PUTs the whole owner map`);
  }
});
