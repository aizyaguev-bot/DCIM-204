// node --test src/__tests__/lab-map.test.js
// The Lab page's own logic: the picture of the lab (map/mapModel.js), what is selected (map/selection.js), the page's
// part of the address (map/mapState.js) and the table view (map/tableModel.js).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bandCells, buildMap, devicesNeedLook, deviceTrouble, feedWords, FILTERS, findInMap, floorKey, foundRows, foundTitle, freeText, kw, needLookText, parseFloorKey, pduAlarm, pduFigures, portsText, racksText, searchWords, serversNeedLook, serverStatus, foundBy, wattsText, whyFound, unitAway, unitFirst, unitName, unitTip } from "../map/mapModel.js";
import { floorAt, floorOf, floorTarget, freeFloors, selectedThing, stepFloor, targetOf } from "../map/selection.js";
import { labSearch, parseLabState, sortOf, sortText } from "../map/mapState.js";
import { columnsFor, csvTable, groupRows, placeLong, placeText, sortRows } from "../map/tableModel.js";
import { mergeServerFeeds } from "../labDisplay.js";
import { LISTS, unreadText } from "../window/unreadText.js";

const STORE = "Storage-Main";
const port = (id, name, n, label) => ({ device_id: id, device_name: name, port: String(n), label });
const row = (name, rack, u, pdu = [], kvm = [], rest = {}) => ({ key: name.toLowerCase(), name, rack, slot: u, pdu, kvm, drawn: rack ? { rack, u, auto: false } : null, dcim_ids: [name.toLowerCase()], removed: false, ...rest });
const outlet = (n, label, state = "on", watts = 0) => ({ number: n, label, state, watts });
const monitor = (key, status, rest = {}) => ({ id: `t-${key}`, server_key: key, name: key, status, host: `${key}.lab`, enabled: true, pdu: [], kvm: [], ...rest });

// Three racks (two of them share a PDU), one storage rack, two KVMs. The PDU of Rack-01 answers, the shared one does not.
function lab(change = {}) {
  const p1 = (n, label) => port("p1", "PDU-Rack-01", n, label), p2 = (n, label) => port("p2", "PDU-Rack-02/10", n, label), k1 = (n, label) => port("k1", "KVM-Unit-1", n, label);
  return {
    devices: [
      { id: "p1", kind: "pdu", name: "PDU-Rack-01", ip: "192.0.2.1", rack: "Rack-01", port_count: 0, notes: "", labels: { 1: "OPT11", 2: "Opt12 (PSU1)", 3: "KVM Power", 4: "Outlet 4" } },
      { id: "p2", kind: "pdu", name: "PDU-Rack-02/10", ip: "192.0.2.2", rack: "Rack-02", port_count: 0, notes: "old one, shared:Rack-10", labels: { 1: "OPT21", 2: "OPT101" } },
      { id: "k1", kind: "kvm", name: "KVM-Unit-1", ip: "192.0.2.3", rack: "Rack-01", port_count: 4, labels: { 1: "OPT11", 2: "OPT21" } },
      { id: "k2", kind: "kvm", name: "KVM-Unit-2", ip: "192.0.2.4", rack: "Rack-10", port_count: 2, labels: {} },
      { id: "r1", kind: "rack", name: "Compute 1", rack: "Rack-01", labels: {} },
    ],
    pduStatuses: {
      p1: { reachable: true, inlet_voltage: 230, total_watts: 260, watts_complete: true, inlet_readings: [{ current: 1.2 }],
        outlets: [outlet(1, "OPT11", "on", 100), outlet(2, "Opt12 (PSU1)", "off", 0), outlet(3, "KVM Power", "on", 40), outlet(4, "Outlet 4", "on", 120), outlet(5, "", "on", 0), outlet(6, "Outlet 6", "unknown", null)] },
      p2: { reachable: false, error: "Timed out", outlets: [] },
    },
    kvmStatuses: { k1: { reachable: true, ports: [{ number: 1, label: "OPT11", in_use: true, status: "active" }, { number: 2, label: "OPT21" }, { number: 3, label: "Port 3" }, { number: 4, label: "" }] }, k2: { requestFailed: true, ports: [], error: "HTTP 500" } },
    maintenance: { password_mode: "account", pdus: {}, protected: { p1: [3] } },
    locations: { servers: [
      row("OPT11", "Rack-01", 1, [p1(1, "OPT11")], [k1(1, "OPT11")]),
      row("Opt12", "Rack-01", 2, [p1(2, "Opt12 (PSU1)")]),
      row("OPT21", "Rack-02", 1, [p2(1, "OPT21")], [k1(2, "OPT21")]),
      row("OPT22", "Rack-02", 1, [], []),
      row("OPT101", "Rack-10", 4, [p2(2, "OPT101")]),
      row("OPT55", STORE, 3),
      row("OPT99", null, null),
      row("OPT74", "Rack-01", 3, [], [], { removed: true }),
    ], empty_ports: { pdu: [], kvm: [] }, racks: ["Rack-01", "Rack-02", "Rack-10", STORE] },
    rackItems: {
      "Rack-01": [{ id: "u1", name: "BF3", type: "dpu", u: 1, part_number: "900-9D3B6", serial_number: "MT2430" }, { id: "u2", name: "Cable", type: "other", u: 1 }, { id: "u3", name: "CX8 on a free floor", type: "nic", u: 4, serial_number: "MT9999" }, { id: "u4", name: "Rack level", type: "other", u: 0 }],
      [STORE]: [{ id: "s5", name: "Spare CX7", type: "nic", u: 5, part_number: "MCX755", barcode: "BC-77" }],
    },
    chillers: { units: [{ id: "c1", name: "Water pump", rack: "Rack-02", u: 2 }, { id: "c2", name: "Loose pump", rack: null }] },
    owners: { opt11: "Dana Levi" }, assigned: {}, switches: { opt11: { switch: "SW-1", port: "7" } }, engineers: [], removed: { servers: [] }, hidden: new Set(["opt74"]),
    monitoring: { targets: [monitor("opt11", "up", { rtt_ms: 0.4 }), monitor("opt12", "down", { pdu: [{ device_id: "p1", device_name: "PDU-Rack-01", port: "2", status: "off" }] }),
      monitor("opt21", "down", { pdu: [{ device_id: "p2", device_name: "PDU-Rack-02/10", port: "1", status: "error", detail: "Timed out" }] }), monitor("opt101", "unconfigured", { host: "" }), monitor("opt55", "paused")] },
    ...change,
  };
}
const map = buildMap(lab(), { operate: true });
const server = key => map.byKey.get(key);
const keys = list => list.map(s => s.key);

// ── one status per server ──

