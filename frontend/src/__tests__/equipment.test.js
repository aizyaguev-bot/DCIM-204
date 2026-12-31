// node --test src/__tests__/equipment.test.js
// The Equipment page's own logic: its lists and their addresses, rows, columns, order, numbers, files and the choice of
// several (equipment/equipmentModel.js), and what it says about the past (equipment/pastModel.js).
import test from "node:test";
import assert from "node:assert/strict";
import { csvText, outletCountCandidates } from "../api/serversList.js";
import { newDeviceProblem } from "../devices/deviceEdit.js";
import { buildLabIndex } from "../lab/labIndex.js";
import { buildMap, devicesNeedLook, serversNeedLook } from "../map/mapModel.js";
import { BULK_MAX, byPower, canSelect, CHECKS, columnsFor, consoleShort, deviceStatus, drawnRows, emptyText, equipmentRows, fileColumns, fileName, filterRows, FREE_FILE, freeDevices, groupRows, knownParts, listHref, listNote, listParams, listRows, listTitle,
  listType, mapTarget, nextSort, noneText, pastOwner, racksText, railCounts, readView, rowLines, sortRows, toggleAll, toggleRow, unreadIn, withParams } from "../equipment/equipmentModel.js";
import { coolingVersions, entryNote, entryTarget, filterDeleted, filterLegacy, keptUntil, outletCountsQuestion, outletCountsText, portsText, purgeQuestion, removedNote, restoredResult, timeText, typeWord } from "../equipment/pastModel.js";

const STORE = "Storage-Main", DAY = 86400000, ago = days => new Date(Date.now() - days * DAY).toISOString();
const port = (id, name, n, label) => ({ device_id: id, device_name: name, port: String(n), label });
const place = (name, rack, u, pdu = [], kvm = [], rest = {}) => ({ key: name.toLowerCase(), name, rack, slot: u, pdu, kvm, drawn: rack ? { rack, u, auto: false } : null, dcim_ids: [name.toLowerCase()], removed: false, ...rest });
const outlet = (n, label, state = "on", watts = 0) => ({ number: n, label, state, watts });
const target = (key, status, rest = {}) => ({ id: `t-${key}`, server_key: key, name: key, status, host: `${key}.lab`, enabled: true, last_up_at: ago(0), pdu: [], kvm: [], ...rest });

// Two compute racks and the storage; a PDU that answers and one that does not; a KVM.
function lab(change = {}) {
  const p1 = (n, label) => port("p1", "PDU-Rack-01", n, label), p2 = (n, label) => port("p2", "PDU-Rack-02/10", n, label), k1 = (n, label) => port("k1", "KVM-Unit-1", n, label);
  return {
    devices: [
      { id: "p1", kind: "pdu", name: "PDU-Rack-01", ip: "192.0.2.1", rack: "Rack-01", model: "Raritan PDU", port_count: 0, notes: "", labels: { 1: "OPT11", 2: "OPT12", 13: "OPT13", 3: "KVM Power" } },
      { id: "p2", kind: "pdu", name: "PDU-Rack-02/10", ip: "192.0.2.2", rack: "Rack-02", model: "Raritan PDU", port_count: 0, notes: "old one, shared:Rack-10", labels: { 1: "OPT21" } },
      { id: "k1", kind: "kvm", name: "KVM-Unit-1", ip: "192.0.2.3", rack: "Rack-01", port_count: 4, labels: { 1: "OPT11", 2: "OPT21" } },
      { id: "r1", kind: "rack", name: "Rack-01", rack: "Rack-01", model: "Compute", labels: {} },
    ],
    pduStatuses: {
      p1: { reachable: true, inlet_voltage: 230, total_watts: 260, watts_complete: true, inlet_readings: [{ current: 8 }],
        outlets: [outlet(1, "OPT11", "on", 100), outlet(2, "OPT12", "off", 0), outlet(3, "KVM Power", "on", 40), outlet(4, "Outlet 4", "on", 120), outlet(5, "", "on", 0), outlet(6, "", "unknown", null), outlet(13, "OPT13", "on", 4)] },
      p2: { reachable: false, error: "Timed out", outlets: [] },
    },
    kvmStatuses: { k1: { reachable: true, ports: [{ number: 1, label: "OPT11", in_use: true, status: "active" }, { number: 2, label: "OPT21" }, { number: 3, label: "Port 3" }, { number: 4, label: "" }] } },
    maintenance: { password_mode: "account", pdus: {}, protected: {} },
    locations: { servers: [
      place("OPT11", "Rack-01", 1, [p1(1, "OPT11")], [k1(1, "OPT11")]), place("OPT12", "Rack-01", 2, [p1(2, "OPT12")]), place("OPT13", "Rack-01", 3, [p1(13, "OPT13")]),
      place("OPT21", "Rack-02", 1, [p2(1, "OPT21")], [k1(2, "OPT21")]), place("OPT99", null, null), place("OPT74", "Rack-01", 4, [], [], { removed: true }),
    ], empty_ports: { pdu: [], kvm: [] }, racks: ["Rack-01", "Rack-02", "Rack-10", STORE] },
    rackItems: {
      "Rack-01": [{ id: "u1", name: "BF3", type: "switch", u: 1, part_number: "900-9D3B6", serial_number: "MT2430", mac: "aa:bb:cc:dd:ee:ff" }, { id: "u4", name: "Rack level", type: "other", u: 0 }],
      [STORE]: [{ id: "s5", name: "=Spare", type: "nic", u: 5, last_seen_at: ago(45) }],
    },
    chillers: { units: [{ id: "c1", name: "Pump A", rack: "Rack-02", u: 1 }, { id: "c2", name: "Pump B", rack: null }] },
    owners: { opt11: "Dana Levi" }, switches: {}, engineers: [{ id: 1, name: "Dana Levi", active: true }], removed: { servers: [] }, hidden: new Set(["opt74"]),
    monitoring: { targets: [target("opt11", "up"), target("opt12", "down", { last_up_at: ago(20) }), target("opt13", "up"), target("opt21", "down", { last_up_at: ago(1) }), target("opt99", "up")] },
    ...change,
  };
}
const build = (role = "admin", data = lab()) => {
  const map = buildMap(data, { operate: role !== "viewer" }), index = buildLabIndex(data, role, { twin: false });
  return { data, map, index, rows: equipmentRows(index, map, data) };
};
const { map, index, rows } = build();
const at = uid => rows.find(r => r.uid === uid);
const names = list => list.map(r => r.name);
const list = (view, from = rows) => listRows(from, { show: null, types: [], ...view });

