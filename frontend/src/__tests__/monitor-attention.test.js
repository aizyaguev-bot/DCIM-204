import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildMap, kw } from "../map/mapModel.js";
import { MONITOR_FILTERS, consoleCell, findRows, linkState, monitorRows, powerCell } from "../monitor/monitorModel.js";
import { attentionReasons, deviceProblems, hasDeviceFailure, isUnlinked, matchesMonitorFilter, needsAttention } from "../monitorAttention.js";

// Ping Monitor's "Needs attention": a problem of the server itself, never a KVM that only lists the port, a monitor
// with no link, or a PDU / KVM whose own check failed (that is one problem of the device, listed once).
const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const link = (device, port, status, detail = "") => ({ device_id: device, device_name: device.toUpperCase(), device_ip: "192.0.2.1", port: String(port), status, detail, checked_at: "2026-12-23T08:00:00Z" });
const target = (name, status, pdu = [], kvm = []) => ({ id: name, name, status, pdu, kvm });
const TIMEOUT = "Connection timeout: the VM could not establish a connection to the device API.";

test("a reachable server with a live outlet and an unverified KVM port needs no attention", () => {
  const ok = target("opt41", "up", [link("pdu4", 3, "on")], [link("kvm1", 5, "configured")]);
  assert.deepEqual(attentionReasons(ok), []);
  assert.equal(needsAttention(ok), false);
  for (const kvm of ["active", "idle", "configured", "unknown", "pending", "disabled"]) assert.equal(needsAttention(target("a", "up", [link("pdu4", 1, "on")], [link("kvm1", 1, kvm)])), false, kvm);
  for (const pdu of ["on", "cycling", "unknown", "pending", "disabled"]) assert.equal(needsAttention(target("a", "up", [link("pdu4", 1, pdu)], [])), false, pdu);
});

test("no link at all is no fault: it has its own filter", () => {
  const bare = target("opt50", "up");
  assert.equal(needsAttention(bare), false);
  assert.equal(isUnlinked(bare), true);
  assert.equal(isUnlinked(target("a", "up", [link("pdu4", 1, "on")], [])), true, "no KVM port");
  assert.equal(isUnlinked(target("a", "up", [link("pdu4", 1, "on")], [link("kvm1", 1, "configured")])), false);
  assert.equal(isUnlinked({ id: "x", name: "x", status: "up" }), true, "missing lists read as no links");
});

test("the server's own problems are counted, each with its reason", () => {
  assert.deepEqual(attentionReasons(target("a", "down")), ["No ping reply"]);
  assert.deepEqual(attentionReasons(target("a", "error")), ["Ping probe error"]);
  assert.deepEqual(attentionReasons(target("a", "stale")), ["Ping check overdue"]);
  assert.deepEqual(attentionReasons(target("a", "unconfigured")), ["No address to ping"]);
  assert.deepEqual(attentionReasons(target("a", "pending")), [], "a first check that has not run yet is no problem");
  assert.deepEqual(attentionReasons(target("a", "up", [link("pdu4", 7, "off")])), ["PDU outlet off (PDU4 outlet 7)"]);
  assert.deepEqual(attentionReasons(target("a", "up", [], [link("kvm2", 3, "empty")])), ["KVM port has no target (KVM2 port 3)"]);
  // a second feed that is off is a problem even when the first is on
  assert.equal(needsAttention(target("a", "up", [link("pdu4", 1, "on"), link("pdu5", 1, "off")])), true);
  assert.deepEqual(attentionReasons(target("a", "down", [link("pdu4", 7, "off")])), ["No ping reply", "PDU outlet off (PDU4 outlet 7)"]);
});

test("a paused monitor is never counted", () => {
  const paused = target("a", "paused", [link("pdu4", 1, "off"), link("pdu5", 2, "error", TIMEOUT)]);
  assert.equal(needsAttention(paused), false);
  assert.deepEqual(deviceProblems([paused]), []);
  assert.equal(matchesMonitorFilter(paused, "device"), false);
  assert.equal(matchesMonitorFilter(paused, "paused"), true);
});