test("the ping answer decides a server's status, the outlet explains it, and nothing is guessed", () => {
  const say = (monitor, power = { state: "on", where: "PDU-Rack-01 outlet 1" }) => { const s = serverStatus({ monitor, power }); return [s.key, s.word, s.tone]; };
  assert.deepEqual(say({ status: "up", host: "x" }), ["up", "Up", "ok"]);
  assert.deepEqual(say({ status: "down", host: "x" }), ["down", "No reply", "bad"]);
  assert.deepEqual(say({ status: "error", host: "x" }), ["error", "Check failed", "warn"]);
  assert.deepEqual(say({ status: "stale", host: "x" }), ["stale", "Check overdue", "warn"]);
  assert.deepEqual(say({ status: "unconfigured", host: "" }), ["noaddr", "No address", "warn"]);
  assert.deepEqual(say({ status: "paused", host: "x" }), ["paused", "Paused", "idle"]);
  assert.deepEqual(say({ status: "pending", host: "x" }), ["pending", "Awaiting check", "idle"]);
  assert.deepEqual(say(null), ["unmonitored", "Not monitored", "idle"]);
  assert.deepEqual(say({ status: "down", host: "x" }, { state: "off", where: "PDU-Rack-01 outlet 2" }), ["off", "Off", "idle"], "switched off: no fault of the server");
  assert.match(serverStatus({ monitor: { status: "down" }, power: { state: "on", where: "PDU-Rack-01 outlet 1" } }).detail, /^No reply, never answered; its outlet is on$/);
  // Since when it is silent, not when it was asked last.
  const now = Date.parse("2026-12-28T10:00:00Z"), silent = serverStatus({ monitor: { status: "down", host: "x", last_up_at: "2026-11-20T08:15:00Z", checked_at: "2026-12-28T09:59:00Z" }, power: null, timeZone: "UTC", now });
  assert.match(silent.detail, /^No reply, last answered .*20 Nov/);
  assert.doesNotMatch(silent.detail, /09:59/);
  assert.deepEqual(say({ status: "up", host: "x" }, { state: "unknown", where: "PDU-Rack-02/10 outlet 1" }), ["up", "Up", "ok"], "a PDU without a reading never makes a server that answers a problem");
});

test("a server's power: on when a feed is on, watts of the feeds that report, and never 0 W for a value that is missing", () => {
  assert.deepEqual(["opt11", "opt12", "opt21", "opt22"].map(key => wattsText(server(key))), ["100 W", "Off", "No reading", "No outlet"]);
  assert.equal(server("opt21").power.state, "unknown");
  assert.equal(server("opt21").power.watts, null);
  const two = buildMap(lab({ locations: { ...lab().locations, servers: [row("OPT11", "Rack-01", 1, [port("p1", "PDU-Rack-01", 1, "OPT11"), port("p2", "PDU-Rack-02/10", 1, "OPT11")])] } }));
  assert.deepEqual([two.byKey.get("opt11").power.state, two.byKey.get("opt11").power.watts], ["on", 100], "the feed that answers counts");
  assert.equal(wattsText(two.byKey.get("opt11")), "100 W+", "and that one is missing is said");
  assert.equal(wattsText(buildMap(lab({ pduStatuses: {} })).byKey.get("opt11")), "Reading", "its PDU was asked and has not answered yet: no fault");
  const p1 = lab().pduStatuses.p1, lost = buildMap(lab({ pduStatuses: { p1: { ...p1, outlets: [outlet(1, "OPT11", "unknown", 0)] } } }));
  assert.equal(wattsText(lost.byKey.get("opt11")), "No reading", "whatever number came with an outlet whose state is not known");
});

test("a server with one feed off is not a server that is on: said, counted as off, and its outlets are named with their PDU", () => {
  const d = lab();
  d.locations.servers = [row("OPT11", "Rack-01", 1, [port("p1", "PDU-Rack-01", 1, "OPT11"), port("p1", "PDU-Rack-01", 5, "OPT11")]), row("OPT21", "Rack-02", 1, [port("p1", "PDU-Rack-01", 2, "OPT21")]), row("OPT22", "Rack-02", 2, [port("p2", "PDU-Rack-02/10", 1, "OPT22")])];
  d.pduStatuses.p1.outlets = [outlet(1, "OPT11", "on", 100), outlet(2, "OPT21", "on", 7), outlet(5, "OPT11", "off", 0)];
  const m = buildMap(d), half = m.byKey.get("opt11");
  assert.deepEqual([half.power.state, half.power.off, half.power.partial, wattsText(half)], ["on", 1, false, "1 of 2 feeds off"]);
  assert.deepEqual(keys(findInMap(m, { show: "off" }).servers), ["opt11"]);
  assert.deepEqual(feedWords(half), { away: false, own: true, text: "1, 5", long: "Outlet 1, 5" });
  assert.deepEqual(feedWords(m.byKey.get("opt21")), { away: true, own: false, text: "Rack-01 2", long: "Rack-01 outlet 2" }, "outlet 2 of another rack's PDU is not outlet 2 beside the server");
  assert.deepEqual(feedWords(m.byKey.get("opt22")), { away: false, own: true, text: "1", long: "Outlet 1" }, "a shared PDU serves both its racks");
});

// ── the racks and their floors ──

test("every rack has four floors and the storage 16 shelves, empty ones too, in natural order", () => {
  assert.deepEqual(map.racks.map(r => r.name), ["Rack-01", "Rack-02", "Rack-10"]);
  for (const rack of map.racks) assert.deepEqual(rack.floors.map(f => f.n), [1, 2, 3, 4], rack.name);
  assert.deepEqual(map.storages.map(s => [s.name, s.floors.length, s.used]), [[STORE, 16, 2]], "a server and a unit are kept there");
  const empty = buildMap(lab({ locations: { servers: [], empty_ports: { pdu: [], kvm: [] }, racks: [] }, rackItems: {}, chillers: { units: [] } }));
  assert.deepEqual(empty.racks.map(r => [r.name, r.floors.length, r.free]), [["Rack-01", 4, 4], ["Rack-02", 4, 4], ["Rack-10", 4, 4]]);
});

test("a floor shows its server and its unit; what shares the floor stays behind +N and nothing is lost", () => {
  const [first, second] = map.racks[0].floors;
  assert.equal(first.server.key, "opt11");
  assert.deepEqual(first.slot.map(u => [u.name, u.type, u.pn, u.sn]), [["BF3", "dpu", "900-9D3B6", "MT2430"], ["Cable", "other", "", ""]]);
  assert.deepEqual(second.slot, []);
  const shared = floorAt(map, "Rack-02.1");
  assert.deepEqual([shared.server.key, keys(shared.more)], ["opt21", ["opt22"]], "two servers on one floor");
  assert.deepEqual(floorAt(map, "Rack-02.2").slot.map(u => [u.kind, u.name]), [["cooling", "Water pump"]], "a cooling unit is a unit of its floor");
  assert.deepEqual(map.looseCooling.map(u => u.name), ["Loose pump"]);
  assert.deepEqual(map.racks[0].other.map(o => o.name), ["Rack level"], "a unit saved outside the floors is named at the rack");
  assert.deepEqual(keys(map.unplaced), ["opt99"]);
  assert.equal(floorAt(map, "Rack-01.4").server, null);
  assert.equal(floorAt(map, "Rack-01.4").slot[0].name, "CX8 on a free floor");
});

test("a saved place that is no floor of its rack loses nothing: the server and the unit are named at the rack", () => {
  // As an older file or a hand edit may hold it: no number, 0, a fraction, text, a floor the rack does not have.
  for (const u of [null, 0, -1, 2.5, "U3", 5, 99]) {
    const d = lab();
    d.locations.servers[0].drawn = { rack: "Rack-01", u, auto: false };
    const m = buildMap(d), lost = m.byKey.get("opt11");
    assert.equal(lost.floor, null, String(u));
    assert.ok(m.unplaced.includes(lost), `${u}: listed as not on a floor`);
    assert.ok(m.racks[0].other.some(o => o.kind === "server" && o.id === "opt11"), `${u}: named at its rack`);
    assert.equal(floorAt(m, "Rack-01.2").server.key, "opt12", `${u}: the other servers keep their floors`);
  }
  const odd = [-1, 99, 1.5, "abc", null, true, 5].map((u, i) => ({ id: `x${i}`, name: `X${i}`, u }));
  const m = buildMap(lab({ rackItems: { "Rack-02": [...odd, { id: "ok", name: "Text", u: "3" }] } }));
  assert.deepEqual(m.racks[1].other.map(o => o.name).sort(), odd.map(o => o.name));
  assert.deepEqual(floorAt(m, "Rack-02.3").slot.map(u => u.name), ["Text"], "a number saved as text is that floor");
  assert.equal(m.racks[1].floors.length, 4, "and nothing stretches the rack");
});

