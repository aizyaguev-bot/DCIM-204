// node --test src/__tests__/lab-band.test.js
// The Lab page's details band: what a name does to the lab before it is saved (map/portName.js), a name or an address
// that somebody else changed meanwhile (map/usePortName.js, server/monitorAddress.js), and what an outlet question says
// about what is on the outlet (outletConfirm.js).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chooseRenames, knownIdentities, renameCandidates, serverName } from "../api/renameEverywhere.js";
import { isDefaultPort, nowNamed, portNameEffect, undoPortName } from "../map/portName.js";
import { outletQuestion } from "../outletConfirm.js";

const server = (name, feeds = [], ports = []) => ({ key: name.toLowerCase(), name, feeds: feeds.map(([pduId, n]) => ({ pduId, n })), ports: ports.map(([kvmId, n]) => ({ kvmId, n })) });
const byKey = new Map([server("OPT11", [["p1", 1]], [["k1", 1]]), server("OPT12", [["p1", 2], ["p2", 2]]), server("OPT13", [], [["k1", 3]])].map(s => [s.key, s]));
const pdu = { id: "p1", kind: "pdu" }, kvm = { id: "k1", kind: "kvm" };
const say = (device, n, now, next, removed) => portNameEffect({ byKey, device, n, now, next, removed });

test("naming an outlet: a second outlet of a server is said and is not saved by Enter alone, because Power off then switches both", () => {
  assert.deepEqual(say(pdu, 5, "", "opt11"), { text: "Saving makes this the second outlet of OPT11. Power off then switches both.", sure: true, button: "Save as its second outlet" });
  assert.deepEqual(say(pdu, 5, "", "OPT12 (PSU3)"), { text: "Saving makes this the third outlet of OPT12. Power off then switches all 3.", sure: true, button: "Save as its third outlet" });
  assert.deepEqual(say(pdu, 5, "", "opt13"), { text: "Saving makes this the outlet of OPT13.", sure: false, button: "" }, "its first outlet: nothing to warn of");
  assert.deepEqual(say(kvm, 5, "", "OPT11"), { text: "Saving makes this the second console port of OPT11.", sure: true, button: "Save as its second console port" });
});

test("naming an outlet: a new name adds a server, and what the old name loses is told", () => {
  assert.deepEqual(say(pdu, 5, "Outlet 5", "Lab fan"), { text: "This adds a server called Lab fan." });
  assert.equal(say(pdu, 5, "", "KVM Power"), null, "a name that is no server");
  assert.deepEqual(say(pdu, 1, "OPT11", ""), { text: "OPT11 is left without an outlet: its power is not known then and cannot be switched." });
  assert.deepEqual(say(pdu, 2, "OPT12", ""), { text: "OPT12 loses this outlet." });
  assert.deepEqual(say(kvm, 1, "OPT11", ""), { text: "OPT11 is left without a console port." });
  // A server that nothing else names: it is gone with the name. A saved place, a switch port or a ping monitor keeps it.
  const alone = more => portNameEffect({ byKey: new Map([["opt99", { ...server("OPT99", [["p1", 9]]), ...more }]]), device: pdu, n: 9, now: "OPT99", next: "" }).text;
  assert.equal(alone({ record: { kept_position: { rack: null, slot: null } } }), "OPT99 is known only by this name, so it disappears from the lab.");
  for (const more of [{ record: { kept_position: { rack: "Rack-01", slot: 2 } } }, { monitor: { id: "opt99" } }, { switchPort: "SW-1:4" }]) assert.match(alone(more), /^OPT99 is left without an outlet/, JSON.stringify(more));
  assert.deepEqual(say(pdu, 1, "OPT11", "OPT500"), { text: "Save asks first: OPT11 gets this name everywhere, or only here." });
  assert.match(say(pdu, 1, "OPT11", "OPT12").text, /^Saving makes this the third outlet of OPT12\. Power off then switches all 3\. OPT11 is left without an outlet/);
  assert.equal(say(pdu, 1, "OPT11", " OPT11 "), null, "the same name");
  assert.equal(say(pdu, 1, "OPT11 (PSU1)", "opt11"), null, "the same server, written otherwise");
});