test("a PDU or KVM whose check failed is one device problem, not one per server", () => {
  const servers = [
    target("opt1", "up", [link("pdu5", 1, "error", TIMEOUT)], [link("kvm1", 1, "configured")]),
    target("opt2", "up", [link("pdu5", 2, "error", TIMEOUT)]),
    target("opt3", "down", [link("pdu5", 3, "error", TIMEOUT), link("pdu10", 4, "stale", "The last observation is overdue.")]),
    target("opt4", "up", [link("pdu4", 4, "on")], [link("kvm3", 2, "error", "Device authentication failed.")]),
  ];
  assert.equal(servers.filter(needsAttention).length, 1, "only the server that does not answer ping");
  assert.deepEqual(servers.map(hasDeviceFailure), [true, true, true, true]);
  const problems = deviceProblems(servers);
  // an overdue observation (pdu10) is not a failed device: it comes with overdue ping checks and the page's notice
  assert.deepEqual(problems.map(p => [p.kind, p.device_id, p.servers]), [
    ["kvm", "kvm3", ["opt4"]],
    ["pdu", "pdu5", ["opt1", "opt2", "opt3"]],
  ]);
  assert.equal(problems[1].detail, TIMEOUT, "its explanation, once");
  assert.equal(problems[1].device_name, "PDU5");
  assert.equal(problems[1].checked_at, "2026-12-23T08:00:00Z");
  assert.deepEqual(deviceProblems(), []);
  assert.deepEqual(deviceProblems([target("a", "up", [link("pdu4", 1, "on")])]), []);
});

test("one server on two ports of a failed device is listed once; a stalled monitor lists no device", () => {
  const twice = target("opt9", "up", [link("pdu7", 1, "error", TIMEOUT), link("pdu7", 2, "error", TIMEOUT)]);
  const all = deviceProblems([twice]);
  assert.equal(all.length, 1);
  assert.deepEqual([all[0].detail, all[0].servers], [TIMEOUT, ["opt9"]]);
  // every observation overdue (the monitor stopped): the servers are counted by their overdue ping, no device is listed
  const stalled = [target("a", "stale", [link("pdu1", 1, "stale")], [link("kvm1", 1, "stale")]), target("b", "stale", [link("pdu1", 2, "stale")])];
  assert.deepEqual(deviceProblems(stalled), []);
  assert.deepEqual(stalled.map(needsAttention), [true, true]);
  assert.deepEqual(stalled.map(hasDeviceFailure), [false, false]);
});

test("the table filter: all, attention, device, unlinked, or a ping status", () => {
  const down = target("a", "down", [link("pdu4", 1, "on")], [link("kvm1", 1, "configured")]);
  const failed = target("b", "up", [link("pdu5", 1, "error", TIMEOUT)], [link("kvm1", 2, "configured")]);
  const bare = target("c", "up");
  const all = [down, failed, bare];
  const names = filter => all.filter(t => matchesMonitorFilter(t, filter)).map(t => t.name);
  assert.deepEqual(names("all"), ["a", "b", "c"]);
  assert.deepEqual(names(""), ["a", "b", "c"]);
  assert.deepEqual(names("attention"), ["a"]);
  assert.deepEqual(names("device"), ["b"]);
  assert.deepEqual(names("unlinked"), ["c"]);
  assert.deepEqual(names("up"), ["b", "c"]);
  assert.deepEqual(names("down"), ["a"]);
  assert.deepEqual(names("paused"), []);
});

test("Ping Monitor uses the shared rules, lists a failed device once and keeps a row's explanation in its tooltip", () => {
  const page = read("../pages/MonitoringView.jsx"), model = read("../monitor/monitorModel.js");
  assert.match(page, /import \{ deviceProblems \} from "\.\.\/monitorAttention\.js";/);
  assert.match(model, /import \{ attentionReasons, matchesMonitorFilter \} from "\.\.\/monitorAttention\.js";/);
  // the filters answer what the shared rules answer, and a filter's number is the number of its lines
  const failed = target("b", "up", [link("pdu5", 1, "error", TIMEOUT)], [link("kvm1", 2, "configured")]);
  const targets = [target("a", "down", [link("pdu4", 1, "on")], [link("kvm1", 1, "configured")]), failed, target("c", "up"), target("d", "up", [link("pdu4", 2, "off")], [link("kvm1", 3, "configured")]),
    target("e", "pending", [link("pdu4", 3, "unknown")], [link("kvm1", 4, "unknown")]), target("f", "paused", [link("pdu5", 2, "error", TIMEOUT)])];
  const rows = monitorRows({ targets });
  for (const key of ["attention", "device", "unlinked"]) assert.deepEqual(findRows(rows, { show: key }).map(r => r.id).sort(), targets.filter(t => matchesMonitorFilter(t, key)).map(t => t.id), key);
  assert.deepEqual(findRows(rows, { show: "attention" }).map(r => r.id).sort(), targets.filter(needsAttention).map(t => t.id));
  assert.match(page, /const counts = key => rows\.filter\(monitorFilter\(key\)\.test\)\.length;/);
  assert.deepEqual(["attention", "device", "unlinked"].map(key => MONITOR_FILTERS.find(f => f.key === key).label), ["Need a look", "On a PDU or KVM that could not be read", "No PDU or KVM link"]);
  assert.doesNotMatch(page + model, /"pending"\]\.includes\(t\.status\)/, "the old rule (everything unverified needs attention) is gone");
  // a failed device: one list, one place
  assert.equal(page.match(/deviceProblems\(targets\)/g).length, 1);
  assert.equal(page.match(/<DeviceProblems devices=\{failing\}/g).length, 1);
  assert.match(read("../monitor/DeviceProblems.jsx"), /data-device-problems=""/);
  // a row has the explanation in its tooltip only; the details beside the list print it
  const table = read("../monitor/MonitorTable.jsx"), details = read("../components/monitoring/MonitorDetails.jsx");
  assert.doesNotMatch(table, /\.detail\b/, "the list never prints an explanation");
  assert.match(table, /data-c="power" title=\{c\.tip \|\| undefined\}/);
  assert.match(table, /data-c="console" title=\{tip \|\| undefined\}/);
  assert.equal(powerCell(rows.find(r => r.id === "b"), { timeZone: "UTC", now: Date.parse("2026-12-23T09:00:00Z") }).tip, `PDU5 outlet 1: Could not be read. ${TIMEOUT} Checked 08:00.`, "a row still has it in its tooltip");
  assert.match(details, /\{link\.detail && <small>\{link\.detail\}<\/small>\}/);
  assert.deepEqual(linkState("kvm", "configured"), { word: "Set up, no live state", tone: null }, "no fault, so not amber");
  assert.equal(consoleCell(rows.find(r => r.id === "a")).tone, null);
});