test("a storage shelf is one by its type: 16 shelves, and what is saved above the last one is named, not lost", () => {
  const d = lab(), named = { id: "sb", kind: "rack", name: "Shelf B", rack: "Shelf B", labels: {} };
  d.devices.push({ ...named, model: "Storage" });
  d.rackItems["Shelf B"] = [{ id: "b16", name: "Top", u: 16 }, { id: "b20", name: "Old", u: 20 }, { id: "b0", name: "Whole", u: 0 }];
  d.locations.servers.push(row("OPT77", STORE, 30));
  const m = buildMap(d), shelf = m.storages.find(s => s.name === "Shelf B");
  assert.deepEqual(m.racks.map(r => r.name), ["Rack-01", "Rack-02", "Rack-10"], "it is not drawn as a rack");
  assert.deepEqual([shelf.floors.length, shelf.floors[15].slot.map(u => u.name), shelf.other.map(o => o.name).sort()], [16, ["Top"], ["Old", "Whole"]]);
  assert.deepEqual(m.storages.find(s => s.name === STORE).other.map(o => o.name), ["OPT77"]);
  d.devices[d.devices.length - 1] = named;
  assert.equal(buildMap(d).racks.find(r => r.name === "Shelf B").floors.length, 4, "the same name without the type is a rack");
  buildMap(lab());                          // the storage racks are known site-wide: back to this lab's
});

test("a server with two feeds reads the same here and on the TV page", () => {
  const states = ["on", "off", "unknown"];
  for (const a of states) for (const b of states) for (const [wa, wb] of [[100, 60], [100, null], [null, 60], [null, null]]) {
    const d = lab();
    d.locations.servers = [row("OPT11", "Rack-01", 1, [port("p1", "PDU-Rack-01", 1, "OPT11"), port("p2", "PDU-Rack-02/10", 1, "OPT11")])];
    d.pduStatuses = { p1: { reachable: true, outlets: [outlet(1, "OPT11", a, wa)] }, p2: { reachable: true, outlets: [outlet(1, "OPT11", b, wb)] } };
    const tv = mergeServerFeeds([{ pduId: "p1", pduName: "PDU-Rack-01", outlet: 1, state: a, watts: wa }, { pduId: "p2", pduName: "PDU-Rack-02/10", outlet: 1, state: b, watts: wb }]);
    const power = buildMap(d).byKey.get("opt11").power;
    // One feed off and no reading of the other: the TV page says off, the map that nobody knows whether the server is.
    if ([a, b].includes("off") && [a, b].includes("unknown")) assert.deepEqual([power.state, power.watts, power.off], ["unknown", tv.watts, 1], `${a} and ${b}`);
    else assert.deepEqual([power.state, power.watts, power.where], [tv.state, tv.watts, `${tv.pduName} outlet ${tv.outlet}`], `${a} ${wa} and ${b} ${wb}`);
  }
});

test("a server that answers is never called off because one of its two feeds is: the other gives no reading", () => {
  const d = lab();
  d.locations.servers = [row("OPT11", "Rack-01", 1, [port("p1", "PDU-Rack-01", 1, "OPT11"), port("p1", "PDU-Rack-01", 2, "OPT11")])];
  d.pduStatuses.p1 = { reachable: true, outlets: [outlet(1, "OPT11", "off", 0), outlet(2, "OPT11", "unknown", null)] };
  const m = buildMap(d), s = m.byKey.get("opt11");
  assert.deepEqual([s.status.key, wattsText(s)], ["up", "1 of 2 feeds off"]);
  assert.deepEqual(["noreading", "off"].map(key => findInMap(m, { show: key }).servers.map(x => x.key)), [["opt11"], ["opt11"]]);
  d.pduStatuses.p1.outlets[1].state = "off";
  assert.equal(buildMap(d).byKey.get("opt11").status.key, "off", "off only when every feed is");
});

test("when a server answered is said by the lab's clock, whatever the computer's is", () => {
  const says = (monitor, now) => serverStatus({ power: null, monitor, timeZone: "Asia/Jerusalem", now: Date.parse(now) });
  const up = { status: "up", checked_at: "2026-12-21T11:11:00Z", rtt_ms: 3 };
  assert.deepEqual([says(up, "2026-12-21T12:00:00Z").detail, says(up, "2026-12-21T12:00:00Z").brief], ["Answered ping at 13:11 in 3 ms", "Answered at 13:11"]);
  assert.equal(says({ status: "stale", checked_at: "2026-12-21T11:11:00Z" }, "2026-12-22T12:00:00Z").detail, "Last ping check at 21 Dec 13:11; the next one is overdue");
  assert.equal(says({ status: "up" }, "2026-12-21T12:00:00Z").detail, "Answered ping", "no time, no word about it");
});

test("a removed server is nowhere: not on its floor, not as an outlet's name, not in a search", () => {
  assert.equal(map.byKey.has("opt74"), false);
  assert.equal(floorAt(map, "Rack-01.3").server, null);
  const d = lab();
  d.pduStatuses.p1.outlets.push(outlet(7, "OPT74", "on", 30));
  const o = buildMap(d).pduById.get("p1").outlets.find(x => x.n === 7);
  assert.deepEqual([o.label, o.serverKey, o.kind], ["", null, "anon"], "its outlet draws power without a name");
  assert.deepEqual(findInMap(map, { q: "opt74" }), { servers: [], floors: [], others: [], units: new Map() });
});

test("the addresses are for Operators: a Viewer's map neither holds nor finds one", () => {
  assert.equal(server("opt11").address, "opt11.lab");
  const viewer = buildMap(lab(), { operate: false });
  assert.equal(viewer.byKey.get("opt11").address, "");
  assert.equal(findInMap(viewer, { q: "opt11.lab" }).servers.length, 0);
  assert.deepEqual(columnsFor(false).map(c => c.key).includes("address"), false);
  assert.ok(columnsFor(true).map(c => c.key).includes("address"));
  assert.doesNotMatch(csvTable(viewer.servers, false), /opt11\.lab|Address/);
});

// ── the PDUs and the KVMs ──

test("each outlet is a server's, named, drawing power without a name, free, or without a reading", () => {
  const p1 = map.pduById.get("p1");
  assert.deepEqual(p1.outlets.map(o => [o.n, o.kind, o.watts]), [[1, "server", 100], [2, "server", 0], [3, "named", 40], [4, "anon", 120], [5, "free", 0], [6, "unknown", null]]);
  const off = lab().pduStatuses.p1, dark = buildMap(lab({ pduStatuses: { p1: { ...off, outlets: [outlet(5, "", "off", 0), outlet(6, "Spare", "off", 0)] } } })).pduById.get("p1");
  assert.deepEqual([dark.outlets.filter(o => o.state === "off").map(o => o.kind), dark.free, dark.dark], [["dark", "free"], 1, 1], "off and without a name: somebody switched it off, so it is not promised");
  assert.equal(p1.outlets[2].protected, true, "the KVM's own feed is protected");
  assert.deepEqual([p1.free, p1.unknown, p1.on], [1, 1, 4]);
  const p2 = map.pduById.get("p2");
  assert.deepEqual(p2.outlets.map(o => [o.n, o.kind, o.state, o.watts]), [[1, "unknown", "unknown", null], [2, "unknown", "unknown", null]], "a PDU that does not answer: its saved names, and no state");
  assert.equal(p2.free, 0, "no outlet of it is called free");
  assert.deepEqual(map.loads.map(l => [l.pduId, l.n, l.watts]), [["p1", 4, 120]]);
});

