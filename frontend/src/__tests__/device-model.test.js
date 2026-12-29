import test from "node:test";
import assert from "node:assert/strict";
import { comparedWords, deviceMap, deviceWords, inUseText, maintenanceText, markFreeWhy, maintenanceWhy, neverWritten, OUTLET_STATE, outletBlank, outletRows, outletWhy, outletsSentence, outletsToTurnOn, pduFacts,
  plainNotes, portRows, portsSentence, syncMark, syncText, turnOnAllWhy, writeLine, writtenLine } from "../devices/deviceModel.js";

// Made-up names, numbers and documentation addresses only.
const operator = { operate: true, admin: false }, viewer = { operate: false, admin: false };
const outlets = [
  { number: 1, label: "OPT11 (PSU1)", state: "on", watts: 40, current: 0.2 },
  { number: 2, label: "Outlet 2", state: "on", watts: 0 },
  { number: 3, label: "Outlet 3", state: "on", watts: 1210 },
  { number: 4, label: "Fan tray", state: "off", watts: null },
  { number: 5, label: "OPT12", state: "unknown", watts: null },
];
const reading = { device_id: "pdu1", reachable: true, inlet_voltage: 230.6, total_watts: 1250, watts_complete: false, outlets };
const device = { id: "pdu1", name: "PDU-Rack-01", kind: "pdu", model: "Raritan PDU", ip: "192.0.2.1", rack: "Rack-01", port_count: 0, notes: "shared:Rack-02, spare fuse in the drawer", enabled: true,
  labels: { 1: "OPT11 (PSU1)", 4: "Fan tray", 5: "OPT12", 6: "OPT13" }, labels_revision: "r1" };
const kvmDevice = { id: "kvm1", name: "KVM-Unit-1", kind: "kvm", model: "KVM", ip: "192.0.2.2", rack: "Rack-01", port_count: 4, notes: "", enabled: true, labels: { 1: "OPT11", 2: "OPT12" }, labels_revision: "r1" };
const kvmReading = { device_id: "kvm1", reachable: true, error: null, ports: [
  { number: 1, label: "OPT11", status: "idle", in_use: true, status_source: "configured" }, { number: 2, label: "OPT12", status: "active", in_use: false, status_source: "live" },
  { number: 3, label: "Port 3", status: "idle", in_use: true }, { number: 4, label: "Port 4", status: "empty", in_use: false }] };
const locations = { racks: ["Rack-01"], servers: [
  { key: "opt11", name: "OPT11", rack: "Rack-01", pdu: [{ device_id: "pdu1", device_name: "PDU-Rack-01", port: "1", label: "OPT11 (PSU1)" }], kvm: [{ device_id: "kvm1", device_name: "KVM-Unit-1", port: "1", label: "OPT11" }], drawn: { rack: "Rack-01", u: 1 }, dcim_ids: ["opt11"] },
  { key: "opt12", name: "OPT12", rack: "Rack-01", pdu: [{ device_id: "pdu1", device_name: "PDU-Rack-01", port: "5", label: "OPT12" }], kvm: [{ device_id: "kvm1", device_name: "KVM-Unit-1", port: "2", label: "OPT12" }], drawn: { rack: "Rack-01", u: 2 }, dcim_ids: ["opt12"] },
] };
const lab = (over = {}) => ({ devices: [device, kvmDevice], pduStatuses: { pdu1: reading }, kvmStatuses: { kvm1: kvmReading }, locations, rackItems: {}, chillers: { units: [] }, owners: {}, ...over });
const pduOf = (over, can = operator) => { const map = deviceMap(lab(over), can); return { map, pdu: map.pduById.get("pdu1"), rows: outletRows(map.pduById.get("pdu1"), map) }; };

