import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BLOCK, serverPowerGroup, planServerPower, sameTargets, powerErrorText, serverDisplayName, otherFeeds } from "../components/racks/serverPower.js";

const pdu = (id, rack, labels = {}, extra = {}) => ({ id, kind: "pdu", name: `PDU ${id.slice(3)}`, rack, labels, ...extra });
const status = (outlets, reachable = true) => ({ reachable, outlets: outlets.map(([number, label, state]) => ({ number, label, state, watts: 10 })) });

function world() {
  const devices = [
    pdu("pdu1", "Rack-01", { 1: "OPT11", 2: "OPT12" }),
    pdu("pdu2", "Rack-02", { 3: "OPT99 (PSU2)" }),
    pdu("pdu4", "Rack-04"),
    { id: "kvm1", kind: "kvm", name: "KVM", labels: { 1: "OPT11" } },
  ];
  const pduStatuses = {
    pdu1: status([[1, "OPT11", "on"], [2, "OPT12", "on"], [3, "OPT99 (PSU1)", "on"], [4, "OPT14", "on"]]),
    pdu2: status([[3, "OPT99 (PSU2)", "off"], [4, "empty", "on"]]),
    pdu4: status([[1, "OPT41", "off"]]),
  };
  return { devices, pduStatuses, maintenance: null };
}

test("PSU1 and PSU2 are one server; one label on two PDUs gives two feeds", () => {
  const g = serverPowerGroup("OPT99 (PSU1)", world());
  assert.equal(g.key, "opt99");
  assert.deepEqual(g.feeds.map(f => [f.id, f.label, f.state]), [["pdu1:3", "OPT99 (PSU1)", "on"], ["pdu2:3", "OPT99 (PSU2)", "off"]]);
  assert.equal(g.state, "partial");
  const w = world();
  w.devices[2].labels = { 2: "OPT12" };
  w.pduStatuses.pdu4 = status([[2, "OPT12", "off"]]);
  assert.deepEqual(serverPowerGroup("OPT12", w).feeds.map(f => f.id), ["pdu1:2", "pdu4:2"]);
});

test("a saved label is a feed unless the reachable PDU reports that outlet; non-server labels are not feeds", () => {
  const w = world();
  w.devices[0].labels = { 1: "OLD-NAME" };   // the live outlet 1 says OPT11: the old saved label is ignored
  assert.equal(serverPowerGroup("OLD-NAME", w), null);
  assert.equal(serverPowerGroup("empty", w), null);
  assert.equal(serverPowerGroup("Outlet 4", w), null);
  w.pduStatuses.pdu2 = { reachable: false, outlets: [] };
  const g = serverPowerGroup("OPT99", w);
  assert.deepEqual(g.feeds.map(f => [f.id, f.state]), [["pdu1:3", "on"], ["pdu2:3", "unknown"]]);
  assert.equal(g.feeds[1].blocked.on, BLOCK.offline);
});