test("a PDU two racks share counts once; a total that misses a PDU says so", () => {
  assert.deepEqual(map.pduById.get("p2").racks, ["Rack-02", "Rack-10"]);
  assert.deepEqual(map.racks.map(r => r.pdus), [["p1"], ["p2"], ["p2"]]);
  assert.deepEqual([map.totals.watts, map.totals.partial], [260, true]);
  const both = lab();
  both.pduStatuses.p2 = { reachable: true, total_watts: 500, watts_complete: true, outlets: [] };
  assert.deepEqual([buildMap(both).totals.watts, buildMap(both).totals.partial], [760, false], "500 W once, not once per rack");
  assert.equal(buildMap(lab({ pduStatuses: {} })).totals.watts, null, "no reading at all is no 0");
  assert.equal(kw(null), "–");
});

test("a PDU's figures: measured at the inlet, else an estimate, else nothing", () => {
  const measured = pduFigures({ reachable: true, inlet_voltage: 230, total_watts: 1840, watts_complete: true, inlet_readings: [{ current: 4 }, { current: 5 }] });
  assert.deepEqual([measured.amps, measured.ampsEstimated, measured.load], [9, false, 9 / 16]);
  const estimate = pduFigures({ reachable: true, inlet_voltage: 230, total_watts: 1840, watts_complete: true, inlet_readings: [{ current: null }] });
  assert.deepEqual([estimate.amps, estimate.ampsEstimated], [8, true]);
  const partial = pduFigures({ reachable: true, inlet_voltage: 230, total_watts: 1840, watts_complete: false });
  assert.deepEqual([partial.amps, partial.headroomAmps, partial.partial], [null, null, true], "no current from a total that misses outlets");
  const some = (...outlets) => { const f = pduFigures({ reachable: true, total_watts: outlets.some(o => o.watts != null) ? 40 : null, watts_complete: false, outlets }); return [f.watts, f.partial]; };
  assert.deepEqual([some({ state: "off", watts: null }, { state: "on", watts: 40 }), some({ state: "off", watts: null }), some({ state: "on", watts: null }, { state: "on", watts: 40 }), some({ state: "unknown", watts: null })],
    [[40, false], [0, false], [40, true], [null, true]], "an outlet that is off is not missing from the total");
  assert.deepEqual([pduFigures(null).watts, pduFigures(null).amps, pduFigures({ reachable: false, total_watts: 5 }).watts], [null, null, null]);
});

test("a device's trouble: maintenance, disabled, offline, an error, no reading; a failed request is not offline", () => {
  const say = (device, change = {}) => deviceTrouble({ ...map.pduById.get("p1"), ...change, ...device })?.word ?? null;
  assert.equal(say({}), null);
  assert.equal(say(map.pduById.get("p2")), "Offline");
  assert.equal(deviceTrouble(map.kvmById.get("k2")).word, "No reading", "Lab Manager's own request failed (HTTP 500)");
  assert.equal(map.kvmById.get("k2").reach, "unavailable");
  assert.equal(say({ maintenance: { reason: "x" } }), "Maintenance");
  assert.equal(say({ enabled: false }), "Disabled");
  assert.deepEqual(deviceTrouble({ ...map.kvmById.get("k1"), reach: "error" }), { word: "Sign-in failed", tone: "warn" });
  assert.equal(say({ reach: "unknown" }), "Reading", "asked, and not answered yet: no fault");
  // What a PDU itself reports, by the Power page's limits.
  assert.deepEqual([pduAlarm({ leak: true, temperature: 50 }), pduAlarm({ temperature: 36 }), pduAlarm({ temperature: 35, load: .8 }), pduAlarm({ load: .95 })],
    [{ word: "Water leak", tone: "bad" }, { word: "36 °C", tone: "bad" }, null, { word: "95 % load", tone: "bad" }]);
  assert.equal(say({ load: .95 }), "95 % load");
});

test("a KVM's ports: who is on it, which one is in use, and the free ones; the racks it serves", () => {
  const k1 = map.kvmById.get("k1");
  assert.deepEqual(k1.ports.map(p => [p.n, p.label, p.serverKey, p.inUse]), [[1, "OPT11", "opt11", true], [2, "OPT21", "opt21", false], [3, "", null, false], [4, "", null, false]]);
  assert.equal(k1.free, 2);
  assert.deepEqual(k1.racks, ["Rack-01", "Rack-02"]);
  assert.deepEqual(map.kvmById.get("k2").racks, ["Rack-10"], "a KVM without names stands at its own rack");
  assert.deepEqual([portsText(k1), portsText({ ports: k1.ports, free: 0 }), portsText({ ports: [], free: 0 })], ["2 of 4 ports free", "4 ports, none free", "Its ports are not known yet"]);
  assert.deepEqual([["Rack-01"], ["Rack-06", "Rack-07"], ["Rack-01", "Rack-02", "Rack-03"], ["Rack-01", "Rack-02", "Rack-04"], []].map(racks => racksText({ racks })), ["Rack-01", "Rack-06 and Rack-07", "Rack-01 to Rack-03", "Rack-01, Rack-02, Rack-04", "No rack"]);
});

test("the bands under the racks: a cell as wide as the racks it serves, or a plain row when two would cross", () => {
  const racks = ["A", "B", "C", "D"], device = (id, ...on) => ({ id, racks: on });
  assert.deepEqual(bandCells([device("x", "A", "B"), device("y", "C"), device("z", "C")], racks), [{ from: 0, to: 1, ids: ["x"] }, { from: 2, to: 2, ids: ["y", "z"] }]);
  assert.equal(bandCells([device("x", "A", "C"), device("y", "B")], racks), null);
  assert.equal(bandCells([device("x", "Nowhere")], racks), null);
  assert.deepEqual(map.bands.pdus, [{ from: 0, to: 0, ids: ["p1"] }, { from: 1, to: 2, ids: ["p2"] }]);
});

// ── finding ──

test("the filters count what they show", () => {
  for (const f of map.filters) assert.equal(f.n, findInMap(map, { show: f.key }).servers.length, f.key);
  assert.deepEqual(FILTERS.filter(f => !map.filters.some(x => x.key === f.key)).map(f => f.key), ["inuse", "job", "free", "idle", "nossh"], "the SSH use is an option: server-use.test.js");
  const shown = show => keys(findInMap(map, { show }).servers).sort();
  assert.deepEqual(shown("down"), ["opt21"], "a server that is switched off is not a server that does not answer");
  assert.deepEqual(shown("off"), ["opt12"]);
  assert.deepEqual(shown("noaddr"), ["opt101"]);
  assert.deepEqual(shown("noreading"), ["opt101", "opt21"]);
  assert.deepEqual(shown("unplaced"), ["opt99"]);
  assert.deepEqual(shown("unmonitored"), ["opt22", "opt55", "opt99"], "a paused monitor checks nothing either");
  assert.equal(findInMap(map, { show: "bogus" }), null);
  assert.equal(findInMap(map, { q: "  " }), null);
});

