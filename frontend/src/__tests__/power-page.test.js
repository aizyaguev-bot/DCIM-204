// node --test src/__tests__/power-page.test.js
// The Power page's own logic (pages/powerModel.js) on the lab's real model (map/mapModel.js): the address, the filters
// and the search, where a new unit can be connected, the biggest consumers and the totals. Why an outlet cannot be
// switched is outletRules.js (outlet-rules.test.js); this page must use it and have no rules of its own.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildMap, shortPdu, wattsText } from "../map/mapModel.js";
import { ampsText, climate, connectList, consumers, countOutlets, FILTERS, findOutlets, floorsFor, focusSearch, loadsText, loadTone, logEntry, nameField, nameWidth, nearlyFull, outletReading, outletSays, outletWord,
  ownName, parsePower, pduState, pickOf, powerSearch, ranges, restText, spareWatts, stepOutlet, totalText, unnamedText, whole } from "../pages/powerModel.js";

const outlets = (n, given = {}) => Array.from({ length: n }, (_, i) => ({ number: i + 1, label: `Outlet ${i + 1}`, state: "on", watts: 0, current: 0, voltage: 230, ...given[i + 1] }));
const pdu = (id, name, rack, rest = {}) => ({ id, kind: "pdu", name, rack, notes: "", ip: `10.0.0.${id.slice(-1)}`, model: "PX", port_count: 0, labels: {}, enabled: true, ...rest });
const reading = (list, rest = {}) => ({ reachable: true, inlet_voltage: 230, total_watts: list.reduce((s, o) => s + (o.watts ?? 0), 0), watts_complete: list.every(o => o.watts != null), inlet_readings: [], outlets: list, error: null, ...rest });

// Two racks with a PDU each and a third PDU that two racks share.
function lab(change = {}) {
  const one = outlets(24, { 3: { label: "OPTN12", watts: 40 }, 5: { watts: 200 }, 7: { label: "KVM Power", watts: 17 }, 9: { label: "Spare", state: "off" }, 24: { label: "OPTN12 (PSU2)", watts: 30 } });
  const two = outlets(24, { 1: { label: "OPTN20 Dana Levi", state: "unknown", watts: null }, 12: { watts: 485 }, 13: { state: "unknown", watts: null } });
  const three = outlets(12, { 2: { label: "OPTN30", state: "off", watts: 0 } });
  const devices = [pdu("p1", "PDU-Rack-01", "Rack-01", { labels: { 3: "OPTN12", 7: "KVM Power", 24: "OPTN12 (PSU2)" } }), pdu("p2", "PDU-Rack-02", "Rack-02", { labels: { 1: "OPTN20 Dana Levi" } }),
    pdu("p3", "PDU-Rack-03/04", "Rack-03", { notes: "shared:Rack-04", labels: { 2: "OPTN30" } })];
  const port = (id, name, n, label) => ({ device_id: id, device_name: name, port: String(n), label });
  const row = (key, name, rack, slot, pduPorts) => ({ key, name, rack, slot, pdu: pduPorts, kvm: [] });
  return {
    devices, kvmStatuses: {}, hidden: new Set(), removed: null, owners: { optn12: "Dana" }, engineers: [], switches: {}, monitoring: { targets: [] }, rackItems: {}, chillers: { units: [] },
    pduStatuses: { p1: reading(one, { inlet_readings: [{ current: 1.5 }] }), p2: reading(two), p3: reading(three, { temperature: 26, humidity: 71, leak_detected: false }) },
    locations: { servers: [row("optn12", "OPTN12", "Rack-01", 1, [port("p1", "PDU-Rack-01", 3, "OPTN12"), port("p1", "PDU-Rack-01", 24, "OPTN12 (PSU2)")]),
      row("optn20 dana levi", "OPTN20 Dana Levi", "Rack-02", 1, [port("p2", "PDU-Rack-02", 1, "OPTN20 Dana Levi")]), row("optn30", "OPTN30", "Rack-03", 1, [port("p3", "PDU-Rack-03/04", 2, "OPTN30")])] },
    maintenance: { password_mode: "account", pdus: {}, log: [], protection: "ok", protected: { p1: [7] } },
    ...change,
  };
}
const map = buildMap(lab(), { operate: true });
const at = (m, id, n) => m.pduById.get(id).outlets.find(o => o.n === n);
const ids = hits => hits.map(h => h.id);

