// What the maintenance dialog (components/MaintenanceDialog.jsx) says before and after a PDU is shut down or restored.
// Pure: __tests__/maintenance-dialog.test.js. It follows the server (backend/app/routers/pdu_maintenance.py): a shutdown
// switches off the outlets that are on and not protected, one after the other by number; an outlet that is unknown or
// cycling is not switched; a restore switches on exactly the outlets that the shutdown saved.
const named = o => !!o?.label && !/^Outlet \d+$/.test(o.label);
const byNumber = (a, b) => a.number - b.number;

// keep: the numbers of the protected outlets. switching: what will change; kept: protected ones that are on now and stay
// on; uncertain: neither on nor off, so they are left as they are and may still carry power.
export function maintenancePlan({ mode, status = null, state = null, keep = [] }) {
  const outlets = [...(status?.outlets || [])].sort(byNumber), kept = o => keep.includes(o.number);
  if (mode === "restore") {
    const known = new Map(outlets.map(o => [o.number, o]));
    return { total: outlets.length, on: 0, kept: [], uncertain: [], switching: (state?.outlets_off || []).map(n => known.get(n) || { number: n, label: `Outlet ${n}` }).sort(byNumber) };
  }
  const on = outlets.filter(o => o.state === "on");
  return { total: outlets.length, on: on.length, switching: on.filter(o => !kept(o)), kept: on.filter(kept), uncertain: outlets.filter(o => o.state !== "on" && o.state !== "off" && !kept(o)) };
}

// The first sentence of the dialog: how many outlets change, and which ones do not.
export function planSentence(plan, mode, words = o => String(o.number)) {
  const n = plan.switching.length;
  if (mode === "restore") return n ? `${n} outlet${n === 1 ? " that was" : "s that were"} on before maintenance will be switched on.` : "No outlet was on before maintenance, so nothing is switched. This ends the maintenance.";
  if (!plan.on) return "No outlet is on, so nothing is switched. This marks the PDU as being in maintenance.";
  const on = `${plan.on} of ${plan.total} outlets ${plan.on === 1 ? "is" : "are"} on`;
  if (!plan.kept.length) return `${on} and will be switched off.`;
  const kept = `${plan.kept.map(words).join(", ")} ${plan.kept.length === 1 ? "is protected and stays" : "are protected and stay"} on`;
  return n ? `${on}. ${n} will be switched off; ${kept}.` : `${on}. Nothing is switched off: ${kept}.`;
}

// The outlets of a plan by what a person knows of them: named ones by name; the rest only as numbers, those that draw
// power first of all (something without a name loses its power as well).
export function planGroups(switching) {
  const rest = switching.filter(o => !named(o));
  return { named: switching.filter(named), drawing: rest.filter(o => o.watts > 0), quiet: rest.filter(o => !(o.watts > 0)) };
}

// How many of them the PDU's readings show done while the request is still running.
export function doneSoFar(status, switching, mode) {
  const now = new Map((status?.outlets || []).map(o => [o.number, o.state]));
  return switching.filter(o => now.get(o.number) === (mode === "restore" ? "on" : "off")).length;
}

// The server's answer: null when everything was switched and checked, else { ok, failed, unchecked }. unchecked: the PDU
// did not answer when its outlets were read again, so nothing is confirmed.
export function maintenanceOutcome(result) {
  const list = result?.results || [], failed = list.filter(r => !r.ok).map(r => r.outlet), unchecked = result?.reachable === false;
  return failed.length || unchecked ? { ok: list.length - failed.length, failed, unchecked } : null;
}
