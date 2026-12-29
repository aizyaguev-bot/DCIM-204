// node --test src/__tests__/console-model.test.js
// The console screens' own logic (console/consoleModel.js) on the lab's real model (map/mapModel.js): the console that is
// open, the servers beside it, what its viewer answered, and the ports of the Consoles page. Then what the two screens
// promise and only their source can show: who asks, who fetches, and how the viewer's frame is made. Made-up names only.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildMap } from "../map/mapModel.js";
import { undoPortName } from "../map/portName.js";
import { clearText, consoleGroups, consoleRows, consolesSearch, feedText, freeText, IN_USE, inUseText, kvmPlace, NO_PORT, openConsole, ownerText, placeOf, portsInUse, portText, rackSpan, rowsOf,
  shownOnLab, stepRow, viewerProblem } from "../console/consoleModel.js";

const STORE = "Storage-Main";
const port = (id, name, n, label) => ({ device_id: id, device_name: name, port: String(n), label });
const row = (name, rack, u, pdu = [], kvm = [], rest = {}) => ({ key: name.toLowerCase(), name, rack, slot: u, pdu, kvm, drawn: rack ? { rack, u, auto: false } : null, dcim_ids: [name.toLowerCase()], removed: false, ...rest });
const p1 = (n, label) => port("p1", "PDU-Rack-01", n, label), k1 = (n, label) => port("k1", "KVM-Unit-1", n, label), k2 = (n, label) => port("k2", "KVM-Unit-2", n, label);

// KVM-Unit-1 answers: a server in use, two more, two ports without a name, a name that is no server's. KVM-Unit-2 could not
// be read, so its ports are the saved names. OPT101 has a console port on both.
function lab(change = {}) {
  return {
    devices: [
      { id: "p1", kind: "pdu", name: "PDU-Rack-01", ip: "192.0.2.1", rack: "Rack-01", port_count: 0, notes: "", labels: { 1: "OPT11", 2: "OPT12" } },
      { id: "k1", kind: "kvm", name: "KVM-Unit-1", ip: "192.0.2.3", model: "Dominion LX II", rack: "Rack-01", port_count: 6, labels: { 1: "OPT11", 2: "OPT21", 5: "OPT101", 6: "Spare laptop" } },
      { id: "k2", kind: "kvm", name: "KVM-Unit-2", ip: "192.0.2.4", rack: "Rack-10", port_count: 2, labels: { 1: "OPT101 (KVM2)" } },
      ...["Rack-01", "Rack-02", "Rack-10"].map(name => ({ id: `r-${name}`, kind: "rack", name, rack: name, labels: {} })),
    ],
    pduStatuses: { p1: { reachable: true, total_watts: 100, watts_complete: true, outlets: [{ number: 1, label: "OPT11", state: "on", watts: 100.4 }, { number: 2, label: "OPT12", state: "off", watts: 0 }] } },
    kvmStatuses: {
      k1: { reachable: true, ports: [{ number: 1, label: "OPT11", in_use: true, status: "active" }, { number: 2, label: "OPT21" }, { number: 3, label: "Port 3" }, { number: 4, label: "" }, { number: 5, label: "OPT101" }, { number: 6, label: "Spare laptop" }] },
      k2: { requestFailed: true, ports: [], error: "HTTP 500" },
    },
    maintenance: { password_mode: "account", pdus: {}, protected: {} },
    locations: { servers: [
      row("OPT21", "Rack-02", 1, [], [k1(2, "OPT21")]), row("OPT12", "Rack-01", 2, [p1(2, "OPT12")]), row("OPT11", "Rack-01", 1, [p1(1, "OPT11")], [k1(1, "OPT11")]),
      row("OPT101", "Rack-10", 4, [], [k1(5, "OPT101"), k2(1, "OPT101 (KVM2)")]), row("OPT55", STORE, 3), row("OPT99", null, null), row("OPT74", "Rack-01", 3, [], [k1(4, "OPT74")], { removed: true }),
    ], empty_ports: { pdu: [], kvm: [] }, racks: ["Rack-01", "Rack-02", "Rack-10", STORE] },
    rackItems: {}, chillers: { units: [] }, owners: { opt11: "Dana Levi", opt21: "Port Admin" }, switches: {}, engineers: [], removed: { servers: [] }, hidden: new Set(["opt74"]),
    monitoring: { targets: [{ id: "t1", server_key: "opt11", name: "opt11", status: "up", host: "opt11.lab", enabled: true, pdu: [], kvm: [] }, { id: "t2", server_key: "opt21", name: "opt21", status: "down", host: "opt21.lab", enabled: true, pdu: [], kvm: [] }] },
    ...change,
  };
}
const map = buildMap(lab(), { operate: true }), nothing = buildMap({}, {});
const at = (deviceId, port, name = "KVM") => ({ deviceId, port, name });
const ids = found => found.rows.map(r => r.id);

