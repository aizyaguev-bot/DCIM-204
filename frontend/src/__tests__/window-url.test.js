import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ADD_SERVER_KIND, ADD_SERVER_PARAMS, PAGE_DROP_PARAMS, WINDOW_DROP_PARAMS, addServerSearch, addServerTarget, assistantDetail, isDocked, legacyViewTarget,
  parseAddServer, parseWindow, sameWindow, twinOpenRequest, windowHref, windowId, windowSearch, windowTarget } from "../window/windowUrl.js";
import { LAB_PARAMS } from "../map/mapState.js";

// The window part of the address (v2 §W.1): srv=<key> for servers, open=<kind>:<id> for every other kind, sec=.
const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const app = read("../App.jsx");

test("parseWindow reads srv= and open=<kind>:<id> (split at the first colon) with an optional sec", () => {
  assert.deepEqual(parseWindow("?tab=dashboard&srv=opt11"), { kind: "server", id: "opt11" });
  assert.deepEqual(parseWindow("?tab=racks&srv=OPT11&sec=units"), { kind: "server", id: "opt11", sec: "units" });
  assert.deepEqual(parseWindow("?srv=kvm%20power"), { kind: "server", id: "kvm power" }, "the window decides it is no server");
  assert.deepEqual(parseWindow("?tab=dashboard&open=dev:pdu8"), { kind: "dev", id: "pdu8" });
  assert.deepEqual(parseWindow("?open=unit:u-pc300&sec=delete"), { kind: "unit", id: "u-pc300", sec: "delete" });
  assert.deepEqual(parseWindow("?open=twin:ITEM-0044"), { kind: "twin", id: "ITEM-0044" }, "3D ids keep their case");
  assert.deepEqual(parseWindow("?open=rack:Rack-01"), { kind: "rack", id: "Rack-01" });
  assert.deepEqual(parseWindow("?open=cooling:ch1"), { kind: "cooling", id: "ch1" });
  assert.deepEqual(parseWindow("?open=dev:a:b"), { kind: "dev", id: "a:b" }, "only the first colon splits");
  assert.deepEqual(parseWindow("?srv=opt11&open=dev:pdu1"), { kind: "server", id: "opt11" }, "srv wins over open");
  assert.equal(parseWindow("?open=server:opt11"), null, "servers use srv=");
  assert.equal(parseWindow("?open=nope:x"), null);
  assert.equal(parseWindow("?open=dev:"), null);
  assert.equal(parseWindow("?open=pdu8"), null);
  assert.equal(parseWindow("?srv=%20"), null);
  assert.equal(parseWindow("?tab=racks"), null);
  assert.equal(parseWindow(""), null);
  assert.deepEqual(parseWindow("?srv=opt11&sec=junk"), { kind: "server", id: "opt11" }, "an unknown section is ignored");
});

test("windowSearch writes one window and keeps every other parameter", () => {
  assert.equal(windowSearch("?tab=dashboard", { kind: "server", id: "OPT11" }), "?tab=dashboard&srv=opt11");
  assert.equal(windowSearch("?tab=racks&rack=Rack-01&srv=opt11", { kind: "dev", id: "pdu8", sec: "delete" }), "?tab=racks&rack=Rack-01&open=dev:pdu8&sec=delete");
  assert.equal(windowSearch("?tab=racks&open=dev:pdu8&sec=delete", { kind: "server", id: "opt12" }), "?tab=racks&srv=opt12", "sec goes with the window");
  assert.equal(windowSearch("?tab=racks&srv=opt11&sec=units", null), "?tab=racks");
  assert.equal(windowSearch("?srv=opt11", null), "");
  assert.equal(windowSearch("?tab=x", { kind: "bogus", id: "1" }), "?tab=x");
  const href = windowHref("https://lab.test/?tab=twin&select=srv%3Aopt12#h", { kind: "server", id: "opt12" });
  assert.equal(href, "https://lab.test/?tab=twin&select=srv:opt12&srv=opt12#h");
  for (const target of [{ kind: "server", id: "opt11", sec: "move" }, { kind: "dev", id: "a:b" }, { kind: "twin", id: "ITEM-0044" }]) {
    assert.deepEqual(parseWindow(windowSearch("?tab=dashboard", target)), target, `${windowId(target)} survives a round trip`);
  }
});