test("the address keeps the filter, the text and what is selected, and drops what is empty or unknown", () => {
  assert.deepEqual(parsePower("?tab=power&show=noname&focus=p1:3"), { show: "noname", focus: "p1:3" });
  assert.deepEqual(parsePower("?tab=power&show=nonsense"), { show: "", focus: "" });
  assert.equal(powerSearch("?tab=power&show=off&focus=p1:3", { show: "free", q: " rack " }), "?tab=power&show=free&focus=p1:3&q=rack");
  assert.equal(powerSearch("?tab=power&show=off&q=x", {}), "?tab=power");
  assert.equal(focusSearch("?tab=power", "p1:3"), "?tab=power&focus=p1:3");
  assert.equal(focusSearch("?tab=power&focus=p1:3&show=free", ""), "?tab=power&show=free");
});

test("a selection names an outlet, a PDU, the maintenance list, or something that is gone", () => {
  assert.deepEqual([pickOf(map, "p1:3").kind, pickOf(map, "p1:3").o.n], ["outlet", 3]);
  assert.equal(pickOf(map, "p1").pdu.name, "PDU-Rack-01");
  assert.equal(pickOf(map, "p1:99").kind, "pdu", "an outlet the PDU does not have falls back to the PDU");
  assert.equal(pickOf(map, "maintenance").kind, "maintenance");
  assert.equal(pickOf(map, "gone:3").kind, "missing");
  assert.equal(pickOf(map, ""), null);
});

test("every outlet is counted once, also on a PDU two racks share", () => {
  assert.deepEqual(countOutlets(map), { all: 60, noname: 2, noreading: 2, off: 2, free: 24 - 5 + 1 + 24 - 3 + 12 - 1 });
  assert.deepEqual(FILTERS.map(f => f.key), ["noname", "noreading", "off", "free"]);
});

test("what no PDU has said yet is not known, and never counted as 0 or called complete", () => {
  const silent = buildMap({ ...lab(), pduStatuses: {} });
  assert.deepEqual(countOutlets(silent), { all: silent.pdus.reduce((n, p) => n + p.outlets.length, 0), noname: null, noreading: silent.pdus.reduce((n, p) => n + p.outlets.length, 0), off: null, free: null });
  assert.equal(loadsText(silent), "Outlets without a name");
  assert.match(loadsText(map), /^\d+ outlets draw .+ without a name$/);
  const named = { loads: [], totals: { loadsWatts: null }, pdus: [{ outlets: [{ state: "on", kind: "named" }, { state: "unknown", kind: "unknown" }] }] };
  assert.equal(loadsText(named), "No outlet with a reading draws power without a name");
  assert.equal(loadsText({ ...named, pdus: [{ outlets: [{ state: "on", kind: "named" }] }] }), "Every outlet that draws power has a name");
});