// ── lists and their addresses ──

test("every address of the old Manage page still names its list", () => {
  const read = (search, can) => { const v = readView(search, can); return [v.show, v.type]; };
  assert.deepEqual(read("?tab=inventory"), [null, ""]);
  assert.deepEqual(read("?tab=inventory&type=server"), [null, "server"]);
  assert.deepEqual(read("?tab=inventory&type=pdu,kvm"), [null, "pdu,kvm"], "the old Admin devices page");
  assert.deepEqual(read("?tab=inventory&type=server&show=no-location"), ["no-location", "server"], "the old Locations page");
  assert.deepEqual(read("?show=unplaced"), ["no-location", ""], "an alias of the first Manage page");
  assert.deepEqual(read("?show=removed"), ["deleted", ""]);
  for (const show of ["unreachable", "maybe-gone", "deleted", "no-location", "single-feed", "missing-kvm", "missing-pdu", "free-ports", "not-in-lm"]) assert.equal(readView(`?show=${show}`).show, show);
  assert.deepEqual(read("?show=nonsense&type=toaster"), [null, ""], "an unknown value filters nothing");
  assert.equal(readView("?show=deleted", { operate: false }).show, null, "a Viewer has no Deleted list");
});

test("the rack is part of the address, except while it belongs to the add-server dialog", () => {
  assert.equal(readView("?tab=inventory&rack=Rack-01").rack, "Rack-01");
  assert.equal(readView("?tab=inventory&add=server&rack=Rack-01&shelf=2").rack, "");
  assert.equal(listHref({ type: "pdu,kvm", rack: "Rack-01", q: " opt 1 " }), "/?tab=inventory&type=pdu,kvm&rack=Rack-01&q=opt+1");
  assert.deepEqual(listParams({ show: "maybe-gone" }), { show: "maybe-gone" }, "nothing empty in an address");
  assert.equal(withParams("?tab=inventory&open=dev:p1", { rack: "Rack-02", q: "" }), "?tab=inventory&open=dev:p1&rack=Rack-02", "the open window stays");
  assert.equal(withParams("?tab=inventory&type=server&q=x", { q: "" }), "?tab=inventory&type=server");
});

test("the order of a list is part of its address, and a link of the rail does not take it along to another list", () => {
  const read = search => readView(search).sort;
  assert.deepEqual([read("?tab=inventory&type=server&sort=-power"), read("?sort=owner"), read("?tab=inventory")], [{ key: "power", dir: -1 }, { key: "owner", dir: 1 }, { key: "", dir: 1 }]);
  assert.equal(withParams("?tab=inventory&type=server", { sort: "-power" }), "?tab=inventory&type=server&sort=-power");
  assert.equal(listHref({ type: "pdu", sort: "-power" }), "/?tab=inventory&type=pdu");
});

test("a list says what it is in plain words", () => {
  assert.equal(listTitle({ show: null, types: [] }), "All equipment");
  assert.equal(listTitle({ show: null, types: ["pdu", "kvm"] }), "PDUs and KVMs");
  assert.equal(listTitle({ show: null, types: ["server", "unit", "rack"] }), "Servers, units and racks");
  assert.equal(listTitle({ show: "missing-kvm", types: [] }), "No console port");
  assert.equal(listTitle({ show: "deleted", types: [] }), "Deleted items");
  for (const c of CHECKS) assert.doesNotMatch(`${c.label} ${c.title || ""} ${c.note} ${emptyText({ show: c.show, types: [] })}`, /[—·…→!]/, c.show);
});

// ── rows: the Lab page's own model ──

test("every record is one row, removed servers are none, and the numbers are the Lab page's", () => {
  assert.equal(rows.length, index.rows.filter(r => !r.problems.has("deleted")).length);
  assert.equal(at("server:opt74"), undefined);
  const counts = railCounts(rows);
  assert.equal(counts.types.server, map.totals.servers);
  assert.equal(counts.checks.unreachable, serversNeedLook(map).length + devicesNeedLook(map).length);
  assert.equal(counts.checks["free-ports"], map.totals.freeOutlets + map.totals.freePorts);
  assert.equal(counts.all, Object.values(counts.types).reduce((a, b) => a + b, 0));
  assert.deepEqual(names(list({ types: ["server"] })), map.servers.map(s => s.name), "in the lab's own order");
});

test("a value that is missing is said, never shown as 0", () => {
  assert.deepEqual(["opt11", "opt12", "opt21", "opt99"].map(k => at(`server:${k}`).powerText), ["100 W", "Off", "No reading", "No outlet"]);
  assert.equal(at("server:opt21").watts, null);
  assert.equal(at("dev:p2").powerText, "No reading");
  assert.equal(at("dev:p2").place, "Rack-02 and Rack-10", "a shared PDU names both racks");
  assert.equal(at("dev:p2").notes, "old one", "how a second rack is saved is no note");
  assert.equal(at("server:opt99").place, "");
  assert.equal(at("unit:u4").place, "Rack-01, whole rack", "a unit without a floor, in the words of its window");
  assert.equal(at("unit:s5").place, "Main storage, shelf 5");
});

// One more server in the made-up lab: its line in the list.
const withServer = (server, change = () => {}) => { const data = lab(); data.locations.servers.push(server); change(data); return build("admin", data).rows.find(r => r.uid === `server:${server.key}`); };

test("an outlet without a reading has no watts, whatever number its PDU sent with it", () => {
  const row = withServer(place("OPT16", "Rack-01", 4, [port("p1", "PDU-Rack-01", 16, "OPT16")]), d => { d.pduStatuses.p1.outlets.push(outlet(16, "OPT16", "unknown", 0)); });
  assert.deepEqual([row.powerText, row.watts, row.server.power.watts], ["No reading", null, 0], "not 0 W");
  assert.equal(new Map(fileColumns("server")).get("Power (W)")(row), "No reading");
  assert.equal(rowLines(row).right, "No reading");
});