test("every block reason", () => {
  const w = world();
  w.devices[0].enabled = false;
  assert.equal(serverPowerGroup("OPT11", w).feeds[0].blocked.off, BLOCK.disabled);
  const w2 = world();
  delete w2.pduStatuses.pdu1;
  w2.devices[0].labels = { 1: "OPT11" };
  assert.equal(serverPowerGroup("OPT11", w2).feeds[0].blocked.on, BLOCK.waiting, "nothing was read yet: no fault of the PDU");
  w2.pduStatuses.pdu1 = { requestFailed: true, outlets: [] };
  assert.equal(serverPowerGroup("OPT11", w2).feeds[0].blocked.on, BLOCK.noStatus);
  w2.pduStatuses.pdu1 = { reachable: false, outlets: [] };
  assert.equal(serverPowerGroup("OPT11", w2).feeds[0].blocked.cycle, BLOCK.offline);
  const w3 = world();
  w3.pduStatuses.pdu1.outlets[0].state = "unknown";
  assert.deepEqual(serverPowerGroup("OPT11", w3).feeds[0].blocked, { on: BLOCK.unknown, off: BLOCK.unknown, cycle: BLOCK.unknown });
  w3.pduStatuses.pdu1.outlets[0].state = "cycling";
  const again = serverPowerGroup("OPT11", w3).feeds[0];
  assert.deepEqual([again.state, again.blocked], ["cycling", { on: BLOCK.cycling, off: BLOCK.cycling, cycle: BLOCK.cycling }], "it is on its way, which is no missing reading");
  // maintenance: On and Cycle blocked, Off allowed
  const w4 = world();
  w4.maintenance = { pdus: { pdu1: { since: "now" } } };
  const m = serverPowerGroup("OPT11", w4).feeds[0];
  assert.equal(m.inMaintenance, true);
  assert.deepEqual(m.blocked, { on: BLOCK.maintenance, off: null, cycle: BLOCK.maintenance });
  // protected: Off and Cycle blocked, On allowed; an invalid setting blocks Off everywhere
  const w5 = world();
  w5.maintenance = { pdus: {}, protection: "ok", protected: { pdu1: [4] } };
  assert.deepEqual(serverPowerGroup("OPT14", w5).feeds[0].blocked, { on: null, off: BLOCK.protected, cycle: BLOCK.protected });
  assert.equal(serverPowerGroup("OPT11", w5).feeds[0].blocked.off, null);
  w5.maintenance.protection = "invalid";
  assert.equal(serverPowerGroup("OPT11", w5).feeds[0].blocked.off, BLOCK.protectionInvalid);
  assert.equal(serverPowerGroup("OPT11", w5).feeds[0].blocked.on, null);
});

test("plans: skipped feeds, no partial execution, cycle on one feed", () => {
  const w = world();
  const g = serverPowerGroup("OPT99", w);
  const off = planServerPower(g, "off", "server");
  assert.deepEqual(off.targets.map(f => f.id), ["pdu1:3"]);
  assert.deepEqual(off.skipped.map(s => [s.feed.id, s.reason]), [["pdu2:3", "already off"]]);
  assert.equal(off.disabledReason, null);
  assert.deepEqual(planServerPower(g, "off", "feed", "pdu2:3").disabledReason, "OPT99 (PSU2) is already off");
  assert.equal(planServerPower(g, "cycle", "server").disabledReason, "Cycle works on one feed");
  assert.deepEqual(planServerPower(g, "cycle", "feed", "pdu1:3").targets.map(f => f.id), ["pdu1:3"]);
  // a blocked target refuses the whole server request
  w.maintenance = { pdus: { pdu2: {} } };
  const blocked = planServerPower(serverPowerGroup("OPT99", w), "on", "server");
  assert.equal(blocked.disabledReason, `PDU 2 outlet 3: ${BLOCK.maintenance}`);
  assert.equal(planServerPower(serverPowerGroup("OPT11", world()), "on").disabledReason, "OPT11 is already on");
  assert.equal(planServerPower(null, "on").disabledReason, "This server has no PDU outlet");
});

test("sameTargets notices a changed mapping", () => {
  const g = serverPowerGroup("OPT99", world());
  const a = planServerPower(g, "off", "server");
  assert.equal(sameTargets(a, planServerPower(serverPowerGroup("OPT99", world()), "off", "server")), true);
  const w = world();
  w.pduStatuses.pdu2.outlets[0].state = "on";
  assert.equal(sameTargets(a, planServerPower(serverPowerGroup("OPT99", w), "off", "server")), false);
});

test("powerErrorText", () => {
  assert.equal(powerErrorText({ status: 401, message: "401: x" }), "Your session ended. Sign in again and retry.");
  for (const status of [403, 409, 502]) assert.equal(powerErrorText({ status, detail: "Because", message: "x" }), "Because");
  assert.equal(powerErrorText(new TypeError("Failed to fetch")), "Lab Manager did not answer. Check the connection and try again.");
  assert.equal(powerErrorText(new Error("Viewer account: read only")), "Viewer account: read only");
});

