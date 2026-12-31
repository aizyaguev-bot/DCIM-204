import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createLiveReload } from "../api/liveReload.js";
import { answerOrder } from "../window/answerOrder.js";
import { isFreeOutletLabel, rackPdus, freeOutlets, floorOutlet, labelChangeText } from "../components/racks/serverMove.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

// ── createLiveReload: one reload at a time, nothing during a save, one more reload for whatever arrived meanwhile ──

test("live reload: a change reloads once with its domains", async () => {
  const runs = [];
  const live = createLiveReload(async domains => { runs.push(domains); });
  live.trigger(["layout"]);
  await tick(); await tick();
  assert.deepEqual(runs, [["layout"]]);
});

test("live reload: changes during a reload are coalesced into exactly one more reload", async () => {
  const runs = [];
  const gate = deferred();
  const live = createLiveReload(async domains => { runs.push(domains); if (runs.length === 1) await gate.promise; });
  live.trigger(["layout"]);
  await tick();
  live.trigger(["owners"]); live.trigger(["inventory"]); live.trigger(["owners"]);
  assert.equal(runs.length, 1, "nothing starts while a reload runs");
  gate.resolve();
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(runs.length, 2);
  assert.deepEqual(runs[1].sort(), ["inventory", "owners"]);
});

test("live reload: nothing reloads while a save of the view runs; one reload follows it", async () => {
  const runs = [];
  const live = createLiveReload(async domains => { runs.push(domains); });
  const save = deferred();
  const saving = live.during(() => save.promise);
  live.trigger(["layout"]); live.trigger(["inventory"]);
  await tick();
  assert.equal(runs.length, 0, "held while the save runs");
  assert.equal(live.pending(), true);
  save.resolve("saved");
  assert.equal(await saving, "saved");
  await tick(); await tick();
  assert.deepEqual(runs.map(d => d.sort()), [["inventory", "layout"]]);
});

test("live reload: a failed save or reload never stops later reloads", async () => {
  let n = 0;
  const live = createLiveReload(async () => { n++; if (n === 1) throw new Error("offline"); });
  await assert.rejects(live.during(async () => { throw new Error("refused"); }), /refused/);
  live.trigger(["layout"]);
  await tick(); await tick();
  live.trigger(["layout"]);
  await tick(); await tick();
  assert.equal(n, 2);
});

test("live reload: isBlocked holds a change until flush", async () => {
  let blocked = true;
  const runs = [];
  const live = createLiveReload(async d => { runs.push(d); }, { isBlocked: () => blocked });
  live.trigger(["inventory"]);
  await tick();
  assert.equal(runs.length, 0);
  blocked = false;
  live.flush();
  await tick(); await tick();
  assert.deepEqual(runs, [["inventory"]]);
});

// ── the PDU outlet and KVM port belong to the floor (the owner's correction, 2026-11-10) ──

const pdus = [
  { id: "pdu1", kind: "pdu", name: "PDU 01", rack: "Rack-01", port_count: 6, labels: { 1: "OPT11", 2: "OPT12", 3: "KVM Power", 4: "empty", 5: "Outlet 5" } },
  { id: "pdu9", kind: "pdu", name: "PDU 09", rack: "Rack-09", notes: "shared:Rack-01, x", port_count: 2, labels: { 1: "spare", 2: "OPT91" } },
  { id: "pdu2", kind: "pdu", name: "PDU 02", rack: "Rack-02", port_count: 2, labels: { 1: "empty", 2: "empty" } },
  { id: "pdu10", kind: "pdu", name: "PDU 10", rack: "Rack-10", notes: "shared:Rack-011", port_count: 1, labels: { 1: "empty" } },   // another rack's name that starts like Rack-01
  { id: "rack1", kind: "rack", name: "Rack 01", rack: "Rack-01", labels: {} },
];