test("a server that lost one of two feeds is on, and it is found under Off as well, as on the Lab page", () => {
  const two = [port("p1", "PDU-Rack-01", 16, "OPT16"), port("p1", "PDU-Rack-01", 17, "OPT16")], data = lab();
  data.locations.servers.push(place("OPT16", "Rack-01", 4, two)); data.pduStatuses.p1.outlets.push(outlet(16, "OPT16", "on", 80), outlet(17, "OPT16", "off", 0));
  const made = build("admin", data), row = made.rows.find(r => r.uid === "server:opt16"), servers = list({ types: ["server"] }, made.rows);
  assert.equal(row.powerText, "1 of 2 feeds off");
  assert.ok(byPower(servers, "on").includes(row) && byPower(servers, "off").includes(row));
  assert.equal(byPower(servers, "off").length, made.map.filters.find(f => f.key === "off").n, "the number of the Lab page's status line");
  assert.deepEqual(["Power (W)", "Marks"].map(h => new Map(fileColumns("server")).get(h)(row)), ["80", "1 of 2 feeds off"]);
});

test("two feeds with different owners or switch ports: all of them are said, found and in the file, the shown one first", () => {
  const feeds = [port("p1", "PDU-Rack-01", 16, "OPT53 (PSU1)"), port("p1", "PDU-Rack-01", 17, "OPT53 (PSU2)")];
  const row = withServer(place("OPT53", "Rack-01", 4, feeds, [], { dcim_ids: ["opt53 (psu1)", "opt53 (psu2)"] }), d => {
    Object.assign(d.owners, { "opt53 (psu1)": "Roy Cohen", "opt53 (psu2)": "Eden Levi" }); d.switches = { "opt53 (psu1)": { switch: "SW-1", port: "7" }, "opt53 (psu2)": { switch: "SW-2", port: "9" } }; });
  assert.deepEqual([row.owners[0], [...row.owners].sort()], [row.owner, ["Eden Levi", "Roy Cohen"]]);
  assert.deepEqual([...row.switches].sort(), ["SW-1:7", "SW-2:9"]);
  assert.match(rowLines(row).under, /^Rack-01, floor 4, (Eden Levi|Roy Cohen) \+1$/);
  for (const q of ["roy", "eden", "sw-1", "sw-2"]) assert.equal(filterRows([row], { q }).length, 1, q);
  const file = new Map(fileColumns("server"));
  assert.deepEqual([file.get("Owner")(row).split("; ").sort(), file.get("Switch port")(row).split("; ").sort()], [["Eden Levi", "Roy Cohen"], ["SW-1:7", "SW-2:9"]]);
  assert.deepEqual([at("server:opt11").owners, at("server:opt12").owners], [["Dana Levi"], []], "one owner is one, and none is none");
});

test("a server that is kept as a unit stands where the unit is", () => {
  const data = lab(); data.locations.servers.push(place("OPT300", null, null)); data.rackItems["Rack-02"] = [{ id: "u300", name: "OPT300", type: "computer", u: 2 }];
  const made = build("admin", data), row = made.rows.find(r => r.uid === "server:opt300");
  assert.deepEqual([row.open, row.place, row.floor, row.racks, row.mark], [{ kind: "unit", id: "u300" }, "Rack-02, floor 2", 2, ["Rack-02"], "Also a unit"]);
  assert.deepEqual(mapTarget(row), { kind: "floor", id: "Rack-02.2" });
  assert.ok(filterRows(made.rows, { rack: "Rack-02" }).includes(row), "and the rack's own list has it");
  assert.match(rowLines(row).under, /^Rack-02, floor 2, /);
});

test("beside a name there is one word; the file has the whole mark, and a reason is one plain sentence", () => {
  const data = lab(); data.maintenance.pdus = { p1: { reason: "New fan" } };
  const { rows: all } = build("admin", data), row = all.find(r => r.uid === "server:opt11"), pdu = all.find(r => r.uid === "dev:p1");
  assert.deepEqual([row.mark, row.marks, new Map(fileColumns("server")).get("Marks")(row)], ["Maintenance", ["Its PDU is in maintenance"], "Its PDU is in maintenance"]);
  assert.deepEqual([pdu.status.word, pdu.marks, pdu.mark], ["Maintenance", [], ""], "its status says it already");
  assert.equal(at("server:opt12").why, "PDU-Rack-01 outlet 2 is off");
  for (const r of rows) assert.doesNotMatch(`${r.why} ${r.gone} ${r.details}`, /[·—→]/, r.uid);
});

test("a PDU that does not answer needs a look and says why; one that is disabled does not", () => {
  assert.equal(at("dev:p2").look, true);
  assert.match(at("dev:p2").why, /Timed out/);
  assert.equal(at("dev:p1").look, false);
  const off = lab(); off.devices[1].enabled = false;
  const other = build("admin", off).rows.find(r => r.uid === "dev:p2");
  assert.equal(other.look, false);
  assert.equal(other.status.word, "Disabled");
  const unread = deviceStatus({ name: "X", enabled: true, reach: "unavailable", device: { kind: "pdu" } });
  assert.deepEqual([unread.word, unread.tone], ["No reading", "idle"], "a request of Lab Manager that failed says nothing about the device");
});

test("maybe gone says what is known: the power, and when it last answered", () => {
  assert.deepEqual(names(list({ show: "maybe-gone" })).sort(), ["=Spare", "OPT12", "OPT99", "PDU-Rack-02/10"]);
  assert.match(at("server:opt12").gone, /^Its outlet is off and last answered a ping on \d+ \w+ \d{4}$/);
  assert.match(at("server:opt99").gone, /^Only a ping monitor knows it/);
  assert.match(at("unit:s5").gone, /^Last scanned on /);
});

test("two servers that are pinged at one address say so", () => {
  const data = lab(); data.monitoring.targets[4].host = "OPT11.lab";
  const two = build("admin", data).rows;
  assert.equal(two.find(r => r.id === "opt99").addressNote, "OPT11 is checked at the same address");
  assert.equal(two.find(r => r.id === "opt12").addressNote, "");
});

// ── search, rack and power ──