test("the state is a word and, when something is wrong, one sentence with the reason", () => {
  const words = (status, over = {}) => deviceWords({ kind: "pdu", name: "PDU-Rack-01", status, ...over });
  assert.deepEqual([words(reading).word, words(reading).tone, words(reading).say], ["Online", "ok", ""]);
  const offline = words({ reachable: false, error: "timed out" });
  assert.deepEqual([offline.word, offline.tone], ["Offline", "bad"]);
  assert.equal(offline.say, "PDU-Rack-01 does not answer: timed out. The names below are the saved ones; its outlets cannot be switched now.");
  const failed = words({ requestFailed: true, error: "HTTP 502" });
  assert.equal(failed.word, "No reading", "a failed request of Lab Manager is not an offline PDU");
  assert.match(failed.say, /This says nothing about the PDU itself\.$/);
  assert.equal(words(undefined).word, "No reading yet");
  assert.deepEqual([words(reading, { maintenance: { started_at: 1 } }).word, words(reading, { enabled: false }).word], ["In maintenance", "Disabled"]);
  assert.equal(deviceWords({ kind: "kvm", name: "KVM-Unit-1", status: { reachable: true, error: "sign-in refused" } }).word, "Sign-in failed");
});

test("a PDU's figures: a missing reading is left out, a partial total says at least", () => {
  const { pdu } = pduOf();
  const facts = Object.fromEntries(pduFacts(pdu).map(f => [f.key, `${f.value} ${f.note}`.trim()]));
  assert.deepEqual(facts, { load: "1.25 kW at least", amps: "5.4 of 16 A at least", volts: "231 V" });
  const measured = pduOf({ pduStatuses: { pdu1: { ...reading, watts_complete: true, inlet_readings: [{ current: 6.1 }], temperature: 36, humidity: 71, leak_detected: true } } }).pdu;
  const all = pduFacts(measured);
  assert.deepEqual(all.map(f => [f.key, f.value, f.note, f.tone]), [["load", "1.25 kW", "", ""], ["amps", "6.1 of 16 A", "", ""], ["volts", "231 V", "", ""],
    ["temperature", "36 °C", "hot", "bad"], ["humidity", "71%", "high", "warn"], ["leak", "Leak detected", "", "bad"]]);
  assert.equal(pduFacts(pduOf({ pduStatuses: { pdu1: { ...reading, watts_complete: true } } }).pdu)[1].note, "estimate", "computed from watts and volts");
  assert.deepEqual(pduFacts(pduOf({ pduStatuses: { pdu1: { reachable: false, outlets: [] } } }).pdu), [], "offline: nothing, not 0");
});

test("outlets: the label on the outlet, its server, and a saved name the reading lacks", () => {
  const { rows } = pduOf();
  assert.deepEqual(rows.map(o => [o.n, o.kind, o.name, o.server?.name || null, o.amps]), [[1, "server", "OPT11 (PSU1)", "OPT11", 0.2], [2, "free", "", null, null], [3, "anon", "", null, null],
    [4, "named", "Fan tray", null, null], [5, "unknown", "OPT12", "OPT12", null], [6, "unknown", "OPT13", null, null]]);
  assert.equal(outletsSentence(rows), "3 of 6 on, 2 servers, 1 draws 1.21 kW without a name, 1 free, 2 without a reading");
  const offline = pduOf({ pduStatuses: { pdu1: { reachable: false, error: "timeout", outlets: [] } } }).rows;
  assert.deepEqual(offline.map(o => [o.n, o.name, o.state]), [[1, "OPT11 (PSU1)", "unknown"], [4, "Fan tray", "unknown"], [5, "OPT12", "unknown"], [6, "OPT13", "unknown"]], "the saved names stay while a PDU does not answer");
  assert.equal(outletsSentence(offline), "2 servers, 4 without a reading");
  assert.deepEqual(["anon", "unknown", "dark", "free"].map(outletBlank), ["No name", "No name", "No name", "Free"], "free only when a reading shows it");
});

test("a window works without the list of servers: names, no servers", () => {
  const { rows, pdu } = pduOf({ locations: null });
  assert.equal(pdu.name, "PDU-Rack-01");
  assert.deepEqual(rows.slice(0, 2).map(o => [o.name, o.server, o.kind]), [["OPT11 (PSU1)", null, "named"], ["", null, "free"]]);
  assert.deepEqual([deviceMap(lab({ locations: null }), operator).known.servers, deviceMap(lab(), operator).known.servers], [false, undefined], "Power and Consoles say then that nobody knows what is a server");
});