test("the Lab page: a server without a power reading is always counted in sight, and a total that misses a reading says so", () => {
  const server = (name, n) => ({ key: name.toLowerCase(), name, rack: "Rack-01", slot: n, drawn: { rack: "Rack-01", u: n, auto: false }, dcim_ids: [name.toLowerCase()], removed: false,
    pdu: [{ device_id: "p1", device_name: "PDU-Rack-01", port: String(n), label: name }], kvm: [] });
  const lab = (second, complete) => buildMap({
    devices: [{ id: "p1", kind: "pdu", name: "PDU-Rack-01", rack: "Rack-01", port_count: 0, labels: { 1: "OPT11", 2: "OPT12" } }], locations: { servers: [server("OPT11", 1), server("OPT12", 2)], empty_ports: { pdu: [], kvm: [] }, racks: [] },
    pduStatuses: { p1: { reachable: true, total_watts: 1000, watts_complete: complete, outlets: [{ number: 1, label: "OPT11", state: "on", watts: 1000 }, { number: 2, label: "OPT12", ...second }] } }, kvmStatuses: {}, maintenance: { pdus: {}, protected: {} },
    rackItems: {}, chillers: { units: [] }, owners: {}, switches: {}, engineers: [], removed: { servers: [] }, hidden: new Set(), monitoring: { targets: ["opt11", "opt12"].map(key => ({ id: key, server_key: key, name: key, host: key, status: "up", pdu: [], kvm: [] })) },
  }, { operate: true });
  const line = read("../map/StatusLine.jsx"), first = /^  const first = (.+);$/m.exec(line);
  assert.ok(first, "StatusLine.jsx chooses the counts that are in sight");
  assert.match(line, /\{first\.map\(chip\)\}/);
  assert.match(line, /<b>\{f\.n \?\? "–"\}<\/b> \{f\.word\}/, "a count nobody could make is no 0");
  const inSight = map => new Function("map", "state", `return ${first[1]};`)(map, { show: "" }).map(f => `${f.n ?? "–"} ${f.word}`);
  const missing = lab({ state: "unknown", watts: null }, false), all = lab({ state: "on", watts: 40 }, true);
  assert.deepEqual(inSight(missing), ["0 no reply", "0 check failed", "0 no address", "1 no power reading"], "every server answers, and the line still says what is not known");
  assert.deepEqual(inSight(all), ["0 no reply", "0 check failed", "0 no address", "0 no power reading"]);
  assert.deepEqual([missing.pdus[0].partial, missing.totals.partial, all.pdus[0].partial, all.totals.partial], [true, true, false, false]);
  // The kW of a PDU that left a reading out: "1.0 kW+" on the map, "1.0 kW at least" in the band under it.
  const strip = /^  const watts = (.+);$/m.exec(read("../map/RackMap.jsx").slice(read("../map/RackMap.jsx").indexOf("const PduStrip = "))), band = /const watts = (pdu\.watts == null \? "" : `[^`]*`),/.exec(read("../map/DockDevice.jsx"));
  assert.ok(strip && band, "RackMap.jsx and DockDevice.jsx write a PDU's kW");
  const says = pdu => [strip, band].map(m => new Function("pdu", "kw", `return ${m[1]};`)(pdu, kw));
  assert.deepEqual(says(missing.pdus[0]), [`${kw(1000)}+`, `${kw(1000)} at least`]);
  assert.deepEqual(says(all.pdus[0]), [kw(1000), kw(1000)]);
});