test("a line names the PDU of an outlet only when it is not one of the server's own rack; the file always does", () => {
  const row = at("server:opt11");
  assert.deepEqual([row.outlets, row.brief, row.details], ["1", "Outlet 1, KVM 1 port 1", "PDU-Rack-01 outlet 1, KVM 1 port 1"]);
  const data = lab();
  data.locations.servers[0].pdu.push(port("p1", "PDU-Rack-01", 5, "OPT11"), port("p2", "PDU-Rack-02/10", 1, "OPT11"));
  const two = build("admin", data).rows.find(r => r.uid === "server:opt11");
  assert.deepEqual([two.outlets, two.away], ["Rack-01 1, Rack-01 5, Rack-02/10 1", true], "in the words of the Lab page's table");
  assert.equal(two.brief, "Outlets 1 and 5, PDU-Rack-02/10 outlet 1, KVM 1 port 1");
  data.locations.servers[0].pdu.pop(); data.devices.push({ ...data.devices.find(d => d.id === "p1"), id: "p1b", name: "PDU-Rack-01-B" }); data.locations.servers[0].pdu.push(port("p1b", "PDU-Rack-01-B", 5, "OPT11"));
  const both = build("admin", data).rows.find(r => r.uid === "server:opt11");
  assert.deepEqual([both.outlets, both.away], ["Rack-01 1, Rack-01 5, Rack-01-B 5", false], "two PDUs of one rack: the number alone would not say which");
  assert.equal(both.brief, "PDU-Rack-01 outlet 1, PDU-Rack-01 outlet 5, PDU-Rack-01-B outlet 5, KVM 1 port 1");
  assert.equal(csvText(fileColumns("server"), [two]).includes("PDU-Rack-02/10"), true);
});

test("the bar's text finds what it finds on the Lab page: a floor and its number are one thing", () => {
  const find = q => names(filterRows(list({ types: ["server"] }), { q }));
  assert.deepEqual(find("dana"), ["OPT11"]);
  assert.deepEqual(find("outlet 1"), ["OPT11", "OPT21"], "not outlet 13");
  assert.deepEqual(find("outlet 13"), ["OPT13"]);
  assert.deepEqual(find("mt2430"), ["OPT11"], "by the unit on its floor");
  assert.deepEqual(names(filterRows(rows, { q: "aa:bb:cc" })), ["OPT11", "BF3"], "a unit by its MAC address, and the server of its floor");
  assert.deepEqual(names(filterRows(rows, { q: "900-9d3b6" })), ["OPT11", "BF3"], "and by its part number");
  assert.deepEqual(names(filterRows(rows, { rack: "Rack-10" })), ["PDU-Rack-02/10"], "a PDU counts in every rack it feeds");
  assert.deepEqual(find("  LEVI   dana "), ["OPT11"], "in any case, order and number of spaces");
  assert.deepEqual(find(" "), find(""), "nothing typed leaves the list as it is");
  const hebrew = lab(); hebrew.chillers.units[1].name = "צ׳ילר נייד";
  assert.deepEqual(names(filterRows(build("admin", hebrew).rows, { q: "צ׳ילר" })), ["צ׳ילר נייד"], "a cooling unit, in Hebrew too");
});

test("the rail counts what each list would show with the rack and the text as they are", () => {
  const counts = railCounts(rows, { rack: "Rack-01", q: "opt" });
  assert.equal(counts.types.server, 3);
  assert.equal(counts.types.cooling, 0);
  assert.equal(railCounts(rows, { rack: "Rack-02" }).checks.unreachable, 2, "OPT21 and its PDU");
  assert.deepEqual(names(byPower(list({ types: ["server"] }), "unknown")), ["OPT21"]);
  assert.equal(byPower(rows, ""), rows);
});

// ── columns, order and groups ──

test("a list has the columns of its type, and an address only for who may see it", () => {
  const keys = (view, from = rows, operate = true) => { const v = { show: null, types: [], ...view }; return columnsFor(listRows(from, v), v, { operate }).map(c => c.key); };
  assert.deepEqual(keys({ types: ["server"] }), ["name", "status", "place", "owner", "power", "outlet", "console", "switch", "address", "unit"]);
  const viewer = build("viewer").rows;
  assert.ok(!keys({ types: ["server"] }, viewer, false).includes("address"));
  assert.ok(viewer.filter(r => r.server).every(r => !r.address && !/\.lab/.test(r.searchText)), "nor can a Viewer find it by typing it");
  assert.ok(keys({ types: ["pdu"] }, viewer, false).includes("address"), "a PDU's address was always shown");
  assert.deepEqual(keys({}, viewer, false), ["name", "type", "status", "place", "owner", "details"], "what is hidden from a Viewer is never said to be missing");
  assert.deepEqual(keys({ types: ["unit"] }), ["name", "kind", "place", "owner", "server", "pn", "sn", "mac", "seen"], "a column nobody has a value for is left out");
  assert.equal(keys({ show: "unreachable" })[3], "why");
  assert.equal(keys({ show: "maybe-gone" })[3], "gone");
  assert.deepEqual(keys({}), ["name", "type", "status", "place", "owner", "address", "details"]);
  assert.equal(listType(list({ show: "missing-kvm" }), { types: [] }), "server", "a list of servers is a list of servers, whatever put them there");
  assert.ok(!keys({ types: ["cooling"] }).includes("sn"), "cooling units have no serial number here");
  const numbered = lab(); numbered.chillers.units[0].serial_number = "CU-7";
  assert.ok(keys({ types: ["cooling"] }, build("admin", numbered).rows).includes("sn"), "as soon as one has it, it is shown");
});

test("a narrow window leaves out the switch port only, and the file still has it", () => {
  const view = { show: null, types: ["server"] }, own = listRows(rows, view), keys = tight => columnsFor(own, view, { operate: true, tight }).map(c => c.key);
  assert.deepEqual(keys(false).filter(k => !keys(true).includes(k)), ["switch"]);
  assert.ok(fileColumns("server").some(([h]) => h === "Switch port"));
});

test("a mark is what a person should know at once; a floor that was chosen automatically is said in the file", () => {
  const data = lab(); data.locations.servers[0].drawn = { rack: "Rack-01", u: 1, auto: true };
  const auto = build("admin", data).rows.find(r => r.uid === "server:opt11");
  assert.deepEqual(auto.marks, []);
  assert.equal(new Map(fileColumns("server")).get("Marks")(auto), "Automatic floor");
  assert.equal(at("server:opt11").details, "PDU-Rack-01 outlet 1, KVM 1 port 1", "the lists of several kinds say outlet and console port in short");
});

test("sorting puts what is missing last both ways, and a third click brings the lab's order back", () => {
  const servers = list({ types: ["server"] });
  const first = nextSort(null, "power"), second = nextSort(first, "power");
  assert.deepEqual([first, second, nextSort(second, "power")], [{ key: "power", dir: -1 }, { key: "power", dir: 1 }, { key: "", dir: 1 }], "a number starts with the largest");
  assert.deepEqual(nextSort(first, "name"), { key: "name", dir: 1 });
  assert.deepEqual(names(sortRows(servers, first)), ["OPT11", "OPT13", "OPT12", "OPT21", "OPT99"]);
  assert.deepEqual(names(sortRows(servers, second)), ["OPT12", "OPT13", "OPT11", "OPT21", "OPT99"]);
  assert.equal(names(sortRows(servers, { key: "owner", dir: -1 }))[0], "OPT11");
  assert.equal(sortRows(servers, { key: "", dir: 1 }), servers);
  // Names sort as people read them, two of the same keep the lab's order, and the list itself is not changed.
  const places = ["Rack-10", "Rack-2, floor 2", "Rack-2, floor 2"].map((place, order) => ({ name: `S${order}`, place, order }));
  assert.deepEqual(names(sortRows(places, { key: "place", dir: 1 })), ["S1", "S2", "S0"]);
  assert.deepEqual(names(places), ["S0", "S1", "S2"]);
});

