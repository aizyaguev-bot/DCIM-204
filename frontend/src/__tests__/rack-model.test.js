import test from "node:test";
import assert from "node:assert/strict";
import { MAIN_STORAGE } from "../api/inventory.js";
import { buildMap } from "../map/mapModel.js";
import { kvmLine, pduLine, rackKind, rackOf, rackWords, ranges, serverMark, wiresOf } from "../devices/rackModel.js";

// A small made-up lab: Rack-01 has two servers and a unit, Rack-02 is fed by the PDU of Rack-01, a storage has two units.
const outlets = [{ number: 1, label: "OPT11", state: "on", watts: 40 }, { number: 2, label: "OPT12", state: "on", watts: 60 }, { number: 3, label: "Outlet 3", state: "on", watts: 0 }];
const online = { device_id: "p1", reachable: true, total_watts: 100, watts_complete: true, inlet_voltage: 230, inlet_readings: [{ current: 0.4 }], outlets };
const devices = [
  { id: "p1", kind: "pdu", name: "PDU-Rack-01", ip: "192.0.2.1", rack: "Rack-01", model: "Raritan PDU", notes: "shared:Rack-02", enabled: true, labels: { 1: "OPT11", 2: "OPT12" } },
  { id: "k1", kind: "kvm", name: "KVM-Unit-1", ip: "192.0.2.2", rack: "Rack-01", port_count: 4, enabled: true, labels: { 1: "OPT11" } },
  { id: "s1", kind: "rack", name: "Shelf A", rack: "Shelf A", model: "Storage", ip: "0.0.0.0" },
  { id: "r2", kind: "rack", name: "Rack-02", rack: "Rack-02", model: "Compute", ip: "0.0.0.0" },
];
const server = (key, name, u, port) => ({ key, name, rack: "Rack-01", pdu: port ? [{ device_id: "p1", device_name: "PDU-Rack-01", port: String(port), label: name }] : [],
  kvm: key === "opt11" ? [{ device_id: "k1", device_name: "KVM-Unit-1", port: "1", label: name }] : [], drawn: { rack: "Rack-01", u }, dcim_ids: [key] });
const pings = states => ({ targets: Object.entries(states).map(([key, status]) => ({ id: `t-${key}`, server_key: key, name: key, status, host: status === "unconfigured" ? "" : `${key}.lab`, enabled: true, pdu: [], kvm: [] })) });
const lab = (over = {}) => ({ devices, locations: { racks: ["Rack-01", "Rack-02"], servers: [server("opt11", "OPT11", 1, 1), server("opt12", "OPT12", 2, 2)] }, pduStatuses: { p1: online },
  kvmStatuses: { k1: { device_id: "k1", reachable: true, ports: [1, 2, 3, 4].map(n => ({ number: n, label: n === 1 ? "OPT11" : `Port ${n}`, status: "idle", in_use: false })) } },
  rackItems: { "Rack-01": [{ id: "u1", name: "Switch A", type: "switch", u: 3 }], "Shelf A": [{ id: "u2", name: "Tray", type: "other", u: 1 }, { id: "u3", name: "Tray 2", type: "other", u: 2 }] },
  chillers: { units: [] }, owners: {}, removed: [], monitoring: pings({ opt11: "up", opt12: "up" }), ...over });
const mapOf = over => buildMap(lab(over), { operate: true });
const words = (name, over) => { const w = rackWords(rackOf(mapOf(over), name)); return [w.word, w.tone, ...w.facts.filter(Boolean)].join(" | "); };

test("a rack: its floors, its power and its consoles; a name that no rack has is null", () => {
  const rack = rackOf(mapOf(), "Rack-01");
  assert.deepEqual([rack.storage, rack.floors.length, rack.used, rack.pdus.map(p => p.name), rack.kvms.map(k => k.name)], [false, 4, 3, ["PDU-Rack-01"], ["KVM-Unit-1"]]);
  assert.deepEqual(rackOf(mapOf(), "Rack-02").pdus.map(p => p.name), ["PDU-Rack-01"], "a PDU that feeds a second rack is there too");
  assert.equal(rackOf(mapOf(), "Rack-99"), null);
  assert.equal(rackOf(mapOf(), "Shelf A").storage, true);
  assert.deepEqual([rackOf(mapOf(), MAIN_STORAGE).storage, rackOf(mapOf(), MAIN_STORAGE).floors.length], [true, 0], "main storage is always there, also when nothing is in it");
});