test("an outlet whose power is not known is not counted as drawing power, and its watts are never added as 0", () => {
  const plain = value => value.replace(/\u00a0/g, " "), loads = (...watts) => watts.map((w, i) => ({ pduId: "p1", pduName: "PDU-Rack-01", n: i + 1, watts: w }));
  assert.equal(plain(unnamedText(loads(1200, 350))), "2 outlets draw 1.55 kW without a name");
  assert.equal(plain(unnamedText(loads(350))), "1 outlet draws 350 W without a name");
  assert.equal(plain(unnamedText(loads(1200, 350, null, null))), "2 outlets draw 1.55 kW without a name, 2 more without a power reading");
  assert.equal(unnamedText(loads(null, null, null)), "3 outlets are on without a name, their power is not known");
  assert.equal(unnamedText(loads(null)), "1 outlet is on without a name, its power is not known");
  assert.deepEqual([loads(30, 7), loads(37, null), loads(null, null)].map(l => plain(restText(l))), ["37 W", "at least 37 W", ""], "what the ones that are not listed draw");
  // PDU-Rack-01 without a value for any outlet: the lab has an outlet with 485 W without a name, and the ones that are on.
  const dark = lab(), quiet = buildMap({ ...dark, pduStatuses: { ...dark.pduStatuses, p1: reading(dark.pduStatuses.p1.outlets.map(o => ({ ...o, watts: null }))) } }, { operate: true });
  assert.match(plain(loadsText(quiet)), /^1 outlet draws 485 W without a name, \d+ more without a power reading$/);
  const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
  for (const file of ["../map/RackMap.jsx", "../map/DockList.jsx"]) assert.match(read(file), /unnamedText\(map\.loads\)/, `${file} says the same sentence`);
  assert.match(read("../pages/PowerBand.jsx"), /<b>\{restText\(loads\.slice\(shown\.length\)\)\}<\/b>/);
});

test("an outlet says on, off or no reading, and never 0 for a value that is missing", () => {
  assert.equal(outletReading(at(map, "p1", 5)), "200 W");
  assert.equal(outletReading(at(map, "p1", 9)), "Off");
  assert.equal(outletReading(at(map, "p2", 1)), "No reading");
  assert.equal(outletReading({ state: "on", watts: null }), "On");
  assert.equal(outletWord(at(map, "p1", 5)), "No name");
  assert.equal(outletWord(at(map, "p1", 1)), "Free");
  assert.equal(outletWord(at(map, "p2", 13)), "", "an outlet without a reading and without a name is not called free");
  assert.equal(outletSays(at(map, "p1", 5)), "Outlet 5, 200 W, no name, on");
  assert.equal(outletSays(at(map, "p1", 7)), "Outlet 7, 17 W, KVM Power, on, protected");
  assert.equal(outletSays(at(map, "p2", 13)), "Outlet 13, no reading");
  assert.equal(outletSays(at(map, "p1", 1)), "Outlet 1, free, on");
});

test("an outlet that is off and has no name is not free: somebody may have switched it off, and nothing says what hangs on it", () => {
  const data = lab();
  data.pduStatuses.p3.outlets[4].state = "off";
  const m = buildMap(data, { operate: true }), o = at(m, "p3", 5);
  o.kind = "dark";
  assert.deepEqual([outletWord(o), outletReading(o), outletSays(o)], ["No name", "Off", "Outlet 5, off, no name"]);
  const { off, noname, free } = countOutlets(m), before = countOutlets(map);
  assert.deepEqual([off, noname, free], [before.off + 1, before.noname, before.free - 1], "it counts as off; the ones without a name are those that draw power");
  assert.ok(!connectList(m).find(c => c.pdu.id === "p3").free.includes(5), "a new unit is not sent there");
  assert.deepEqual(ids(findOutlets(m, { q: "rack-04 no name" })), ["p3:5"]);
  assert.ok(!ids(findOutlets(m, { q: "free" })).includes("p3:5"));
  assert.deepEqual([outletWord(at(map, "p1", 9)), outletSays(at(map, "p1", 9))], ["Free", "Outlet 9, off, free"], "labelled Spare: somebody wrote that it is free");
});

test("an outlet that is on and has no name is not free while nobody can say what it draws", () => {
  const data = lab();
  data.pduStatuses.p3.outlets[4].watts = null;
  const m = buildMap(data, { operate: true }), o = at(m, "p3", 5), now = countOutlets(m), before = countOutlets(map);
  assert.deepEqual([outletWord(o), outletReading(o)], ["No name", "On"]);
  assert.deepEqual([now.noname, now.free, now.noreading], [before.noname + 1, before.free - 1, before.noreading]);
  assert.deepEqual(m.loads.at(-1), { pduId: "p3", pduName: "PDU-Rack-03/04", n: 5, watts: null }, "last in the list, without a number");
  assert.ok(!connectList(m).find(c => c.pdu.id === "p3").free.includes(5), "a new unit is not sent there");
  data.pduStatuses.p1.outlets[8] = { ...data.pduStatuses.p1.outlets[8], state: "on", watts: null };
  assert.equal(outletWord(at(buildMap(data, { operate: true }), "p1", 9)), "Free", "labelled Spare: somebody wrote that it is free");
});