test("everything is grouped by type in the lab's order, and one plain list in any other", () => {
  assert.deepEqual(groupRows(rows, { sort: null, types: [], show: null }).map(g => [g.label, g.rows.length]), [["Servers", 5], ["Units", 3], ["PDUs", 2], ["KVMs", 1], ["Racks", 3], ["Cooling units", 2]]);
  assert.equal(groupRows(rows, { sort: { key: "name", dir: 1 }, types: [], show: null }).length, 1);
  assert.equal(groupRows(list({ show: "maybe-gone" }), { sort: null, types: [], show: "maybe-gone" }).length, 1);
  assert.deepEqual(names(list({ types: ["rack"] })), ["Rack-01", "Rack-02", "Main storage"], "the storage after the racks, as on the map");
});

test("the sentence beside the heading adds up only what is known", () => {
  const note = (type, from = rows) => { const v = { show: null, types: [type] }; return listNote(v, listRows(from, v), type); };
  assert.equal(note("server"), "2 on, drawing 104 W at least, 1 without a power reading");
  assert.equal(listNote({ show: null, types: ["server"] }, rows.filter(r => r.server?.power.state === "unknown"), "server"), "1 without a power reading", "what is not known is not said to be off");
  assert.equal(listNote({ show: null, types: ["server"] }, rows.filter(r => r.server?.power.state === "off"), "server"), "None is on");
  assert.equal(note("pdu"), "260 W at least, 1 free outlet at least");
  assert.equal(note("unit"), "2 in racks, 1 in storage");
  assert.equal(note("cooling"), "1 not on a floor or a shelf");
  const moved = build("admin", lab({ chillers: { units: [{ id: "c1", name: "Pump A", rack: "Rack-02", u: 1 }, { id: "c3", name: "Pump C", rack: "Rack-99", u: 2 }] } })).rows, pump = moved.find(r => r.uid === "cooling:c3");
  assert.deepEqual([pump.mark, mapTarget(pump), note("cooling", moved)], ["Rack-99 is not in the lab", null, "1 not on a floor or a shelf"], "a rack that is gone is said, and nothing leads to it");
  assert.ok(listRows(moved, { show: "no-location", types: [] }).includes(pump));
  assert.equal(listNote({ show: "free-ports", types: [] }, list({ show: "free-ports" }), ""), "1 outlet and 2 console ports");
  const lonely = { show: "no-owner", types: [] };
  assert.match(listNote(lonely, list(lonely), "server"), /^Click the owner/);
  assert.equal(listNote(lonely, list(lonely), "server", { edit: false }), "", "no hint to click where nothing can be clicked");
});

// ── free ports ──

test("an outlet is free only when it has no name and draws nothing; one without a reading is not counted", () => {
  const [pdu] = freeDevices(list({ show: "free-ports" }), map).filter(d => d.row.type === "pdu");
  assert.deepEqual(pdu.cells.filter(c => c.free).map(c => c.n), [5]);
  const say = n => pdu.cells.find(c => c.n === n).why;
  assert.equal(say(1), "OPT11, on, 100 W");
  assert.equal(say(3), "KVM Power, on, 40 W");
  assert.equal(say(4), "Draws 120 W, but has no name");
  assert.equal(say(6), "No reading");
  assert.equal(pdu.unknown, 1);
  assert.match(csvText(FREE_FILE, [pdu]).split("\r\n")[1], /^PDU-Rack-01,PDU,Rack-01,1,5,1,p1$/);
});

test("a PDU without any reading has no number of free outlets, not 0", () => {
  const pdu = at("dev:p2"), free = new Map(fileColumns("pdu")).get("Free");
  assert.equal(pdu.unread, true);
  assert.equal(free(pdu), "No reading");
  assert.equal(free(at("dev:p1")), "1", "one with some readings counts what is known");
  assert.match(pdu.details, /none with a reading$/);
  assert.equal(rowLines(pdu).right, "");
  assert.equal(names(sortRows(list({ types: ["pdu"] }), { key: "free", dir: 1 }))[1], "PDU-Rack-02/10", "it goes last");
  assert.match(csvText(FREE_FILE, freeDevices([pdu], map)).split("\r\n")[1], /,No reading,,\d+,p2$/);
});

test("a device whose outlets or ports nobody has seen yet does not have 0 of them", () => {
  const data = lab();
  Object.assign(data.devices[1], { labels: {} }); Object.assign(data.devices[2], { labels: {}, port_count: 0 }); data.kvmStatuses.k1 = { reachable: false, error: "Timed out" };
  const made = build("admin", data), pdu = made.rows.find(r => r.uid === "dev:p2"), kvm = made.rows.find(r => r.uid === "dev:k1"), free = type => new Map(fileColumns(type)).get("Free");
  assert.deepEqual([pdu.unread, pdu.details, free("pdu")(pdu)], [true, "Its outlets are not known yet", "No reading"]);
  assert.deepEqual([kvm.unread, kvm.details, free("kvm")(kvm)], [true, "Its ports are not known yet", "No reading"]);
  assert.deepEqual([pdu, kvm].map(r => rowLines(r).right), ["", ""]);
  const note = row => listNote({ show: null, types: [row.type] }, [row], row.type);
  assert.equal(note(pdu), "No reading, no outlet is known to be free");
  assert.equal(note(kvm), "no port is known to be free, none known to be in use");
  assert.equal(railCounts([pdu, kvm]).checks["free-ports"], null, "and the rail has no number, not 0");
  assert.equal(note({ ...at("dev:k1"), free: 0 }), "no free port, 1 in use now", "one that was read and is full says so");
});