test("the search finds everything a person may type, every word of it, and units that have no server", () => {
  const found = q => keys(findInMap(map, { q }).servers);
  for (const q of ["opt11", "DANA", "levi dana", "opt11.lab", "rack-01 floor 1", "sw-1:7", "MT2430", "900-9d3b6", "bf3"]) assert.deepEqual(found(q), ["opt11"], q);
  assert.deepEqual(found("pdu-rack-01 outlet 2"), ["opt12"], "an outlet as it is written on the PDU");
  assert.deepEqual(found("unit-1 port 2"), ["opt21"]);
  assert.deepEqual(found("rack-01 floor 2"), ["opt12"], "floor 2 is one thing: not floor 1 with a 2 somewhere else");
  const wide = lab();
  wide.locations.servers[1].pdu = [port("p1", "PDU-Rack-01", 13, "Opt12")];
  assert.deepEqual(keys(findInMap(buildMap(wide), { q: "PDU-Rack-01 outlet 1" }).servers), ["opt11"], "outlet 1 is not outlet 13");
  assert.deepEqual(found("shelf 3"), ["opt55"], "the storage has shelves");
  const alone = q => findInMap(map, { q }).floors.map(f => [f.floor.key, f.entry.name]);
  assert.deepEqual(alone("mcx755"), [[`${STORE}.5`, "Spare CX7"]]);
  assert.deepEqual(alone("bc-77"), [[`${STORE}.5`, "Spare CX7"]], "a scanned barcode");
  assert.deepEqual(alone("MT9999"), [["Rack-01.4", "CX8 on a free floor"]]);
  assert.deepEqual(alone("pump"), [["Rack-02.2", "Water pump"]]);
  assert.deepEqual(findInMap(map, { q: "nothing like it" }), { servers: [], floors: [], others: [], units: new Map() });
});

test("of several units in one place the search names the one it found: a row each, and the selection shows that one first", () => {
  const d = lab(), spare = n => ({ id: `s${n}`, name: "Switch", type: "switch", u: 6, serial_number: `MT2700A00${n}` });
  d.rackItems[STORE] = [...d.rackItems[STORE], spare(1), spare(2), spare(3)];
  d.rackItems["Rack-01"] = [...d.rackItems["Rack-01"], { id: "u9", name: "Switch", type: "switch", u: 1, serial_number: "MT2700B001" }];
  const m = buildMap(d, { operate: true }), rows = q => foundRows(findInMap(m, { q })), shelf = floorAt(m, `${STORE}.6`);
  assert.deepEqual(rows("MT2700A003").map(r => r.target), [{ kind: "floor", id: `${STORE}.6`, unit: "s3" }]);
  assert.deepEqual(rows("MT2700A").map(r => r.entry.sn), ["MT2700A001", "MT2700A002", "MT2700A003"], "each unit has a row of its own");
  assert.equal(new Set(rows("MT2700A").map(r => r.id)).size, 3);
  assert.equal(foundTitle(rows("MT2700A"), "MT2700A"), "3 units for “MT2700A”");
  assert.deepEqual(rows("spare cx7").map(r => [r.id, r.target]), [[`floor:${STORE}.5`, { kind: "floor", id: `${STORE}.5` }]], "one unit alone needs no name of its own");
  const thing = selectedThing(m, rows("MT2700A003")[0].target);
  assert.deepEqual([thing.kind, thing.floor, thing.unit], ["shelf", shelf, "s3"]);
  assert.deepEqual(unitFirst(shelf.slot, thing.unit).map(u => u.id), ["s3", "s1", "s2"]);
  assert.deepEqual(unitFirst(shelf.slot, undefined).map(u => u.id), ["s1", "s2", "s3"]);
  // On a server's floor the server is what is found, and its band shows the unit that was meant.
  assert.deepEqual(rows("MT2700B001").map(r => r.target), [{ kind: "server", id: "opt11", unit: "u9" }]);
  assert.equal(selectedThing(m, { kind: "server", id: "opt11", unit: "u9" }).unit, "u9");
  for (const q of ["opt11", "MT2430", "dana", "rack-01 floor 1"]) assert.equal(rows(q)[0].target.unit, undefined, q);
  assert.deepEqual(shelf.slot.map(u => unitName(u, shelf.slot)), ["Switch, S/N MT2700A001", "Switch, S/N MT2700A002", "Switch, S/N MT2700A003"]);
  const own = floorAt(m, "Rack-01.1").slot;
  assert.deepEqual(own.map(u => unitName(u, own)), ["BF3", "Cable", "Switch"], "a name that stands alone stays short");
});

test("a chosen unit that left its floor is said, with its new place; no other unit of that name takes its place", () => {
  const spare = (n, u) => ({ id: `s${n}`, name: "Switch", type: "switch", u, serial_number: `MT2700A00${n}` });
  const now = list => { const d = lab(); d.rackItems[STORE] = [...d.rackItems[STORE], ...list]; const m = buildMap(d, { operate: true }); return { m, slot: floorAt(m, `${STORE}.6`).slot }; };
  const here = now([spare(1, 6), spare(2, 6)]), moved = now([spare(1, 6), spare(2, 7)]), gone = now([spare(1, 6)]);
  assert.equal(unitAway(here.m, here.slot, "s2"), null);
  assert.equal(unitAway(here.m, here.slot, undefined), null, "none was chosen");
  assert.equal(unitAway(moved.m, moved.slot, "s2").floor.key, `${STORE}.7`);
  assert.deepEqual(unitAway(gone.m, gone.slot, "s2"), {}, "deleted, or on no floor");
  assert.deepEqual(unitAway(here.m, here.slot, "cooling:s2"), {}, "a cooling unit is not the unit with that id");
  const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  for (const file of ["DockPlace", "DockServer"]) assert.match(read(`../map/${file}.jsx`), /const \[first, \.\.\.rest\] = away \? \[undefined, \.\.\.(all|entries)\] : \1/, `${file}: Open, Move and Delete never mean another one`);
  // The table: a line shows the unit that was found, and a click on it keeps it.
  assert.match(read("../map/LabPage.jsx"), /units=\{found\?\.units\} onSelect=\{next => choose\(results\.find\(r => r\.server\?\.key === next\.id\)\?\.target \|\| next\)\}/);
  assert.match(read("../map/TableView.jsx"), /unit=\{units\?\.get\(s\.key\) \|\| s\.units\[0\]\}/);
  // The address is the truth: another unit of the same floor is another selection.
  assert.match(read("../window/LabWindowProvider.jsx"), /prev\.unit === next\.unit && prev\.outlet === next\.outlet\) return;/);
});

test("a server is found by the name on its outlet or port, and a device never by an id that nobody sees", () => {
  assert.deepEqual(keys(findInMap(map, { q: "opt12 (psu1)" }).servers), ["opt12"]);
  const d = lab();
  d.devices = d.devices.map(x => (x.id === "k2" ? { ...x, id: "9c1e7f02" } : x));
  const found = findInMap(buildMap(d), { q: "9c1e7f02" });
  assert.deepEqual([found.servers.length, found.others.length], [0, 0]);
});