// ── the console that is open ──

test("the open console is known by its port: the server on it, else the port's name, else its number", () => {
  const known = openConsole(map, at("k1", 1));
  assert.deepEqual([known.name, known.where, known.server.key, known.n], ["OPT11", "KVM-Unit-1 port 1", "opt11", 1]);
  assert.equal(openConsole(map, at("k1", "1")).server.key, "opt11", "the port of an address is a text");
  const named = openConsole(map, at("k1", 6));
  assert.deepEqual([named.name, named.server], ["Spare laptop", null], "a name that is no server's");
  const free = openConsole(map, at("k1", 3));
  assert.deepEqual([free.name, free.server, free.port.n], ["Port 3", null, 3], "a default name is no name");
});

test("a console still has a name while the lab is not read yet, or when its KVM is gone", () => {
  const early = openConsole(nothing, at("k1", 7, "KVM-Unit-1"));
  assert.deepEqual([early.name, early.where, early.kvm, early.port, early.server], ["Port 7", "KVM-Unit-1 port 7", null, null, null]);
  assert.equal(openConsole(map, { deviceId: "gone", port: 2 }).where, "KVM port 2");
  assert.equal(openConsole(map, at("k1", 99)).name, "Port 99", "a port the KVM does not list");
});

// ── the servers beside it ──

test("the list goes rack by rack and floor by floor, the storage after them, what is on no rack last", () => {
  const groups = consoleGroups(map, at("k1", 2));
  assert.deepEqual(groups.map(g => [g.name, g.rows.map(r => r.key)]), [["Rack-01", ["opt11", "opt12"]], ["Rack-02", ["opt21"]], ["Rack-10", ["opt101"]], ["Main storage", ["opt55"]], ["Not on a rack", ["opt99"]]]);
  assert.ok(!rowsOf(groups).some(r => r.key === "opt74"), "a removed server shows nowhere");
  assert.deepEqual(consoleGroups(nothing, at("k1", 2)), []);
});

test("each server says what one click does: open now, in use by somebody, which of two ports, or why there is no console", () => {
  const rows = Object.fromEntries(rowsOf(consoleGroups(map, at("k1", 2))).map(r => [r.key, r]));
  assert.deepEqual([rows.opt21.here, rows.opt21.inUse, rows.opt21.why], [true, false, ""]);
  assert.deepEqual([rows.opt11.here, rows.opt11.inUse], [false, true], "marked by a console somewhere else");
  assert.deepEqual([rows.opt12.why, rows.opt55.why, rows.opt99.why], [NO_PORT, NO_PORT, NO_PORT]);
  assert.deepEqual(rows.opt101.ports.map(portText), ["KVM-Unit-1 port 5", "KVM-Unit-2 port 1"]);
  assert.equal(rows.opt11.say, "OPT11, Rack-01, floor 1, up, KVM-Unit-1 port 1, in use");
  assert.equal(rows.opt12.say, "OPT12, Rack-01, floor 2, off, no console port");
  assert.match(rows.opt101.say, /KVM-Unit-1 port 5 and KVM-Unit-2 port 1$/);
});

test("the open port's own mark is not somebody else's", () => {
  const here = rowsOf(consoleGroups(map, at("k1", 1))).find(r => r.key === "opt11");
  assert.deepEqual([here.here, here.inUse], [true, false]);
  assert.match(here.say, /, open now$/);
  assert.equal(rowsOf(consoleGroups(map, at("k1", "1"))).find(r => r.key === "opt11").here, true);
});

test("the bar's search leaves the same servers as on the Lab page, in the same order", () => {
  const keys = q => rowsOf(consoleGroups(map, at("k1", 2), q)).map(r => r.key);
  assert.deepEqual(keys("rack-01"), ["opt11", "opt12"]);
  assert.deepEqual(keys("dana"), ["opt11"]);
  assert.deepEqual(keys("kvm-unit-2 port 1"), ["opt101"]);
  assert.deepEqual(keys("nobody"), []);
  assert.equal(keys("   ").length, 6, "spaces search nothing");
});

