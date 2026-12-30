import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ADMIN_SECTIONS, adminPages, labAddress, leavesFor, pageOfTab } from "../shell/nav.js";
import { PAGE_DROP_PARAMS, WINDOW_DROP_PARAMS, windowSearch } from "../window/windowUrl.js";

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

test("navigate and onPop know nothing about racks: the address holds the selection, the console has its own listeners", () => {
  const nav = slice("  function navigate(", "  function openDetail(");
  const pop = slice("    const onPop =", '    window.addEventListener("popstate"');
  assert.doesNotMatch(pop, /inlineConsole|kvmConsole|closeInlineConsole/);
  // An open console is a history step of its own: leaving for another page takes its place, so Back does not land on it.
  assert.doesNotMatch(nav, /inlineConsole/);
  assert.match(nav, /overConsole = !!history\.state\?\.kvmConsole;/);
  assert.match(nav, /if \(overConsole && same\) closeInlineConsole\(\);\s*else if \(overConsole\) history\.replaceState\(state, "", url\);/);
  // A rack, a floor or a server is the address's window (window/windowUrl.js); App keeps no copy that could disagree.
  assert.doesNotMatch(app, /rackParam|selectRack|editMode/);
  // The extra listeners come after the original popstate registration, which the region ends at.
  assert.ok(app.indexOf('window.addEventListener("popstate", onHistory)') > app.indexOf('window.addEventListener("popstate", onPop)'));
  assert.match(slice("    const onHistory =", "    const onPageHide ="), /if \(!history\.state\?\.kvmConsole\) closeConsoleRef\.current\(\{ fromHistory: true \}\);/);
  assert.match(app, /window\.addEventListener\("pagehide", onPageHide\)/);
});