test("why an outlet cannot be switched: the role first, then the PDU, then the outlet", () => {
  const { pdu, rows } = pduOf();
  const [on, , , off] = rows, why = (action, outlet, over = {}) => outletWhy(action, { pdu: { ...pdu, ...over.pdu }, outlet: { ...outlet, ...over.outlet }, can: over.can || operator, busy: over.busy });
  assert.deepEqual([why("off", on), why("cycle", on), why("on", off)], ["", "", ""]);
  assert.equal(why("off", on, { can: viewer }), "Needs the Operator role");
  assert.equal(why("on", on), "It is on already");
  assert.equal(why("cycle", off), "It is off; switch it on instead");
  assert.equal(why("off", on, { busy: true }), "A power request is in progress");
  assert.equal(why("off", on, { pdu: { enabled: false } }), "PDU-Rack-01 is disabled in Lab Manager");
  assert.match(why("off", on, { pdu: { reach: "offline" } }), /does not answer/);
  assert.match(why("off", on, { pdu: { reach: "unavailable" } }), /^Lab Manager cannot read/, "not told as offline");
  assert.match(why("off", on, { pdu: { reach: "unknown" } }), /has not been read yet/);
  const inMaintenance = { pdu: { maintenance: { started_at: 1 } } };
  assert.deepEqual([why("on", off, inMaintenance), why("cycle", on, inMaintenance), why("off", on, inMaintenance)], ["PDU-Rack-01 is in maintenance; restore its power first", "PDU-Rack-01 is in maintenance; restore its power first", ""], "Off stays allowed");
  assert.deepEqual([why("off", on, { outlet: { protected: true } }), why("cycle", on, { outlet: { protected: true } })], ["Protected: it is never switched off from Lab Manager", "Protected: it is never switched off from Lab Manager"]);
});

test("Turn on all outlets takes every outlet that is not on, the unread ones too, and says why it cannot", () => {
  const { pdu } = pduOf();
  assert.deepEqual(outletsToTurnOn(reading), [4, 5]);
  const why = (status, over = {}) => turnOnAllWhy({ pdu: { ...pdu, ...over.pdu }, status, can: over.can || operator });
  assert.equal(why(reading), "");
  assert.equal(why(reading, { can: viewer }), "Needs the Operator role");
  assert.match(why(reading, { pdu: { maintenance: { started_at: 1 } } }), /restore its power first/);
  assert.match(why({ reachable: false }), /does not answer/);
  assert.match(why({ requestFailed: true }), /cannot read/);
  assert.equal(why({ reachable: true, outlets: [] }), "The state of its outlets is not known");
  assert.equal(why({ reachable: true, outlets: [{ number: 1, state: "on" }] }), "Every outlet is on already");
});

test("maintenance: why it cannot start, and what a running one brings back", () => {
  const pdu = { name: "PDU-Rack-01", enabled: true, maintenance: null }, off = { ...pdu, enabled: false }, mode = password_mode => ({ password_mode });
  assert.deepEqual([maintenanceWhy(null, operator, pdu), maintenanceWhy(mode("unavailable"), operator, pdu), maintenanceWhy(mode("account"), viewer, pdu), maintenanceWhy(mode("account"), operator, pdu)],
    ["The maintenance state is not loaded yet", "Maintenance needs a password: an Admin sets up accounts or the Lab Manager password first", "Needs the Operator role", ""]);
  assert.deepEqual([maintenanceWhy(mode("account"), operator, off), maintenanceWhy(mode("account"), viewer, off), maintenanceWhy(mode("account"), operator, { ...off, maintenance: { started_at: 1 } })],
    ["PDU-Rack-01 is disabled in Lab Manager", "Needs the Operator role", ""], "a disabled PDU is not shut down, but one that is down can be restored");
  const m = maintenanceText({ started_at: 5, started_by: "Dana", reason: " Rewiring ", outlets_off: [3, 5], failed: [7] }, at => `day ${at}`);
  assert.deepEqual(m, { title: "In maintenance since day 5 by Dana", reason: "Rewiring", back: "Restore power switches on 2 outlets: 3, 5.", failed: "Failed: outlet 7." });
  assert.match(maintenanceText({ started_at: 5, outlets_off: [] }, String).back, /switches none on/);
  assert.equal(maintenanceText(null, String), null);
});

test("notes: what a person wrote, without the shared rack", () => {
  assert.equal(plainNotes(device.notes), "spare fuse in the drawer");
  assert.equal(plainNotes("shared:Rack-07"), "");
  assert.equal(plainNotes(null), "");
});