test("an outlet that is being power-cycled is told as that, not as one without a reading", () => {
  const data = lab();
  Object.assign(data.pduStatuses.p3.outlets[1], { state: "cycling", watts: 0 });
  const m = buildMap(data, { operate: true }), o = at(m, "p3", 2), server = m.byKey.get("optn30");
  assert.deepEqual([o.kind, o.state, outletReading(o), outletSays(o, server)], ["server", "cycling", "Cycling", "Outlet 2, cycling, OPTN30"]);
  assert.equal(countOutlets(m).noreading, countOutlets(map).noreading);
  assert.deepEqual([server.power.state, wattsText(server), m.filters.find(f => f.key === "noreading").n], ["cycling", "Cycling", map.filters.find(f => f.key === "noreading").n], "the server's own line says it too");
  assert.deepEqual(ids(findOutlets(m, { q: "cycling" })), ["p3:2"]);
});

test("filters and the search find outlets; the text wins over the filter", () => {
  assert.equal(findOutlets(map, {}), null);
  assert.deepEqual(ids(findOutlets(map, { show: "noname" })), ["p1:5", "p2:12"]);
  assert.deepEqual(ids(findOutlets(map, { show: "noreading" })), ["p2:1", "p2:13"]);
  assert.deepEqual(ids(findOutlets(map, { q: "optn12", show: "off" })), ["p1:3", "p1:24"]);
  assert.deepEqual(ids(findOutlets(map, { q: "dana" })), ["p1:3", "p1:24", "p2:1"], "an owner and a name");
  assert.deepEqual(ids(findOutlets(map, { q: "rack-04 off" })), ["p3:2"], "a shared PDU is found by its second rack");
  assert.deepEqual(ids(findOutlets(map, { q: "no name" })), ["p1:5", "p2:12"]);
  assert.deepEqual(findOutlets(map, { q: "nothing here" }), []);
});

test("a bare number is an outlet's number or part of a name, not a piece of another number", () => {
  assert.deepEqual(ids(findOutlets(map, { q: "rack-02 12" })), ["p2:12"]);
  assert.deepEqual(ids(findOutlets(map, { q: "outlet 5" })), ["p1:5", "p2:5", "p3:5"]);
  assert.deepEqual(ids(findOutlets(map, { q: "Outlet 2" })), ["p1:2", "p2:2", "p3:2"], "not PDU-Rack-02, and not outlet 12 or 20");
  assert.deepEqual(ids(findOutlets(map, { q: "rack-02 outlet 1" })), ["p2:1"]);
  assert.deepEqual(ids(findOutlets(map, { q: "12" })), ["p1:3", "p1:12", "p1:24", "p2:12", "p3:12"]);
});

test("the arrows follow the numbers and the rows, from one PDU to the next", () => {
  const go = (pduId, n, key) => { const next = stepOutlet(map, { pduId, n }, key); return next && `${next.pduId}:${next.n}`; };
  assert.equal(go("p1", 12, "ArrowRight"), "p1:13");
  assert.equal(go("p1", 1, "ArrowLeft"), null);
  assert.equal(go("p1", 5, "ArrowDown"), "p1:17");
  assert.equal(go("p1", 17, "ArrowDown"), "p2:5");
  assert.equal(go("p2", 5, "ArrowUp"), "p1:17");
  assert.equal(go("p3", 5, "ArrowDown"), null);
  assert.equal(go("p3", 5, "ArrowUp"), "p2:17");
  assert.equal(go("p2", 5, "Home"), "p2:1");
  assert.equal(go("p2", 5, "End"), "p2:24");
  assert.deepEqual(stepOutlet(map, null, "ArrowDown"), { pduId: "p1", n: 1 });
  assert.equal(stepOutlet(buildMap(lab({ devices: [], pduStatuses: {} })), null, "ArrowDown"), null);
});

