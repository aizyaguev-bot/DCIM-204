// node --test src/__tests__/connections.test.js
// What is wired to what: Equipment's lists of servers without a console port or an outlet, the file with every feed, and
// how the names in them are written. Then the history of the Admin pages, and the addresses the old pages had.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { api } from "../api/client.js";
import { equipmentRows, filterRows, listRows } from "../equipment/equipmentModel.js";
import { buildLabIndex, rackNames } from "../lab/labIndex.js";
import { buildMap, findInMap } from "../map/mapModel.js";
import { ADMIN_SECTIONS, labAddress, pageOfTab } from "../shell/nav.js";
import { PAGE_DROP_PARAMS, WINDOW_DROP_PARAMS, windowSearch } from "../window/windowUrl.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const appSource = read("../App.jsx");
const navigationSource = appSource.slice(appSource.indexOf("  function navigate("), appSource.indexOf("  // PDU and KVM details are"));
const popSource = appSource.slice(appSource.indexOf("    const onPop ="), appSource.indexOf('    window.addEventListener("popstate"'));

function navigationHarness(adminSection = "devices") {
  const state = { adminSection, mainTab: "dashboard" };
  const window = { location: { href: "https://example.test/?tab=dashboard", search: "?tab=dashboard" } };
  const history = {
    state: null,
    pushState(value, title, url) { this.state = value; window.location.href = String(url); window.location.search = new URL(url).search; },
    replaceState(value) { this.state = value; },
  };
  const setters = ["view", "mainTab", "adminSection"].map(key => value => { state[key] = value; });
  const actions = () => new Function("window", "history", "setView", "setMainTab", "setAdminSection", "adminSection", "leavePage", "WINDOW_DROP_PARAMS", "PAGE_DROP_PARAMS", "windowSearch", "setVisit", "closeInlineConsole",
    `${navigationSource}; return { navigate, navigateAdmin };`)(window, history, ...setters, state.adminSection, () => {}, WINDOW_DROP_PARAMS, PAGE_DROP_PARAMS, windowSearch, () => {}, () => {});
  const pop = new Function("location", "setView", "setMainTab", "setAdminSection", "leaveRetiredPage", "pageOfTab", "TWIN_ENABLED", "linkedAdminSection", "twinRefToReplay", "twinRefRef", "showInTwin",
    `${popSource}; return onPop;`)(window.location, ...setters, () => {}, pageOfTab, false, () => "", () => null, { current: null }, () => {});
  return { state, window, history, actions, pop };
}

// OPT2 has two feeds and a console, OPT10 one feed and no console, OPT20 a console and no outlet, Unmapped has nothing.
const link = (id, name, port, label) => ({ device_id: id, device_name: name, port: String(port), label });
const server = (name, rack, u, pdu = [], kvm = []) => ({ key: name.toLowerCase(), name, rack, slot: u, pdu, kvm, drawn: rack ? { rack, u, auto: false } : null, dcim_ids: pdu.length ? [name.toLowerCase()] : [], removed: false });
const pdu = (id, name, rack, labels) => ({ id, kind: "pdu", name, ip: "192.0.2.20", rack, port_count: 0, notes: "", labels });
const lab = {
  devices: [pdu("pdu-b", "PDU-B", "Rack-10", { 4: "OPT2 (PSU2)" }), pdu("pdu-a", "PDU-A", "Rack-2", { 13: "OPT2 (PSU1)" }), pdu("pdu-c", "PDU-C", "Rack-1", { 8: "OPT10" }),
    { id: "kvm-a", kind: "kvm", name: "Console-A", ip: "192.0.2.30", rack: "Rack-2", port_count: 2, labels: { 1: "OPT2", 2: "OPT20" } }],
  locations: { racks: [], empty_ports: { pdu: [], kvm: [] }, servers: [
    server("OPT2", "Rack-2", 1, [link("pdu-a", "PDU-A", 13, "OPT2 (PSU1)"), link("pdu-b", "PDU-B", 4, "OPT2 (PSU2)")], [link("kvm-a", "Console-A", 1, "OPT2")]),
    server("OPT10", "Rack-1", 1, [link("pdu-c", "PDU-C", 8, "OPT10")]), server("OPT20", null, null, [], [link("kvm-a", "Console-A", 2, "OPT20")]), server("Unmapped", null, null)] },
  pduStatuses: {}, kvmStatuses: {}, maintenance: { pdus: {}, protected: {} }, rackItems: {}, chillers: { units: [] }, owners: { opt2: "Ada", opt10: "Grace" }, switches: {}, engineers: [],
  removed: { servers: [] }, hidden: new Set(), monitoring: { targets: [] },
};
const labMap = buildMap(lab, { operate: true }), rows = equipmentRows(buildLabIndex(lab, "admin", { twin: false }), labMap, lab);
const list = (show, filter = {}) => filterRows(listRows(rows, { show }), filter).map(row => row.name);
const realFetch = globalThis.fetch;