test("the arrows, Home and End walk the list and stop at its ends", () => {
  const rows = rowsOf(consoleGroups(map, at("k1", 2))), to = (key, pressed) => stepRow(rows, key, pressed)?.key ?? null;
  assert.deepEqual([to("opt11", "ArrowDown"), to("opt12", "ArrowUp"), to("opt21", "Home"), to("opt21", "End")], ["opt12", "opt11", "opt11", "opt99"]);
  assert.deepEqual([to("opt11", "ArrowUp"), to("opt99", "ArrowDown")], ["opt11", "opt99"]);
  assert.deepEqual([to("gone", "ArrowDown"), to("gone", "ArrowUp")], ["opt11", "opt99"], "from a row that is gone: the first, the last");
  assert.deepEqual([to("opt11", "Enter"), to("opt11", "a"), stepRow([], "opt11", "ArrowDown")], [null, null, null]);
});

test("where a server stands and what its outlet does, in words; a missing reading is never told as off or 0 W", () => {
  assert.deepEqual(["opt11", "opt55", "opt99"].map(key => placeOf(map.byKey.get(key))), ["Rack-01, floor 1", "Main storage, shelf 3", "Not on a rack"]);
  assert.equal(placeOf({ rack: "Rack-01", floor: null }), "Rack-01, no floor");
  assert.deepEqual([map.byKey.get("opt11"), map.byKey.get("opt12")].map(s => feedText(s.feeds[0])), ["PDU-Rack-01 outlet 1, on, 100 W", "PDU-Rack-01 outlet 2, off"]);
  assert.equal(feedText({ pduName: "PDU-Rack-02", n: 4, state: "on", watts: null }), "PDU-Rack-02 outlet 4, on");
  assert.equal(feedText({ pduName: "PDU-Rack-02", n: 4, state: "unknown", watts: null }), "PDU-Rack-02 outlet 4, no reading");
  assert.equal(feedText({ pduName: "PDU-Rack-02", n: 4, state: "cycling", watts: 0 }), "PDU-Rack-02 outlet 4, cycling");
});

// ── what the viewer answered ──