test("the current is measured or called about; what is left is worked out at the PDU's voltage", () => {
  const [one, two, three] = map.pdus;
  assert.equal(ampsText(one), "1.5 of 16 A");
  assert.equal(ampsText(three), "about 0.0 of 16 A");
  assert.equal(ampsText(two), "", "an outlet without a reading leaves the current unknown");
  assert.equal(Math.round(spareWatts(one)), Math.round(14.5 * 230));
  assert.equal(spareWatts(two), null);
  assert.deepEqual([loadTone(null), loadTone(0.5), loadTone(0.56), loadTone(0.81)], [null, null, "warn", "bad"]);
  assert.deepEqual([nearlyFull(null), nearlyFull(0.69), nearlyFull(0.7)], [false, false, true]);
});

test("a new unit goes where the most current is left; an unknown current is said, not guessed", () => {
  const list = connectList(map);
  assert.deepEqual(list.map(c => c.pdu.id), ["p3", "p1", "p2"]);
  assert.equal(list[1].free.length, 20);
  assert.equal(list[1].first, 1);
  assert.equal(list[2].amps, null);
  const shut = buildMap(lab({ maintenance: { password_mode: "account", pdus: { p3: { started_at: 1, started_by: "Dana", reason: "x", outlets_off: [1], failed: [] } }, log: [], protected: {} } }));
  assert.deepEqual(connectList(shut).map(c => [c.pdu.id, c.why]), [["p1", ""], ["p2", ""], ["p3", "in maintenance"]]);
  const gone = buildMap(lab({ pduStatuses: { ...lab().pduStatuses, p1: { reachable: false, outlets: [], error: "Cannot reach device" }, p2: { requestFailed: true, outlets: [], error: "HTTP 500" } } }));
  assert.deepEqual(connectList(gone).map(c => [c.pdu.id, c.why]), [["p3", ""], ["p1", "offline"], ["p2", "no reading now"]]);
});

test("a new server fits only in the rack its PDU belongs to, not in one that shares the PDU", () => {
  const free = pduId => floorsFor(map, map.pduById.get(pduId)).map(f => f.key);
  assert.deepEqual(free("p1"), map.racks.find(r => r.name === "Rack-01").floors.filter(f => !f.server).map(f => f.key));
  assert.ok(free("p1").length > 0 && !free("p1").includes(map.servers.find(s => s.key === "optn12").rack + ".1"), "the floor of OPTN12 is taken");
  assert.ok(map.pduById.get("p3").racks.includes("Rack-04") && free("p3").length > 0 && free("p3").every(key => key.startsWith("Rack-03.")));
  assert.deepEqual(floorsFor(map, { device: { rack: null } }), []);
});

test("the biggest consumers: a server with all its feeds, other equipment by its name, nothing without a value", () => {
  assert.deepEqual(consumers(map).map(c => [c.name, c.watts]), [["OPTN12", 70], ["KVM Power", 17]]);
  assert.equal(consumers(map, 1).length, 1);
});

test("the total says at least when a part is missing, how many PDUs answered and how many outlets are on", () => {
  assert.equal(totalText(map), "At least 772 W and 1.5 A, 56 of 60 outlets on");
  const full = lab();
  const only = { ...full, devices: [full.devices[2]], pduStatuses: { p3: full.pduStatuses.p3 } };
  assert.equal(totalText(buildMap(only)), "0 W and 0.0 A, 11 of 12 outlets on");
  const silent = lab({ pduStatuses: { p1: lab().pduStatuses.p1 } });
  assert.match(totalText(buildMap(silent)), /^At least 287 W and 1\.5 A from 1 of 3 PDUs, 23 of \d+ outlets on$/);
  assert.equal(totalText({ pdus: [{ watts: null, amps: null, outlets: [{ state: "on" }, { state: "off" }] }], totals: { watts: null, partial: true } }), "Load not known, 1 of 2 outlets on", "on or off is known, the watts are not");
  assert.equal(totalText(buildMap(lab({ pduStatuses: {} }))), "No reading yet from 3 PDUs");
  assert.equal(totalText(buildMap(lab({ devices: [], pduStatuses: {} }))), "");
});