test("a KVM without a reading does not have 0 ports in use, in its file and in the order", () => {
  const data = lab();
  data.devices.push({ ...data.devices[2], id: "k2", name: "KVM-Unit-2" }, { ...data.devices[2], id: "k3", name: "KVM-Unit-3" });
  data.kvmStatuses.k2 = { reachable: false, error: "Timed out" }; data.kvmStatuses.k3 = { reachable: true, ports: [{ number: 1, label: "OPT11" }] };
  const kvms = listRows(build("admin", data).rows, { types: ["kvm"] }), used = new Map(fileColumns("kvm")).get("In use now");
  assert.deepEqual(kvms.map(r => [r.name, used(r)]), [["KVM-Unit-1", "1"], ["KVM-Unit-2", "No reading"], ["KVM-Unit-3", "0"]]);
  for (const dir of [1, -1]) assert.equal(names(sortRows(kvms, { key: "used", dir })).at(-1), "KVM-Unit-2", "what is not known goes last both ways");
});

test("an outlet that is off and has no name is not free: somebody may have switched it off", () => {
  const real = map.pduById.get("p1"), dark = { ...real, free: 1, dark: 1, outlets: real.outlets.map(o => (o.n === 5 ? { ...o, kind: "dark", state: "off" } : o)) };
  const [device] = freeDevices([{ ...at("dev:p1"), device: dark }], map), cell = device.cells.find(c => c.n === 5);
  assert.deepEqual([cell.free, cell.dark, cell.why, device.dark], [false, true, "Off, and has no name", 1]);
});

test("a part of the lab that was not read is unknown: no 0, no \"No owner\", no \"nothing needs a look\"", () => {
  const counts = change => { const data = lab(change), made = build("admin", data), known = knownParts(made.map, data); return { ...made, data, known, n: railCounts(made.rows, {}, known) }; };
  const owners = counts({ owners: null }), row = owners.rows.find(r => r.uid === "server:opt12");
  assert.equal(owners.n.checks["no-owner"], null);
  assert.equal(listRows(owners.rows, { show: "no-owner" }).length, 0);
  assert.equal(rowLines(row).under, "Rack-01, floor 2", "nobody is said to be missing");
  assert.equal(emptyText({ show: "no-owner", types: [] }, owners.known), "Nothing is known here yet: the owners are not read.");
  const monitors = counts({ monitoring: null });
  assert.deepEqual(["unreachable", "maybe-gone", "not-in-lm", "single-feed"].map(k => monitors.n.checks[k]), [null, null, null, 4]);
  assert.equal(emptyText({ show: "unreachable", types: [] }, monitors.known), "Nothing is known here yet: the ping monitors are not read.");
  // The list of PDUs and KVMs failed: no 0 PDUs, no 0 free ports, and nobody says that none is there.
  const devices = counts({ devices: [], devicesRead: false }), says = view => emptyText({ show: null, types: [], ...view }, devices.known);
  assert.deepEqual([devices.n.all, ...["pdu", "kvm", "rack", "server"].map(t => devices.n.types[t]), ...["free-ports", "unreachable", "single-feed"].map(k => devices.n.checks[k])], [null, null, null, null, 5, null, null, 4]);
  assert.deepEqual([says({ types: ["pdu"] }), says({ show: "free-ports" })], Array(2).fill("Nothing is known here yet: the PDUs and KVMs are not read."));
  const units = counts({ rackItems: null, chillers: null });
  assert.deepEqual([units.n.all, units.n.types.unit, units.n.types.cooling, units.n.types.server, units.n.checks["no-location"]], [null, null, null, 5, null]);
  const rack = units.rows.find(r => r.uid === "rack:Rack-01"), store = units.rows.find(r => r.uid === `rack:${STORE}`);
  assert.deepEqual([rack.units, rack.cooling, rack.servers], [null, null, 3]);
  if (store) assert.deepEqual([store.floors, store.floorsText], [null, ""], "nor is every shelf free");
  assert.deepEqual([unreadIn({ show: null, types: ["server"] }, units.known), unreadIn({ show: null, types: [] }, units.known)], ["", "the units"], "the servers were read, but not everything");
  assert.equal(emptyText({ show: "unreachable", types: [] }, knownParts(map, lab())), emptyText({ show: "unreachable", types: [] }));
});

test("a list that a filter made empty says which filter did it", () => {
  assert.equal(noneText({ rack: "Rack-08" }), "Rack-08 has nothing in this list.");
  assert.equal(noneText({ q: " opt ", rack: "Rack-08" }), "Nothing in this list matches “opt” in Rack-08.");
  assert.equal(noneText({ rack: "Rack-08", more: true }), "Nothing in this list matches these filters.");
});

test("an owner who can no longer be chosen is still said in the menu, with the reason", () => {
  const people = [{ id: 1, name: "Dana Levi", active: true }, { id: 2, name: "Roy Cohen", active: false }];
  assert.equal(pastOwner(people, "Dana Levi"), null, "she is among the others");
  assert.equal(pastOwner(people, ""), null);
  assert.deepEqual(pastOwner(people, "Roy Cohen"), { label: "Roy Cohen", note: "Inactive, so not offered any more" });
  assert.deepEqual(pastOwner(people, "DIEN NA"), { label: "DIEN NA", note: "Not in the list of engineers" }, "a name from before there was a list");
});

// ── choosing several ──

test("what a role may not delete is never chosen, by a tick, by a range or by the heading's box", () => {
  const { rows: all } = build("operator"), units = all.filter(r => r.type === "unit"), servers = all.filter(r => r.type === "server");
  assert.ok(units.every(canSelect));
  assert.ok(servers.every(r => !canSelect(r) && r.blocked === "Needs the Admin role"), "and the box says why");
  assert.deepEqual([...toggleAll(new Set(), all)], units.map(r => r.uid));
  const range = toggleRow(new Set([units[0].uid]), all, units[2].uid, servers[0].uid);
  assert.deepEqual([...range].sort(), units.map(r => r.uid).sort(), "the servers between them are left out");
  assert.equal(toggleRow(new Set([units[0].uid]), all, units[0].uid).size, 0);
  assert.equal(build("viewer").rows.some(canSelect), false);
});

test("at most 50 are chosen at once, and the heading's box takes back what it chose", () => {
  const many = Array.from({ length: 70 }, (_, i) => ({ uid: `unit:${i}`, target: { kind: "unit", id: String(i) }, blocked: "" }));
  const all = toggleAll(new Set(), many);
  assert.equal(all.size, BULK_MAX);
  assert.equal(toggleRow(all, many, "unit:69").size, BULK_MAX);
  assert.equal(toggleAll(all, many).size, 0);
  assert.deepEqual([...toggleAll(new Set(["server:x", "unit:1"]), many)], ["server:x"], "one that a filter hides stays chosen");
});