test("the search finds racks, PDUs, KVMs, named outlets and what stands on no floor; the list is one, in the order of its rows", () => {
  const rows = q => foundRows(findInMap(map, { q })), ids = q => rows(q).map(r => r.id);
  assert.deepEqual(ids("rack-02").slice(0, 5), ["rack:Rack-02", "server:opt21", "server:opt22", "server:opt101", "dev:p2"], "what was typed by its whole name is first, then the servers, also the one fed by the PDU of that name");
  assert.equal(ids("pdu rack 01")[0], "dev:p1", "however it is written");
  assert.deepEqual([ids("rack 2")[0], ids("pdu 2")[0], ids("pdu10")[0], ids("kvm 1")[0], ids("rack10")[0]], ["rack:Rack-02", "dev:p2", "dev:p2", "dev:k1", "rack:Rack-10"], "with or without its zeros and dashes");
  assert.deepEqual(ids("pdu 1").filter(id => id.startsWith("server:")), ["server:opt11", "server:opt12"], "only what that PDU feeds, not everything with a 1 in it");
  assert.deepEqual(["rack 1", "pdu 3 x", "outlet 1", "opt 1"].map(q => searchWords(q).map(w => typeof w)), [["object"], ["string", "object"], ["object"], ["string", "string"]]);
  assert.deepEqual(rows("KVM Power").map(r => [r.kind, r.target]), [["outlet", { kind: "dev", id: "p1", port: 3 }]], "an outlet with a name of its own");
  assert.deepEqual(rows("192.0.2.3").map(r => r.id), ["dev:k1"], "a device by its address");
  assert.deepEqual(rows("pump").map(r => [r.kind, r.target]), [["cooling", { kind: "cooling", id: "c2" }], ["place", { kind: "floor", id: "Rack-02.2" }]]);
  for (const q of ["main storage", "Storage-Main"]) {      // its name, and its key as it stands in an address
    assert.deepEqual(ids(q), [...(q === "main storage" ? ["rack:Storage-Main"] : []), "server:opt55", ...(q === "main storage" ? [] : ["rack:Storage-Main"]), "floor:Storage-Main.5"], q);
    assert.equal(rows(q).find(r => r.kind === "rack").other.name, "Main storage");
    assert.equal(foundBy(server("opt55"), q), "", "its place did it, so there is nothing to explain");
  }
  assert.deepEqual(rows("rack level").map(r => r.target), [{ kind: "unit", id: "u4" }], "a unit saved outside the floors");
  assert.equal(rows("260").length, 0, "a sum in a rack's line is no name");
  assert.match(foundTitle(rows("rack-02"), "rack-02"), /^1 rack, 3 servers, 1 PDU, .* for “rack-02”$/);
  assert.equal(foundTitle([], " zzz "), "Nothing found for “zzz”");
  assert.deepEqual(foundRows(null), []);
  assert.deepEqual(foundRows(findInMap(map, { show: "down" })).map(r => r.id), ["server:opt21"]);
});

test("what needs a look: servers with a problem of their own, and each PDU or KVM with one, once", () => {
  assert.deepEqual(keys(serversNeedLook(map)), ["opt12", "opt21", "opt101"], "switched off, no reply, no address; not a paused or an unmonitored one");
  assert.equal(needLookText(3), "3 servers need a look");
  assert.equal(needLookText(1), "1 server needs a look");
  assert.equal(needLookText(0), "Every server is fine");
  assert.deepEqual(devicesNeedLook(map), [{ id: "p2", name: "PDU-Rack-02/10", text: "Does not answer: Timed out", servers: 1, tone: "bad", mark: "down" }], "its failed check and its silence are one problem; a failed request of Lab Manager itself (KVM 2) is none");
  const quiet = lab({ monitoring: { targets: [] } });
  const say = change => devicesNeedLook(buildMap({ ...quiet, ...change })).map(d => d.id);
  assert.deepEqual(say({}), ["p2"]);
  assert.deepEqual(say({ kvmStatuses: { k1: { reachable: false, ports: [] }, k2: { reachable: true, error: "Sign-in rejected", ports: [] } } }), ["p2", "k1", "k2"], "an offline KVM counts like an offline PDU");
  assert.deepEqual(say({ pduStatuses: {}, kvmStatuses: {} }), [], "nothing was read yet: that is not a problem");
  assert.deepEqual(say({ devices: quiet.devices.map(d => (d.id === "p2" ? { ...d, enabled: false } : d)) }), [], "a disabled PDU is quiet on purpose");
});

test("what was not read is not an answer: no \"0 no reply\", no \"Every server is fine\", no \"No owner\", no \"0 free\"", () => {
  const n = (m, key) => m.filters.find(f => f.key === key).n;
  assert.deepEqual(map.known, { devices: true, monitoring: true, owners: true, assigned: true, units: true, power: true, use: null });
  const early = buildMap({ ...lab(), monitoring: null, owners: null });
  assert.deepEqual(early.known, { devices: true, monitoring: false, owners: false, assigned: true, units: true, power: true, use: null });
  const unread = buildMap({ ...lab(), pduStatuses: {} });
  assert.deepEqual([n(unread, "noreading"), n(unread, "off")], [null, null], "no PDU has answered yet");
  assert.deepEqual(["down", "error", "noaddr", "unmonitored", "noowner"].map(key => n(early, key)), [null, null, null, null, null]);
  assert.equal(typeof n(early, "noreading"), "number", "the PDUs were read");
  assert.equal(early.servers.filter(s => s.status.key === "unmonitored" || s.noOwner).length, 0);
  assert.equal(early.byKey.get("opt21").status.word, "Not read yet");
  assert.equal(needLookText(0, false), "The ping monitors are not read yet");
  // main storage is known only by its units: it keeps its column until they are read, and says that nothing is known of it
  const store = rackItems => buildMap(lab({ rackItems, locations: { ...lab().locations, servers: [] } })).storages.map(s => [s.name, s.floors.length, s.used]);
  assert.deepEqual([store(null), store({}), store(lab().rackItems)], [[[STORE, 16, null]], [], [[STORE, 16, 1]]]);
  // a PDU without one reading says so; it has not "0 free outlets"
  assert.match(freeText(map.pduById.get("p2")), /^\d+ outlets, none with a reading$/);
  assert.match(freeText(map.pduById.get("p1")), /^\d+ of \d+ outlets free/);
});

test("a result says why it was found: its unit, else what is wrong with it", () => {
  assert.deepEqual(whyFound(server("opt11"), "mt2430"), { text: "BF3, S/N MT2430", tone: null });
  assert.deepEqual(whyFound(server("opt11"), "bf3"), { text: "BF3, P/N 900-9D3B6", tone: null });
  assert.equal(whyFound(server("opt21")).tone, "bad");
  assert.match(whyFound(server("opt21")).text, /^No reply, never answered/);
  assert.match(whyFound(server("opt12")).text, /No (ping )?reply|PDU outlet off/, "switched off and still in the list of what needs a look: the reason, not only Off");
  const by = q => foundBy(server("opt11"), q);
  assert.deepEqual(["bf3", "opt11", "", "dana", "floor 1", "opt11 bf3"].map(by), ["BF3, P/N 900-9D3B6", "", "", "", "", "BF3, P/N 900-9D3B6"], "nothing for what its row shows anyway");
  assert.deepEqual(["outlet 1", "pdu 1", "kvm1"].map(by), ["PDU-Rack-01 outlet 1", "PDU-Rack-01 outlet 1", "KVM-Unit-1 port 1"]);
  assert.equal(foundBy(server("opt101"), "rack-02"), "PDU-Rack-02/10 outlet 2", "a server of another rack: by the PDU that feeds it");
  assert.deepEqual([foundBy({ ...server("opt11"), switchPort: "sw-rack03:eth1/12" }, "sw-rack03"), foundBy({ ...server("opt11"), address: "10.7.0.4" }, "10.7")], ["Switch sw-rack03:eth1/12", "Address 10.7.0.4"]);
});