function stubFetch(t, response) {
  const calls = [];
  globalThis.fetch = async (url, options) => { calls.push({ url, options }); return response; };
  t.after(() => { globalThis.fetch = realFetch; });
  return calls;
}

test("no console port, no outlet and single feed hold exactly the servers they name", () => {
  assert.deepEqual(list("missing-kvm"), ["OPT10", "Unmapped"]);
  assert.deepEqual(list("missing-pdu"), ["OPT20", "Unmapped"]);
  assert.deepEqual(list("single-feed"), ["OPT10"], "neither the server with two feeds nor those with none");
  assert.deepEqual(findInMap(labMap, { show: "nokvm" }).servers.map(s => s.name), list("missing-kvm"), "the Lab page's filter finds the same servers");
});

test("a list, a rack and the text work together, and filtering changes neither the rows nor their order", () => {
  const before = rows.map(row => row.uid);
  assert.deepEqual(list("missing-kvm", { rack: "Rack-1", q: "  gRaCe " }), ["OPT10"]);
  assert.deepEqual(list("missing-kvm", { rack: "Rack-2", q: "grace" }), []);
  assert.deepEqual(list("missing-kvm", { rack: "Rack-99" }), []);
  assert.deepEqual(filterRows(rows, { rack: "Rack-1" }).filter(row => row.type === "pdu").map(row => row.name), ["PDU-C"], "the whole name: Rack-1 never shows Rack-10");
  assert.deepEqual(list("missing-kvm", { q: "no match" }), []);
  assert.deepEqual(filterRows(rows, { q: "  ", rack: "" }), rows, "only spaces are no filter");
  const servers = listRows(rows, { types: ["server"] });
  assert.deepEqual(servers.map(row => row.name), ["OPT10", "OPT2", "OPT20", "Unmapped"], "by rack and floor, and by number, not by letter");
  assert.equal(filterRows(rows, { q: "opt2" }).find(row => row.id === "opt2"), servers[1], "the rows themselves, not copies");
  assert.deepEqual(rows.map(row => row.uid), before);
});

test("the racks to choose from are named once each, Rack-2 before Rack-10", () => {
  assert.deepEqual(rackNames({ ...lab, rackItems: { "Rack-10": [], "Rack-3": [{ id: "u1" }] } }), ["Rack-1", "Rack-2", "Rack-3", "Rack-10"]);
  assert.deepEqual(rackNames({ rackItems: { "rack-10": [], "Rack-2": [], "rack-1-10": [], "rack-1-9": [] } }), ["rack-1-9", "rack-1-10", "Rack-2", "rack-10"], "by number, whatever the letter case");
  assert.deepEqual(rackNames({}), []);
});