test("a failed request is not offline, and a PDU that answers has nothing to explain", () => {
  const state = (status, rest) => pduState(buildMap(lab({ pduStatuses: { p1: status }, ...rest })).pduById.get("p1"));
  assert.equal(state({ reachable: false, outlets: [], error: "Cannot reach device" }).detail, "Does not answer: Cannot reach device");
  assert.equal(state({ requestFailed: true, outlets: [], error: "HTTP 500" }).word, "Could not be read");
  assert.equal(state(undefined).word, "No reading yet");
  assert.equal(state(reading(outlets(24), { error: "sensor" })).tone, "warn");
  assert.equal(pduState(map.pdus[0]), null);
  const off = lab(); off.devices[0].enabled = false;
  assert.equal(pduState(buildMap(off).pdus[0]).word, "Disabled");
});

test("temperature, humidity and a leak have the limits they always had", () => {
  assert.deepEqual(climate(map.pduById.get("p3")).map(c => [c.text, c.tone]), [["26 °C", "warn"], ["71 % humidity", "warn"]]);
  // A leak comes first, and all three have a short form that fits on one line.
  assert.deepEqual(climate({ temperature: 24, humidity: 70, leak: true }).map(c => [c.text, c.short || "", c.tone]), [["Water leak", "Leak", "bad"], ["24 °C", "", null], ["70 % humidity", "70 %", null]]);
  assert.deepEqual(climate({ temperature: 35.5, humidity: null, leak: null }).map(c => c.tone), ["bad"]);
  assert.deepEqual(climate(map.pduById.get("p1")), []);
});

test("free outlets are listed as ranges; a short list says how many more there are, and never drops one silently", () => {
  assert.equal(ranges([5, 1, 2, 3, 9, 10, 12]), "1–3, 5, 9, 10, 12");
  assert.equal(ranges([]), "");
  assert.equal(ranges([1, 2, 3, 5, 9, 10, 12], 6), "1–3, 5 and 3 more");
  assert.equal(ranges([1, 2, 3, 5, 9, 10, 12], 13), "1–3, 5, 9, 10 and 1 more");
  assert.equal(ranges([1, 2, 3, 5, 9, 10, 12], 17), "1–3, 5, 9, 10, 12");
  assert.equal(ranges([1, 2, 3], 1), "1–3", "the first group is always said");
});

test("a number keeps its unit; a PDU's short name drops only the common word", () => {
  assert.equal(whole("Room for about 2.87 kW more, if its limit is 16 A"), "Room for about 2.87\u00a0kW more, if its limit is 16\u00a0A");
  assert.equal(whole("3.7 of 16 A at 233 V, 26 °C, 40 % humidity"), "3.7 of 16\u00a0A at 233\u00a0V, 26\u00a0°C, 40\u00a0% humidity");
  assert.equal(whole("5 Amperes, 24 outlets"), "5 Amperes, 24 outlets");
  assert.deepEqual(["PDU-Rack-06/07", "pdu 3", "Raritan-05", "PDU"].map(shortPdu), ["Rack-06/07", "3", "Raritan-05", "PDU"]);
});

test("the width of a name is estimated for its cell: never too little by much, and close to the real type", () => {
  // Measured in NVIDIA Sans Bold, in em.
  const real = { "OPTN45 Eden Levi": 8.74, "optn29 Zlil Zigelboim": 10.09, "OPT174 SSD2nd": 7.87, "WWMM-1200": 6.69, "KVM-Switch-01": 7.72, "optn118 (old)": 6.47, Optn146: 4.23, "illi-1": 2.17 };
  for (const [name, width] of Object.entries(real)) assert.ok(nameWidth(name) >= width * .995 && nameWidth(name) <= width * 1.06, `${name}: ${nameWidth(name)} for ${width}`);
  assert.equal(nameWidth(""), 1, "never a division by nothing");
});