test("free outlets: blank, default or placeholder labels on the rack's own and shared PDUs; KVM Power is never free", () => {
  assert.deepEqual(rackPdus(pdus, "Rack-01").map(p => p.id), ["pdu1", "pdu9"]);
  for (const label of ["", "  ", "Outlet 5", "port 2", "empty", "EMPTY", "Spare", "free", "n/a", "-", "--", "---"]) assert.equal(isFreeOutletLabel(label), true, label);
  for (const label of ["KVM Power", "kvm_power", "PDU", "OPT11", "Optn45 (PSU1)", "Spare 2", "OptXXX"]) assert.equal(isFreeOutletLabel(label), false, label);
  assert.deepEqual(freeOutlets(pdus, "Rack-01").map(o => `${o.pduId}:${o.outlet}:${o.label}`), ["pdu1:4:empty", "pdu1:5:Outlet 5", "pdu1:6:", "pdu9:1:spare"]);
  // the server's own list of empty ports wins: an outlet that names a server on the device itself is not free
  const empty = [{ device_id: "pdu1", port: "4" }, { device_id: "pdu1", port: "6" }];
  assert.deepEqual(freeOutlets(pdus, "Rack-01", empty).map(o => `${o.pduId}:${o.outlet}`), ["pdu1:4", "pdu1:6"]);
  assert.deepEqual(freeOutlets(pdus, "Rack-07"), []);
});

test("free outlets of a PDU whose outlet count is not filled in (0): its labels decide, the empty list says nothing about it", () => {
  // Every PDU of the lab: port_count 0, 24 saved names, and GET /locations empty_ports.pdu lists none of its outlets.
  const labels = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [i + 1, `Outlet ${i + 1}`]));
  const lab = [{ id: "pdu5", kind: "pdu", name: "PDU-Rack-05", rack: "Rack-05", port_count: 0, labels: { ...labels, 1: "OPTN116", 15: "KVM Power", 23: "Optn108" } }];
  assert.equal(freeOutlets(lab, "Rack-05", []).length, 21, "all but the two servers and KVM Power (QA 2026-12-28: none was offered)");
  assert.deepEqual(freeOutlets(lab, "Rack-05", []).filter(o => [1, 15, 23].includes(o.outlet)), []);
  // With a count, the list still wins inside it and the labels decide beyond it.
  const counted = [{ ...lab[0], port_count: 4 }];
  assert.deepEqual(freeOutlets(counted, "Rack-05", [{ device_id: "pdu5", port: "3" }]).map(o => o.outlet).slice(0, 4), [3, 5, 6, 7]);
});

test("free outlets read the PDU's own names and outlets while it answers", () => {
  const pdu = { id: "p", kind: "pdu", name: "PDU", rack: "Rack-01", port_count: 0, labels: { 1: "OPT11" } };
  const outlets = [{ number: 1, label: "OPT11" }, { number: 2, label: "Outlet 2" }, { number: 3, label: "OPT13" }, { number: 4, label: "" }];
  assert.deepEqual(freeOutlets([pdu], "Rack-01", [], { p: { reachable: true, outlets } }).map(o => o.outlet), [2, 4], "a server named only on the PDU is not free");
  assert.deepEqual(freeOutlets([pdu], "Rack-01", [], { p: { reachable: false, outlets } }), [], "an old reading of a PDU that does not answer offers nothing");
  assert.deepEqual(freeOutlets([pdu], "Rack-01", [], { p: { requestFailed: true, outlets: [] } }), []);
});

test("floorOutlet: the outlet labelled free for that floor when the PDU says so, else null (the dialog asks)", () => {
  const free01 = freeOutlets(pdus, "Rack-01");
  assert.equal(floorOutlet(free01, 4)?.outlet, 4, "an 'empty' outlet with the floor's number");
  assert.equal(floorOutlet(free01, 2), null, "two outlets are labelled free (pdu1 4 'empty', pdu9 1 'spare'), none with number 2");
  const only = free01.filter(o => o.pduId === "pdu9");
  assert.equal(floorOutlet(only, 3), null, "the only outlet labelled free, but number 1: says nothing about floor 3 (QA 2026-11-10)");
  assert.deepEqual(floorOutlet(only, 1), only[0], "the same outlet for floor 1");
  assert.equal(floorOutlet(free01.filter(o => o.label === "" || /^Outlet/.test(o.label)), 1), null, "default names say nothing about a floor");
  assert.equal(floorOutlet(freeOutlets(pdus, "Rack-02"), 2)?.outlet, 2);
  assert.equal(floorOutlet([...freeOutlets(pdus, "Rack-02"), { pduId: "pdu8", pduName: "PDU 08", outlet: 2, label: "empty" }], 2), null,
    "two PDUs label outlet 2 free: which one feeds the floor is not known");
  // QA's case: PDU 02 {1: Spare, 2: OPT22, 3: OPT23, 4: OPT24}: only floor 1 gets outlet 1 without asking.
  const spare = [{ pduId: "pdu2", pduName: "PDU 02", outlet: 1, label: "Spare" }];
  assert.deepEqual([1, 2, 3, 4].map(floor => floorOutlet(spare, floor)?.outlet ?? null), [1, null, null, null]);
});

