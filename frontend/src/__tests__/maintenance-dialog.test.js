// node --test src/__tests__/maintenance-dialog.test.js
// What the maintenance dialog says before and after a PDU is shut down or restored (components/maintenanceModel.js), and
// the rules its source must keep: the password is never state, the reason is required, a busy dialog cannot be closed.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { doneSoFar, maintenanceOutcome, maintenancePlan, planGroups, planSentence } from "../components/maintenanceModel.js";

const outlet = (number, state = "on", label = `Outlet ${number}`, watts = 0) => ({ number, state, label, watts });
const status = { reachable: true, outlets: [outlet(3, "on", "OPTN13", 40), outlet(1, "on", "OPTN11", 30), outlet(2, "off", "OPTN12"), outlet(4, "unknown", "OPTN14", null), outlet(5, "cycling"), outlet(6, "on", "Outlet 6", 180), outlet(7), outlet(8, "on", "KVM Power", 17)] };
const numbers = list => list.map(o => o.number);

test("a shutdown switches what is on, by number, and leaves protected and uncertain outlets alone", () => {
  const plan = maintenancePlan({ mode: "shutdown", status, keep: [8] });
  assert.deepEqual(numbers(plan.switching), [1, 3, 6, 7]);
  assert.deepEqual(numbers(plan.kept), [8]);
  assert.deepEqual(numbers(plan.uncertain), [4, 5]);
  assert.deepEqual([plan.on, plan.total], [5, 8]);
  assert.deepEqual(numbers(maintenancePlan({ mode: "shutdown", status, keep: [4] }).uncertain), [5], "a protected outlet is never reported as failed");
  assert.deepEqual(numbers(maintenancePlan({ mode: "shutdown", status, keep: [2] }).kept), [], "a protected outlet that is off has nothing to keep on");
  assert.deepEqual(maintenancePlan({ mode: "shutdown", status: null }).switching, [], "no reading: nothing is claimed");
});

test("a restore switches exactly the saved outlets, also one that the reading does not list", () => {
  const plan = maintenancePlan({ mode: "restore", status, state: { outlets_off: [7, 3, 30] }, keep: [3] });
  assert.deepEqual(plan.switching.map(o => [o.number, o.label]), [[3, "OPTN13"], [7, "Outlet 7"], [30, "Outlet 30"]]);
  assert.deepEqual([plan.kept, plan.uncertain], [[], []]);
  assert.deepEqual(maintenancePlan({ mode: "restore", status, state: null }).switching, []);
});

test("the first sentence says how many outlets change and which stay on", () => {
  const say = (list, keep = []) => planSentence(maintenancePlan({ mode: "shutdown", status: { outlets: list }, keep }), "shutdown", o => `${o.number} ${o.label}`);
  assert.equal(say([outlet(1), outlet(2), outlet(3, "off"), outlet(4, "off")]), "2 of 4 outlets are on and will be switched off.");
  assert.equal(say([outlet(1), outlet(2, "off")]), "1 of 2 outlets is on and will be switched off.");
  assert.equal(say([outlet(1), outlet(2), outlet(24, "on", "DC Switch")], [24]), "3 of 3 outlets are on. 2 will be switched off; 24 DC Switch is protected and stays on.");
  assert.equal(say([outlet(1), outlet(2)], [1, 2]), "2 of 2 outlets are on. Nothing is switched off: 1 Outlet 1, 2 Outlet 2 are protected and stay on.");
  assert.match(say([outlet(1, "off")]), /^No outlet is on, so nothing is switched\./);
  const back = saved => planSentence(maintenancePlan({ mode: "restore", status, state: { outlets_off: saved } }), "restore");
  assert.equal(back([1, 2, 3, 7]), "4 outlets that were on before maintenance will be switched on.");
  assert.equal(back([1]), "1 outlet that was on before maintenance will be switched on.");
  assert.match(back([]), /^No outlet was on before maintenance/);
});

test("outlets without a name are split by whether something draws power on them", () => {
  const groups = planGroups(maintenancePlan({ mode: "shutdown", status }).switching);
  assert.deepEqual(numbers(groups.named), [1, 3, 8]);
  assert.deepEqual(numbers(groups.drawing), [6]);
  assert.deepEqual(numbers(groups.quiet), [7]);
});

test("progress counts what the PDU's own readings show done", () => {
  const { switching } = maintenancePlan({ mode: "shutdown", status });
  assert.equal(doneSoFar(status, switching, "shutdown"), 0);
  const later = { outlets: status.outlets.map(o => (o.number < 6 ? { ...o, state: "off" } : o)) };
  assert.equal(doneSoFar(later, switching, "shutdown"), 2);
  assert.equal(doneSoFar(status, [outlet(1), outlet(2)], "restore"), 1);
  assert.equal(doneSoFar(null, switching, "shutdown"), 0);
});

test("the outcome is silent only when every outlet was switched and checked", () => {
  assert.equal(maintenanceOutcome({ results: [{ outlet: 1, ok: true }] }), null);
  assert.deepEqual(maintenanceOutcome({ results: [{ outlet: 1, ok: true }, { outlet: 3, ok: false }] }), { ok: 1, failed: [3], unchecked: false });
  assert.deepEqual(maintenanceOutcome({ results: [{ outlet: 1, ok: false }], reachable: false }), { ok: 0, failed: [1], unchecked: true });
  assert.deepEqual(maintenanceOutcome({ results: [], reachable: false }), { ok: 0, failed: [], unchecked: true });
});

test("the dialog's source keeps its rules", () => {
  const source = readFileSync(new URL("../components/MaintenanceDialog.jsx", import.meta.url), "utf8");
  assert.doesNotMatch(source, /useState\([^)]*[pP]assword|set[A-Z]\w*\(\s*passwordRef|value=\{password/, "the password is never kept in React state");
  assert.match(source, /type="password"[^>]*maxLength=\{256\}/);
  assert.match(source, /autoComplete="current-password"/);
  assert.match(source, /trimmed\.length < 1 \|\| trimmed\.length > 200/, "a reason of 1 to 200 characters");
  assert.match(source, /if \(busyRef\.current\) return;/, "Cancel, Close, Escape and the backdrop wait while outlets are switched");
  assert.match(source, /\[403, 409, 502\]\.includes\(err\.status\)/, "a refusal reads the maintenance state again");
  assert.doesNotMatch(source, /[֐-׿]/, "English only");
  assert.match(source, /role="dialog" aria-modal="true"/);
});