test("the page has no rules of its own for what may be switched: it asks outletRules.js, and it always asks a person first", () => {
  const read = name => readFileSync(new URL(`../pages/${name}`, import.meta.url), "utf8");
  const page = read("PowerPage.jsx"), band = read("PowerBand.jsx");
  assert.match(band, /import \{ maintenanceWhy, NEEDS_OPERATOR, outletWhy, turnOnAllWhy \} from "\.\.\/outletRules\.js";/);
  assert.match(page, /import \{ NEEDS_OPERATOR, outletsToTurnOn \} from "\.\.\/outletRules\.js";/);
  assert.match(band, /why=\{outletWhy\(a, rules\)\}/);
  assert.match(band, /why=\{turnOnAllWhy\(pdu, /);
  assert.doesNotMatch(read("powerModel.js"), /Operator|protected outlets cannot|in maintenance; restore/);
  // Every switch: the question (which names the server, the PDU and the outlet and reads it again), and only then the request.
  assert.match(page, /if \(!accepted\) return;[\s\S]*?act\.app\.outletAction\(pdu\.device, o\.n, action, true\)/);
  assert.match(page, /if \(!accepted\) return;[\s\S]*?act\.app\.turnOnAll\(pdu\.device, numbers\)/);
  assert.equal([...page.matchAll(/reread: \(\) => api\.getPduStatus\(pdu\.id\)/g)].length, 2);
  assert.doesNotMatch(page + band, /setOutletState|controlOutlet|window\.confirm|[\u0590-\u05FF]/);
  // What a name does to the lab, and what takes it back, are the Lab page's words and rules too (map/portName.js).
  assert.match(band, /import \{ portNameEffect, undoPortName \} from "\.\.\/map\/portName\.js";/);
  assert.match(band, /if \(state\.busy \|\| !typed \|\| effect\?\.refused\) return;/);
});

test("a name field with text in it never closes by itself, and a name saved elsewhere is shown before it is replaced", () => {
  const field = (typed, saved, more = {}) => nameField({ typed, saved, label: saved, open: false, operate: true, ...more });
  assert.deepEqual(field(null, ""), { editing: true, changed: false }, "an outlet without a name has its field open");
  assert.deepEqual(field(null, "OPTN12"), { editing: false, changed: false }, "a name is shown until Rename is pressed");
  assert.deepEqual(field(null, "OPTN12", { open: true }), { editing: true, changed: false });
  assert.deepEqual(field({ text: "Mine", base: "" }, ""), { editing: true, changed: false });
  assert.deepEqual(field({ text: "Mine", base: "" }, "Theirs"), { editing: true, changed: true }, "somebody else named it meanwhile");
  assert.deepEqual(field({ text: "Mine", base: "OPTN12" }, "", { label: "" }), { editing: true, changed: true }, "its name was cleared meanwhile");
  assert.deepEqual(field({ text: "Mine", base: "" }, "Outlet 5", { label: "" }), { editing: true, changed: false }, "a cleared name may be saved as the default one: still no name");
  assert.deepEqual(["Outlet 5", "outlet 5", "", null, " OPTN12 "].map(ownName), ["", "", "", "", "OPTN12"]);
  assert.equal(field(null, "", { operate: false }).editing, false, "a viewer has no field");
});

test("the maintenance log says what was done, to which PDU, and what failed", () => {
  assert.deepEqual(logEntry({ action: "shutdown", device_id: "p1", ok: 23, failed: 1, reason: "Rack rewiring" }, "PDU-Rack-01"),
    { what: "PDU-Rack-01 shut down", detail: "23 outlets, 1 failed", reason: "Rack rewiring", tone: "bad" });
  assert.deepEqual(logEntry({ action: "restore", device_id: "p9", ok: 1, failed: 0, reason: "" }), { what: "PDU p9 restored", detail: "1 outlet", reason: "", tone: null });
  assert.equal(logEntry({ action: "denied", device_id: "p1", reason: "restore" }, "PDU-Rack-01").what, "PDU-Rack-01: restore refused");
  assert.equal(logEntry({ action: "denied", device_id: "p1", reason: "shutdown" }, "PDU-Rack-01").tone, "warn");
});