// ── whose is a unit, and what names it ──

test("of several servers on a floor the first in the rack's saved order stands for it, and its owner is the unit's", () => {
  const first = rackOrder => { const f = floorAt(buildMap(lab({ rackOrder, owners: { opt21: "Ann", opt22: "Ben" }, rackItems: { "Rack-02": [{ id: "x", name: "Switch", type: "switch", u: 1 }] } })), "Rack-02.1"); return [f.server.name, f.more[0].name, f.slot[0].owner]; };
  assert.deepEqual(first(undefined), ["OPT21", "OPT22", "Ann"], "without an order the first by name");
  assert.deepEqual(first({ "Rack-02": ["opt99", "opt22"] }), ["OPT22", "OPT21", "Ben"]);
  assert.deepEqual(first({ "Rack-01": ["opt22"] }), ["OPT21", "OPT22", "Ann"], "the order of another rack says nothing here");
});

test("a unit beside a server is found by that server's owner, never by its own old one; without a server by its own", () => {
  const map = buildMap(lab({ owners: { opt11: "Dana Levi", "item:u1": "Old Owner", "item:s5": "Shelf Owner" } })), found = q => { const r = findInMap(map, { q }); return [keys(r.servers), r.floors.map(f => f.entry.name)]; };
  assert.equal(floorAt(map, "Rack-01.1").slot[0].owner, "Dana Levi");
  assert.deepEqual(found("dana"), [["opt11"], []]);
  assert.deepEqual(found("old owner"), [[], []]);
  assert.deepEqual(found("shelf owner"), [[], ["Spare CX7"]]);
});

test("a unit is found by its MAC address, and of several units on a floor the one with the most of the words is named", () => {
  const map = buildMap(lab({ rackItems: { "Rack-01": [{ id: "a", name: "CX7 left", type: "other", u: 1, part_number: "MCX755" }, { id: "b", name: "CX7 right", type: "other", u: 1, mac: "02:00:00:00:0A:77" }] } })), s = map.byKey.get("opt11");
  assert.deepEqual(keys(findInMap(map, { q: "02:00:00:00:0a:77" }).servers), ["opt11"]);
  assert.deepEqual(["cx7 right", "cx7", "mcx755"].map(q => foundBy(s, q)), ["CX7 right", "CX7 left, P/N MCX755", "CX7 left, P/N MCX755"]);
});

test("a unit's tooltip has a line for each thing that is known, and none for what is not", () => {
  const tip = item => unitTip(floorAt(buildMap(lab({ rackItems: { "Rack-01": [{ id: "a", u: 4, ...item }] } })), "Rack-01.4").slot[0]);
  assert.equal(tip({ name: "QM8790", type: "switch", part_number: "MQM8790", serial_number: "MT22", model: "Quantum", mac: "02:00:00:00:00:66", shelf_position: "left" }),
    "QM8790\nSwitch\nP/N MQM8790\nS/N MT22\nModel Quantum\nMAC 02:00:00:00:00:66\nPosition left");
  assert.equal(tip({ name: "Cable", type: "other" }), "Cable\nOther");
  assert.equal(unitTip(floorAt(map, "Rack-02.2").slot[0]), "Water pump\nCooling unit");
});

// ── what could not be read ──

test("the note of a page names the lists that could not be read in words, only those it shows, and the reason once", () => {
  assert.equal(unreadText({}), "");
  assert.equal(unreadText({ rackItems: "HTTP 500", chillers: "HTTP 500" }), "Could not be read: units, cooling units (HTTP 500). What is shown of them may be old or missing.");
  assert.equal(unreadText({ rackItems: "HTTP 500", owners: "HTTP 502" }, ["owners"]), "Could not be read: owners (HTTP 502). What is shown of them may be old or missing.");
  assert.equal(unreadText({ twin: "HTTP 500" }), "", "what no page shows is not said");
  assert.equal(unreadText({ use: "HTTP 500" }), "", "who uses a server is no list of the other pages");
  assert.equal(unreadText({ use: "HTTP 500" }, Object.keys(LISTS)), "Could not be read: who uses the servers over SSH (HTTP 500). What is shown of them may be old or missing.");
});

// ── what is selected ──

test("a floor's address survives a rack name with a dot, and anything else is no floor", () => {
  assert.equal(floorKey("Rack-05", 4), "Rack-05.4");
  assert.deepEqual(parseFloorKey("Lab 2.1 shelf.12"), { rack: "Lab 2.1 shelf", n: 12 });
  for (const bad of ["", "Rack-05", "Rack-05.", ".4", "Rack-05.123", null]) assert.equal(parseFloorKey(bad), null, String(bad));
});

test("the address's window is the selection: a server, a device with its outlet, a rack, a floor", () => {
  const pick = target => { const t = selectedThing(map, target); return [t.kind, t.id]; };
  assert.deepEqual(pick({ kind: "server", id: "opt11" }), ["server", "server:opt11"]);
  assert.deepEqual(pick({ kind: "dev", id: "p1", port: 4 }), ["pdu", "dev:p1"]);
  assert.equal(selectedThing(map, { kind: "dev", id: "p1", port: 4 }).n, 4);
  assert.deepEqual(pick({ kind: "dev", id: "k1" }), ["kvm", "dev:k1"]);
  assert.deepEqual(pick({ kind: "rack", id: "Rack-02" }), ["rack", "rack:Rack-02"]);
  assert.deepEqual(pick({ kind: "dev", id: "r1" }), ["rack", "rack:Rack-01"], "the record of a rack, as old links have it");
  assert.deepEqual(pick({ kind: "floor", id: "Rack-01.3" }), ["free", "floor:Rack-01.3"]);
  assert.deepEqual(pick({ kind: "floor", id: "Rack-01.1" }), ["server", "server:opt11"], "a floor that is taken is its server");
  assert.equal(selectedThing(map, floorTarget(floorAt(map, "Rack-01.3"), "p1:4")).outlet, "p1:4", "with the outlet that was chosen for a new server there");
  assert.deepEqual(pick({ kind: "floor", id: `${STORE}.5` }), ["shelf", `floor:${STORE}.5`]);
  for (const target of [{ kind: "server", id: "opt74" }, { kind: "dev", id: "zz" }, { kind: "rack", id: "Rack-77" }, { kind: "floor", id: "Rack-01.9" }]) {
    assert.equal(selectedThing(map, target).kind, "missing", `${target.kind} ${target.id}: said, not a blank page`);
  }
  assert.equal(selectedThing(map, { kind: "floor", id: "Rack-99.2" }).name, "Rack-99, floor 2", "in words, not by its key");
  assert.equal(selectedThing(map, null).kind, "");
  assert.equal(selectedThing(buildMap(null), { kind: "server", id: "opt11" }).kind, "", "nothing is missing before the lab was read");
  assert.deepEqual(targetOf(floorAt(map, "Rack-01.1")), { kind: "server", id: "opt11" });
  assert.deepEqual(targetOf(floorAt(map, "Rack-01.3")), floorTarget(floorAt(map, "Rack-01.3")));
});

test("a free floor keeps its form while somebody else puts a server on it", () => {
  const at = { kind: "floor", id: "Rack-01.1" };
  assert.equal(selectedThing(map, at).kind, "server");
  const kept = selectedThing(map, at, "Rack-01.1");
  assert.deepEqual([kept.kind, kept.id, kept.taken.key], ["free", "floor:Rack-01.1", "opt11"], "what was typed stays, and who took the floor is said");
  assert.equal(selectedThing(map, at, "Rack-01.3").kind, "server", "only the floor that is held");
});