test("naming an outlet while the list of servers could not be read: nobody is told that the name is new", () => {
  const blind = (now, next, removed) => portNameEffect({ byKey: new Map(), device: pdu, n: 5, now, next, removed, known: false });
  assert.deepEqual(blind("Outlet 5", "OPT11"), { text: "The list of servers could not be read, so it is not known whether this is the name of a server already.", sure: true });
  assert.deepEqual([blind("OPT11", ""), blind("", "KVM Power")], [null, null]);
  assert.equal(blind("", "OPT74", [{ key: "opt74", name: "OPT74", active: true }]).refused, true, "a removed server is refused all the same");
});

test("naming an outlet: the name of a removed server is refused, a restored one is not", () => {
  const gone = [{ key: "opt74", name: "OPT74" }];
  assert.deepEqual(say(pdu, 5, "", "opt74", gone), { text: "OPT74 was removed from the lab. Restore it first, or use another name.", refused: true });
  assert.equal(say(pdu, 5, "", "opt74", [{ ...gone[0], active: false }]).refused, undefined);
});

test("Undo sends the name the server holds by then: a cleared port keeps its number as a name there", () => {
  assert.deepEqual(undoPortName({ what: "outlet", n: 5, saved: "OPT11", shown: "OPT11", next: "" }), { label: "OPT11", expected: "Outlet 5" });
  assert.deepEqual(undoPortName({ what: "port", n: 3, saved: "", shown: "", next: "OPT9" }), { label: "", expected: "OPT9" });
  assert.deepEqual(undoPortName({ what: "outlet", n: 5, saved: "", shown: "its own", next: "x" }), { label: "its own", expected: "x" }, "a name only the PDU had comes back too");
  assert.deepEqual(["", null, "Outlet 7", "port 3", "OPT11"].map(isDefaultPort), [true, true, true, true, false]);
  assert.deepEqual([nowNamed("Outlet 7"), nowNamed("OPT11")], ["has no name", "is named “OPT11”"]);
});

// usePortName.js is a hook and imports a component, so its text is run with a made-up React, on a server that refuses a
// name that is not the one the form started from (409). names: what the server holds, OPT11 among them, so giving that
// name renames nobody; see(): the page reads it again.
const hook = readFileSync(new URL("../map/usePortName.js", import.meta.url), "utf8").replace(/^import .*$/gm, "").replace("export default function", "function");
function nameField(names) {
  const cells = [], calls = [], toasts = [], effects = [], api = {
    async setDirectLabel(id, n, name, expected) {
      calls.push([id, n, name, expected]);
      if (expected !== names[n]) throw Object.assign(new Error("409"), { status: 409, detail: "This port changed in another session. Reload and try again." });
      names[n] = name;
      return {};
    } };
  let at = 0, seen = { ...names };
  const state = first => { const i = at++; if (!(i in cells)) cells[i] = first; return [cells[i], next => { cells[i] = typeof next === "function" ? next(cells[i]) : next; }]; };
  const effect = (run, deps) => { const i = at++, was = cells[i]; if (!was || deps.some((d, k) => !Object.is(d, was[k]))) { cells[i] = deps; effects.push(run); } };
  const env = { api, chooseRenames, knownIdentities, renameCandidates, serverName, nowNamed, portNameEffect, undoPortName, errorMessage: e => e.detail || e.message, notSent: () => "",
    useRef: first => { const i = at++; return (cells[i] ??= { current: first }); }, useState: state, useEffect: effect, useRenameEverywhere: () => ({ ask: async () => null, dialog: null }),
    useLabWindow: () => ({ data: { devices: [{ id: "p1", kind: "pdu", labels: seen }], removed: { servers: [] } }, act: { during: run => run(), reload: async () => {}, app: { refresh: async () => { see(); } }, toast: (text, more = {}) => toasts.push([text, more.undo]) } }) };
  const use = new Function(...Object.keys(env), `${hook}\nreturn usePortName;`)(...Object.values(env));
  const once = () => { at = 0; const name = use({ device: { id: "p1", kind: "pdu", name: "PDU 01" }, n: 5, what: "outlet", label: seen[5], byKey }); while (effects.length) effects.shift()(); return name; };
  const draw = () => { once(); return once(); };                   // what an effect changed is drawn too
  const see = () => { seen = { ...names }; return draw(); };
  return { calls, toasts, names, draw, see, type: value => { draw().field.onChange({ target: { value } }); return draw(); }, save: async () => { await draw().form.onSubmit(); return draw(); } };
}