test("the Lab page's selection: a floor or a shelf, and a PDU or KVM with one outlet or port", () => {
  assert.deepEqual(parseWindow("?tab=lab&open=floor:Rack-05.4"), { kind: "floor", id: "Rack-05.4" });
  assert.deepEqual(parseWindow("?open=floor:Lab%202.1%20shelf.12&sec=move"), { kind: "floor", id: "Lab 2.1 shelf.12" }, "a rack name with a dot; a floor has no section");
  for (const bad of ["floor:Rack-05", "floor:.4", "floor:Rack-05.123", "floor:"]) assert.equal(parseWindow(`?open=${bad}`), null, bad);
  // A free floor with the outlet that was chosen for a new server there (Power, "Add a server on it").
  const chosen = { kind: "floor", id: "Rack-05.4", outlet: "pdu-rack05:14" };
  assert.equal(windowSearch("?tab=lab&open=rack:Rack-05", chosen), "?tab=lab&open=floor:Rack-05.4&outlet=pdu-rack05:14");
  assert.deepEqual(parseWindow("?tab=lab&open=floor:Rack-05.4&outlet=pdu-rack05:14"), chosen);
  assert.equal(windowSearch("?tab=lab&open=floor:Rack-05.4&outlet=pdu-rack05:14", { kind: "server", id: "opt11" }), "?tab=lab&srv=opt11", "it goes with the floor");
  // Which of several units on a floor or a shelf, or on a server's floor, was found.
  for (const [target, search] of [[{ kind: "floor", id: "Storage-Main.10", unit: "u3" }, "?tab=lab&open=floor:Storage-Main.10&unit=u3"], [{ kind: "server", id: "opt60", unit: "cooling:c1" }, "?tab=lab&srv=opt60&unit=cooling:c1"]]) {
    assert.equal(windowSearch("?tab=lab&srv=opt11&unit=u9", target), search);
    assert.deepEqual(parseWindow(search), target);
  }
  assert.equal(windowSearch("?tab=lab&srv=opt60&unit=u3", { kind: "server", id: "opt11" }), "?tab=lab&srv=opt11", "it goes with its place");
  assert.deepEqual(parseWindow("?srv=opt60&sec=full&unit=u3"), { kind: "server", id: "opt60", sec: "full" }, "the whole window lists them all");
  for (const bad of ["pdu-rack05", "pdu-rack05:0", ":14", "pdu-rack05:x"]) assert.deepEqual(parseWindow(`?open=floor:Rack-05.4&outlet=${bad}`), { kind: "floor", id: "Rack-05.4" }, bad);
  assert.deepEqual(parseWindow("?open=dev:pdu5&port=13"), { kind: "dev", id: "pdu5", port: 13 });
  for (const bad of ["0", "-1", "x", "1e3", "1000", ""]) assert.deepEqual(parseWindow(`?open=dev:pdu5&port=${bad}`), { kind: "dev", id: "pdu5" }, `port=${bad}`);
  assert.deepEqual(parseWindow("?srv=opt11&port=3"), { kind: "server", id: "opt11" }, "a port belongs to a device");
  assert.equal(windowSearch("?tab=lab&open=dev:pdu5&port=13", { kind: "server", id: "opt11" }), "?tab=lab&srv=opt11", "the outlet goes with its PDU");
  for (const target of [{ kind: "floor", id: "Rack-05.4" }, { kind: "dev", id: "pdu5", port: 24 }]) {
    assert.deepEqual(parseWindow(windowSearch("?tab=lab&view=table", target)), target, "a round trip");
  }
  assert.deepEqual(assistantDetail({ kind: "floor", id: "Rack-05.4" }), { kind: "rack", id: "Rack-05" });
});

test("the details band shows a server, a device, a rack and a floor; the parts that need room open the whole window", () => {
  for (const target of [{ kind: "server", id: "opt11" }, { kind: "server", id: "opt11", sec: "move" }, { kind: "server", id: "opt11", sec: "delete" }, { kind: "dev", id: "pdu5" }, { kind: "rack", id: "Rack-05" }, { kind: "floor", id: "Rack-05.4" }]) {
    assert.equal(isDocked(target), true, JSON.stringify(target));
  }
  for (const target of [{ kind: "server", id: "opt11", sec: "units" }, { kind: "server", id: "opt11", sec: "activity" }, { kind: "server", id: "opt11", sec: "full" }, { kind: "dev", id: "pdu5", sec: "full" }, { kind: "unit", id: "u1" }, { kind: "cooling", id: "c1" }, { kind: "twin", id: "ITEM-1" }, null]) {
    assert.equal(isDocked(target), false, JSON.stringify(target));
  }
  const provider = read("../window/LabWindowProvider.jsx");
  // Only the Lab page has the band: everywhere else the same address opens the window over the page.
  assert.match(provider, /const docked = !!current && \(current\.kind === "floor" \|\| \(dock && isDocked\(current\)\)\);/);
  assert.match(provider, /\{current && !docked && <WindowHost target=\{current\} onClose=\{close\}\/>\}/);
  assert.match(app, /dock=\{lab\}/);
  // Looking at one server after another is one step back, not a walk through all of them.
  assert.match(provider, /if \(dockRef\.current && isDocked\(clean\) && isDocked\(currentRef\.current\)\) replace = true;/);
});