test("ports of a KVM: names, who is on one, what the KVM reports", () => {
  const map = deviceMap(lab(), operator), rows = portRows(map.kvmById.get("kvm1"), map);
  assert.deepEqual(rows.map(p => [p.n, p.name, p.server?.key || null, p.inUse, p.active]), [[1, "OPT11", "opt11", true, false], [2, "OPT12", "opt12", false, true], [3, "", null, true, false], [4, "", null, false, false]]);
  assert.equal(portsSentence(rows), "2 of 4 free, 1 active now");
  assert.equal(portsSentence(rows.slice(0, 1)), "No free port, 1 named");
  assert.equal(inUseText(rows), "OPT11 on port 1 and port 3");
  assert.equal(inUseText(rows.slice(3)), "");
  // Without an answer of the KVM nobody knows its marks: "no mark" is only said when it answered.
  assert.equal(markFreeWhy(rows, "online"), "");
  assert.equal(markFreeWhy(rows.slice(3), "online"), "No port is marked in use");
  assert.equal(markFreeWhy(rows.slice(3), "error"), "No port is marked in use");
  for (const reach of ["offline", "unavailable", "unknown"]) assert.equal(markFreeWhy(rows.slice(3), reach), "Its In use marks cannot be read now");
});

test("a name such as Spare is free, but it is shown as it was typed: here names are edited", () => {
  const spare = { ...device, labels: { ...device.labels, 2: "Spare", 6: "free" } };
  const { rows } = pduOf({ devices: [spare, kvmDevice], pduStatuses: { pdu1: { ...reading, outlets: outlets.map(o => (o.number === 2 ? { ...o, label: "Spare" } : o)) } } });
  assert.deepEqual([rows[1].name, rows[1].kind, rows[1].server], ["Spare", "free", null]);
  assert.deepEqual([rows[5].name, rows[5].kind], ["free", "unknown"], "a saved name that the reading lacks");
  assert.match(outletsSentence(rows), /1 free/);
  const map = deviceMap(lab({ kvmStatuses: { kvm1: { ...kvmReading, ports: kvmReading.ports.map(p => (p.number === 4 ? { ...p, label: "SPARE" } : p)) } } }), operator), ports = portRows(map.kvmById.get("kvm1"), map);
  assert.equal(ports[3].name, "SPARE");
  assert.equal(portsSentence(ports), "2 of 4 free, 1 active now");
});

test("before the first reading the window says what is known without one, never 'no reading'", () => {
  const map = deviceMap({ ...lab(), pduStatuses: {} }, operator), rows = outletRows(map.pduById.get("pdu1"), map);
  assert.ok(rows.length > 0 && rows.every(o => o.state === "unknown"));
  const waiting = outletsSentence(rows, { waiting: true }), read = outletsSentence(rows);
  assert.doesNotMatch(waiting, /reading|free|off/);
  assert.match(read, new RegExp(`${rows.length} without a reading`));
  assert.equal(OUTLET_STATE.waiting, "–");
  // Without a reading nobody knows whether something draws power there, so it is not called free either.
  assert.doesNotMatch(read, /free/);
});

test("the last write of a name: a mark in its row only for what failed or is on its way", () => {
  assert.deepEqual(syncMark({ status: "failed", reason: "timed out" }), { symbol: "!", tone: "bad", text: "Its name was not written to the device: timed out" });
  assert.equal(syncMark({ status: "pending" }).text, "Its name is being written to the device");
  assert.equal(syncMark({ status: "synced" }), null);
  assert.equal(syncMark(undefined), null);
  // A name that is never written is only marked in the comparison, with the reason.
  assert.equal(syncMark({ status: "skipped", reason: "outlet 30 does not exist" }), null);
  assert.equal(syncMark({ status: "skipped", reason: "outlet 30 does not exist" }, true).text, "Its name is not written to the device: outlet 30 does not exist");
  assert.equal(syncText({ synced: 22, pending: 0, failed: 1, skipped: 0 }), "22 written, 1 failed");
  assert.equal(syncText({ synced: 0, pending: 0, failed: 0, skipped: 0 }), "");
});