test("what a folded group holds is never chosen: the boxes, a range and the heading's box go by the lines that are drawn", () => {
  const groups = groupRows(rows, { sort: null, types: [], show: null }), uids = list => list.map(r => r.uid), of = (...types) => uids(rows.filter(r => types.includes(r.type)));
  assert.deepEqual(uids(drawnRows(groups, new Set())), uids(rows), "nothing folded: every line, in the order on the screen");
  // Servers and Units folded: the heading's box takes the other lines, and gives back only those.
  const drawn = drawnRows(groups, new Set(["server", "unit"])), all = toggleAll(new Set(), drawn);
  assert.deepEqual([...all], of("pdu", "kvm", "rack", "cooling"));
  assert.deepEqual([...toggleAll(new Set(["unit:u1", ...all]), drawn)], ["unit:u1"], "one that was chosen before its group was folded stays chosen");
  // Units folded: from the last server to the next line on the screen are two lines, not the units between them.
  const open = drawnRows(groups, new Set(["unit"])), last = of("server").at(-1), next = of("pdu")[0];
  assert.deepEqual([...toggleRow(new Set([last]), open, next, last)], [last, next]);
  assert.deepEqual([...toggleRow(new Set(["unit:u1"]), open, next, "unit:u1")], ["unit:u1", next], "a range does not start at a line that is folded now");
  assert.deepEqual(drawnRows(groups, new Set(groups.map(g => g.key))), []);
});

// ── to the map, on a phone, as a file ──

test("each record opens at its place on the map", () => {
  assert.deepEqual(mapTarget(at("server:opt11")), { kind: "server", id: "opt11" });
  assert.deepEqual(mapTarget(at("dev:p1")), { kind: "dev", id: "p1" });
  assert.deepEqual(mapTarget(at("unit:u1")), { kind: "floor", id: "Rack-01.1", unit: "u1" }, "with the unit itself: more may lie there");
  assert.deepEqual(mapTarget(at("unit:u4")), { kind: "rack", id: "Rack-01" });
  assert.deepEqual(mapTarget(at("rack:Rack-02")), { kind: "rack", id: "Rack-02" });
  assert.equal(mapTarget(at("cooling:c2")), null);
});

test("two lines say on a phone what the columns say", () => {
  assert.deepEqual(rowLines(at("server:opt11")), { under: "Rack-01, floor 1, Dana Levi", right: "100 W", more: "" });
  assert.equal(rowLines(at("server:opt99")).under, "Not on a rack, no owner");
  assert.match(rowLines(at("server:opt12"), { show: "maybe-gone" }).more, /last answered/, "the reason is there on a phone too");
  assert.equal(rowLines(at("unit:u1")).more, "P/N 900-9D3B6, S/N MT2430");
  assert.equal(consoleShort(at("server:opt11").server), "KVM 1 port 1");
});

test("a list's file has the columns of its type, and a name that looks like a formula is no formula", () => {
  const head = type => fileColumns(type).map(([h]) => h);
  assert.deepEqual(head("server").slice(0, 7), ["Name", "Status", "Status detail", "Rack", "Floor", "Owner", "Power (W)"]);
  for (const h of ["PDU", "Outlet", "PDU address", "KVM", "Console port", "Address"]) assert.ok(head("server").includes(h), h);
  const [, line] = csvText(fileColumns("server"), [at("server:opt21")]).split("\r\n");
  assert.match(line, /No reading/, "a missing reading is a word in the file, not 0");
  assert.match(csvText(fileColumns(""), [at("unit:s5")]), /"'=Spare"/);
  // A total that misses a part, and the power of a PDU that stands at each rack it feeds, say so in the file too.
  const marks = (type, row) => new Map(fileColumns(type)).get("Marks")(row), pdu = at("dev:p1"), rack = at("rack:Rack-01"), least = "Power at least: an outlet gave no reading";
  assert.deepEqual([marks("pdu", pdu), marks("pdu", { ...pdu, device: { ...pdu.device, partial: true } })], ["", least]);
  assert.deepEqual([marks("rack", { ...rack, watts: 106, partial: true, shared: true }), marks("rack", { ...rack, watts: null, partial: true, shared: true })], [`${least}; Power of a PDU that feeds another rack too`, ""]);
  assert.equal(fileName({ show: "maybe-gone", types: ["server"] }, "2026-12-28"), "lab-maybe-gone-server-2026-12-28.csv");
  assert.equal(fileName({ show: null, types: [] }, "2026-12-28"), "lab-equipment-2026-12-28.csv");
});

test("racks are named shortly, and a new one needs a name that is free", () => {
  assert.equal(racksText(["Rack-06", "Rack-07"]), "Rack-06 and Rack-07");
  assert.equal(racksText(["Rack-01", "Rack-02", "Rack-03", "Rack-04"]), "Rack-01 to Rack-04");
  assert.equal(racksText(["Rack-01", "Rack-03", "Rack-04"]), "Rack-01, Rack-03 and Rack-04");
  // Add, Rack opens the lab's own dialog for devices (devices/AddDeviceDialog.jsx): its rules.
  assert.equal(newDeviceProblem("rack", { name: "  " }, [], ["Rack-01"]).field, "name");
  assert.match(newDeviceProblem("rack", { name: "rack-01" }, [], ["Rack-01"]).text, /^Rack-01 exists already/);
  assert.equal(newDeviceProblem("rack", { name: "Rack-08" }, [], ["Rack-01"]), null);
});

// ── the past ──

const batch = { id: "b1", at: "2026-12-01T10:00:00Z", by: "dana", reason: "Broken PSU", entries: [{ kind: "server", id: "opt40", name: "OPT40", restorable: true }, { kind: "device", id: "p9", name: "PDU-9", restorable: false, why_not: "its address is in use" }, { kind: "unit", id: "u9", name: "CX7", restored_at: "2026-12-02T10:00:00Z" }] };