test("a name saved elsewhere meanwhile is told, what was typed stays, and only a second Save replaces it", async () => {
  const told = "Outlet 5 is named “OPT13” now; it was changed in another session. Save again to replace that.";
  // The page has not seen the change: the save names what the form started from, so the server refuses it.
  const late = nameField({ 1: "OPT11", 5: "OPT12" });
  late.draw().start();
  late.type("OPT11");
  late.names[5] = "OPT13";
  const refused = await late.save();
  assert.deepEqual([late.calls.length, late.names[5], refused.field.value, refused.open, refused.busy], [1, "OPT13", "OPT11", true, false], "nothing was replaced");
  assert.ok(refused.note.startsWith(told), refused.note);
  const saved = await late.save();
  assert.deepEqual([late.names[5], saved.open], ["OPT11", false]);
  assert.deepEqual(late.calls, [["p1", 5, "OPT11", "OPT12"], ["p1", 5, "OPT11", "OPT13"]], "every write carries the name it replaces");
  assert.equal(late.toasts[0][0], "PDU 01 outlet 5 is named OPT11.");
  await late.toasts[0][1]();
  assert.deepEqual([late.names[5], late.calls.at(-1)], ["OPT13", ["p1", 5, "OPT13", "OPT11"]], "Undo brings back the name that was replaced");
  // The page saw it first: that press sends nothing and only says so.
  const early = nameField({ 1: "OPT11", 5: "OPT12" });
  early.draw().start();
  early.type("OPT11");
  early.names[5] = "OPT13";
  assert.match(early.see().note, /^Outlet 5 is named “OPT13” now; it was changed in another session\./);
  const first = await early.save();
  assert.deepEqual([early.calls, first.field.value, first.note.startsWith(told)], [[], "OPT11", true]);
  await early.save();
  assert.deepEqual(early.calls, [["p1", 5, "OPT11", "OPT13"]]);
  // Nothing typed yet: the new name simply appears, and nothing is sent for it.
  const idle = nameField({ 1: "OPT11", 5: "OPT12" });
  idle.draw().start();
  idle.names[5] = "OPT13";
  idle.see();
  assert.deepEqual([idle.draw().field.value, (await idle.save()).open, idle.calls], ["OPT13", false, []]);
});

test("switching off an outlet nobody named says that something runs on it; other equipment is not called a server", () => {
  const device = { id: "p1", name: "PDU 01" };
  const ask = (label, watts, action = "off", state = "on") => outletQuestion({ device, shown: { reachable: true, outlets: [{ number: 5, label, state, watts }] }, number: 5, action });
  assert.equal(ask("", 217).impact, "Nobody named this outlet. It draws 217 W now, so something runs on it.");
  assert.equal(ask("Outlet 5", 217.4).impact, "Nobody named this outlet. It draws 217 W now, so something runs on it.");
  assert.equal(ask("", 0).impact, "Nobody named this outlet. It draws no power now.");
  assert.equal(ask("", null).impact, "Nobody named this outlet. Its power is not known now.", "unknown is not 0");
  assert.equal(ask("spare", 30).impact, "Its name is only “spare”. It draws 30 W now, so something runs on it.");
  assert.equal(ask("KVM Power", 8).impact, "KVM Power loses power immediately.");
  assert.equal(ask("KVM Power", 8, "cycle").impact, "KVM Power is switched off and on again.");
  assert.match(ask("OPT11", 46).impact, /^The server loses power immediately/);
  assert.deepEqual(ask("OPT11", 46).targets, ["OPT11 (PDU 01 outlet 5), on now, 46 W"], "its watts stand in the question");
  assert.deepEqual(ask("OPT11", 0, "on", "off").targets, ["OPT11 (PDU 01 outlet 5), off now"]);
});

