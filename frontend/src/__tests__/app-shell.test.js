import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dashboardStats } from "../dashboardStats.js";

// App.jsx needs a JSX loader, so its plain-JS functions are cut from the source and run with stubs.
// A checkout with core.autocrlf writes CRLF; the anchors below are written with LF.
const app = readFileSync(new URL("../App.jsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
function slice(start, end) {
  const from = app.indexOf(start);
  assert.ok(from >= 0, `App.jsx contains ${start}`);
  const to = app.indexOf(end, from + start.length);
  assert.ok(to > from, `App.jsx contains ${end} after ${start}`);
  return app.slice(from, to);
}
const fn = (names, source, result) => new Function(...names, `${source}\nreturn ${result};`);

test("device windows remount for each device so a label draft never carries over", () => {
  // PDU and KVM details are device windows (?open=dev:<id>) now: App renders no detail page of its own.
  const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
  assert.doesNotMatch(app, /<PduDetail |<KvmDetail /);
  assert.match(app, /labWindowRef\.current\?\.open\(\{ kind: "dev", id: newView\.id \}\)/);
  assert.match(read("../devices/PduWindow.jsx"), /<PduDetail key=\{`pdu:\$\{device\.id\}`\}/);
  assert.match(read("../devices/KvmWindow.jsx"), /<KvmDetail key=\{`kvm:\$\{device\.id\}`\}/);
  // One window component per window, keyed by kind:id, so another device starts a fresh one.
  assert.match(read("../window/LabWindowProvider.jsx"), /<Window key=\{windowId\(target\)\} target=\{target\} onClose=\{onClose\}\/>/);
  assert.match(read("../devices/DeviceWindow.jsx"), /This device was removed\./);
});

test("the frozen navigate and onPop regions know nothing about racks or consoles", () => {
  const nav = slice("  function navigate(", "  function openDetail(");
  const pop = slice("    const onPop =", '    window.addEventListener("popstate"');
  for (const region of [nav, pop]) {
    assert.doesNotMatch(region, /setRackParam|rackParam|inlineConsole|kvmConsole/);
  }
  // The extra listeners come after the original popstate registration, which the region ends at.
  assert.ok(app.indexOf('window.addEventListener("popstate", onHistory)') > app.indexOf('window.addEventListener("popstate", onPop)'));
  assert.match(slice("    const onHistory =", "    const onPageHide ="), /setRackParam\(new URLSearchParams\(window\.location\.search\)\.get\("rack"\)\)/);
  assert.match(app, /window\.addEventListener\("pagehide", onPageHide\)/);
});

test("KVM stats count an offline KVM as an alert, like an offline PDU", () => {
  const pdus = [{ id: "p1" }, { id: "p2" }];
  const kvms = [{ id: "k1" }, { id: "k2" }, { id: "k3" }];
  const stats = dashboardStats(pdus, kvms,
    { p1: { reachable: true, total_watts: 10, watts_complete: true, outlets: [{ state: "on" }, { state: "off" }] }, p2: { reachable: false, outlets: [] } },
    { k1: { reachable: false, ports: [] }, k2: { requestFailed: true, ports: [] }, k3: { reachable: true, ports: [{ label: "OPT1" }, { label: "Port 2" }] } });
  assert.equal(stats.alerts, 2, "one offline PDU and one offline KVM; a failed status request is not an alert");
  assert.equal(stats.deviceCount, 5);
  assert.equal(stats.outletsOn, 1);
  assert.equal(stats.portsMapped, 1);
  assert.equal(stats.portsTotal, 2);
  assert.equal(dashboardStats([], [{ id: "k" }], {}, { k: { reachable: true, error: "Sign-in rejected", ports: [] } }).alerts, 0);
  assert.equal(dashboardStats([], [{ id: "k" }]).alerts, 0, "no reading yet is not an alert");
  assert.match(app, /useMemo\(\(\) => dashboardStats\(pdus, kvms, pduStatuses, kvmStatuses\)/);
});

function consoleHarness({ inUse = false, confirmAnswer = true, popup = null, markOk = true, lease = "a".repeat(32), noLease = false,
  state = { tab: "consoles", view: { kind: "kvm", id: "kvm1" } }, view = { kind: "kvm", id: "kvm1" } } = {}) {
  const calls = { open: [], fetch: [], confirm: [], pushState: [], replaceState: [], released: [], shown: [], errors: [], status: [] };
  const window = { open: url => { calls.open.push(url); return popup; } };
  // The in-app confirmation: onAccept runs inside the confirm click, before the answer.
  const confirm = async options => {
    calls.confirm.push(options);
    if (confirmAnswer) options.onAccept?.();
    return confirmAnswer;
  };
  const kvmStatuses = { kvm1: { ports: [{ number: 1, label: "OPT11", in_use: inUse }, { number: 3, label: "", in_use: false }] } };
  const history = {
    state,
    pushState(value) { calls.pushState.push(value); this.state = value; },
    replaceState(value) { calls.replaceState.push(value); this.state = value; },
  };
  const fetch = async (url, init) => {
    calls.fetch.push({ url, init });
    return { ok: markOk, json: async () => (noLease ? { ok: true } : { ok: true, lease }) };
  };
  const inlineConsoleRef = { current: null };
  const deps = {
    setKvmOpenError: text => { if (text) calls.errors.push(text); },
    canOperate: true,
    devices: [{ id: "kvm1", name: "KVM 01" }],
    kvmStatuses, kvmStatusesRef: { current: kvmStatuses }, confirm,
    window, history, fetch,
    loadKvmStatus: id => calls.status.push(id),
    kvmTimers: { current: new Set() },
    releasePort: (...args) => calls.released.push(args),
    inlineConsoleRef,
    showInlineConsole: value => { inlineConsoleRef.current = value; calls.shown.push(value); },
    setInterval: () => 1,
    mainTab: "consoles", view, adminSection: "devices",
  };
  const open = fn(Object.keys(deps), slice("  function openKvmConsole(", "  function showInlineConsole("), "openKvmConsole")(...Object.values(deps));
  return { open, calls, inlineConsoleRef, history, kvmStatusesRef: deps.kvmStatusesRef };
}

test("an in-use port asks first in the app; Cancel opens and marks nothing", async () => {
  const h = consoleHarness({ inUse: true, confirmAnswer: false });
  const asked = h.open("kvm1", 1);
  assert.equal(typeof asked.then, "function", "the answer comes later: a promise of the outcome");
  assert.equal(await asked, "cancelled", "the assistant's console button can say that nothing opened");
  assert.equal(h.calls.confirm.length, 1);
  const question = h.calls.confirm[0];
  assert.match(question.title, /OPT11/);
  assert.match(question.impact, /OPT11 on KVM 01 is marked IN USE/);
  assert.deepEqual(question.targets, ["OPT11 (P1) on KVM 01"]);
  assert.deepEqual([h.calls.open, h.calls.fetch, h.calls.shown], [[], [], []]);
  const free = consoleHarness({ inUse: false });
  assert.equal(free.open("kvm1", 1), "inline", "a free port opens at once, synchronously, without a question");
  assert.equal(free.calls.confirm.length, 0);
  assert.doesNotMatch(slice("  function openKvmConsole(", "  function showInlineConsole("), /window\.confirm|\bconfirm\(`/);
});

test("Open anyway opens the popup inside the confirm click, then marks the port; a relabelled port is refused", async () => {
  const h = consoleHarness({ inUse: true, popup: { closed: false } });
  let openedInClick = null;
  const realOpen = h.calls.open;
  const asked = h.open("kvm1", 1);
  openedInClick = realOpen.length;
  assert.equal(await asked, "popup");
  assert.equal(openedInClick, 1, "window.open ran inside onAccept, before the answer resolved");
  assert.deepEqual(h.calls.open, ["/api/kvms/kvm1/autologin?port=1"]);
  assert.deepEqual(h.calls.fetch.map(c => c.url), ["/api/kvms/kvm1/ports/1/mark-in-use"]);

  const blocked = consoleHarness({ inUse: true });
  assert.equal(await blocked.open("kvm1", 1), "inline", "a refused popup still opens the inline console");
  assert.equal(blocked.calls.shown.length, 1);

  const stale = consoleHarness({ inUse: true });
  stale.open("kvm1", 1);
  const { revalidate } = stale.calls.confirm[0];
  assert.equal(revalidate(), null, "the shown port still carries OPT11");
  stale.kvmStatusesRef.current = { kvm1: { ports: [{ number: 1, label: "OPT99", in_use: true }] } };
  assert.match(revalidate(), /Port 1 on KVM 01 is OPT99 now, not OPT11\. Nothing was opened/);
});

test("mark-in-use refreshes the KVM status and resolves to the lease", async () => {
  const h = consoleHarness();
  h.open("kvm1", 1);
  assert.equal(h.calls.fetch[0].url, "/api/kvms/kvm1/ports/1/mark-in-use");
  const shown = h.calls.shown[0];
  assert.equal(await shown.leaseP, "a".repeat(32));
  assert.deepEqual(h.calls.status, ["kvm1"], "IN USE shows without waiting for the next poll");
  const chain = slice("    const leaseP = fetch(", "    if (popup) {");
  assert.match(chain, /loadKvmStatus\(deviceId\)/);

  const old = consoleHarness({ noLease: true });
  old.open("kvm1", 1);
  assert.equal(await old.calls.shown[0].leaseP, "", "a server without leases gives an empty lease");

  const failed = consoleHarness({ markOk: false });
  failed.open("kvm1", 1);
  assert.equal(await failed.calls.shown[0].leaseP, null, "failed marking: nothing to free later");
  assert.equal(failed.calls.errors.length, 1);
  assert.deepEqual(failed.calls.status, []);
});

test("an inline console gets a history entry; a replacement frees the port it held", () => {
  const h = consoleHarness();
  h.open("kvm1", 3);
  assert.equal(h.calls.pushState.length, 1);
  assert.equal(h.calls.pushState[0].kvmConsole, true);
  assert.deepEqual(h.calls.pushState[0].view, { kind: "kvm", id: "kvm1" }, "the page's own history state is kept");
  assert.deepEqual(h.calls.replaceState, [], "a page entry that already names its tab is left as it is");
  const first = h.inlineConsoleRef.current;
  h.open("kvm1", 1);
  assert.equal(h.calls.pushState.length, 1, "one history entry for the console, however often it is replaced");
  assert.deepEqual(h.calls.released.map(([device, port, leaseP, options]) => [device, port, leaseP === first.leaseP, options]),
    [["kvm1", 3, true, { leaseOnly: false }]]);
  h.open("kvm1", 1);
  assert.deepEqual(h.calls.released[1][3], { leaseOnly: true }, "the same port is freed only with a lease");

  const popup = consoleHarness({ popup: { closed: false } });
  popup.open("kvm1", 1);
  assert.deepEqual([popup.calls.shown, popup.calls.pushState], [[], []], "a popup console stays out of the page history");
  const popupFirstLoad = consoleHarness({ popup: { closed: false }, state: null });
  popupFirstLoad.open("kvm1", 1);
  assert.deepEqual(popupFirstLoad.calls.replaceState, [], "a popup console leaves the first entry alone too");
});

test("a console opened on the first page load (no history state) returns to that page when it closes", () => {
  // Opening '/' with a start page from preferences: no ?tab= and a null history state.
  const h = consoleHarness({ state: null, view: { kind: "dashboard" } });
  h.open("kvm1", 1);
  const page = { tab: "consoles", view: { kind: "dashboard" }, adminSection: "devices" };
  assert.deepEqual(h.calls.replaceState, [page], "the page entry is recorded before the console entry");
  assert.deepEqual(h.calls.pushState, [{ ...page, kvmConsole: true }]);
  h.open("kvm1", 3);
  assert.equal(h.calls.replaceState.length, 1, "replacing the console does not touch the page entry again");

  // Closing goes back to that entry; the frozen onPop must read it as Remote consoles, not Dashboard.
  const run = state => {
    const seen = {};
    // linkedAdminSection: v2.41.0's ?section= deep link (Admin -> Devices without one).
    const onPop = fn(["location", "setView", "setMainTab", "setAdminSection", "setEditMode", "linkedAdminSection"],
      slice("    const onPop =", '    window.addEventListener("popstate"'), "onPop")(
      { search: "" }, value => { seen.view = value; }, value => { seen.tab = value; }, value => { seen.section = value; }, () => {}, () => "devices");
    onPop({ state });
    return seen;
  };
  assert.deepEqual(run(h.calls.replaceState[0]), { view: { kind: "dashboard" }, tab: "consoles", section: "devices" });
  assert.equal(run(null).tab, "dashboard", "without the recorded entry, Back would land on Dashboard");
});

function releaseHarness() {
  const calls = { fetch: [], status: [] };
  const fetch = async (url, init) => { calls.fetch.push({ url, init }); return { ok: true }; };
  const release = fn(["fetch", "loadKvmStatus"], slice("  async function releasePort(", "  useEffect(() => () => {"), "releasePort")(fetch, id => calls.status.push(id));
  return { release, calls };
}

test("releasePort frees only this session's lease, and only after marking succeeded", async () => {
  let h = releaseHarness();
  await h.release("kvm1", 1, Promise.resolve(null));
  assert.deepEqual(h.calls.fetch, [], "marking failed: no mark-free");

  h = releaseHarness();
  await h.release("kvm1", 1, Promise.resolve("b".repeat(32)));
  assert.equal(h.calls.fetch[0].url, "/api/kvms/kvm1/ports/1/mark-free", "the lease never goes in the URL");
  assert.deepEqual(JSON.parse(h.calls.fetch[0].init.body), { lease: "b".repeat(32) });
  assert.equal(h.calls.fetch[0].init.headers["Content-Type"], "application/json");
  assert.deepEqual(h.calls.status, ["kvm1"]);

  h = releaseHarness();
  await h.release("kvm1", 2, Promise.resolve(""));
  assert.equal(h.calls.fetch.length, 1);
  assert.equal(h.calls.fetch[0].init.body, undefined, "no lease from an older server: no body");

  h = releaseHarness();
  await h.release("kvm1", 2, Promise.resolve(""), { leaseOnly: true });
  assert.deepEqual(h.calls.fetch, []);

  h = releaseHarness();
  await h.release("kvm1", 4, Promise.resolve("c"), { keepalive: true });
  assert.equal(h.calls.fetch[0].init.keepalive, true);
  assert.deepEqual(h.calls.status, [], "no status refresh while the page is going away");
});

test("closing the inline console frees its port and leaves its history entry", () => {
  const calls = { released: [], back: 0 };
  const consoleState = { deviceId: "kvm1", port: 4, leaseP: Promise.resolve("d") };
  const make = state => {
    const inlineConsoleRef = { current: consoleState };
    const history = { state, back() { calls.back++; } };
    return fn(["inlineConsoleRef", "showInlineConsole", "releasePort", "history"], slice("  function closeInlineConsole(", "  const closeConsoleRef"), "closeInlineConsole")(
      inlineConsoleRef, value => { inlineConsoleRef.current = value; }, (...args) => calls.released.push(args), history);
  };
  const close = make({ kvmConsole: true });
  close();
  close();
  assert.equal(calls.released.length, 1, "a second close does nothing");
  assert.deepEqual(calls.released[0].slice(0, 2), ["kvm1", 4]);
  assert.equal(calls.back, 1, "closing from the page goes back over the console's entry");
  make({ kvmConsole: false })({ fromHistory: true });
  assert.equal(calls.back, 1, "Back already left the entry");
  make({ kvmConsole: true })({ fromHistory: true, keepalive: true });
  assert.deepEqual(calls.released.at(-1)[3], { keepalive: true });
  assert.equal(calls.back, 1);
});

function devicesHarness() {
  const state = { devices: [], sets: 0, error: "x", loading: true };
  const pending = [];
  const api = { getDevices: () => new Promise((resolve, reject) => pending.push({ resolve, reject })) };
  const deps = {
    api, devicesSeq: { current: 0 }, devicesJson: { current: "" },
    setDevices: value => { state.devices = value; state.sets++; },
    setDeviceError: value => { state.error = value; },
    setLoading: value => { state.loading = value; },
    errorMessage: e => e.message,
  };
  const load = fn(Object.keys(deps), slice("  async function loadDevices() {", "  async function loadPduStatus("), "loadDevices")(...Object.values(deps));
  return { load, state, pending, deps };
}

test("loadDevices returns the list, keeps an unchanged array and ignores stale answers", async () => {
  const h = devicesHarness();
  const first = h.load();
  h.pending[0].resolve([{ id: "a" }]);
  assert.deepEqual(await first, [{ id: "a" }]);
  assert.equal(h.state.sets, 1);
  assert.equal(h.state.error, "");
  const kept = h.state.devices;
  const again = h.load();
  h.pending[1].resolve([{ id: "a" }]);
  await again;
  assert.equal(h.state.devices, kept, "same JSON: same array, so status polling is not restarted");

  const older = h.load();
  const newer = h.load();
  h.pending[3].resolve([{ id: "a" }, { id: "b" }]);
  await newer;
  h.pending[2].resolve([{ id: "a" }]);
  assert.deepEqual(await older, [{ id: "a" }], "the caller still gets what was fetched");
  assert.deepEqual(h.state.devices.map(d => d.id), ["a", "b"], "an older answer never replaces a newer one");

  const failing = h.load();
  h.pending[4].reject(new Error("offline"));
  assert.equal(await failing, undefined);
  assert.equal(h.state.error, "offline");
  assert.equal(h.state.loading, false);
});

test("the device list is polled in its own effect, not in the [devices] status effect", () => {
  const poll = slice("  useEffect(() => {\n    const timer = setInterval(() => { if (!document.hidden) loadDevices(); }", "  }, [preferences.refresh_seconds]);");
  assert.match(poll, /preferences\.refresh_seconds \* 1000/);
  const statusEffect = slice("    if (devices.length === 0) return;", "  }, [devices, preferences.refresh_seconds]);");
  assert.doesNotMatch(statusEffect, /loadDevices/);
});

test("a 409 on labels reloads and hands the fresh device to the editor", async () => {
  const run = async (list) => {
    const order = [];
    const conflict = Object.assign(new Error("409: changed"), { status: 409 });
    const save = fn(["api", "loadDevices", "refreshAllStatuses"], slice("  async function saveLabels(", "  // The X clears"), "saveLabels")(
      { updateLabels: async () => { order.push("patch"); throw conflict; } },
      async () => { order.push("load"); return list; },
      async () => { order.push("statuses"); });
    const error = await save("pdu1", {}, "rev").catch(e => e);
    return { error, order };
  };
  const { error, order } = await run([{ id: "pdu0" }, { id: "pdu1", labels: { 4: "NEW" } }]);
  assert.equal(error.status, 409);
  assert.deepEqual(error.latest, { id: "pdu1", labels: { 4: "NEW" } });
  assert.deepEqual(order, ["patch", "load", "statuses"]);
  assert.equal((await run(undefined)).error.latest, undefined, "reload failed: no latest device");
});

test("one place (R1): the Admin menu is Users, Engineers, SSH, AI assistant and Help & About, per role", () => {
  const menuSource = app.match(/const adminMenu = ([^;]+);/)?.[1];
  const pageSource = app.match(/const adminPage = ([^;]+);/)?.[1];
  assert.ok(menuSource && pageSource, "App builds the Admin menu");
  const menu = (accountMode, canAdmin, canOperate) => new Function("accountMode", "canAdmin", "canOperate", `return ${menuSource};`)(accountMode, canAdmin, canOperate);
  const page = (adminMenu, adminSection) => new Function("adminMenu", "adminSection", `return ${pageSource};`)(adminMenu, adminSection);
  const labels = list => list.map(([, label]) => label);
  assert.deepEqual(labels(menu("accounts", true, true)), ["Users", "Engineers", "SSH", "AI assistant", "Help & About"]);
  assert.deepEqual(labels(menu("legacy", true, true)), ["Engineers", "SSH", "AI assistant", "Help & About"]);
  assert.deepEqual(labels(menu("accounts", false, true)), ["SSH", "Help & About"]);
  assert.deepEqual(labels(menu("accounts", false, false)), ["Help & About"]);
  // A bare ?tab=admin (or a section the account cannot see, or an old one) opens the first section it can see.
  assert.equal(page(menu("accounts", true, true), ""), "users");
  assert.equal(page(menu("accounts", false, true), ""), "ssh");
  assert.equal(page(menu("accounts", false, false), "users"), "help");
  assert.equal(page(menu("accounts", true, true), "mapping"), "users");
  assert.equal(page(menu("accounts", true, true), "assistant"), "assistant");
  // The old pages are not rendered any more (their files stay until WP-8) and the menu has no Hebrew label.
  for (const gone of ["<SyncView", "<LocationsView", "<ConnectionsView", "<RemovedServersView", '"Removed servers"', '"PDU–KVM mapping"', '["devices","Devices"]']) {
    assert.ok(!app.includes(gone), `App.jsx still has ${gone}`);
  }
  assert.doesNotMatch(app, /[\u0590-\u05ff]/, "App.jsx UI text is English");
  for (const section of ["users", "engineers", "assistant", "ssh", "help"]) assert.match(app, new RegExp(`adminPage === "${section}"`));
});

test("one place (R1): an old Admin page's address lands in Manage", () => {
  const retired = fn([], slice("function retiredAdminSearch(", "// Before the page reads its address"), "retiredAdminSearch")();
  const linked = fn([], `const ADMIN_SECTIONS = ${app.match(/const ADMIN_SECTIONS = (\[[^\]]+\]);/)[1]};\n${slice("function linkedAdminSection(", "// An old Admin page")}`, "linkedAdminSection")();
  const cases = {
    "?tab=admin&section=devices": "?tab=inventory&type=pdu,kvm",
    "?tab=admin&section=mapping": "?tab=inventory&type=pdu,kvm",
    "?tab=sync": "?tab=inventory&type=pdu,kvm",
    "?tab=admin&section=removed": "?tab=inventory&show=deleted",
    "?tab=admin&show=removed": "?tab=inventory&show=deleted",
    "?tab=inventory&show=removed": "?tab=inventory&show=deleted",
    "?tab=admin&section=locations": "?tab=inventory&type=server&show=no-location",
    "?tab=locations": "?tab=inventory&type=server&show=no-location",
    "?tab=admin&section=connections": "?tab=inventory&type=server",
    "?tab=connections&srv=opt11": "?tab=inventory&type=server&srv=opt11",
  };
  for (const [from, to] of Object.entries(cases)) assert.equal(retired(from), to, from);
  for (const kept of ["", "?tab=admin", "?tab=admin&section=ssh", "?tab=admin&section=users", "?tab=assistant", "?tab=inventory",
    "?tab=inventory&show=deleted", "?tab=racks&show=removed", "?tab=admin&section=constructor", "?tab=admin&section=__proto__"]) {
    assert.equal(retired(kept), null, kept);
  }
  assert.equal(linked("?tab=admin&section=ssh"), "ssh");
  assert.equal(linked("?tab=admin&section=devices"), "", "an old section is not a menu section");
  assert.equal(linked("?tab=admin"), "");
  // It runs before LabManagerApp reads ?tab=, and replaces the address (no extra history step).
  assert.match(app, /useState\(\(\) => \{ leaveRetiredAdminPage\(\); return displayRequested\(\); \}\)/);
  assert.match(slice("function leaveRetiredAdminPage(", "import { dashboardStats }"), /window\.history\.replaceState\(/);
});

test("one place (R1): PDU and KVM windows delete through the one Delete dialog; removed servers read as default names", () => {
  const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
  for (const file of ["../devices/PduWindow.jsx", "../devices/KvmWindow.jsx"]) {
    const source = read(file);
    assert.match(source, /deleteTarget=\{\{ kind: "device", id: device\.id \}\} deleteRole="admin"/, file);
    assert.match(source, /act\.openDelete\(\[\{ kind: "device", id: device\.id \}\]\)/, file);
    assert.match(source, /onDelete=\{openDelete\}/, file);
    assert.doesNotMatch(source, /deleteDevice/, `${file}: the legacy DELETE answers 409`);
  }
  assert.doesNotMatch(app, /handleDeleteDevice|deleteDevice:/);
  const deviceWindow = read("../devices/DeviceWindow.jsx");
  assert.match(deviceWindow, /withoutRemovedDevice\(found, data\.hidden\)/);
  assert.match(deviceWindow, /withoutRemovedStatus\(reading, data\.hidden\)/);
  // The Dashboard's Add is Manage's Add device dialog.
  assert.match(app, /<AddDeviceDialog racks=\{racks\}/);
  assert.doesNotMatch(app, /<AddDeviceModal /);
  // A read-only window (a removed server) keeps Delete… for a role that may delete.
  const shell = read("../window/WindowShell.jsx");
  assert.match(shell, /<span className="lab-window-readonly">\{readOnlyText\}<\/span>\s*\{mayDelete && <button[^>]*onClick=\{openDelete\}>Delete…<\/button>\}/);
  // RestoreDialog's toast says when the server stays removed.
  assert.match(read("../server/RemoveAction.jsx"), /act\.toast\(deleted \? restoredText\(/);
});

test("Mark KVM free names the ports it clears, does nothing on Cancel, and clears nothing when the ports changed", async () => {
  const shown = { ports: [{ number: 1, label: "OPT11", in_use: true }, { number: 2, label: "OPT12", in_use: false }, { number: 4, label: "", in_use: true }] };
  // answer(question) plays the dialog: false (Cancel), true (accept), or "check" (accept only if revalidate passes).
  const run = async (answer, fresh = shown) => {
    const calls = { confirm: [], marked: [], status: [], read: [], refusal: null };
    const confirm = async question => {
      calls.confirm.push(question);
      if (answer !== "check") return answer;
      calls.refusal = await question.revalidate();
      return !calls.refusal;
    };
    const free = fn(["devices", "kvmStatuses", "confirm", "api", "loadKvmStatus", "setKvmStatuses"], slice("  async function handleMarkKvmFree(", "  async function handleOutletAction("), "handleMarkKvmFree")(
      [{ id: "kvm1", name: "KVM 01" }], { kvm1: shown }, confirm,
      { markKvmFree: async id => { calls.marked.push(id); }, getKvmStatus: async id => { calls.read.push(id); return fresh; } },
      async id => { calls.status.push(id); }, () => {});
    await free("kvm1");
    return calls;
  };
  const cancelled = await run(false);
  const question = cancelled.confirm[0];
  assert.equal(question.title, "Mark KVM 01 free?");
  assert.deepEqual(question.targets, ["OPT11 (P1)", "P4"]);
  assert.match(question.impact, /OPT11 \(P1\), P4/);
  assert.doesNotMatch(JSON.stringify(question), /OPT12/);
  assert.deepEqual(cancelled.marked, []);
  const accepted = await run("check");
  assert.deepEqual([accepted.read, accepted.refusal, accepted.marked, accepted.status], [["kvm1"], null, ["kvm1"], ["kvm1"]]);
  const changed = await run("check", { ports: [...shown.ports.slice(0, 2), { number: 3, label: "OPT13", in_use: true }, { number: 4, label: "", in_use: true }] });
  assert.match(changed.refusal, /The ports marked IN USE on KVM 01 changed: OPT11 \(P1\), OPT13 \(P3\), P4\. Nothing was cleared/);
  assert.deepEqual(changed.marked, [], "another set of ports than the one shown clears nothing");
});

test("rack selection is its own history entry and tab changes clear it", () => {
  const harness = (rackParam, href = "https://example.test/?tab=racks") => {
    const calls = { push: [], rack: [], navigate: [] };
    const window = { location: { href } };
    const history = { pushState: (state, title, url) => calls.push.push({ state, url: String(url) }) };
    const source = slice("  // navigate() plus the rack", "  useEffect(() => {\n    const onPop");
    const { selectRack, goTo } = fn(["window", "history", "setRackParam", "rackParam", "adminSection", "navigate", "navigateAdmin"], source, "{ selectRack, goTo }")(
      window, history, value => calls.rack.push(value), rackParam, "devices", (...args) => calls.navigate.push(args), () => {});
    return { selectRack, goTo, calls };
  };
  let h = harness(null);
  h.selectRack("Rack-02");
  assert.equal(new URL(h.calls.push[0].url).searchParams.get("rack"), "Rack-02");
  assert.equal(new URL(h.calls.push[0].url).searchParams.get("tab"), "racks");
  assert.deepEqual(h.calls.push[0].state, { tab: "racks", view: { kind: "dashboard" }, adminSection: "devices" });
  assert.deepEqual([h.calls.rack, h.calls.navigate], [["Rack-02"], []], "no navigate(): Edit mode stays");
  h = harness("Rack-02", "https://example.test/?tab=dcim&rack=Rack-02");
  h.selectRack(null);
  const url = new URL(h.calls.push[0].url);
  assert.deepEqual([url.searchParams.get("tab"), url.searchParams.has("rack"), h.calls.rack], ["racks", false, [null]]);
  h = harness("Rack-02");
  h.selectRack("Rack-02");
  assert.deepEqual(h.calls.push, [], "the rack already shown adds no history entry");
  h.goTo("racks");
  h.goTo("racks", "Rack-03");
  assert.deepEqual(h.calls.rack, [null, "Rack-03"]);
  assert.deepEqual(h.calls.navigate, [["racks", undefined], ["racks", "Rack-03"]]);
  assert.match(app, /<DcimView section=\{mainTab\}[^>]*\n\s*rack=\{rackParam\} onRackChange=\{selectRack\}/);
  assert.match(app, /onNavigate=\{goTo\}/);
  assert.match(app, /navigate=\{goTo\} openDetail=\{openDetail\}/);
});