test("the head of a rack: load, free floors and free outlets; what is wrong with its power comes first", () => {
  assert.equal(words("Rack-01"), "100 W | ok | 2 free floors | 1 free outlet");
  assert.equal(words("Rack-01", { pduStatuses: { p1: { ...online, watts_complete: false } } }), "100 W at least | ok | 2 free floors | 1 free outlet", "a total that misses a reading says so");
  const offline = words("Rack-01", { pduStatuses: { p1: { device_id: "p1", reachable: false, error: "timed out", outlets: [] } } });
  assert.match(offline, /^PDU-Rack-01 does not answer \| bad/);
  assert.doesNotMatch(offline, /0 W|free outlet/, "no reading is never 0 W, and no outlet is called free");
  const unread = words("Rack-01", { pduStatuses: {} });
  assert.match(unread, /^Reading its PDU \| unknown/);
  assert.doesNotMatch(unread, /0 W|does not answer/, "a PDU that was not read yet is not told as one that does not answer");
  assert.match(words("Rack-01", { maintenance: { password_mode: "account", pdus: { p1: { started_at: 5, outlets_off: [1] } }, protected: {} } }), /PDU-Rack-01 is in maintenance/);
  assert.match(words("Rack-01", { pduStatuses: { p1: { ...online, leak_detected: true } } }), /^PDU-Rack-01: Water leak \| bad \| 100 W/, "what the PDU itself reports as wrong, with its load");
  assert.match(words("Rack-01", { devices: devices.map(d => (d.id === "p1" ? { ...d, enabled: false } : d)), pduStatuses: {} }), /^PDU-Rack-01 is disabled \| unknown/);
  assert.equal(words("Shelf A"), "Storage | off | 2 of 16 shelves used");
  assert.equal(words("Shelf A", { rackItems: null }), "Storage | off | Its units are not read yet", "a list that was not read is not an empty storage");
  assert.equal(words(MAIN_STORAGE), "Storage | off | Nothing is in it");
});

test("the head of a rack: a server that is marked on its floor is told there too, so the rack never looks fine", () => {
  const of = (states, over) => words("Rack-01", { monitoring: pings(states), ...over });
  assert.equal(of({ opt11: "down", opt12: "up" }), "OPT11 does not reply | bad | 100 W | 2 free floors | 1 free outlet", "one server by its name");
  assert.equal(of({ opt11: "down", opt12: "down" }), "2 servers do not reply | bad | 100 W | 2 free floors | 1 free outlet");
  assert.match(of({ opt11: "error", opt12: "down" }), /^OPT12 does not reply \| bad/, "red comes before yellow");
  assert.match(of({ opt11: "error", opt12: "up" }), /^OPT11: check failed \| warn/);
  assert.match(of({ opt11: "unconfigured", opt12: "unconfigured" }), /^2 servers: no address \| warn/);
  assert.match(of({ opt11: "unconfigured", opt12: "error" }), /^2 servers need a look \| warn/);
  assert.match(of({ opt11: "down", opt12: "up" }, { pduStatuses: { p1: { device_id: "p1", reachable: false, error: "timed out", outlets: [] } } }), /^PDU-Rack-01 does not answer \| bad \| OPT11 does not reply/, "its power comes first");
  assert.match(words("Rack-01", { monitoring: null }), /^100 W \| unknown/, "monitors that were not read are not a rack without a problem");
  assert.match(words("Rack-02", { monitoring: pings({ opt11: "down" }) }), /^100 W \| ok/, "a server of another rack is not told here");
});

test("a rack that no PDU feeds says so", () => {
  const map = mapOf({ devices: [...devices, { id: "r3", kind: "rack", name: "Rack-03", rack: "Rack-03", model: "Compute", ip: "0.0.0.0" }] });
  const w = rackWords(rackOf(map, "Rack-03"));
  assert.deepEqual([w.word, w.tone, w.facts], ["No PDU", "off", ["4 free floors"]]);
  assert.equal(rackWords({ ...rackOf(map, "Rack-03"), wired: false }).word, "Its PDU is not read yet", "nobody can say so before the list of PDUs was read");
  const down = mapOf({ devices: [...devices, { id: "r3", kind: "rack", name: "Rack-03", rack: "Rack-03", model: "Compute", ip: "0.0.0.0" }], monitoring: pings({ opt13: "down" }),
    locations: { racks: ["Rack-03"], servers: [{ ...server("opt13", "OPT13", 1, 0), rack: "Rack-03", drawn: { rack: "Rack-03", u: 1 } }] } }), told = rackWords(rackOf(down, "Rack-03"));
  assert.deepEqual([told.word, told.tone, told.facts], ["OPT13 does not reply", "bad", ["No PDU", "3 free floors"]]);
});