test("Export all servers with every feed: the server's own file is downloaded, and a failure is said", async () => {
  const page = read("../equipment/EquipmentPage.jsx");
  const at = page.indexOf("  async function exportServers() {"), source = page.slice(at, page.indexOf("\n  }\n", at) + 4);
  assert.ok(at > 0, "EquipmentPage.jsx has exportServers");
  const run = async download => {
    const onPage = [], clicked = [], revoked = [], said = [];
    const anchor = { click() { clicked.push([this.href, this.download, onPage.length]); }, remove() { onPage.pop(); } };
    const env = { api: { downloadConnectionsCsv: download }, errorMessage: e => e.message, act: { toast: (...toast) => said.push(toast) }, setTimeout: fn => fn(),
      URL: { createObjectURL: blob => `blob:${blob}`, revokeObjectURL: url => revoked.push(url) }, document: { createElement: () => anchor, body: { append: el => onPage.push(el) } } };
    await new Function(...Object.keys(env), `${source}\nreturn exportServers();`)(...Object.values(env));
    return { clicked, revoked, said, left: onPage.length };
  };
  assert.deepEqual(await run(async () => ({ blob: "csv", filename: "lab-connections-2026-10-20.csv" })),
    { clicked: [["blob:csv", "lab-connections-2026-10-20.csv", 1]], revoked: ["blob:csv"], said: [], left: 0 });
  assert.deepEqual(await run(async () => { throw new Error("Operator role needed"); }), { clicked: [], revoked: [], said: [["The file was not made: Operator role needed", { tone: "error" }]], left: 0 });
  assert.match(page, /\{ id: "csv-servers", label: "Export all servers with every feed \(CSV\)"[^\n]*onSelect: exportServers \}/, "in the page's menu");
  // The backend refuses it to a Viewer (403), who gets "Read only" in the place of the menu.
  const readOnly = page.search(/\{!can\.operate \? <span[^\n]*>Read only<\/span> : /);
  assert.ok(readOnly > 0 && page.indexOf('data-action="export"') > readOnly && page.indexOf('data-action="more"') > readOnly);
});

test("names, owners and labels take their own direction, so a Hebrew one reads right on an English page", () => {
  const own = { "../equipment/EquipmentTable.jsx": [/<b className="k-cut" dir="auto">\{row\.name\}<\/b>/], "../equipment/EditCells.jsx": [/dir="auto">\{list\[0\]\}</],
    "../ui/kit.jsx": [/<Tag className=\{cx\("k-cut", className\)\} dir="auto" title=\{text\}/], "../map/RackMap.jsx": [/<Tag className=\{cx\("map-mid", className\)\} dir="auto"/, /<Mid as="b"[^>]*>\{s\.name\}<\/Mid>/, /<Name>\{s\.owner\}<\/Name>/],
    "../map/TableView.jsx": [/<td dir="auto"[^>]*>\{s\.owner \|\|/], "../map/DockServer.jsx": [/dir="auto">\{server\.owner \|\|/, /<span dir="auto">\{label\}<\/span>/] };
  for (const [file, patterns] of Object.entries(own)) for (const pattern of patterns) assert.match(read(file), pattern, file);
});

// One place (R1): Admin › Connections, Locations and PDU–KVM mapping are the Equipment page now (?tab=connections, ?tab=locations
// and ?tab=sync land there, app-shell.test.js). The Admin sub-tabs left keep their place in the history.
test("Back from SSH restores the Admin section after another page and Admin navigation", () => {
  const app = navigationHarness("ssh");
  app.actions().navigate("power");
  app.actions().navigate("admin");
  const adminEntry = app.history.state;
  assert.equal(app.state.adminSection, "ssh");
  assert.equal(adminEntry.adminSection, "ssh");
  app.actions().navigateAdmin("help");
  assert.equal(new URL(app.window.location.href).searchParams.get("tab"), "admin");
  assert.equal(app.state.adminSection, "help");
  assert.equal(app.history.state.adminSection, "help");
  app.pop({ state: adminEntry });
  assert.equal(app.state.mainTab, "admin");
  assert.equal(app.state.adminSection, "ssh");
});

test("Manage users records Users so Back from SSH restores the users page", () => {
  const app = navigationHarness("ssh");
  // The account menu's Manage users (Admins only) goes through App's navigateAdmin (goAdmin).
  const bar = readFileSync(new URL("../shell/TopBar.jsx", import.meta.url), "utf8");
  const callback = bar.match(/canAdmin && \{ id: "manage-users", label: "Manage users"[^\n]*onSelect: \(\) => ([^}]+) \}/)?.[1];
  assert.ok(callback, "the account menu has Manage users");
  assert.match(appSource, /goAdmin=\{navigateAdmin\}/);
  new Function("goAdmin", callback)(app.actions().navigateAdmin);
  const usersEntry = app.history.state;
  assert.equal(app.state.adminSection, "users");
  assert.equal(usersEntry.adminSection, "users");
  app.actions().navigateAdmin("ssh");
  app.pop({ state: usersEntry });
  assert.equal(app.state.adminSection, "users");
  assert.equal(app.state.mainTab, "admin");
});

test("Connections, Locations and PDU–KVM mapping are no Admin sections any more (Equipment replaced them)", () => {
  assert.deepEqual(ADMIN_SECTIONS, ["users", "engineers", "ssh", "assistant", "help"]);
  for (const gone of ['"connections"', '"locations"', '"mapping"', '"sync"']) {
    assert.ok(!navigationSource.includes(gone), `navigate() and navigateAdmin() know nothing about ${gone}`);
    assert.ok(!popSource.includes(gone), `onPop knows nothing about ${gone}`);
  }
});

test("the summary helper uses the read-only connections endpoint", async t => {
  const payload = { servers: [{ key: "opt2", name: "OPT2" }], generated_at: "2026-10-20T10:00:00Z" };
  const calls = stubFetch(t, new Response(JSON.stringify(payload), { status: 200 }));
  assert.deepEqual(await api.getConnections(), payload);
  assert.equal(calls[0].url, "/api/devices/connections");
  assert.equal(calls[0].options.method, "GET");
});

test("the summary helper preserves the Viewer denial for the access message", async t => {
  stubFetch(t, new Response(JSON.stringify({ detail: "Operator role needed" }), { status: 403 }));
  await assert.rejects(api.getConnections(), error => error.status === 403 && error.detail === "Operator role needed");
});

test("CSV download keeps the response bytes and dated attachment filename", async t => {
  const calls = stubFetch(t, new Response("\ufeffServer,Server IP\r\nOPT2,192.0.2.2\r\n", {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename=lab-connections-2026-10-20.csv' },
  }));
  const { blob, filename } = await api.downloadConnectionsCsv();
  assert.equal(calls[0].url, "/api/devices/connections.csv");
  assert.equal(filename, "lab-connections-2026-10-20.csv");
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer()).slice(0, 3)], [239, 187, 191]);
  assert.match(await blob.text(), /OPT2,192\.0\.2\.2/);
});