// DockServer.jsx cannot be loaded here, so its text is read: the first Save only names the newer switch port.
test("the band's switch port: a newer one is told before anything is sent, and after a refusal by the server", () => {
  const network = readFileSync(new URL("../map/DockServer.jsx", import.meta.url), "utf8").replace(/\r\n/g, "\n").split("function Network(")[1].split("\nfunction ")[0];
  assert.match(network, /base\.current = what === "switch" \? record\.switch :/, "the form knows the value it started from");
  assert.match(network, /const newer = edit === "switch" \? newerSwitch\(base\.current, record\.switch, draft\) : "";/);
  const save = network.slice(network.indexOf("async function save()"));
  assert.ok(save.indexOf("if (newer) {") > 0 && save.indexOf("if (newer) {") < save.indexOf("saveSwitch(switchValue(draft))"), "the refusal comes before the request");
  assert.match(save, /if \(said === SWITCH_CHANGED\) \{[^}]*await new Promise[^]*?newerSwitch\(base\.current, latest\.current, draft\)/, "a change this page had not seen is named too");
  assert.match(network, /: newer \? <p role="status"/, "and it is said as soon as it is read");
});

// monitorAddress.js imports a component, so its text is run with a made-up monitor service.
const source = readFileSync(new URL("../server/monitorAddress.js", import.meta.url), "utf8").replace(/^import .*$/gm, "").replace("export async function", "async function");
function monitors(targets) {
  const calls = [], request = async (path, method = "GET", body = null) => {
    if (method === "GET") return { targets };
    calls.push([method, path, body]);
    if (method === "POST") { targets.push({ id: "new", server_key: body.name.toLowerCase(), host: body.host, revision: 1 }); return targets.at(-1); }
    const target = targets.find(t => path.endsWith(t.id));
    if (target.revision !== body.revision) throw Object.assign(new Error("Server changed. Refresh and try again."), { status: 409 });
    return Object.assign(target, { host: body.host, revision: target.revision + 1 });
  };
  return { calls, save: new Function("monitorRequest", `${source}\nreturn saveMonitorAddress;`)(request) };
}

test("an address somebody else saved meanwhile is told, and replaced only by a second Save", async () => {
  const list = [{ id: "t1", server_key: "opt11", host: "10.0.0.9", revision: 4 }], { calls, save } = monitors(list);
  const old = { id: "t1", revision: 3 };
  const error = await save({ key: "opt11", name: "OPT11", host: "10.0.0.1", from: old }).then(() => null, e => e);
  assert.match(error.message, /^Its address is 10\.0\.0\.9 now: somebody else changed it meanwhile\. Save again to replace that\.$/);
  assert.deepEqual([error.status, error.now.revision, list[0].host], [409, 4, "10.0.0.9"], "nothing was replaced");
  await save({ key: "opt11", name: "OPT11", host: "10.0.0.1", from: { id: error.now.id, revision: error.now.revision } });
  assert.equal(list[0].host, "10.0.0.1");
  assert.equal(calls.length, 2);
});

test("an address for a server without a monitor: one is made, but not over one that appeared meanwhile", async () => {
  const empty = monitors([]);
  await empty.save({ key: "opt12", name: "OPT12", rack: "Rack-01", host: " opt12.lab ", from: null });
  assert.deepEqual(empty.calls, [["POST", "/targets", { name: "OPT12", host: "opt12.lab", rack: "Rack-01" }]]);
  const taken = monitors([{ id: "t2", server_key: "opt12", host: "10.0.0.7", revision: 1 }]);
  await assert.rejects(taken.save({ key: "opt12", name: "OPT12", host: "x", from: null }), /Its address is 10\.0\.0\.7 now/);
  await taken.save({ key: "opt12", name: "OPT12", host: "x" });
  assert.equal(taken.calls.at(-1)[0], "PUT", "without from: as before, the newest one is changed");
  await assert.rejects(taken.save({ key: "opt12", name: "OPT12", host: "  " }), /Type an address/);
  // So every form that saves one says what it started from.
  for (const path of ["../map/DockServer.jsx", "../monitor/MonitorSide.jsx", "../equipment/EditCells.jsx", "../server/sections/OwnerNetworkBlock.jsx"]) {
    const calls = readFileSync(new URL(path, import.meta.url), "utf8").match(/saveMonitorAddress\(\{[^}]*\}/g);
    assert.ok(calls?.length && calls.every(call => /\bfrom\b/.test(call)), path);
  }
});