test("the non-server label rule is the same text as the rest of the site's (serverKey.js)", () => {
  const site = readFileSync(new URL("../server/serverKey.js", import.meta.url), "utf8");
  const power = readFileSync(new URL("../components/racks/serverPower.js", import.meta.url), "utf8");
  const rule = src => /const NON_SERVER_LABEL = (\/.*\/i);/.exec(src)[1];
  assert.equal(rule(power), rule(site));
  assert.match(site, /const DEFAULT_PORT_LABEL = \/\^\(\(outlet\|port\)\\s\*\\d\+\)\?\$\/i;/);
  assert.match(power, /\/\^\(outlet\\s\*\\d\+\|port\\s\*\\d\+\|\\s\*\)\$\/i/);
});

test("a plan with nothing to switch is a no-op, not a block; a blocked plan is not a no-op", () => {
  const g = serverPowerGroup("OPT99", world());
  const already = planServerPower(g, "on", "feed", "pdu1:3");
  assert.equal(already.noop, true);
  assert.equal(already.disabledReason, "OPT99 (PSU1) is already on");
  assert.equal(planServerPower(g, "off", "server").noop, false);
  const w = world();
  w.maintenance = { pdus: { pdu2: {} } };
  const blocked = planServerPower(serverPowerGroup("OPT99", w), "on", "server");
  assert.equal(blocked.noop, false);
  assert.match(blocked.disabledReason, /maintenance/);
});

test("protected outlets from GET /api/pdus/maintenance block Off up front; an invalid list blocks every Off", () => {
  const w = world();
  w.maintenance = { pdus: {}, protection: "ok", protected: { pdu1: [4] } };
  const g14 = serverPowerGroup("OPT14", w);
  assert.equal(g14.feeds[0].protected, true);
  assert.equal(planServerPower(g14, "off", "server").disabledReason, `PDU 1 outlet 4: ${BLOCK.protected}`);
  assert.equal(planServerPower(g14, "cycle", "feed", "pdu1:4").disabledReason, `PDU 1 outlet 4: ${BLOCK.protected}`);
  // whole-server Off of a two-feed server with one protected feed is refused before any outlet is switched
  w.maintenance = { pdus: {}, protection: "ok", protected: { pdu2: [3] } };
  w.pduStatuses.pdu2.outlets[0].state = "on";
  const off = planServerPower(serverPowerGroup("OPT99", w), "off", "server");
  assert.equal(off.disabledReason, `PDU 2 outlet 3: ${BLOCK.protected}`);
  w.maintenance = { pdus: {}, protection: "invalid", protected: {} };
  assert.equal(planServerPower(serverPowerGroup("OPT12", w), "off", "server").disabledReason, `PDU 1 outlet 2: ${BLOCK.protectionInvalid}`);
  assert.equal(planServerPower(serverPowerGroup("OPT12", w), "on", "server").noop, true);
});

test("titles name the server, not the feed; otherFeeds counts only feeds that are on as power", () => {
  assert.equal(serverDisplayName("OPT99 (PSU1)"), "OPT99");
  assert.equal(serverDisplayName("optn45 (psu2)"), "optn45");
  assert.equal(serverDisplayName("  OPT12 "), "OPT12");
  assert.equal(serverDisplayName("שרת בדיקה 44"), "שרת בדיקה 44");
  const g = serverPowerGroup("OPT99", world());           // PSU1 on, PSU2 off
  const fromPsu1 = otherFeeds(g, "pdu1:3");
  assert.deepEqual(fromPsu1.others.map(f => f.id), ["pdu2:3"]);
  assert.deepEqual(fromPsu1.powered, []);                 // switching PSU1 off removes the last power
  assert.deepEqual(otherFeeds(g, "pdu2:3").powered.map(f => f.id), ["pdu1:3"]);
});