test("nobody owns a server only when the owners were read, on the console and on the Ping monitor", () => {
  assert.deepEqual([{ owner: "Dana", noOwner: false }, { owner: "", noOwner: true }, { owner: "", noOwner: false }].map(ownerText), ["Dana", "No owner", "Owner not known"]);
  for (const file of ["../console/ConsolePane.jsx", "../monitor/MonitorTable.jsx", "../monitor/MonitorSide.jsx"]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.match(source, /ownerText\(/, file);
    assert.doesNotMatch(source, /No owner/, `${file} does not claim it by itself`);
  }
});

test("the viewer's frame says why there is no console, in the server's own words when it has some", () => {
  assert.equal(viewerProblem({ type: "text/html", text: "a console" }), "");
  assert.equal(viewerProblem({ type: "application/json", text: '{"detail":"The KVM rejected the saved sign-in."}' }), "The KVM rejected the saved sign-in.");
  assert.equal(viewerProblem(null), "Lab Manager did not answer. Check the connection to it.");
  for (const body of ["{}", '{"detail":""}', '{"detail":[{"msg":"x"}]}', "null", "not json"]) assert.equal(viewerProblem({ type: "Application/JSON; charset=utf-8", text: body }), "The KVM answered with something that is not a console.", body);
  assert.equal(viewerProblem({ type: "text/plain", text: "Internal Server Error" }), "Lab Manager failed while it opened the console.");
});

test("Details adds no step to a Lab page that shows this server already", () => {
  assert.equal(shownOnLab("?tab=lab&srv=opt11", "opt11"), true);
  assert.equal(shownOnLab("?srv=opt11", "opt11"), true, "the first page needs no tab");
  assert.equal(shownOnLab("?tab=lab&srv=opt12", "opt11"), false);
  assert.equal(shownOnLab("?tab=consoles&srv=opt11", "opt11"), false);
  assert.equal(shownOnLab("", "opt11"), false);
});

test("Undo of a port's name expects what the server holds by then, and brings back what was shown", () => {
  assert.deepEqual(undoPortName({ what: "port", n: 5, saved: "OPT11", shown: "OPT11", next: "" }), { label: "OPT11", expected: "Port 5" }, "a cleared port keeps its default name on the server");
  assert.deepEqual(undoPortName({ what: "port", n: 4, saved: "Port 4", shown: "", next: "Spare laptop" }), { label: "Port 4", expected: "Spare laptop" });
  assert.deepEqual(undoPortName({ what: "port", n: 7, saved: "", shown: "live only", next: "OPT12" }), { label: "live only", expected: "OPT12" }, "a name that only the KVM itself had");
  assert.deepEqual(undoPortName({ what: "port", n: 3, saved: "OPT74", shown: "", next: "OPT12" }), { label: "OPT74", expected: "OPT12" }, "a removed server's name, which no page shows");
  assert.deepEqual(undoPortName({ what: "port", n: 2, saved: "", shown: "", next: "OPT12" }), { label: "", expected: "OPT12" });
  // The server's own word for a port without a name, read from its source, so the two cannot drift apart.
  const server = readFileSync(new URL("../../../backend/app/routers/devices.py", import.meta.url), "utf8");
  assert.match(server, /def _cleared_label\(dev, port: str\) -> str:[^#]{0,200}else f"Port \{port\}"/);
});

// ── the Consoles page ──

test("every port of every KVM is one row: its server, a name that is no server's, or free", () => {
  const all = consoleRows(map);
  assert.equal(all.searching, false);
  assert.deepEqual(ids(all), ["k1:1", "k1:2", "k1:3", "k1:4", "k1:5", "k1:6", "k2:1", "k2:2"]);
  const by = Object.fromEntries(all.rows.map(r => [r.id, r]));
  assert.deepEqual([by["k1:1"].name, by["k1:1"].inUse, by["k1:1"].free, by["k1:1"].server.owner], ["OPT11", true, false, "Dana Levi"]);
  assert.deepEqual([by["k1:3"].free, by["k1:4"].free, by["k2:2"].free], [true, true, true], "a default name, no name, no saved name");
  assert.deepEqual([by["k1:6"].name, by["k1:6"].server, by["k1:6"].free], ["Spare laptop", null, false]);
  assert.deepEqual([by["k2:1"].name, by["k2:1"].port.label], ["OPT101", "OPT101 (KVM2)"], "the row has the server's name, its name field the port's own");
});

test("the search finds a server's own words, its KVM, one port, the free ports and the ones in use", () => {
  const find = q => ids(consoleRows(map, q));
  assert.deepEqual(find("dana"), ["k1:1"]);
  assert.deepEqual(find("laptop"), ["k1:6"]);
  assert.deepEqual(find("port 2"), ["k1:2", "k2:2"]);
  assert.deepEqual(find("free"), ["k1:3", "k1:4", "k2:2"]);
  assert.deepEqual(find("free kvm-unit-1"), ["k1:3", "k1:4"]);
  const used = buildMap(lab({ use: { enabled: true, servers: { opt11: { name: "OPT11", state: "free", people: [], jobs: [], checked_at: "2026-12-28T10:00:00Z" } } } }), { operate: true });
  assert.equal(used.byKey.get("opt11").use.state, "free");
  assert.deepEqual(ids(consoleRows(used, "free")), ["k1:3", "k1:4", "k2:2"], "a server that nobody uses over SSH is no free port");
  assert.deepEqual(find("in use"), ["k1:1"]);
  assert.deepEqual(find("in use rack-02"), [], "every word counts");
  assert.deepEqual(find("In Use OPT11"), ["k1:1"]);
  assert.deepEqual(consoleRows(map, "192.0.2.4").kvms.map(e => e.kvm.id), ["k2"], "a KVM without a hit is left out");
  assert.deepEqual([consoleRows(map, "nobody").kvms, consoleRows(map, "nobody").searching], [[], true]);
  assert.deepEqual(find("dominion"), [], "not by the KVM's model, which the page does not show");
  assert.equal(consoleRows(map, "  ").searching, false);
});

test("the row whose name is typed stays, whatever is searched meanwhile", () => {
  assert.deepEqual(ids(consoleRows(map, "dana", "k1:4")), ["k1:1", "k1:4"]);
  assert.deepEqual(ids(consoleRows(map, "in use", "k2:2")), ["k1:1", "k2:2"]);
});

test("a KVM says where it stands and which racks it serves", () => {
  const order = ["Rack-01", "Rack-02", "Rack-03", "Rack-04", "Rack-10"];
  assert.equal(rackSpan(["Rack-01", "Rack-02", "Rack-03"], order), "Rack-01 to Rack-03");
  assert.equal(rackSpan(["Rack-01", "Rack-03", "Rack-04"], order), "Rack-01, Rack-03 and Rack-04", "not side by side");
  assert.deepEqual([rackSpan(["Rack-01", "Rack-02"], order), rackSpan(["Rack-01"], order), rackSpan([], order)], ["Rack-01 and Rack-02", "Rack-01", ""]);
  assert.deepEqual([["Rack-01", "Rack-02", "Rack-99"], ["Rack-00", "Rack-01", "Rack-02"]].map(racks => rackSpan(racks, order)), ["Rack-01, Rack-02 and Rack-99", "Rack-00, Rack-01 and Rack-02"], "a rack nobody knows is no neighbour");
  assert.equal(kvmPlace(map.kvmById.get("k1"), map.racks.map(r => r.name)), "Rack-01, serves Rack-01 to Rack-10");
  assert.equal(kvmPlace({ rack: "Rack-05", racks: ["Rack-05"] }, order), "Rack-05");
  assert.equal(kvmPlace({ rack: null, racks: ["Rack-01"] }, order), "Serves Rack-01");
  assert.equal(kvmPlace({ rack: null, racks: [] }, order), "Not on a rack");
  assert.equal(kvmPlace({ rack: STORE, racks: ["Rack-01", STORE] }, [...order, STORE]), "Main storage, serves Rack-01 and Main storage", "its name, not its key");
});

test("how many ports are free; a KVM without a list of ports is not told as full", () => {
  const kvm = id => [map.kvmById.get(id)];
  assert.deepEqual([freeText(map.kvms), freeText(kvm("k1")), freeText(kvm("k2"))], ["3 of 8 ports free", "2 of 6 ports free", "1 of 2 ports free"]);
  assert.equal(freeText([{ ports: [{ n: 1, label: "OPT11" }], free: 0 }]), "No free port");
  assert.equal(freeText([{ ports: [], free: 0 }]), "No port list");
});

test("what is in use now, and that a KVM which cannot be read says nothing about its marks", () => {
  const [one, two] = map.kvms;
  assert.deepEqual([portsInUse(map.kvms), inUseText([one]), inUseText([two])], [1, "1 in use now", ""]);
  assert.equal(inUseText(map.kvms), "at least 1 in use now", "the other KVM could not be read");
  assert.equal(clearText(one), "Clears the In use mark of port 1");
  assert.equal(clearText({ ...one, ports: [1, 2, 7].map(n => ({ n, inUse: true })) }), "Clears the In use mark of ports 1, 2 and 7");
  assert.equal(clearText({ reach: "error", ports: [{ n: 1, inUse: false }] }), "No port is marked in use", "a rejected sign-in still lists the ports");
  for (const reach of ["offline", "unavailable", "unknown"]) assert.equal(clearText({ reach, ports: [{ n: 1, inUse: false }] }), "Its In use marks cannot be read now", reach);
});

test("the page's address keeps the search text and what else is in it", () => {
  assert.equal(consolesSearch("?tab=consoles", "rack 5"), "?tab=consoles&q=rack+5");
  assert.equal(consolesSearch("?tab=consoles&q=old&open=dev:k1", ""), "?tab=consoles&open=dev:k1");
  assert.equal(consolesSearch("", ""), "?tab=consoles");
  assert.equal(consolesSearch("?tab=consoles&q=old", "   "), "?tab=consoles");
});

// ── what the screens promise ──
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const pane = read("../console/ConsolePane.jsx"), page = read("../pages/ConsolesPage.jsx"), name = read("../console/PortName.jsx"), visit = read("../console/useConsoleVisit.js");

test("the viewer is one frame of this site: titled, allowed full screen, and it tells nobody where it was opened", () => {
  const frames = pane.match(/<iframe [^\n]*/g);
  assert.equal(frames.length, 1);
  for (const attribute of [/ title="KVM console viewer"/, / src=\{url\}/, / allowFullScreen /, / referrerPolicy="no-referrer"/, / key=\{tries\}/]) assert.match(frames[0], attribute);
  assert.match(pane, /<Viewer [^\n]*url=\{open\.url\}/, "the address is App's");
  assert.doesNotMatch(page, /<iframe/);
});

test("App decides: the screens never open, mark or free a port themselves, and read no device of their own", () => {
  for (const [file, source] of Object.entries({ pane, page, name, visit })) assert.doesNotMatch(source, /fetch\(|\bapi\.|window\.open|mark-in-use|mark-free|autologin\?|getKvmStatus/, file);
  assert.match(page, /act\.app\.openConsole\(row\.kvm\.id, row\.n, \{ newTab \}\)/);
  assert.match(page, /act\.app\.markKvmFree\(kvm\.id\)/);
  assert.match(pane, /onOpen\(open\.deviceId, at\.n, \{ newTab: true \}\)/);
});

test("a port is named by the rules of the map, and every part of its editor is there", () => {
  assert.match(name, /usePortName\(\{ device: kvm, n: port\.n, what: "port", label: port\.label, byKey \}\)/);
  const given = read("../map/usePortName.js").match(/\n  return \{\n([\s\S]*?)\n  \};\n\}/)[1], used = new Set([...name.matchAll(/\bname\.(\w+)/g)].map(m => m[1]));
  assert.ok(used.size > 8, [...used].join(", "));
  for (const part of used) assert.match(given, new RegExp(`(^|[ ,])${part}[:,]`, "m"), part);
  for (const source of [pane, page]) assert.match(source, /<PortName [^>]*byKey=\{(map\.)?byKey\}/, "with the lab's servers, so that it says what a name does");
});

test("the page under the console, asked for in the bar, closes the console: App takes no step to where it is already", () => {
  assert.match(visit, /closest\?\.\("\.sh-bar a\[href\], \.k-pop a\[href\]"\)/);
  assert.match(visit, /searchParams\.get\("tab"\) === tab\) setTimeout\(\(\) => leave\.current\(\), 0\)/, "after the bar's own click");
});

test("a new tab opens inside the click: nothing is waited for before it", () => {
  const tab = pane.slice(pane.indexOf("function newTab()"), pane.indexOf("function fullScreen()"));
  assert.ok(tab.length > 100);
  assert.doesNotMatch(tab, /await|\.then\(|setTimeout/);
  const open = page.slice(page.indexOf("async function open("), page.indexOf("const pick ="));
  assert.equal(open.indexOf("await"), open.indexOf("await act.app.openConsole("), "the first thing waited for is App's own answer");
});

test("power asks first, through the one set of rules for a server's outlets", () => {
  assert.match(pane, /own\.power\.request\(item\.action, opener, \{ scope: item\.scope, feedId: item\.feedId \}\)/);
  assert.match(pane, /import \{ powerItems \} from "\.\.\/server\/PowerAction\.jsx"/);
  assert.doesNotMatch(pane, /outletAction|setOutlet/);
});

test("the pane lies over the lab's windows and under every question, menu and message", () => {
  const css = read("../console/console.css"), layer = Number(css.match(/\.cn \{[^}]*z-index: var\(--lm-z-console, (\d+)\)/)[1]);
  const windows = Number(read("../window/window.css").match(/z-index: (55);/)[1]), menus = Number(read("../ui/kit.css").match(/--lm-z-popup: (\d+)/)[1]);
  assert.ok(windows < layer && layer < 60 && layer < menus, `${windows} < ${layer} < 60, ${menus}`);
  assert.ok(Number(css.match(/:root:has\(\[data-console-pane\]\) \{ --lm-z-bar: (\d+)/)[1]) > layer, "the bar stays above it and works");
});

test("on the Consoles page the focus stops below the bar, and a finger gets 44 px", () => {
  const css = read("../pages/consoles.css"), phone = css.slice(css.indexOf("@media (max-width: 1000px)"));
  assert.match(css, /html:has\(\.cs\) \{ scroll-padding: calc\(var\(--bar\) \+ \d+px\)/, "a row reached with the keyboard is never under the bar");
  assert.match(phone, /\.cs \.k-btn\.k-btn \{ height: 44px; \} \.cs \.k-btn\.sq\.sq \{ width: 44px; \}/);
});

test("no invented control, and the site's own words: plain English, no dots at the end of a button, no chains", () => {
  for (const [file, source] of Object.entries({ pane, page, name, visit, model: read("../console/consoleModel.js") })) {
    const said = source.replace(/^\s*\/\/.*$/gm, "").replace(/\{\/\*.*?\*\/\}/g, "").replace(/([;,{}()])\s*\/\/ .*$/gm, "$1");
    assert.doesNotMatch(said, /Ctrl ?[+-] ?Alt|Num ?Lock|send ?keys|on-screen keyboard/i, file);
    assert.doesNotMatch(source, /[\u0590-\u05FF]/, `${file}: no Hebrew here`);
    assert.doesNotMatch(said, / [·—→] |…["`<]|!["`<]/, file);
  }
  assert.match(IN_USE, /does not record who or since when/, "the page does not pretend to know it");
});