test("the lines of a PDU and of a KVM", () => {
  const map = mapOf(), pdu = map.pduById.get("p1"), kvm = map.kvmById.get("k1");
  const line = pduLine(pdu, "Rack-01");
  assert.deepEqual([line.load, line.free, line.shared, line.trouble], ["100 W", "1 of 3 outlets free", "Feeds Rack-02 too", null]);
  const dark = mapOf({ pduStatuses: { p1: { ...online, outlets: outlets.map(o => (o.number === 3 ? { ...o, state: "off" } : o)) } } }).pduById.get("p1");
  assert.equal(pduLine(dark, "Rack-01").free, "0 of 3 outlets free, 1 off without a name", "an outlet that somebody switched off is not promised");
  assert.match(line.amps, /^0\.4 of 16 A$/);
  assert.equal(pduLine(pdu, "Rack-02").shared, "Feeds Rack-01 too");
  assert.deepEqual([kvmLine(kvm, "Rack-01").free, kvmLine(kvm, "Rack-01").place], ["3 of 4 ports free", ""]);
  assert.equal(kvmLine(kvm, "Rack-02").place, "Stands in Rack-01", "a KVM of another rack says where it stands");
  assert.equal(kvmLine({ ...kvm, free: 0 }, "Rack-01").free, "No free port of 4");
  const offline = mapOf({ pduStatuses: { p1: { reachable: false, error: "x", outlets: [] } } }).pduById.get("p1");
  assert.deepEqual([pduLine(offline, "Rack-01").load, pduLine(offline, "Rack-01").free], ["", ""], "without a reading nothing is claimed");
  assert.equal(pduLine(offline, "Rack-01").trouble.tone, "bad");
});

test("how a server is wired, as a sentence", () => {
  const map = mapOf();
  assert.equal(wiresOf(map.byKey.get("opt11")), "Outlet 1 on PDU-Rack-01, console port 1 on KVM-Unit-1");
  assert.equal(wiresOf(map.byKey.get("opt12")), "Outlet 2 on PDU-Rack-01, no console port");
  assert.equal(wiresOf({ feeds: [], ports: [] }), "No outlet, no console port");
  assert.equal(wiresOf({ feeds: [{ n: 1, pduName: "A" }, { n: 4, pduName: "B" }], ports: [] }), "Outlet 1 on A and outlet 4 on B, no console port");
});

test("a server is marked for a problem, with its word, or because it is off; a fine one is not", () => {
  const server = over => ({ problem: false, status: { mark: "up", word: "Up", tone: "ok" }, power: { state: "on" }, ...over });
  assert.equal(serverMark(server()), null);
  assert.deepEqual(serverMark(server({ problem: true, status: { mark: "down", word: "No reply", tone: "bad" } })), { kind: "down", word: "No reply", tone: "bad" });
  assert.deepEqual(serverMark(server({ power: { state: "off" }, status: { mark: "off", word: "Off", tone: "idle" } })), { kind: "off", word: "", tone: "" });
  assert.equal(serverMark(server({ power: { state: "unknown" }, status: { mark: "none", word: "Not read yet", tone: "idle" } })), null, "what was not read is not a problem");
  assert.equal(serverMark(undefined), null);
});

test("shelves in a row are told together", () => {
  assert.equal(ranges([10, 11, 12, 3, 5, 5]), "3, 5, 10 to 12");
  assert.equal(ranges([7, 8]), "7, 8");
  assert.equal(ranges([]), "");
});

test("whether the kind of a rack can be changed, and why not", () => {
  assert.deepEqual([rackKind(devices, "Shelf A").storage, rackKind(devices, "Shelf A").why], [true, ""]);
  assert.match(rackKind(devices, "Rack-01").why, /no record of its own/);
  assert.match(rackKind([...devices, { id: "r1", kind: "rack", name: "Rack-01", rack: "Rack-01", model: "Storage" }], "Rack-01").why, /PDU-Rack-01 is in it/, "a PDU before the rack's own row makes it a rack with floors");
  assert.match(rackKind(devices, MAIN_STORAGE).why, /always a storage/);
});