function consoleHarness({ inUse = false, confirmAnswer = true, popup = null, markOk = true, lease = "a".repeat(32), noLease = false,
  state = { tab: "consoles", view: { kind: "kvm", id: "kvm1" } }, view = { kind: "kvm", id: "kvm1" } } = {}) {
  const calls = { open: [], fetch: [], confirm: [], pushState: [], replaceState: [], released: [], shown: [], errors: [], status: [] };
  const window = { open: url => { calls.open.push(url); return popup; } };
  // The confirmation in the page: onAccept runs inside the confirm click, before the answer.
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
  assert.match(question.impact, /OPT11 on KVM 01 is marked in use/);
  assert.deepEqual(question.targets, ["OPT11 (P1) on KVM 01"]);
  assert.deepEqual([h.calls.open, h.calls.fetch, h.calls.shown], [[], [], []]);
  const free = consoleHarness({ inUse: false });
  assert.equal(free.open("kvm1", 1), "inline", "a free port opens at once, synchronously, without a question");
  assert.equal(free.calls.confirm.length, 0);
  assert.doesNotMatch(slice("  function openKvmConsole(", "  function showInlineConsole("), /window\.confirm|\bconfirm\(`/);
});

test("the console opens inside the page; a tab of its own only when asked, and then inside the click", async () => {
  const page = consoleHarness({ popup: { closed: false } });
  assert.equal(page.open("kvm1", 1), "inline");
  assert.deepEqual(page.calls.open, [], "no window is opened unless a new tab was asked for");
  assert.equal(page.calls.shown.length, 1);
  const tab = consoleHarness({ popup: { closed: false } });
  assert.equal(tab.open("kvm1", 1, { newTab: true }), "popup");
  assert.deepEqual([tab.calls.open, tab.calls.shown], [["/api/kvms/kvm1/autologin?port=1"], []]);
  assert.deepEqual(tab.calls.fetch.map(c => c.url), ["/api/kvms/kvm1/ports/1/mark-in-use"], "both ways mark the port");
  // The console page must not be able to navigate this tab.
  assert.match(slice("  function openConsolePopup(", "  // Without a popup"), /popup\.opener = null/);
});

test("Open anyway opens the new tab inside the confirm click, then marks the port; a relabelled port is refused", async () => {
  const h = consoleHarness({ inUse: true, popup: { closed: false } });
  let openedInClick = null;
  const realOpen = h.calls.open;
  const asked = h.open("kvm1", 1, { newTab: true });
  openedInClick = realOpen.length;
  assert.equal(await asked, "popup");
  assert.equal(openedInClick, 1, "window.open ran inside onAccept, before the answer resolved");
  assert.deepEqual(h.calls.open, ["/api/kvms/kvm1/autologin?port=1"]);
  assert.deepEqual(h.calls.fetch.map(c => c.url), ["/api/kvms/kvm1/ports/1/mark-in-use"]);

  const inside = consoleHarness({ inUse: true, popup: { closed: false } });
  assert.equal(await inside.open("kvm1", 1), "inline");
  assert.deepEqual([inside.calls.open.length, inside.calls.shown.length], [0, 1], "accepted without a new tab: the console in the page");

  const blocked = consoleHarness({ inUse: true });
  assert.equal(await blocked.open("kvm1", 1, { newTab: true }), "inline", "a refused popup still opens the console in the page");
  assert.equal(blocked.calls.shown.length, 1);

  const stale = consoleHarness({ inUse: true });
  stale.open("kvm1", 1);
  const { revalidate } = stale.calls.confirm[0];
  assert.equal(revalidate(), null, "the shown port still carries OPT11");
  stale.kvmStatusesRef.current = { kvm1: { ports: [{ number: 1, label: "OPT99", in_use: true }] } };
  assert.match(revalidate(), /Port 1 on KVM 01 is OPT99 now, not OPT11\. Nothing was opened/);
});

test("the console that is open here already is this session's own mark: asked for again, it is shown and asks nothing", async () => {
  const h = consoleHarness({ inUse: true });
  await h.open("kvm1", 1);
  assert.equal(h.calls.confirm.length, 1, "somebody else's mark: asked once");
  assert.equal(h.open("kvm1", 1), "inline", "at once, no question");
  assert.deepEqual([h.calls.confirm.length, h.calls.fetch.length, h.calls.shown.length, h.calls.released.length], [1, 1, 1, 0], "nothing is marked, freed or loaded again");
});

test("mark-in-use refreshes the KVM status and resolves to the lease", async () => {
  const h = consoleHarness();
  h.open("kvm1", 1);
  assert.equal(h.calls.fetch[0].url, "/api/kvms/kvm1/ports/1/mark-in-use");
  const shown = h.calls.shown[0];
  assert.equal(await shown.leaseP, "a".repeat(32));
  assert.deepEqual(h.calls.status, ["kvm1"], "In use shows without waiting for the next poll");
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
  // The same port in a new tab that the browser refused: the console loads here again, under a new mark.
  assert.equal(h.open("kvm1", 1, { newTab: true }), "inline");
  assert.deepEqual(h.calls.released[1][3], { leaseOnly: true }, "the same port is freed only with a lease");
  assert.equal(h.calls.pushState.length, 1);

  const popup = consoleHarness({ popup: { closed: false } });
  popup.open("kvm1", 1, { newTab: true });
  assert.deepEqual([popup.calls.shown, popup.calls.pushState], [[], []], "a console in its own tab stays out of the page history");
  const popupFirstLoad = consoleHarness({ popup: { closed: false }, state: null });
  popupFirstLoad.open("kvm1", 1, { newTab: true });
  assert.deepEqual(popupFirstLoad.calls.replaceState, [], "and leaves the first entry alone too");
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

  // Closing goes back to that entry; onPop must read it as Consoles, not as the Lab page.
  const run = state => {
    const seen = {};
    // linkedAdminSection: the ?section= deep link.
    const onPop = fn(["location", "setView", "setMainTab", "setAdminSection", "linkedAdminSection", "leaveRetiredPage", "pageOfTab", "TWIN_ENABLED", "twinRefToReplay", "twinRefRef", "showInTwin"],
      slice("    const onPop =", '    window.addEventListener("popstate"'), "onPop")(
      { search: "" }, value => { seen.view = value; }, value => { seen.tab = value; }, value => { seen.section = value; }, () => "devices", () => { seen.address = "checked"; },
      pageOfTab, false, () => null, { current: null }, () => {});
    onPop({ state });
    assert.equal(seen.address, "checked", "an old address in the history becomes the one that replaced it");
    delete seen.address;
    return seen;
  };
  assert.deepEqual(run(h.calls.replaceState[0]), { view: { kind: "dashboard" }, tab: "consoles", section: "devices" });
  assert.equal(run(null).tab, "lab", "without the recorded entry, Back would land on the Lab page");
  assert.equal(run({ tab: "racks", view: { kind: "dashboard" } }).tab, "lab", "an entry written before the redesign");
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

test("a page that is open already follows the address when it is asked for again", () => {
  const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  for (const page of ["LabPage", "PowerPage", "ScanView", "MonitoringView", "RemoteInstallView"]) assert.match(app, new RegExp(`<${page} visit=\\{visit\\}`), page);
  assert.match(read("../pages/PowerPage.jsx"), /if \(seen !== visit\) \{ const here = parsePower\(window\.location\.search\); setSeen\(visit\); setFocus\(here\.focus\); setFilter\(here\.show\); \}/);
  assert.match(read("../pages/ScanView.jsx"), /if \(seen !== visit\) \{ setSeen\(visit\); setView\(fromAddress\(\)\); \}/);
  // As after a Back: the Ping monitor asks about unsaved settings, and only then takes the address; Remote install opens the list.
  const monitor = read("../pages/MonitoringView.jsx"), again = monitor.indexOf("asked.current = visit; popped.current(); }, [visit]);");
  assert.ok(again > 0 && again < monitor.indexOf("useEffect(() => { write({ ...state, q: new URLSearchParams(window.location.search).get(\"q\")"), "before the effect that writes the address");
  // A Back brings the text first: it is written alone, or the page's old filter would replace the one of that address.
  assert.match(monitor, /write\(\{ \.\.\.monitorState\(window\.location\.search\), q \}\); \}, \[q\]\);/);
  assert.match(read("../map/LabPage.jsx"), /write\(parseLabState\(window\.location\.search\), text\); \}, \[text, write\]\);/);
  assert.match(read("../pages/ScanView.jsx"), /write\("q", q\.trim\(\)\); \}, \[q\]\);/);
  assert.match(read("../pages/RemoteInstallView.jsx"), /asked\.current = visit; followAddress\(\); \}, \[visit\]\);/);
});

test("Back to another page: the page that goes writes nothing into that page's address", () => {
  const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n"), at = (search, state = null) => ({ location: { search }, history: { state } });
  assert.deepEqual([leavesFor("lab", at("?tab=inventory&show=deleted&q=opt7")), leavesFor("lab", at("?tab=lab&view=table")), leavesFor("lab", at("")), leavesFor("lab", at("?tab=racks"))], [true, false, false, false]);
  assert.deepEqual([leavesFor("monitoring", at("", { tab: "monitoring" })), leavesFor("monitoring", at("?tab=monitoring", { tab: "lab" })), leavesFor("power", at("?tab=lab"))], [false, true, true], "a start page has no tab in its address, but its step knows it");
  assert.match(read("../map/LabPage.jsx"), /const write = useCallback\(\(own, q\) => \{\n    if \(leavesFor\("lab"\)\) return;/);
  assert.match(read("../pages/MonitoringView.jsx"), /const write = \(value, push = false\) => \{\n    if \(leavesFor\("monitoring"\)\) return;/);
  assert.match(read("../pages/PowerPage.jsx"), /const elsewhere = \(\) => leavesFor\("power"\);/);
});

test("signing out closes the console first and waits until its port is free", async () => {
  let free, back = 0;
  const inlineConsoleRef = { current: { deviceId: "kvm1", port: 4, leaseP: Promise.resolve("d") } }, sent = [];
  const close = fn(["inlineConsoleRef", "showInlineConsole", "releasePort", "history"], slice("  function closeInlineConsole(", "  const closeConsoleRef"), "closeInlineConsole")(
    inlineConsoleRef, value => { inlineConsoleRef.current = value; }, (...args) => { sent.push(args[3]); return new Promise(done => { free = done; }); }, { state: { kvmConsole: true }, back() { back++; } });
  let done = false;
  const wait = close({ keepalive: true }).then(() => { done = true; });
  await Promise.resolve();
  assert.deepEqual([inlineConsoleRef.current, sent, back, done], [null, [{ keepalive: true }], 1, false], "closed, its step in the history left, the port still asked for");
  free();
  await wait;
  assert.equal(close({ keepalive: true }), undefined, "no console open: nothing to wait for");
  assert.match(app, /useEffect\(\(\) => beforeSignOut\(\(\) => closeConsoleRef\.current\(\{ keepalive: true \}\)\), \[\]\);/);
});

test("a console's history step without its console is an ordinary step of its page", () => {
  const left = state => {
    const seen = [], window = { history: { state, replaceState: next => seen.push(next) } };
    fn(["window"], slice("function leaveConsoleStep(", "const OPEN_ASSISTANT"), "leaveConsoleStep")(window)();
    return seen;
  };
  assert.deepEqual(left({ tab: "consoles", kvmConsole: true }), [{ tab: "consoles" }]);
  assert.deepEqual([left({ tab: "consoles" }), left(null)], [[], []], "every other step stays as it is");
  assert.match(app, /useState\(leaveConsoleStep\);/, "the site was loaded again with a console open");
  assert.match(slice("    const onHistory =", "    const onPageHide ="), /else if \(!inlineConsoleRef\.current\) \{ leaveConsoleStep\(\);/, "Forward onto a closed console");
});

test("a menu tells a screen reader which entry is the open page or the present choice, not only with a picture", () => {
  const kit = readFileSync(new URL("../ui/kit.jsx", import.meta.url), "utf8");
  assert.match(kit, /"aria-current": item\.checked \? \(item\.href \? "page" : "true"\) : undefined/);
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

test("one place (R1): the Admin page shown is the one asked for when the role has it, else the first it has", () => {
  const menuSource = app.match(/const adminMenu = ([^;]+);/)?.[1];
  const pageSource = app.match(/const adminPage = ([^;]+);/)?.[1];
  assert.ok(menuSource && pageSource, "App works out the Admin page from the role's menu (shell/nav.js)");
  const menu = (accountMode, canAdmin, canOperate) => new Function("adminPages", "accountMode", "canAdmin", "canOperate", `return ${menuSource};`)(adminPages, accountMode, canAdmin, canOperate);
  const page = (adminMenu, adminSection) => new Function("adminMenu", "adminSection", `return ${pageSource};`)(adminMenu, adminSection);
  assert.deepEqual(menu("accounts", true, true), ["users", "engineers", "ssh", "assistant", "help"]);
  assert.deepEqual(menu("legacy", true, true), ["engineers", "ssh", "assistant", "help"]);
  assert.deepEqual(menu("accounts", false, true), ["ssh", "help"]);
  assert.deepEqual(menu("accounts", false, false), ["help"]);
  // A bare ?tab=admin (or a section the account cannot see, or an old one) opens the first section it can see.
  assert.equal(page(menu("accounts", true, true), ""), "users");
  assert.equal(page(menu("accounts", false, true), ""), "ssh");
  assert.equal(page(menu("accounts", false, false), "users"), "help");
  assert.equal(page(menu("accounts", true, true), "mapping"), "users");
  assert.equal(page(menu("accounts", true, true), "assistant"), "assistant");
  // The old pages are not rendered any more and the menu has no Hebrew label.
  for (const gone of ["<SyncView", "<LocationsView", "<ConnectionsView", "<RemovedServersView", "<DcimView", "<ManageView", "<StatsBar", '"Removed servers"', '"PDU–KVM mapping"']) {
    assert.ok(!app.includes(gone), `App.jsx still has ${gone}`);
  }
  assert.doesNotMatch(app, /[\u0590-\u05ff]/, "App.jsx UI text is English");
  for (const section of ["users", "engineers", "assistant", "ssh", "help"]) assert.match(app, new RegExp(`adminPage === "${section}"`));
  // Each page checks the role itself as well, so a section can never be shown by its address alone.
  for (const section of ["users", "engineers", "assistant"]) assert.match(app, new RegExp(`adminPage === "${section}" && canAdmin && <`));
});

test("one place (R1): an old Admin page's address lands in Equipment", () => {
  const retired = fn([], slice("function retiredAdminSearch(", "// Before the page reads its address"), "retiredAdminSearch")();
  const linked = fn(["ADMIN_SECTIONS"], slice("function linkedAdminSection(", "// An old Admin page"), "linkedAdminSection")(ADMIN_SECTIONS);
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
  // It runs before LabManagerApp reads ?tab=, and replaces the address (no extra history step): an old Admin address first,
  // else an old Dashboard or Racks one (shell/nav.js labAddress).
  assert.match(app, /useState\(\(\) => \{ leaveRetiredPage\(\); return displayRequested\(\); \}\)/);
  const leave = search => {
    const seen = [];
    const window = { location: { search, pathname: "/", hash: "#x" }, history: { state: { tab: "x" }, replaceState: (state, title, url) => seen.push([state, url]) } };
    fn(["window", "retiredAdminSearch", "labAddress", "TWIN_ENABLED"], slice("function leaveRetiredPage(", "const OPEN_ASSISTANT"), "leaveRetiredPage")(window, retired, labAddress, false)();
    return seen;
  };
  assert.deepEqual(leave("?tab=sync"), [[{ tab: "x" }, "/?tab=inventory&type=pdu,kvm#x"]]);
  assert.deepEqual(leave("?tab=racks&rack=Rack-05"), [[{ tab: "x" }, "/?tab=lab&open=rack:Rack-05#x"]]);
  assert.deepEqual(leave("?tab=power&srv=opt11"), [], "a current address is left alone");
});

test("one place (R1): PDU and KVM windows delete through the one Delete dialog; removed servers read as default names", () => {
  const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
  for (const file of ["../devices/PduWindow.jsx", "../devices/KvmWindow.jsx"]) {
    const source = read(file);
    assert.equal(source.match(/deleteTarget=\{\{ kind: "device", id: device\.id \}\} deleteRole="admin"/g)?.length, 1, `${file}: one Delete, in More`);
    assert.doesNotMatch(source, /openDelete/, file);
    assert.doesNotMatch(source, /deleteDevice/, `${file}: the legacy DELETE answers 409`);
  }
  assert.doesNotMatch(app, /handleDeleteDevice|deleteDevice:/);
  const deviceWindow = read("../devices/DeviceWindow.jsx");
  assert.match(deviceWindow, /withoutRemovedDevice\(found, data\.hidden\)/);
  assert.match(deviceWindow, /withoutRemovedStatus\(reading, data\.hidden\)/);
  // A device is added in one place, the Equipment page.
  assert.match(read("../equipment/EquipmentPage.jsx"), /<AddDeviceDialog kind=\{dialog\} rack=\{rack\} racks=\{racks\}/);
  assert.doesNotMatch(app, /AddDevice(Dialog|Modal)/);
  // A read-only window (a removed server) keeps Delete… for a role that may delete.
  const shell = read("../window/WindowShell.jsx");
  assert.match(shell, /<span className="lab-window-readonly">\{readOnlyText\}<\/span>\s*\{mayDelete && <button[^>]*onClick=\{openDelete\}>Delete<\/button>\}/);
  // RestoreDialog's toast says when the server stays removed.
  assert.match(read("../server/RemoveAction.jsx"), /act\.toast\(deleted \? restoredText\(/);
});

test("Mark KVM free names the ports it clears, does nothing on Cancel, and clears nothing when the ports changed", async () => {
  const shown = { ports: [{ number: 1, label: "OPT11", in_use: true }, { number: 2, label: "OPT12", in_use: false }, { number: 4, label: "", in_use: true }] };
  // answer(question) plays the dialog: false (Cancel), true (accept), or "check" (accept only if revalidate passes).
  const run = async (answer, fresh = shown, fails = "") => {
    const calls = { confirm: [], marked: [], status: [], read: [], said: [], toast: [], refusal: null };
    const confirm = async question => {
      calls.confirm.push(question);
      if (answer !== "check") return answer;
      calls.refusal = await question.revalidate();
      return !calls.refusal;
    };
    const free = fn(["devices", "kvmStatuses", "confirm", "api", "loadKvmStatus", "setKvmStatuses", "setKvmOpenError", "errorMessage", "labWindowRef"], slice("  async function handleMarkKvmFree(", "  async function handleOutletAction("), "handleMarkKvmFree")(
      [{ id: "kvm1", name: "KVM 01" }], { kvm1: shown }, confirm,
      { markKvmFree: async id => { if (fails) throw new Error(fails); calls.marked.push(id); }, getKvmStatus: async id => { calls.read.push(id); return fresh; } },
      async id => { calls.status.push(id); }, () => {}, text => calls.said.push(text), e => e.message, { current: { toast: text => calls.toast.push(text) } });
    await free("kvm1");
    return calls;
  };
  const cancelled = await run(false);
  const question = cancelled.confirm[0];
  assert.equal(question.title, "Mark all ports of KVM 01 free?");
  assert.equal(question.action, "Mark all free");
  assert.deepEqual(question.targets, ["Port 1, OPT11", "Port 4"]);
  assert.match(question.impact, /stays connected, but its port shows as free/);
  assert.doesNotMatch(JSON.stringify(question), /OPT12/);
  assert.deepEqual([cancelled.marked, cancelled.toast], [[], []]);
  const accepted = await run("check");
  assert.deepEqual([accepted.read, accepted.refusal, accepted.marked, accepted.status, accepted.said], [["kvm1"], null, ["kvm1"], ["kvm1"], [""]], "what an earlier try said goes away");
  assert.deepEqual(accepted.toast, ["KVM 01: every port shows as free now"]);
  const failed = await run("check", shown, "HTTP 502");
  assert.deepEqual([failed.marked, failed.said, failed.toast], [[], ["", "The ports of KVM 01 were not marked free: HTTP 502"], []], "a failure is said, not swallowed");
  const changed = await run("check", { ports: [...shown.ports.slice(0, 2), { number: 3, label: "OPT13", in_use: true }, { number: 4, label: "", in_use: true }] });
  assert.match(changed.refusal, /The ports in use on KVM 01 changed\. Now: Port 1, OPT11; Port 3, OPT13; Port 4\. Nothing was marked free\./);
  assert.deepEqual(changed.marked, [], "another set of ports than the one shown clears nothing");
});

test("a page change is one history step that drops the last page's window, filter and selection; a target opens with it", () => {
  const harness = (href = "https://example.test/?tab=lab") => {
    const calls = { push: [], replace: [], view: [], tab: [], section: [], search: [], scrolled: 0, twin: [], visits: 0, consoleClosed: 0 };
    const window = { location: { href }, scrollTo: () => { calls.scrolled++; } };
    const history = { state: null, pushState(state, title, url) { this.state = state; window.location.href = String(url); calls.push.push({ state, url: new URL(url) }); }, replaceState(state, title, url) { this.state = state; if (url) window.location.href = String(url); calls.replace.push(state); } };
    const source = `${slice("  function navigate(", "  // PDU and KVM details are")}${slice("  // Every way to another page", "  useEffect(() => {\n    const onPop")}`;
    const deps = { window, history, WINDOW_DROP_PARAMS, PAGE_DROP_PARAMS, windowSearch, pageOfTab, TWIN_ENABLED: false, isTwinRef: () => true, showInTwin: ref => calls.twin.push(ref), twinFocusRef: { current: false },
      setVisit: () => { calls.visits++; }, closeInlineConsole: () => { calls.consoleClosed++; },
      adminSection: "ssh", setView: v => calls.view.push(v), setMainTab: v => calls.tab.push(v), setAdminSection: v => calls.section.push(v), search: { setQ: v => calls.search.push(v) } };
    const api = fn(Object.keys(deps), source, "{ navigate, navigateAdmin, goTo }")(...Object.values(deps));
    return { ...api, calls, history, window, last: () => calls.push.at(-1).url.search.replace(/%3A/g, ":") };
  };
  let h = harness("https://example.test/?tab=lab&view=table&show=down&srv=opt11&sec=move&q=x&rack=Rack-01&shelf=2&add=server");
  h.goTo("power");
  assert.equal(h.last(), "?tab=power", "nothing of the last page is left in the address");
  assert.equal(h.calls.push.length, 1);
  assert.deepEqual(h.calls.push[0].state, { tab: "power", view: { kind: "dashboard" }, adminSection: "ssh" });
  assert.deepEqual([h.calls.tab, h.calls.search, h.calls.scrolled], [["power"], [""], 1], "a new page starts at its top with an empty search");
  h.goTo("inventory", { params: { type: "server", q: "opt1" } });
  assert.equal(h.last(), "?tab=inventory&type=server&q=opt1");
  assert.equal(h.calls.search.at(-1), "opt1");
  // Show on the map: the Lab page with the thing selected, whatever the old page was called.
  h.goTo("lab", { target: { kind: "server", id: "opt11" } });
  assert.equal(h.last(), "?tab=lab&srv=opt11");
  h.goTo("racks", "Rack-03");
  assert.equal(h.last(), "?tab=lab&open=rack:Rack-03");
  h.goTo("racks", { rack: "Rack-04" });
  assert.equal(h.last(), "?tab=lab&open=rack:Rack-04");
  h.goTo("dashboard");
  assert.equal(h.last(), "?tab=lab");
  h.goTo("twin", { ref: "rack:Rack-03" });
  assert.deepEqual([h.last(), h.calls.twin], ["?tab=lab", []], "the 3D page while it is switched off");
  h.navigateAdmin("users");
  assert.equal(h.last(), "?tab=admin&section=users");
  assert.equal(h.calls.section.at(-1), "users");
  h.goTo("admin", { params: { section: "engineers" } });
  assert.deepEqual([h.last(), h.calls.section.at(-1), h.history.state.adminSection], ["?tab=admin&section=engineers", "engineers", "engineers"], "asked for by its address: the same section shows");
  // Asked for where it is already: no step, and an open Lab page is told to read its address again.
  const steps = h.calls.push.length, visits = h.calls.visits;
  h.goTo("admin", { params: { section: "engineers" } });
  assert.deepEqual([h.calls.push.length, h.calls.visits], [steps, visits + 1]);
  // From an open console: its step becomes the new page's; the page under it only closes the console.
  h = harness("https://example.test/?tab=consoles");
  h.history.state = { tab: "consoles", kvmConsole: true };
  h.goTo("power");
  assert.deepEqual([h.calls.push.length, h.window.location.href, h.history.state.kvmConsole], [0, "https://example.test/?tab=power", undefined], "no empty step for the first Back");
  h = harness("https://example.test/?tab=consoles");
  h.history.state = { tab: "consoles", kvmConsole: true };
  h.goTo("consoles");
  assert.deepEqual([h.calls.push.length, h.calls.replace.length, h.calls.consoleClosed], [0, 0, 1]);
  // The terminal's server id stays only on the terminal's own page.
  h = harness("https://example.test/?tab=ssh&server=opt11");
  h.goTo("lab");
  assert.equal(h.last(), "?tab=lab");
  assert.match(app, /navigate=\{goTo\} openDetail=\{openDetail\}/);
  assert.match(app, /app=\{\{ goTo, outletAction: handleOutletAction,/);
});