test("helpers: windowTarget, sameWindow, windowId and old PDU / KVM detail history entries", () => {
  assert.deepEqual(windowTarget("server", " OPT11 ", "activity"), { kind: "server", id: "opt11", sec: "activity" });
  assert.equal(windowTarget("server", ""), null);
  assert.equal(windowTarget("dev", "x".repeat(301)), null);
  assert.ok(sameWindow({ kind: "dev", id: "pdu1", sec: "delete" }, { kind: "dev", id: "pdu1" }));
  assert.ok(!sameWindow({ kind: "dev", id: "pdu1" }, { kind: "unit", id: "pdu1" }));
  assert.ok(!sameWindow(null, { kind: "dev", id: "pdu1" }));
  assert.equal(windowId({ kind: "server", id: "opt11" }), "server:opt11");
  assert.deepEqual(legacyViewTarget({ view: { kind: "pdu", id: "pdu2" }, tab: "dashboard" }), { kind: "dev", id: "pdu2" });
  assert.deepEqual(legacyViewTarget({ view: { kind: "kvm", id: "kvm1" } }), { kind: "dev", id: "kvm1" });
  assert.equal(legacyViewTarget({ view: { kind: "dashboard" } }), null);
  assert.equal(legacyViewTarget(null), null);
});

test("twin messages: twin:open with a target, v1's twin:open-server, moveTo kept only when well formed", () => {
  assert.deepEqual(twinOpenRequest({ type: "twin:open", target: { kind: "server", id: "OPT21", sec: "move", moveTo: { rack: "Rack-02", u: 3 } } }),
    { target: { kind: "server", id: "opt21", sec: "move" }, moveTo: { rack: "Rack-02", u: 3 } });
  assert.deepEqual(twinOpenRequest({ type: "twin:open", target: { kind: "twin", id: "ITEM-0045", sec: "delete" } }),
    { target: { kind: "twin", id: "ITEM-0045", sec: "delete" }, moveTo: null });
  assert.deepEqual(twinOpenRequest({ type: "twin:open-server", key: "opt11" }), { target: { kind: "server", id: "opt11" }, moveTo: null });
  assert.equal(twinOpenRequest({ type: "twin:open-server", key: "opt11", moveTo: { rack: 3, u: "x" } }).moveTo, null);
  assert.equal(twinOpenRequest({ type: "twin:open", target: { kind: "evil", id: "x" } }), null);
  assert.equal(twinOpenRequest({ type: "twin:selected", ref: "srv:opt11" }), null);
  assert.equal(twinOpenRequest(null), null);
});

// v3 shelves (CONTRACT.md §11): ?add=server[&rack=R][&shelf=N] and the twin's add-server target open the add-server
// dialog. They are not windows: parseWindow never returns them, so the open window stays.
test("?add=server[&rack=R][&shelf=N] is the add-server request; it is no window", () => {
  assert.equal(ADD_SERVER_KIND, "add-server");
  assert.deepEqual(parseAddServer("?add=server"), { kind: "add-server", rack: null, shelf: null });
  assert.deepEqual(parseAddServer("?tab=racks&rack=Rack-05&add=server&shelf=2"), { kind: "add-server", rack: "Rack-05", shelf: 2 });
  assert.deepEqual(parseAddServer("?add=Server&rack=%20Rack-05%20&shelf=%2016%20"), { kind: "add-server", rack: "Rack-05", shelf: 16 }, "case and spaces");
  assert.deepEqual(parseAddServer("?add=server&srv=opt11&rack=Storage-Main&shelf=12"), { kind: "add-server", rack: "Storage-Main", shelf: 12 });
  for (const bad of ["abc", "0", "-1", "2.5", "100", ""]) assert.equal(parseAddServer(`?add=server&shelf=${bad}`).shelf, null, `shelf=${bad}`);
  assert.equal(parseAddServer(`?add=server&rack=${"x".repeat(301)}`).rack, null, "an over-long rack name is dropped");
  for (const none of ["", "?tab=racks&rack=Rack-05&shelf=2", "?add=unit", "?add=", "?open=add-server:Rack-05"]) assert.equal(parseAddServer(none), null, none);
  assert.equal(parseWindow("?tab=racks&add=server&rack=Rack-05&shelf=2"), null, "not a window");
  assert.deepEqual(parseWindow("?srv=opt11&add=server&shelf=2"), { kind: "server", id: "opt11" }, "the open window stays");
  assert.deepEqual(WINDOW_DROP_PARAMS.filter(name => ADD_SERVER_PARAMS.includes(name)), [], "closing a window leaves an add-server request alone");
});