test("the Deleted list says what can come back, until when, and finds by name, person and reason", () => {
  assert.deepEqual(batch.entries.map(entryNote), ["", "Cannot be restored: its address is in use", `Restored on ${timeText("2026-12-02T10:00:00Z")}`]);
  assert.equal(keptUntil(batch), "1 Mar 2027");
  assert.deepEqual([{ kind: "device", name: "PDU-9" }, { kind: "device", name: "Kvm east" }, { kind: "device", name: "Old one" }, { kind: "cooling", name: "KVM pump" }].map(typeWord), ["PDU", "KVM", "PDU or KVM", "Cooling unit"]);
  assert.deepEqual(batch.entries.map(entryTarget), [{ kind: "server", id: "opt40" }, { kind: "dev", id: "p9" }, { kind: "unit", id: "u9" }]);
  assert.equal(entryTarget({ kind: "twin", id: "x" }), null);
  for (const q of ["opt40", "dana psu", "PDU-9", ""]) assert.equal(filterDeleted([batch], q).length, 1, q);
  assert.equal(filterDeleted([batch], "opt41").length, 0);
  assert.equal(filterLegacy([{ key: "opt1", name: "OPT1", reason: "sold" }], "sold").length, 1);
  assert.equal(portsText([{ kind: "pdu", device_name: "PDU-1", port: 3 }, { kind: "kvm", device_name: "KVM-1", port: 5 }]), "PDU-1 outlet 3, KVM-1 port 5");
});

test("a restore says what did not come back", () => {
  const plan = { items: [{ kind: "server", id: "opt40", name: "OPT40" }], consequences: { servers_restored: [{ key: "opt40", text: "OPT40" }], ports_not_restored: [{ text: "PDU-Rack-01 · outlet 3 now says OPT41 — not restored" }], units_to_storage: [{ text: "CX7 → Storage-Main (Rack-09 is gone)" }], notes: [] } };
  const { text, lost } = restoredResult(plan);
  assert.doesNotMatch(lost.join(" "), /[·—→]/);
  assert.equal(text, "Restored OPT40.");
  assert.deepEqual(lost, ["Not written back: PDU-Rack-01 outlet 3 now says OPT41.", "CX7 is in Main storage now, because Rack-09 is gone.", "Its rack place, switch port, owner and assignment did not come back."]);
  assert.deepEqual(restoredResult({ items: [{ kind: "unit", id: "u", name: "CX7" }], consequences: {} }).lost, []);
});

test("Delete for good asks, names everything it takes, and says it is final", () => {
  const one = purgeQuestion({ entries: [batch.entries[0]] }), all = purgeQuestion(batch);
  assert.equal(one.title, "Delete OPT40 for good?");
  assert.match(one.impact, /^It cannot be restored after this/);
  assert.equal(all.targets.length, 3);
  assert.deepEqual(all.targets, ["Server OPT40", "PDU-9", "Unit CX7 (restored)"]);
  assert.match(all.impact, /^One of them is still deleted and cannot be restored after this/, "one was restored, and one cannot come back at all");
  assert.match(purgeQuestion({ entries: batch.entries.slice(0, 1).concat({ kind: "rack", id: "Rack-9", name: "Rack-9" }) }).impact, /^They cannot be restored after this/);
  assert.match(purgeQuestion({ entries: [batch.entries[2]] }).impact, /stays in the lab/);
  assert.equal(one.tone, undefined, "the confirmation's own danger colour");
});

test("the earlier places of the cooling units: what each save changed, and what a restore leaves alone", () => {
  const units = [{ id: "c1", name: "Pump A", rack: "Rack-02", u: 1 }, { id: "c2", name: "Pump B", rack: null, u: null }, { id: "c3", name: "New", rack: null, u: null }];
  const versions = [{ revision: 7, at: "2026-12-20T10:00:00Z", by: "dana", units: 2, places: [{ id: "c1", name: "Pump A", rack: "Rack-01", u: 2 }, { id: "c2", name: "Pump", rack: null, u: null }], removed: [] },
    { revision: 5, at: "2026-12-19T10:00:00Z", units: 3, places: [{ id: "c1", name: "Pump A", rack: "Rack-01", u: 2 }, { id: "c2", name: "Pump", rack: null, u: null }, { id: "c9", name: "Old", rack: "Rack-01", u: 1 }], removed: [{ id: "c9", name: "Old" }] }];
  const [last, before] = coolingVersions(versions, units);
  assert.deepEqual(last.changes, ["Pump A moved from Rack-01, floor 2 to Rack-02, floor 1", "Pump was renamed Pump B", "New was added without a rack"]);
  assert.deepEqual([last.head, last.kept, last.missing.length], ["The last save", 1, 0]);
  assert.deepEqual([before.head, before.changes, before.missing.map(u => u.id)], ["Later saves", ["Old was left out (Rack-01, floor 1)"], ["c9"]]);
  assert.deepEqual(coolingVersions(null, null), []);
});

test("a removed server's name is still on an outlet only when it is there now", () => {
  const ports = [{ device_id: "p1", device_name: "PDU-Rack-01", kind: "pdu", port: "1" }, { device_id: "p1", device_name: "PDU-Rack-01", kind: "pdu", port: "4" }, { device_id: "k1", device_name: "KVM-Unit-1", kind: "kvm", port: "1" }];
  const devices = [{ id: "p1", labels: { 1: "OPT11 (PSU1)", 4: "Outlet 4" } }, { id: "k1", labels: {} }], server = { key: "opt11", name: "OPT11", active: true, ports, reason: "Sold" };
  assert.equal(removedNote(server, devices), "Its name is still on PDU-Rack-01 outlet 1. Its name was on PDU-Rack-01 outlet 4, KVM-Unit-1 port 1. Sold");
  assert.equal(removedNote({ ...server, active: false, reason: "" }, []), "Shown again: its name is on a new port. Its name was on PDU-Rack-01 outlet 1, PDU-Rack-01 outlet 4, KVM-Unit-1 port 1", "nothing is claimed without the devices");
  assert.equal(removedNote({ key: "opt11", ports: [] }, devices), "");
});

test("saving the outlet counts asks first and says that names may then be written to the PDUs", () => {
  const fixes = outletCountCandidates(lab().devices, lab().pduStatuses);
  assert.deepEqual(fixes, [{ id: "p1", name: "PDU-Rack-01", count: 7 }], "one that gives no reading has no count to save");
  const asked = outletCountsQuestion(fixes);
  assert.equal(asked.title, "Save the outlet count of PDU-Rack-01?");
  assert.deepEqual(asked.targets, ["PDU-Rack-01: 7 outlets"]);
  assert.match(asked.impact, /^Add server then offers their free outlets even while they do not answer\..*write its outlet names to these PDUs/);
  assert.deepEqual(outletCountsText([{ name: "A", count: 24 }, { name: "B", error: "it is in maintenance" }]), { tone: "bad", text: "A has 24 outlets. B was not saved: it is in maintenance" });
});