test("the floors a new server can get: of racks with a PDU of their own, then of those that share one, the asked rack first", () => {
  assert.deepEqual(freeFloors(map).map(f => f.key), ["Rack-01.3", "Rack-01.4", "Rack-02.2", "Rack-02.3", "Rack-02.4", "Rack-10.1", "Rack-10.2", "Rack-10.3"], "Rack-10 only shares the PDU of Rack-02, so it comes last");
  assert.deepEqual(freeFloors(map, "Rack-02").map(f => f.rack).slice(0, 3), ["Rack-02", "Rack-02", "Rack-02"]);
});

test("the arrows walk the floors, stop at the edges and pass into the storage beside the same height", () => {
  const from = key => ({ kind: "free", floor: floorAt(map, key) });
  const step = (key, dx, dy) => stepFloor(map, from(key), dx, dy).key;
  assert.equal(stepFloor(map, { kind: "" }, 1, 0).key, "Rack-01.1", "nothing selected: the first floor");
  assert.equal(step("Rack-01.1", 1, 0), "Rack-02.1");
  assert.equal(step("Rack-01.1", 0, 1), "Rack-01.2");
  assert.equal(step("Rack-01.1", -1, 0), "Rack-01.1");
  assert.equal(step("Rack-01.4", 0, 1), "Rack-01.4");
  assert.equal(step("Rack-10.1", 1, 0), `${STORE}.3`);
  assert.equal(step(`${STORE}.15`, -1, 0), "Rack-10.4");
  assert.equal(stepFloor(map, { kind: "server", server: server("opt11") }, 0, 1).key, "Rack-01.2", "from the selected server's floor");
  assert.equal(floorOf(map, server("opt99")), null);
});

// ── how the page is looked at ──

test("the page's address: the view, what is under the servers, a filter and the text; every other parameter stays", () => {
  const own = { key: "", dir: 1 };
  assert.deepEqual(parseLabState("?tab=lab&view=table&under=connections&show=down&q=opt"), { view: "table", under: "connections", show: "down", sort: own, q: "opt" });
  assert.deepEqual(parseLabState("?tab=lab&view=x&under=x&show=bogus&sort=bogus"), { view: "map", under: "units", show: "", sort: own, q: "" });
  assert.equal(parseLabState(`?q=${"x".repeat(900)}`).q.length, 200);
  assert.equal(labSearch("?tab=lab&srv=opt11&view=table&show=off", { view: "map", under: "units", show: "", q: "" }), "?tab=lab&srv=opt11", "the ordinary look needs no parameter");
  assert.equal(labSearch("?tab=lab&open=floor:Rack-05.4", { view: "table", under: "connections", show: "noaddr", q: " bf3 " }), "?tab=lab&open=floor:Rack-05.4&view=table&under=connections&show=noaddr&q=bf3");
  for (const f of FILTERS) assert.equal(parseLabState(labSearch("?tab=lab", { view: "map", under: "units", show: f.key, q: "" })).show, f.key);
});

test("the order of the table is in the address, from either end, and only when it is not the lab's own", () => {
  const look = { view: "table", under: "units", show: "", q: "" };
  assert.deepEqual([parseLabState("?sort=-power").sort, parseLabState("?sort=owner").sort], [{ key: "power", dir: -1 }, { key: "owner", dir: 1 }]);
  assert.equal(labSearch("?tab=lab&srv=opt11&sort=owner", { ...look, sort: { key: "power", dir: -1 } }), "?tab=lab&srv=opt11&view=table&sort=-power");
  assert.equal(labSearch("?tab=lab&view=table&sort=-power", { ...look, sort: { key: "", dir: 1 } }), "?tab=lab&view=table");
  assert.equal(parseLabState("?sort=usedby").sort.key, "", "a column that is only in the file has no order");
  for (const bad of [null, "", "-", "--"]) assert.equal(sortText(parseLabState(bad == null ? "" : `?sort=${bad}`).sort), "");
  for (const said of ["name", "-name"]) assert.equal(sortText(sortOf(said)), said);
});

// ── the table ──

test("the table starts in the lab's order, a group per rack with its own sums", () => {
  const groups = groupRows(map.servers, { key: "", dir: 1 });
  assert.deepEqual(groups.map(g => [g.title, keys(g.rows)]), [["Rack-01", ["opt11", "opt12"]], ["Rack-02", ["opt21", "opt22"]], ["Rack-10", ["opt101"]], ["Main storage", ["opt55"]], ["Not on a rack", ["opt99"]]]);
  assert.deepEqual(groups.map(g => [g.watts, g.missing]), [[100, 0], [null, 1], [null, 1], [null, 0], [null, 0]], "no reading is told apart from 0 W");
});

test("a column sorts both ways, by its own value; empty cells stay last and equal ones keep the lab's order", () => {
  const by = (key, dir) => keys(sortRows(map.servers, { key, dir }));
  assert.deepEqual(by("name", 1).slice(0, 3), ["opt11", "opt12", "opt21"]);
  assert.deepEqual(by("name", 1).slice(-1), ["opt101"], "a natural order: 101 after 99");
  assert.equal(by("power", -1)[0], "opt11");
  assert.deepEqual(by("power", 1).slice(0, 2), ["opt12", "opt11"]);
  assert.deepEqual([by("owner", 1)[0], by("owner", -1)[0]], ["opt11", "opt11"], "the only one with an owner is first in both");
  assert.equal(by("status", 1)[0], "opt21", "what needs a look comes first");
  assert.deepEqual(keys(sortRows(map.servers, { key: "bogus", dir: 1 })), keys(map.servers));
  const before = keys(map.servers);
  sortRows(map.servers, { key: "name", dir: -1 });
  assert.deepEqual(keys(map.servers), before, "the lab's own list is not reordered");
});

test("the CSV file says what the table says: a reading as a number, a missing one in words, every unit of the floor", () => {
  const [head, ...lines] = csvTable(sortRows(map.servers, { key: "name", dir: 1 }), true).trimEnd().split("\r\n");
  assert.equal(head, "Server,Status,Owner,Place,Power (W),Outlet,Console,Switch,Address,Unit,P/N,S/N");
  assert.equal(lines[0], 'OPT11,Up,Dana Levi,"Rack-01, floor 1",100,PDU-Rack-01 outlet 1,KVM-Unit-1 port 1,SW-1:7,opt11.lab,BF3; Cable,900-9D3B6; -,MT2430; -');
  assert.match(lines.find(l => l.startsWith("OPT21,")), /,No reading,/);
  assert.match(lines.find(l => l.startsWith("Opt12,")), /,Off,/);
  assert.equal(lines.length, map.servers.length);
  const evil = { ...server("opt11"), owner: "=HYPERLINK(\"x\")" };
  assert.match(csvTable([evil], true), /"'=HYPERLINK\(""x""\)"/, "a formula stays text in a spreadsheet");
  assert.equal(placeText(server("opt99")), "");
  assert.equal(placeText(server("opt55")), "Main storage, shelf 3");
  assert.equal(placeLong({ ...server("opt11"), auto: true }), "Rack-01, floor 1 (automatic)", "a floor nobody chose is told apart in the file");
  assert.match(lines.find(l => l.startsWith("OPT21,")), /,,,$/, "a floor without a unit: empty cells, no dashes");
});