test("CSV download accepts quoted filenames and falls back for unrelated filenames", async t => {
  stubFetch(t, new Response("Server", { headers: { "Content-Disposition": 'attachment; filename="lab-connections-2026-10-20.csv"' } }));
  assert.equal((await api.downloadConnectionsCsv()).filename, "lab-connections-2026-10-20.csv");
  stubFetch(t, new Response("Server", { headers: { "Content-Disposition": 'attachment; filename="other.csv"' } }));
  assert.equal((await api.downloadConnectionsCsv()).filename, "lab-connections.csv");
});

test("CSV errors preserve status and detail instead of downloading an error document", async t => {
  stubFetch(t, new Response(JSON.stringify({ detail: "Operator role needed" }), { status: 403 }));
  await assert.rejects(api.downloadConnectionsCsv(), error => error.status === 403 && error.message === "Operator role needed");
  stubFetch(t, new Response("Bad gateway", { status: 502 }));
  await assert.rejects(api.downloadConnectionsCsv(), error => error.status === 502 && error.message === "CSV download failed (502)");
});

test("an old Racks link opens its rack on the Lab page; Back between the lab and a rack stays on it, and a filter stays too", () => {
  const h = navigationHarness();
  const { navigate } = h.actions();
  assert.equal(labAddress("?tab=racks&rack=Rack-04"), "?tab=lab&open=rack:Rack-04");
  navigate("lab", { target: { kind: "rack", id: "Rack-04" }, params: { show: "down" } });
  assert.equal(h.state.mainTab, "lab");
  assert.equal(h.window.location.search, "?tab=lab&show=down&open=rack:Rack-04");
  h.window.location.search = "?tab=lab&show=down";
  h.pop({ state: { tab: "lab", view: { kind: "dashboard" }, adminSection: "devices" } });
  assert.equal(h.state.mainTab, "lab", "closing the rack with Back stays on the Lab page");
  h.window.location.search = "?tab=racks&rack=Rack-02";
  h.pop({ state: { tab: "racks", view: { kind: "dashboard" }, adminSection: "devices" } });
  assert.equal(h.state.mainTab, "lab", "an entry written before the redesign");
  h.window.location.search = "?tab=power";
  h.pop({ state: { tab: "power", view: { kind: "dashboard" }, adminSection: "devices" } });
  assert.equal(h.state.mainTab, "power");
});