test("addServerTarget and addServerSearch: write the request, and drop add= and shelf= (rack= stays) when it closes", () => {
  assert.deepEqual(addServerTarget(), { kind: "add-server", rack: null, shelf: null });
  assert.deepEqual(addServerTarget({ rack: " Rack-05 ", shelf: "2", seat: 2, name: " OPT55 " }), { kind: "add-server", rack: "Rack-05", shelf: 2, seat: 2, name: "OPT55" });
  assert.deepEqual(addServerTarget({ rack: "", shelf: 0, seat: "x", name: "x".repeat(81) }), { kind: "add-server", rack: null, shelf: null });
  assert.deepEqual(ADD_SERVER_PARAMS, ["add", "shelf"]);
  assert.equal(addServerSearch("?tab=racks&rack=Rack-05&add=server&shelf=2", null), "?tab=racks&rack=Rack-05");
  assert.equal(addServerSearch("?add=server&shelf=2", null), "");
  assert.equal(addServerSearch("?tab=racks&srv=opt11&add=server", null), "?tab=racks&srv=opt11", "the window stays");
  assert.equal(addServerSearch("?tab=dashboard", { rack: "Rack-05", shelf: 2 }), "?tab=dashboard&add=server&rack=Rack-05&shelf=2");
  assert.equal(addServerSearch("?tab=dashboard&shelf=9", { kind: "add-server" }), "?tab=dashboard&add=server");
  for (const target of [{ rack: "Rack-05", shelf: 2 }, { rack: "Storage-Main", shelf: null }, { rack: null, shelf: null }]) {
    assert.deepEqual(parseAddServer(addServerSearch("?tab=racks", target)), { kind: "add-server", ...target }, "a round trip");
  }
});