test("comparing the names on the device: what differs, what is the same, what is never written or was not read", () => {
  const rows = states => states.map((state, i) => ({ port: i + 1, state }));
  assert.equal(comparedWords(rows(["in_sync", "in_sync"])), "Every name on the device is the same as here.");
  assert.equal(comparedWords(rows(["differs", "in_sync"])), "1 name differs, 1 the same.");
  assert.equal(comparedWords(rows(["differs", "differs", "in_sync", "unknown"])), "2 names differ, 1 the same, 1 not read.");
  assert.equal(comparedWords(rows(["in_sync", "in_sync", "not_writable"])), "2 names are the same, 1 never written.");
  assert.equal(comparedWords(rows(["not_writable", "not_writable"])), "2 names are never written.", "nobody knows whether these differ, so nothing is said about it");
  assert.equal(comparedWords(rows(["unknown"])), "1 name could not be read.");
  const why = [{ port: "1", state: "in_sync", reason: "" }, ...[17, 18, 19].map(port => ({ port: String(port), state: "not_writable", reason: "Port is outside this device's port count" })), { port: "4", state: "not_writable", reason: "Port has two site labels" }];
  assert.deepEqual(neverWritten(why, "Outlet"), ["Outlets 17 to 19: Port is outside this device's port count", "Outlet 4: Port has two site labels"]);
  assert.deepEqual(neverWritten(undefined, "Port"), []);
});

test("writing names to the device: each one before and after, and an empty name is the device's own", () => {
  assert.equal(writeLine({ port: 5, device: "optn44", write: "optn45" }, "Outlet"), 'Outlet 5: "optn44" becomes "optn45"');
  assert.equal(writeLine({ port: 6, device: null, write: "" }, "Port"), "Port 6: an unknown name becomes the default name");
  assert.equal(writtenLine({ port: 5, status: "synced", device: "optn45" }, "Outlet"), 'Outlet 5: written as "optn45"');
  assert.equal(writtenLine({ port: 5, status: "pending" }, "Outlet"), "Outlet 5: on the way");
  assert.equal(writtenLine({ port: 5, status: "failed", reason: "the PDU did not answer" }, "Outlet"), "Outlet 5: failed: the PDU did not answer");
  assert.equal(writtenLine({ port: 5, status: "skipped" }, "Outlet"), "Outlet 5: not written");
});

test("an outlet that is off and has no name is counted by itself: somebody switched it off", () => {
  const rows = [{ kind: "server", serverKey: "opt11", state: "on" }, { kind: "dark", state: "off" }, { kind: "dark", state: "off" }, { kind: "free", state: "on" }];
  assert.equal(outletsSentence(rows), "2 of 4 on, 1 server, 2 off without a name, 1 free");
});

test("an outlet that is being power-cycled is neither off nor without a reading", () => {
  const { rows } = pduOf({ pduStatuses: { pdu1: { ...reading, outlets: outlets.map(o => (o.number === 1 || o.number === 3 ? { ...o, state: "cycling", watts: 0 } : o)) } } });
  assert.deepEqual([rows[0], rows[2]].map(o => [o.state, o.kind, OUTLET_STATE[o.state]]), [["cycling", "server", "Cycling"], ["cycling", "dark", "Cycling"]]);
  assert.match(outletsSentence(rows), /, 2 without a reading$/, "only the two without a reading are counted as such");
});

test("a PDU that answers and reports water or heat is not simply online", () => {
  const words = alarm => deviceWords({ kind: "pdu", name: "PDU-Rack-01", status: reading, alarm });
  assert.deepEqual([words(null).word, words(null).tone, words(null).say], ["Online", "ok", ""]);
  assert.deepEqual([words({ word: "Water leak", tone: "bad" }).word, words({ word: "Water leak", tone: "bad" }).tone, words({ word: "Water leak", tone: "bad" }).say], ["Water leak", "bad", "PDU-Rack-01 reports a water leak."]);
  assert.equal(words({ word: "38 °C", tone: "bad" }).say, "PDU-Rack-01 reports 38 °C.");
  // No answer now: the last alarm says nothing, what counts is that it does not answer.
  assert.equal(deviceWords({ kind: "pdu", name: "PDU-Rack-01", status: { reachable: false, error: "timed out" }, alarm: { word: "Water leak", tone: "bad" } }).word, "Offline");
});
