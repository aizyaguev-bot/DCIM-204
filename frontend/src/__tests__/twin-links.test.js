import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isServerLabel } from "../server/serverKey.js";
import { barEntry, pageOfTab } from "../shell/nav.js";
import { PAGE_DROP_PARAMS, WINDOW_DROP_PARAMS, windowSearch } from "../window/windowUrl.js";
import { optKey, serverRef, itemRef, rackRef, isTwinRef, twinSrc, linkedTwinRef, twinSelectMessage, twinRefToReplay, twinSelectedAddress, TWIN_PATH, TWIN_HIDDEN_KEEP_MS, TWIN_SELECTED_MESSAGE, TWIN_DATA_CHANGED_MESSAGE } from "../twinLinks.js";

// "Show in 3D": the refs and URL Lab Manager hands to the embedded twin (the shared interface with lab-twin/app.js).
const read = rel => readFileSync(new URL(rel, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const app = read("../App.jsx");
function slice(source, start, end) {
  const from = source.indexOf(start);
  assert.ok(from >= 0, `source contains ${start}`);
  const to = source.indexOf(end, from + start.length);
  assert.ok(to > from, `source contains ${end} after ${start}`);
  return source.slice(from, to);
}
const fn = (names, source, result) => new Function(...names, `${source}\nreturn ${result};`);

test("optKey is the twin's own optKey (lab-twin/app.js)", () => {
  const twin = read("../../../lab-twin/app.js");
  const body = /const optKey = (s => [^;\n]+);/.exec(twin)?.[1];
  assert.ok(body, "lab-twin/app.js defines optKey");
  const twinKey = new Function(`return (${body});`)();
  for (const label of ["OPT12", "  OPT12  ", "opt12", "Opt 12", " OPT12 (A) ", "Straße-01", "", null, undefined, "\tOPTN7\n"]) {
    assert.equal(optKey(label), twinKey(label), JSON.stringify(label));
  }
  assert.equal(optKey("  OPT12 "), "opt12");
  assert.equal(optKey("OPT 12"), "opt 12", "inner spaces stay, as in the twin");
});

test("the twin leaves out the same labels and numbers the floors as the site does (contract C7)", () => {
  // The site gets a server's floor from the backend (`drawn` of GET /api/devices/locations); the twin works it out itself
  // (computeModel). Its own code runs here on the vectors of backend/tests/test_server_locations.py: change them in both.
  const twin = read("../../../lab-twin/app.js");
  const rule = `${slice(twin, "  const NON_SERVER_LABEL = ", "\n")}\n${slice(twin, "  function isDefaultOutletLabel(", "  // Live-data warnings")}`;
  const twinRule = fn([], rule, "isServerLabel")();
  for (const label of ["OPT64", " Opt106 ", "empty box", "KVM-01 host", "PDU2-node", "OPTX1", "Opt", "", "   ", "Outlet 3", "port 12", " Empty ", "KVM Power", "kvm-power", "PDU", "FREE", "n/a", "---", "OptXXX", "optn_x"]) {
    assert.equal(twinRule(label), isServerLabel(label), JSON.stringify(label));
  }
  const model = `${rule}\n${slice(twin, "      const servers = new Map();", "      // KVM cross-reference")}\n${slice(twin, "      const byRack = {};", "      // merge into items")}`;
  const floors = (pdus, { slots = {}, order = {}, overrides = {} } = {}) => {
    const servers = fn(["pdus", "live", "isRemoved", "pduFresh"], model, "servers")(
      pdus.map(([id, rack, names]) => ({ id, name: id, rack, labels: Object.fromEntries(names.map((name, i) => [i + 1, name])) })),
      { pdu: {}, rackSlots: slots, rackOrder: order, rackOverrides: overrides }, () => false, () => true);
    const racks = {};
    for (const s of servers.values()) (racks[s.rack] ||= {})[s.key] = s.u;
    return racks;
  };
  const two = [["pdu-1", "Rack-01", ["OPT11", "OPT12", "OPT13", "OPT14"]], ["pdu-5", "Rack-05", ["OPT51", "OPT52", "OPT53", "OPT54"]]];
  assert.deepEqual(floors(two, { slots: { "Rack-01": { opt13: 7 } } }), { "Rack-01": { opt11: 1, opt12: 2, opt14: 3, opt13: 7 }, "Rack-05": { opt51: 1, opt52: 2, opt53: 3, opt54: 4 } });
  assert.deepEqual(floors(two, { overrides: { opt12: "Rack-05" } })["Rack-05"], { opt12: 1, opt51: 2, opt52: 3, opt53: 4, opt54: 5 });
  // a label that names no server never takes a floor; the rack's order and the saved floors decide first
  assert.deepEqual(floors([["pdu-7", "Rack-07", ["empty", "OPT71", "OPT72", "OPT73", "OPT74"]]]), { "Rack-07": { opt71: 1, opt72: 2, opt73: 3, opt74: 4 } });
  assert.deepEqual(floors([["pdu-1", "Rack-01", ["KVM Power", "OPT1", "PDU", "--", "n/a", " Free ", "SPARE", "kvm_power"]], ["pdu-2", "Rack-01", ["OPT2", "empty box", "Outlet 3", "port 4", "  "]]]),
    { "Rack-01": { "empty box": 1, opt1: 2, opt2: 3 } });
  assert.deepEqual(floors([["pdu-1", "Rack-01", ["OptXXX", "OPT1", "OPTNXX", "OPTX1"]]]), { "Rack-01": { opt1: 1, optx1: 2 } });
  assert.deepEqual(floors([["pdu-1", "Rack-01", ["empty", "OPT1", "OPT2", "OPT3"]]], { order: { "Rack-01": ["opt3", "empty", "opt1", "opt2"] }, slots: { "Rack-01": { opt2: 1 } } }), { "Rack-01": { opt2: 1, opt3: 2, opt1: 3 } });
  assert.deepEqual(floors([["pdu-1", "Rack-01", ["OPT1", "OPT2", "OPT3", "OPT4"]]], { slots: { "Rack-01": { opt1: "2", opt2: true, opt3: null } } }), { "Rack-01": { opt1: 2, opt2: 1, opt3: 3, opt4: 4 } });
  // servers in the rack's order come first, the others by name; ids that are gone and what is saved for another rack do not count
  assert.deepEqual(floors([["pdu-1", "Rack-01", ["OPT1", "OPT2", "OPT3", "OPT4"]]], { order: { "Rack-01": ["gone", "opt4", "opt2", "also-gone"], "Rack-02": ["opt1", "opt3"] }, slots: { "Rack-02": { opt3: 1 } } }), { "Rack-01": { opt4: 1, opt2: 2, opt1: 3, opt3: 4 } });
});

test("refs: srv:<optKey>, item:<rack item id>, rack:<rack name>", () => {
  assert.equal(serverRef(" OPT12 "), "srv:opt12");
  assert.equal(serverRef("OPT31"), "srv:opt31");
  assert.equal(serverRef("   "), null);
  assert.equal(serverRef(null), null);
  assert.equal(itemRef("ci-3"), "item:ci-3");
  assert.equal(itemRef(""), null);
  assert.equal(itemRef(undefined), null);
  assert.equal(rackRef("Rack-03"), "rack:Rack-03");
  assert.equal(rackRef("Storage shelf"), "rack:Storage shelf");
  assert.equal(rackRef(""), null);
  for (const ref of ["srv:opt12", "item:ci-3", "rack:Rack-03", "rack:Storage shelf"]) assert.ok(isTwinRef(ref), ref);
  for (const ref of ["", "opt12", "srv:", "box:1", "rack: x", null, 3]) assert.equal(isTwinRef(ref), false, String(ref));
});

test("the twin URL carries the encoded ref; no ref keeps the plain embed URL", () => {
  assert.equal(TWIN_PATH, "/twin/index.html");
  assert.equal(twinSrc(null), "/twin/index.html?embed=1");
  assert.equal(twinSrc("nonsense"), "/twin/index.html?embed=1");
  assert.equal(twinSrc("rack:Rack-03"), "/twin/index.html?embed=1&select=rack%3ARack-03");
  assert.equal(twinSrc("srv:opt 1&x=2"), "/twin/index.html?embed=1&select=srv%3Aopt%201%26x%3D2");
  assert.equal(new URL(twinSrc("item:ci-a/b#c"), "https://lab.test").searchParams.get("select"), "item:ci-a/b#c");
  assert.equal(linkedTwinRef("?tab=twin&select=srv%3Aopt12"), "srv:opt12");
  assert.equal(linkedTwinRef("?tab=twin&select=srv:opt12"), "srv:opt12");
  assert.equal(linkedTwinRef("?tab=racks&select=srv:opt12"), null, "only on the Twin tab");
  assert.equal(linkedTwinRef("?tab=twin&select=junk"), null);
  assert.equal(linkedTwinRef("?tab=twin"), null);
  assert.deepEqual(twinSelectMessage("rack:Rack-03"), { type: "twin:select", ref: "rack:Rack-03" });
});

test("Back / Forward replays the address's ref only when the twin was last given another one", () => {
  assert.equal(twinRefToReplay("?tab=twin&select=rack%3ARack-03", "srv:opt31"), "rack:Rack-03");
  assert.equal(twinRefToReplay("?tab=twin&select=rack%3ARack-03", null), "rack:Rack-03");
  assert.equal(twinRefToReplay("?tab=twin&select=rack%3ARack-03", "rack:Rack-03"), null, "the twin has it already");
  assert.equal(twinRefToReplay("?tab=twin", "srv:opt31"), null, "the Twin tab button's address: the twin stays as it is");
  assert.equal(twinRefToReplay("?tab=twin&select=junk", "srv:opt31"), null);
  assert.equal(twinRefToReplay("?tab=racks&select=srv%3Aopt12", null), null);
});

test("goTo('twin', { ref }) writes ?select= and shows the ref in the twin; an old page name with a rack still selects it", () => {
  const source = slice(app, "  // Every way to another page", "  useEffect(() => {\n    const onPop");
  const harness = enabled => {
    const calls = { navigate: [], twin: [], focus: { current: false } };
    const deps = { navigate: (...args) => calls.navigate.push(args), isTwinRef, showInTwin: ref => calls.twin.push(ref), twinFocusRef: calls.focus, TWIN_ENABLED: enabled, pageOfTab, search: { setQ() {} }, window: { scrollTo() {} } };
    return { calls, goTo: fn(Object.keys(deps), source, "goTo")(...Object.values(deps)) };
  };
  // The 3D twin switched off (twinLinks.js TWIN_ENABLED false): goTo("twin", ...) opens the Lab page and never reaches the twin.
  const off = harness(false);
  off.goTo("twin", { ref: "rack:Rack-03" });
  off.goTo("twin");
  assert.deepEqual(off.calls.navigate.map(([tab, how]) => [tab, how.target]), [["lab", null], ["lab", null]]);
  assert.deepEqual(off.calls.twin, []);
  const { calls, goTo } = harness(true);
  goTo("twin");
  goTo("twin", { ref: "bogus" });
  assert.equal(calls.focus.current, false, "the 3D page itself leaves focus on its link");
  goTo("twin", { ref: "rack:Rack-03" });
  assert.equal(calls.focus.current, true, "Show in 3D moves focus to the twin");
  goTo("racks", "Rack-03");
  goTo("racks", { rack: "Rack-04" });
  assert.deepEqual(calls.navigate.map(([tab, how]) => [tab, how.select ?? how.target]), [["twin", null], ["twin", null], ["twin", "rack:Rack-03"], ["lab", { kind: "rack", id: "Rack-03" }], ["lab", { kind: "rack", id: "Rack-04" }]]);
  assert.deepEqual(calls.twin, ["rack:Rack-03"]);
});

test("navigate() sets ?select= only when given and drops it on every other navigation", () => {
  const run = (href, args) => {
    const pushed = [];
    const deps = { window: { location: { href } }, history: { pushState: (state, title, url) => pushed.push(String(url)) }, setView() {}, setMainTab() {}, setAdminSection() {}, setVisit() {}, closeInlineConsole() {}, adminSection: "users", WINDOW_DROP_PARAMS, PAGE_DROP_PARAMS, windowSearch };
    fn(Object.keys(deps), slice(app, "  function navigate(", "  function navigateAdmin("), "navigate")(...Object.values(deps))(...args);
    return new URL(pushed[0]).searchParams;
  };
  let q = run("https://lab.test/?tab=lab&open=rack:Rack-03", ["twin", { select: "srv:opt12" }]);
  assert.deepEqual([q.get("tab"), q.has("open"), q.get("select")], ["twin", false, "srv:opt12"]);
  q = run("https://lab.test/?tab=twin&select=srv%3Aopt12", ["lab", { target: { kind: "rack", id: "Rack-03" } }]);
  assert.deepEqual([q.get("tab"), q.get("open"), q.has("select")], ["lab", "rack:Rack-03", false]);
  q = run("https://lab.test/?tab=twin&select=srv%3Aopt12", ["twin"]);
  assert.equal(q.has("select"), false, "the 3D page's own link opens the twin as it is");
});

test("a loaded twin gets a message; one still loading gets ?select= in its src", () => {
  const harness = loaded => {
    const calls = { src: [], post: [] };
    const source = slice(app, "  function showInTwin(", "  function twinFrameLoaded(");
    const twinFrameRef = { current: loaded ? { contentWindow: {} } : null };
    const twinLoadedRef = { current: loaded };
    const twinRefRef = { current: "rack:Rack-03" };
    const showInTwin = fn(["twinLoadedRef", "twinFrameRef", "twinRefRef", "setTwinPost", "setTwinFrameSrc", "twinSrc"], source, "showInTwin")(
      twinLoadedRef, twinFrameRef, twinRefRef, value => calls.post.push(value), value => calls.src.push(value), twinSrc);
    showInTwin("item:ci-3");
    assert.equal(twinRefRef.current, "item:ci-3", "remembered as the twin's last ref");
    return calls;
  };
  assert.deepEqual(harness(true), { src: [], post: [{ ref: "item:ci-3" }] });
  assert.deepEqual(harness(false), { src: ["/twin/index.html?embed=1&select=item%3Aci-3"], post: [] });
  // the iframe is mounted while it has a src (hidden off the Twin tab for a while), posts only to its own origin,
  // and opens on ?tab=twin&select=
  assert.match(app, /\{twinFrameSrc && \(\n\s*<iframe ref=\{twinFrameRef\} title="3D Digital Twin" src=\{twinFrameSrc\} hidden=\{!twinShown\} onLoad=\{twinFrameLoaded\}/);
  assert.match(app, /postMessage\(twinSelectMessage\(twinPost\.ref\), location\.origin\)/);
  assert.match(app, /useState\(\(\) => \(TWIN_ENABLED && new URLSearchParams\(location\.search\)\.get\("tab"\) === "twin" \? twinSrc\(linkedTwinRef\(location\.search\)\) : null\)\)/);
  assert.doesNotMatch(app, /postMessage\([^)]*["']\*["']\)/, "never to any origin");
});

test("the twin hidden for TWIN_HIDDEN_KEEP_MS is removed; showing it again first cancels that", () => {
  // hidden, the twin pauses itself (lab-twin/app.js pauseTwin: no rendering, no polling), so it is kept 10 minutes
  assert.equal(TWIN_HIDDEN_KEEP_MS, 10 * 60 * 1000);
  assert.match(read("../../../lab-twin/app.js"), /function pauseTwin\(\) \{/);
  const source = slice(app, "  // Hidden for TWIN_HIDDEN_KEEP_MS", "  // After \"Show in 3D\": focus");
  const run = (twinShown, twinFrameSrc) => {
    const calls = { effect: null, timers: [], cleared: [], post: [], src: [] };
    const refs = { twinLoadedRef: { current: true }, twinRefRef: { current: "srv:opt31" } };
    fn(["useEffect", "setTimeout", "clearTimeout", "twinShown", "twinFrameSrc", "twinLoadedRef", "twinRefRef", "setTwinPost", "setTwinFrameSrc", "TWIN_HIDDEN_KEEP_MS"], source, "null")(
      effect => { calls.effect = effect; }, (cb, ms) => { calls.timers.push({ cb, ms }); return calls.timers.length; }, id => calls.cleared.push(id),
      twinShown, twinFrameSrc, refs.twinLoadedRef, refs.twinRefRef, v => calls.post.push(v), v => calls.src.push(v), TWIN_HIDDEN_KEEP_MS);
    const cleanup = calls.effect();
    return { calls, refs, cleanup };
  };
  assert.equal(run(true, "/twin/index.html?embed=1").calls.timers.length, 0, "on screen: kept");
  assert.equal(run(false, null).calls.timers.length, 0, "no twin: nothing to remove");
  const hidden = run(false, "/twin/index.html?embed=1");
  assert.equal(hidden.calls.timers.length, 1);
  assert.equal(hidden.calls.timers[0].ms, TWIN_HIDDEN_KEEP_MS);
  hidden.calls.timers[0].cb();
  assert.deepEqual([hidden.calls.src, hidden.calls.post, hidden.refs.twinLoadedRef.current, hidden.refs.twinRefRef.current], [[null], [null], false, null], "unmounted and forgotten");
  hidden.cleanup();
  assert.deepEqual(hidden.calls.cleared, [1], "showing it again (or a new src) clears the wait");
  // the next visit mounts it on the address's ?select=, and "Show in 3D" focuses it
  assert.match(app, /if \(!twinShown \|\| twinFrameSrc\) return;\n\s*const ref = linkedTwinRef\(location\.search\);\n\s*twinRefRef\.current = ref;\n\s*setTwinFrameSrc\(twinSrc\(ref\)\);/);
  assert.match(app, /twinFocusRef\.current = false;\n\s*twinFrameRef\.current\?\.focus\(\);/);
});

test("twin:selected puts the twin's selection into the Twin tab's address (replaced; checked origin and frame)", () => {
  assert.equal(TWIN_SELECTED_MESSAGE, "twin:selected");
  assert.equal(TWIN_DATA_CHANGED_MESSAGE, "twin:data-changed");
  const at = "https://lab.test/?tab=twin&select=rack%3ARack-03";
  assert.equal(new URL(twinSelectedAddress(at, "srv:opt21")).searchParams.get("select"), "srv:opt21");
  assert.equal(twinSelectedAddress(at, "rack:Rack-03"), null, "the same ref: nothing to replace");
  assert.equal(new URL(twinSelectedAddress(at, null)).searchParams.has("select"), false, "nothing selected: no ?select=");
  assert.equal(new URL(twinSelectedAddress(at, "junk")).searchParams.has("select"), false, "an invalid ref is not kept");
  assert.equal(twinSelectedAddress("https://lab.test/?tab=twin", null), null);
  assert.equal(twinSelectedAddress("https://lab.test/?tab=racks&rack=Rack-03", "srv:opt21"), null, "only on the Twin tab");
  const kept = new URL(twinSelectedAddress("https://lab.test/?tab=twin&x=1#h", "item:ci-3"));
  assert.deepEqual([kept.searchParams.get("tab"), kept.searchParams.get("x"), kept.searchParams.get("select"), kept.hash], ["twin", "1", "item:ci-3", "#h"]);
  // App: only the twin frame's window on this origin; the entry is replaced (its state kept), never pushed
  const source = slice(app, "    const onMessage = event => {", "    window.addEventListener(\"message\", onMessage);");
  const href = "https://lab.test/?tab=twin&select=rack%3ARack-03";
  const run = make => {
    const calls = [], frame = { contentWindow: { name: "twin" } }, twinRefRef = { current: "rack:Rack-03" };
    const win = { location: { href }, history: { state: { tab: "twin" }, replaceState: (...a) => calls.push(a), pushState: () => calls.push("push") } };
    const onMessage = fn(["twinFrameRef", "location", "window", "TWIN_SELECTED_MESSAGE", "isTwinRef", "twinSelectedAddress", "twinRefRef"], source, "onMessage")(
      { current: frame }, { origin: "https://lab.test" }, win, TWIN_SELECTED_MESSAGE, isTwinRef, twinSelectedAddress, twinRefRef);
    onMessage(make(frame));
    return { calls, ref: twinRefRef.current };
  };
  const ok = (frame, ref = "srv:opt21") => ({ origin: "https://lab.test", source: frame.contentWindow, data: { type: "twin:selected", ref } });
  const done = run(frame => ok(frame));
  assert.equal(done.calls.length, 1);
  assert.deepEqual(done.calls[0][0], { tab: "twin" }, "the history state is kept");
  assert.equal(new URL(done.calls[0][2]).searchParams.get("select"), "srv:opt21");
  assert.equal(done.ref, "srv:opt21", "Back / Forward know the twin has it");
  assert.deepEqual(run(frame => ({ ...ok(frame), origin: "https://evil.test" })).calls, [], "another origin is ignored");
  assert.deepEqual(run(() => ({ origin: "https://lab.test", source: { name: "other" }, data: { type: "twin:selected", ref: "srv:opt21" } })).calls, [], "another window is ignored");
  assert.deepEqual(run(frame => ({ ...ok(frame), data: { type: "twin:select", ref: "srv:opt21" } })).calls, [], "other messages are ignored");
  const cleared = run(frame => ok(frame, null));
  assert.equal(cleared.ref, null);
  assert.equal(new URL(cleared.calls[0][2]).searchParams.has("select"), false);
  assert.deepEqual(run(frame => ok(frame, "rack:Rack-03")).calls, [], "the address already says so");
});

test("Back / Forward onto a Show in 3D address shows its ref in the twin again", () => {
  const source = slice(app, "    const onPop = event => {", "    window.addEventListener(\"popstate\", onPop);");
  const run = (search, state, last) => {
    const shown = [];
    const onPop = fn(["location", "linkedAdminSection", "setView", "setMainTab", "setAdminSection", "twinRefToReplay", "twinRefRef", "showInTwin", "TWIN_ENABLED", "leaveRetiredPage", "pageOfTab"], source, "onPop")(
      { search }, () => "", () => {}, () => {}, () => {}, twinRefToReplay, { current: last }, ref => shown.push(ref), true, () => {}, pageOfTab);
    onPop({ state });
    return shown;
  };
  const twin = { tab: "twin", view: { kind: "dashboard" } };
  assert.deepEqual(run("?tab=twin&select=rack%3ARack-03", twin, "srv:opt31"), ["rack:Rack-03"]);
  assert.deepEqual(run("?tab=twin&select=rack%3ARack-03", twin, "rack:Rack-03"), []);
  assert.deepEqual(run("?tab=twin", twin, "srv:opt31"), []);
  assert.deepEqual(run("?tab=racks&rack=Rack-03", { tab: "racks", view: { kind: "dashboard" } }, "srv:opt31"), []);
  assert.deepEqual(run("?tab=twin&select=rack%3ARack-03", { tab: "twin", view: { kind: "pdu", id: 1 } }, null), [], "a detail view over the twin tab");
});

test("Show in 3D: a rack, a server and a unit, from the details band and from their windows, while the 3D is switched on", () => {
  // the details band (map/): a rack (a storage rack has no place in the 3D) and a server, in their More menus
  assert.match(read("../map/DockPlace.jsx"), /TWIN_ENABLED && !storage && \{ id: "3d", label: "Show in 3D", icon: "box", onSelect: \(\) => act\.showIn3d\(rackRef\(rack\.name\)\) \}/);
  assert.match(read("../map/DockServer.jsx"), /TWIN_ENABLED && \{ id: "3d", label: "Show in 3D", icon: "box", onSelect: \(\) => act\.showIn3d\(\) \}/, "every role: outside the Operator's own entries");
  // a server's ref is its first DCIM id, else its name (server/serverParts.jsx, one act for the band and the window)
  assert.match(read("../server/serverParts.jsx"), /showIn3d: ref => base\.goTo\("twin", \{ ref: ref \|\| serverRef\(record\.dcim_ids\[0\] \?\? record\.name\) \}\)/);
  // both windows: their own 3D action
  assert.match(read("../server/HeaderTools.jsx"), /TWIN_ENABLED && [\s\S]{0,160}act\.showIn3d\(\)/);
  assert.match(read("../units/UnitWindow.jsx"), /TWIN_ENABLED && [\s\S]{0,160}act\.showIn3d\(itemRef\(item\.id\)\)/);
  // all of them go to the 3D page through App's goTo("twin", { ref })
  assert.match(read("../window/LabWindowProvider.jsx"), /showIn3d: ref => appRef\.current\.goTo\?\.\("twin", \{ ref \}\)/);
});

test("the 3D twin is switched off: no 3D page in the bar, ?tab=twin opens the Lab page, no Show in 3D anywhere", () => {
  assert.match(read("../twinLinks.js"), /export const TWIN_ENABLED = false;/);
  const bar = read("../shell/TopBar.jsx");
  assert.match(bar, /\{TWIN_ENABLED && link\("twin", "3D twin"\)\}/);
  assert.match(bar, /TWIN_ENABLED && tool\(\{ id: "twin", label: "3D twin", icon: "box" \}\),/, "the phone's menu");
  assert.equal(pageOfTab("twin", { twin: false }), "lab");
  assert.equal(pageOfTab("twin", { twin: true }), "twin");
  assert.equal(barEntry("twin"), "twin");
  for (const use of app.match(/pageOfTab\([^\n]*?\{ twin: \w+/g)) assert.match(use, /twin: TWIN_ENABLED$/, use);
  assert.match(app, /const twinShown = TWIN_ENABLED && /);
  // every "Show in 3D" is behind the switch
  for (const file of ["../map/DockServer.jsx", "../map/DockPlace.jsx", "../server/HeaderTools.jsx", "../units/UnitWindow.jsx"]) {
    const source = read(file);
    for (const at of source.matchAll(/act\.showIn3d\(/g)) assert.match(source.slice(Math.max(0, at.index - 200), at.index), /TWIN_ENABLED && /, file);
  }
});