test("the twin's Add server here: twin:open with an add-server target (rack and shelf only)", () => {
  assert.deepEqual(twinOpenRequest({ type: "twin:open", target: { kind: "add-server", rack: "Rack-05", shelf: 2 } }),
    { target: { kind: "add-server", rack: "Rack-05", shelf: 2 }, moveTo: null });
  assert.deepEqual(twinOpenRequest({ type: "twin:open", target: { kind: "add-server", rack: "Rack-05", shelf: "x", id: "evil", moveTo: { rack: "R", u: 1 } } }),
    { target: { kind: "add-server", rack: "Rack-05", shelf: null }, moveTo: null });
  assert.deepEqual(twinOpenRequest({ type: "twin:open", target: { kind: "add-server" } }), { target: { kind: "add-server", rack: null, shelf: null }, moveTo: null });
  assert.equal(twinOpenRequest({ type: "twin:open-server", key: "add-server" }).target.kind, "server", "v1's message is always a server");
  // App passes the target to the provider's open(), which turns this kind into the add-server dialog.
  const provider = read("../window/LabWindowProvider.jsx");
  assert.match(provider, /if \(target\?\.kind === ADD_SERVER_KIND\) \{ openAddServerRef\.current\?\.\(target\); return; \}/);
  assert.match(app, /labWindowRef\.current\?\.open\(\{ \.\.\.request\.target/);
  // ?add=server is read on load, on Back / Forward and after every render, and dropped from the address on close.
  assert.match(provider, /window\.addEventListener\("popstate", readAddUrl\)/);
  assert.match(provider, /if \(!asked\) \{ if \(addUrlSeen\.current\) setAdding\(null\);/, "Back from that address closes the dialog too");
  assert.match(provider, /addServerSearch\(window\.location\.search, null\)/);
});

test("the assistant's context detail follows the open window", () => {
  const devices = [{ id: "pdu1", kind: "pdu" }, { id: "kvm1", kind: "kvm" }, { id: "rack6", kind: "rack" }];
  assert.deepEqual(assistantDetail({ kind: "server", id: "opt11" }, devices), { kind: "server", id: "opt11" });
  assert.deepEqual(assistantDetail({ kind: "dev", id: "kvm1" }, devices), { kind: "kvm", id: "kvm1" });
  assert.equal(assistantDetail({ kind: "dev", id: "rack6" }, devices), null);
  assert.deepEqual(assistantDetail({ kind: "unit", id: "ci-1" }, devices), { kind: "item", id: "ci-1" });
  assert.deepEqual(assistantDetail({ kind: "rack", id: "Rack-01" }, devices), { kind: "rack", id: "Rack-01" });
  assert.equal(assistantDetail({ kind: "twin", id: "ITEM-1" }, devices), null);
  assert.equal(assistantDetail(null, devices), null);
  assert.match(app, /const onScreen = consoleKey \? \{ kind: "server", id: consoleKey \} : windowTarget;/);
  assert.match(app, /detail: assistantDetail\(onScreen, devices\)/);
});

// App's navigate() and selectRack() run as written, with stubs (as app-shell.test.js does).
function slice(start, end) {
  const from = app.indexOf(start);
  assert.ok(from >= 0, `App.jsx contains ${start}`);
  const to = app.indexOf(end, from + start.length);
  assert.ok(to > from);
  return app.slice(from, to);
}

test("navigate() drops the window, a unit, a highlighted row and how the last page was looked at", () => {
  assert.deepEqual(WINDOW_DROP_PARAMS, ["srv", "open", "sec", "port", "outlet", "unit", "item", "focus"]);
  for (const name of [...LAB_PARAMS, "type"]) assert.ok(PAGE_DROP_PARAMS.includes(name), `${name} is the old page's own`);
  const pushed = [];
  const history = { pushState: (state, title, url) => pushed.push(String(url)) };
  const deps = { window: { location: { href: "https://lab.test/?tab=lab&view=table&under=connections&show=down&sort=-power&q=x&type=pdu&rack=Rack-01&section=ssh&srv=opt11&sec=units&item=ci-1&focus=opt11&open=dev:pdu1&port=3&outlet=pdu1:3&unit=u7&add=server&shelf=2#h" } },
    history, setView: () => {}, setMainTab: () => {}, setAdminSection: () => {}, setVisit: () => {}, closeInlineConsole: () => {}, adminSection: "ssh", WINDOW_DROP_PARAMS, PAGE_DROP_PARAMS, windowSearch };
  const navigate = new Function(...Object.keys(deps), `${slice("  function navigate(", "  function navigateAdmin(")}; return navigate;`)(...Object.values(deps));
  navigate("power");
  assert.equal(new URL(pushed[0]).search, "?tab=power");
  assert.equal(new URL(pushed[0]).hash, "#h");
  navigate("lab", { target: { kind: "dev", id: "pdu1", port: 3 }, params: { show: "", view: "table" } });
  assert.equal(new URL(pushed[1]).search, "?tab=lab&view=table&open=dev:pdu1&port=3", "what the new page opens with; an empty parameter is not written");
  // The twin's own address change (?select=) replaces the entry and keeps the window (twinSelectedAddress keeps every
  // other parameter).
  assert.match(app, /const next = twinSelectedAddress\(window\.location\.href, ref\);/);
});

test("App mounts the window provider around the page; the twin's open message is checked like twin:selected", () => {
  assert.match(app, /<LabWindowProvider devices=\{devices\}/);
  assert.match(app, /apiRef=\{labWindowRef\}/);
  assert.match(app, /<WindowBackdrop>/);
  const listener = slice("    const onTwinOpen = event => {", "    window.addEventListener(\"message\", onTwinOpen);");
  assert.match(listener, /event\.origin !== location\.origin \|\| !frame \|\| event\.source !== frame\.contentWindow/);
  assert.match(listener, /twinOpenRequest\(event\.data\)/);
  // Equipment reads the same shared data as the Lab page and the windows (one copy of the lab for the whole page).
  assert.match(app, /\{page\("inventory"\) && <EquipmentPage \/>\}/);
  for (const file of ["../map/LabPage.jsx", "../equipment/EquipmentPage.jsx"]) assert.match(read(file), /useLabData\("all"\)/, file);
});