test("labelChangeText says which outlet or port gets which server", () => {
  assert.equal(labelChangeText({ device_name: "PDU 01", kind: "pdu", port: "1", before: "OPT11", after: "OPT13" }), "PDU 01 outlet 1: OPT11 → OPT13");
  assert.equal(labelChangeText({ device_name: "KVM 01", kind: "kvm", port: "3", before: null, after: "OPT11" }), "KVM 01 port 3: — → OPT11");
});

// ── wiring: the feed starts once in App and the lab display; every view listens; the twin gets each change ──

test("App and the lab display start the change feed; App forwards every change to the 3D twin iframe", () => {
  const app = read("../App.jsx");
  const display = read("../pages/LabDisplay.jsx");
  assert.match(app, /startChangeFeed\(\)/);
  assert.match(display, /startChangeFeed\(\)/);
  assert.match(app, /postMessage\(\{ type: TWIN_DATA_CHANGED_MESSAGE, domains \}, location\.origin\)/);
});

test("moves on the map go through the server's move dialog: one move-server step with units_follow", () => {
  const page = read("../map/LabPage.jsx");
  const dialog = read("../server/MoveDialog.jsx");
  // A floor chosen for a server (by a drag, or Move and then the floor) opens the move dialog: a swap with the server
  // that stands there, else a move to that floor. moveTo runs as it is written.
  const at = page.indexOf("  function moveTo("), source = page.slice(at, page.indexOf("\n  }\n", at) + 4);
  assert.ok(at > 0, "LabPage.jsx has moveTo");
  const chosen = (mover, ...floor) => {
    const opened = [], env = { mover, target: null, typed: { current: "" }, setMoving() {}, select() {}, setQ() {}, act: { openDialog: (...dialog) => opened.push(dialog) } };
    new Function(...Object.keys(env), `${source}\nreturn moveTo;`)(...Object.values(env))(...floor);
    return opened;
  };
  const [a, b, c] = ["opt11", "opt12", "opt13"].map(key => ({ key })), two = { rack: "Rack-01", n: 2, server: b, more: [c] };
  assert.deepEqual(chosen(a, { rack: "Rack-01", n: 3, server: null, more: [] }), [["move", { key: "opt11", mode: "move", moveTo: { rack: "Rack-01", u: 3 }, fixed: true }]]);
  assert.deepEqual(chosen(a, two), [["move", { key: "opt11", mode: "swap", swapWith: "opt12", fixed: true }]]);
  assert.deepEqual(chosen(a, two, c), [["move", { key: "opt11", mode: "swap", swapWith: "opt13", fixed: true }]], "of two servers on one floor, the one that was named");
  assert.deepEqual([chosen(b, two), chosen(c, two), chosen(null, two)], [[], [], []], "its own floor, or nothing to move: no dialog");
  for (const name of readdirSync(new URL("../map/", import.meta.url)).filter(n => /\.jsx?$/.test(n))) {
    const source = read(`../map/${name}`);
    assert.doesNotMatch(source, /moveServer\(|move-server|moveWithUnits|saveRackLayout|rack-layout|rack-slots|rack-overrides|applyServerMoves/, `${name}: the map itself never writes a move`);
  }
  assert.match(dialog, /api\.moveServer\(sent\)/, "the dialog applies the previewed body with its plan revision");
  assert.match(read("../server/moveModel.js"), /units_follow: !!unitsFollow/, "the units go along unless the box is cleared");
});

test("every view that shows servers, racks, units or owners reloads on its domains", () => {
  const listens = {
    "../App.jsx": ["devices", "power", "inventory"],
    "../window/LabWindowProvider.jsx": ["layout", "inventory", "owners", "devices", "removed", "monitoring", "twin"],
    "../equipment/DeletedItems.jsx": ["devices", "power", "layout", "inventory", "owners", "removed", "monitoring", "twin"],   // the history it reads itself
    "../pages/MonitoringView.jsx": ["monitoring", "layout"],
    "../pages/ScanView.jsx": ["inventory"],
    "../pages/LabDisplay.jsx": ["layout", "devices"],
    "../engineers.jsx": ["owners"],
    "../removedServers.jsx": ["removed"],
  };
  for (const [file, domains] of Object.entries(listens)) {
    const source = read(file);
    assert.match(source, /use(DataChanged|LiveReload)\(/, `${file} listens to the change feed`);
    for (const domain of domains) assert.ok(source.includes(`"${domain}"`), `${file} listens to ${domain}`);
  }
  // The pages below show the lab through the provider: it reads every list again after a change of one of its domains.
  for (const page of ["map/LabPage", "equipment/EquipmentPage", "pages/PowerPage", "pages/ConsolesPage", "pages/EngineersView"]) {
    assert.match(read(`../${page}.jsx`), /= useLabData\("all"\)/, `${page}.jsx shows the provider's lists`);
  }
  const provider = read("../window/LabWindowProvider.jsx");
  const heard = JSON.parse(/const LIVE_DOMAINS = (\[[^\]]*\]);/.exec(provider)[1]);
  const lists = [...provider.slice(provider.indexOf("const STORES = {"), provider.indexOf("\n};", provider.indexOf("const STORES = {"))).matchAll(/^  (\w+): \{ domains: (\[[^\]]*\])/gm)];
  assert.ok(lists.length >= 7, "the provider's lists are found");
  for (const [, name, domains] of lists) for (const domain of JSON.parse(domains)) assert.ok(heard.includes(domain), `the provider listens to ${domain}, for ${name}`);
  assert.match(provider, /useLiveReload\(LIVE_DOMAINS, domains => reload\(domains\)\)/);
  assert.doesNotMatch(read("../pages/LabDisplay.jsx"), /OVERRIDES_EVERY/, "rack overrides are read every cycle");
});

test("the list of engineers that could not be read is asked for again while the page is in sight, until it is there", () => {
  // The provider's effect, run as it is written with stubs for the timer and the page.
  const source = read("../engineers.jsx"), head = "  useEffect(() => {\n    if (!error)", start = source.indexOf(head), end = source.indexOf("\n  }, [error]);", start);
  assert.ok(start > 0 && end > start, "the effect is found in engineers.jsx");
  const effect = (error, page) => {
    const seen = { asked: 0, every: null, stopped: 0 };
    const env = { error, document: page, AGAIN_MS: Number(/const AGAIN_MS = (\d+);/.exec(source)[1]), refresh: async () => { seen.asked++; throw new Error("still down"); },
      setInterval: (run, ms) => { Object.assign(seen, { run, every: ms }); return 7; }, clearInterval: id => { assert.equal(id, 7); seen.stopped++; } };
    const stop = new Function(...Object.keys(env), `return (${source.slice(start + "  useEffect(".length, end)}\n  })();`)(...Object.values(env));
    return { ...seen, seen, stop };
  };
  assert.equal(effect("", { hidden: false }).every, null, "nothing failed: nothing is asked for");
  const page = { hidden: false }, h = effect("Failed to fetch", page);
  assert.equal(h.every, 15000);
  h.run(); page.hidden = true; h.run();
  assert.equal(h.seen.asked, 1, "not while nobody looks at the page");
  h.stop();
  assert.equal(h.seen.stopped, 1);
  assert.match(source, /value=\{\{ engineers, error, refresh, revision \}\}/, "the error and a way to try again are handed out");
});

// ── the lab's lists (window/LabWindowProvider.jsx loadStore): answers in any order ──
// loadStore is run as written, with the requests and the setters stubbed, so answers can arrive in any order.
function labStores() {
  const source = read("../window/LabWindowProvider.jsx");
  const head = "const loadStore = useCallback(";
  const start = source.indexOf(head), end = source.indexOf("}, []);", start);
  assert.ok(start > 0 && end > start, "loadStore is found in LabWindowProvider.jsx");
  const state = { stores: {}, errors: {} }, refused = { current: {} };
  const setter = name => value => { state[name] = typeof value === "function" ? value(state[name]) : value; };
  const calls = [];
  const ask = () => { const d = {}; d.promise = new Promise((resolve, reject) => { d.answer = resolve; d.fail = reject; }); calls.push(d); return d.promise; };
  const env = { order: answerOrder(), STORES: { locations: { load: ask }, shelves: { load: ask }, owners: { load: ask } }, storesRef: { get current() { return state.stores; } },
    setStores: setter("stores"), setErrors: setter("errors"), errorMessage: e => e.message, refused };
  const load = new Function(...Object.keys(env), `return ${source.slice(start + head.length, end + 1)};`)(...Object.values(env));
  // Starts a request and returns how it ends: answer(value) or fail(text). held: the list of a reload that shows all at once.
  return { state, refused, load, calls, start(name = "locations", held = null) {
    const done = load(name, held), call = calls[calls.length - 1];
    return { answer: async value => { call.answer(value); await done; }, fail: async (text, status) => { call.fail(Object.assign(new Error(text), { status })); await done; } };
  } };
}

test("the lab's lists: a slower, older answer never replaces a newer one", async () => {
  const { state, start } = labStores();
  const old = start(), fresh = start();                    // the first read, still on its way, and one after a move
  await fresh.answer("floor 4");
  assert.equal(state.stores.locations, "floor 4");
  await old.answer("floor 1");
  assert.equal(state.stores.locations, "floor 4", "the older answer is dropped");
  const third = start(), fourth = start();
  await third.answer("floor 2");
  assert.equal(state.stores.locations, "floor 2", "in order, each newer answer is shown");
  await fourth.answer("floor 3");
  assert.equal(state.stores.locations, "floor 3");
  assert.deepEqual(state.errors, {});
});

test("the lab's lists: a reload that shows all of them at once keeps the first answer until the last has come", async () => {
  const source = read("../window/LabWindowProvider.jsx"), head = "const reload = useCallback(", start = source.indexOf(head), end = source.indexOf("}, [loadStore]);", start);
  assert.ok(start > 0 && end > start, "reload is found in LabWindowProvider.jsx");
  const { state, load, calls, start: begin } = labStores(), wantedRef = { current: ["locations", "owners"] };
  const env = { loadStore: load, wantedRef, storesRef: { current: {} }, STORES: { locations: { domains: ["devices"] }, owners: { domains: ["use"] }, shelves: { domains: ["layout"] } } };
  const reload = new Function(...Object.keys(env), `return ${source.slice(start + head.length, end + 1)};`)(...Object.values(env));
  const done = reload(["devices", "use"], { together: true });
  assert.equal(calls.length, 2, "the lists of these domains, and no other");
  calls[0].answer("floor 1");
  await new Promise(resolve => setTimeout(resolve));
  assert.deepEqual(state.stores, {}, "a window that is about to move to another name does not see half of it");
  const newer = begin("locations");                        // the live reload, at the same time
  await newer.answer("floor 2");
  calls[1].answer("Dana");
  await done;
  assert.deepEqual(state.stores, { locations: "floor 2", owners: "Dana" }, "and a newer answer that came meanwhile stays");
  const plain = reload(["devices"]);
  calls.at(-1).answer("floor 3");
  await plain;
  assert.equal(state.stores.locations, "floor 3");
  assert.match(read("../server/RenameAction.jsx"), /await lab\.reload\(\["devices", "use"\], \{ together: true \}\);/);
});

test("the lab's lists: a newer request that failed says so and does not throw away an older answer that still arrives", async () => {
  const { state, refused, start } = labStores();
  const old = start(), failed = start();
  await failed.fail("HTTP 503");
  assert.deepEqual(state.errors, { locations: "HTTP 503" });
  await old.answer("floor 1");
  assert.deepEqual([state.stores.locations, state.errors], ["floor 1", {}], "what was read is shown, and it is no longer said to be unread");
  const slow = start(), last = start();
  await slow.fail("Timed out");
  assert.deepEqual(state.errors, {}, "only the last request's failure is told: it may still answer");
  await last.fail("HTTP 500");
  assert.deepEqual([state.stores.locations, state.errors], ["floor 1", { locations: "HTTP 500" }], "the last good list stays on the screen");
  assert.equal(refused.current.locations, false, "it is asked for again by itself");
  await start("owners").fail("Needs the Operator role", 403);
  assert.deepEqual([state.errors.owners, refused.current.owners], ["Needs the Operator role", true], "a refusal is not");
  const shelves = start("shelves");
  await shelves.answer(undefined);
  assert.equal("shelves" in state.stores, false, "asked too early: read again later, nothing is shown as empty");
});
