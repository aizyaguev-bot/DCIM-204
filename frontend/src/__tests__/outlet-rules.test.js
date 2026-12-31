// node --test src/__tests__/outlet-rules.test.js
// Why an outlet cannot be switched (outletRules.js): the rules of the backend (routers/pdus.py), told before the click.
import test from "node:test";
import assert from "node:assert/strict";
import { maintenanceWhy, NEEDS_OPERATOR, outletsToTurnOn, outletWhy, turnOnAllWhy } from "../outletRules.js";

const pdu = change => ({ name: "PDU-Rack-01", enabled: true, reach: "online", maintenance: null, status: { reachable: true, outlets: [{ number: 1, state: "on" }, { number: 2, state: "off" }] }, ...change });
const on = { n: 1, state: "on", protected: false }, off = { n: 2, state: "off", protected: false }, unread = { n: 3, state: "unknown", protected: false };
const why = (action, outlet, change = {}, more = {}) => outletWhy(action, { pdu: pdu(change), outlet, operate: true, ...more });

test("an outlet that answers: only what makes sense for its state", () => {
  assert.equal(why("off", on), "");
  assert.equal(why("cycle", on), "");
  assert.equal(why("on", on), "It is on already");
  assert.equal(why("on", off), "");
  assert.equal(why("off", off), "It is off already");
  assert.equal(why("cycle", off), "It is off; switch it on instead");
  for (const action of ["on", "off", "cycle"]) assert.equal(why(action, unread), "", "an outlet without a reading may be switched, as before: the question reads it again first");
});

test("an outlet that is being power-cycled can still be switched on or off, but not cycled a second time", () => {
  const cycling = { n: 4, state: "cycling", protected: false };
  assert.deepEqual(["on", "off", "cycle"].map(action => why(action, cycling)), ["", "", "It is being power-cycled now"]);
});

test("the role, a request on its way, a disabled PDU and one that was not read refuse every action", () => {
  for (const action of ["on", "off", "cycle"]) for (const outlet of [on, off]) {
    assert.equal(why(action, outlet, {}, { operate: false }), NEEDS_OPERATOR);
    assert.match(why(action, outlet, {}, { busy: true }), /in progress/);
    assert.match(why(action, outlet, { enabled: false }), /disabled/);
    assert.match(why(action, outlet, { reach: "offline" }), /does not answer/);
    assert.match(why(action, outlet, { reach: "unavailable" }), /^Lab Manager cannot read/, "a failed request is not told as an offline PDU");
    assert.match(why(action, outlet, { reach: "unknown" }), /not been read yet/);
  }
  assert.equal(why("off", on, { reach: "error" }), "", "it answers: the server decides");
});

test("maintenance allows only off; a protected outlet only on; an unreadable list of them only on", () => {
  const inMaintenance = { maintenance: { reason: "fan" } };
  assert.match(why("on", off, inMaintenance), /in maintenance/);
  assert.match(why("cycle", on, inMaintenance), /in maintenance/);
  assert.equal(why("off", on, inMaintenance), "");
  assert.match(why("off", { ...on, protected: true }), /^Protected/);
  assert.match(why("cycle", { ...on, protected: true }), /^Protected/);
  assert.equal(why("on", { ...off, protected: true }), "");
  assert.match(why("off", on, {}, { protection: "invalid" }), /cannot be read/);
  assert.match(why("cycle", on, {}, { protection: "invalid" }), /cannot be read/);
  assert.equal(why("on", off, {}, { protection: "invalid" }), "");
});

test("Turn on all outlets and maintenance", () => {
  const all = (change, more = {}) => turnOnAllWhy(pdu(change), { operate: true, ...more });
  assert.equal(all({}), "");
  assert.deepEqual(outletsToTurnOn({ reachable: true, outlets: [{ number: 1, state: "on" }, { number: 2, state: "off" }, { number: 3, state: "unknown" }] }), [2, 3]);
  assert.deepEqual(outletsToTurnOn({ reachable: false, outlets: [{ number: 1, state: "off" }] }), []);
  assert.equal(all({ status: { reachable: true, outlets: [{ number: 1, state: "on" }] } }), "Every outlet is on already");
  assert.match(all({ status: { reachable: true, outlets: [] } }), /not known/);
  assert.match(all({ maintenance: {} }), /in maintenance/);
  assert.match(all({ enabled: false }), /disabled/);
  assert.match(all({ reach: "offline" }), /does not answer/);
  assert.equal(all({}, { operate: false }), NEEDS_OPERATOR);
  assert.match(all({}, { busy: true }), /being switched on/);
  assert.equal(maintenanceWhy({ password_mode: "account" }, { operate: true }), "");
  assert.equal(maintenanceWhy({ password_mode: "account" }, { operate: false }), NEEDS_OPERATOR);
  assert.match(maintenanceWhy(null, { operate: true }), /not loaded yet/);
  assert.match(maintenanceWhy({ password_mode: "unavailable" }, { operate: true }), /needs a password/);
  // A disabled PDU is not shut down; one that was disabled while it is in maintenance can be restored.
  const of = more => maintenanceWhy({ password_mode: "account" }, { operate: true, pdu: { name: "PDU-Rack-02", enabled: true, maintenance: null, ...more } });
  assert.deepEqual([of({}), of({ enabled: false }), of({ enabled: false, maintenance: { started_at: 1 } })], ["", "PDU-Rack-02 is disabled; an Admin can enable it in its window", ""]);
});
