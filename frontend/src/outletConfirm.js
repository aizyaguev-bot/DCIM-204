// The in-app questions before an outlet is switched (components/ConfirmDialog.jsx options) and the result of Turn on all
// outlets: the Lab page's band, the Power page, the PDU window. Plain functions.
import { isSpareLabel } from "./components/racks/serverMove.js";
import { isServerLabel } from "./server/serverKey.js";

const VERB = { on: "Power on", off: "Power off", cycle: "Power cycle" };
const STATE = state => ({ on: "on", off: "off", cycling: "being power-cycled" }[state] || "without a reading");
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const outletOf = (status, number) => status?.outlets?.find(o => String(o.number) === String(number)) || null;
const named = label => !!label && !/^Outlet \d+$/.test(label);
const drawn = o => (typeof o?.watts === "number" ? Math.round(o.watts) : null);
// "on now, 46 W": its watts too, so that an outlet that feeds something is never taken for a free one.
const stateOf = o => `${STATE(o?.state)} now${o?.state === "on" && drawn(o) != null ? `, ${drawn(o)} W` : ""}`;

// What the switch does to what is on the outlet: a server, something else that has a name, or nobody wrote what.
function impactOf(o, action) {
  if (action === "on") return "The outlet is switched on; the equipment on it powers up.";
  const label = named(o?.label) ? String(o.label).trim() : "", again = action === "cycle";
  if (isServerLabel(label)) return again ? "The server is switched off and on again; unsaved work on it is lost." : "The server loses power immediately; unsaved work on it is lost.";
  if (label && !isSpareLabel(label)) return again ? `${label} is switched off and on again.` : `${label} loses power immediately.`;
  const who = label ? `Its name is only “${label}”.` : "Nobody named this outlet.", watts = drawn(o);
  return `${who} ${watts ? `It draws ${watts} W now, so something runs on it.` : watts === 0 ? "It draws no power now." : "Its power is not known now."}`;
}

// "OPT13 (PDU 01 outlet 3)" for an outlet that names a server, else "PDU 01 outlet 3".
export function outletTarget(device, status, number) {
  const label = outletOf(status, number)?.label;
  return named(label) ? `${label} (${device.name} outlet ${number})` : `${device.name} outlet ${number}`;
}

// What changed for one outlet between the reading the question showed (before) and a fresh one (now): its label (the
// server on it) or its state. A refusal text, or null when nothing changed.
export function outletChange(device, before, now, number) {
  const was = outletOf(before, number), is = outletOf(now, number);
  if (!is) return `${device.name} outlet ${number} is not in its latest reading. Nothing was switched; close this and try again.`;
  if ((is.label || "") !== (was?.label || "")) {
    return `${device.name} outlet ${number} is ${is.label || "unnamed"} now, not ${was?.label || "unnamed"}. Nothing was switched; close this and try again.`;
  }
  if (is.state !== was?.state) return `${outletTarget(device, now, number)} is ${STATE(is.state)} now. Nothing was switched; close this and try again.`;
  return null;
}

// One outlet. shown: the reading the window shows (its text); before: App's reading (compared with reread()); ssh: (name,
// action) => the lines that say who has that server, assigned or over SSH, or what its start does (server/SshNotice.jsx).
export function outletQuestion({ device, shown, before = shown, number, action, reread, ssh = null }) {
  const target = outletTarget(device, shown, number), outlet = outletOf(shown, number);
  return {
    title: `Power ${action} ${target}?`,
    action: VERB[action] || `Power ${action}`, tone: action === "on" ? "primary" : "danger",
    targets: [`${target}, ${stateOf(outlet)}`],
    impact: VERB[action] ? impactOf(outlet, action) : "", note: ssh && isServerLabel(outlet?.label) ? ssh(outlet.label, action) : null,
    revalidate: reread ? async () => outletChange(device, before, await reread(), number) : undefined,
  };
}

const outletName = (status, number) => {
  const label = outletOf(status, number)?.label;
  return named(label) ? `Outlet ${number}, ${label}` : `Outlet ${number}`;
};

// Every outlet of the PDU that is not on yet must still be exactly the set shown; blocked() is a guard read when the
// answer is given (maintenance, role), "" when none applies.
export function turnOnAllChange(device, numbers, now, blocked = "") {
  if (blocked) return `${blocked}. Nothing was switched.`;
  if (!now?.reachable) return `${device.name} does not answer now. Nothing was switched; close this and try again.`;
  const off = (now.outlets || []).filter(o => o.state !== "on").map(o => o.number);
  if (off.join(",") === numbers.join(",")) return null;
  return off.length
    ? `The outlets to turn on changed: now ${off.join(", ")}, not ${numbers.join(", ")}. Nothing was switched; close this and try again.`
    : `Every outlet of ${device.name} is on now. Nothing was switched.`;
}

// Turn on all outlets: a whole-PDU action, so the PDU's name is typed before it can be confirmed. starts: names => what is
// to be known before these servers start.
export function turnOnAllQuestion({ device, status, numbers, reread, blocked, starts = null }) {
  const which = numbers.length === (status?.outlets || []).length ? "all outlets" : `${numbers.length === 1 ? "outlet" : "outlets"} ${numbers.join(", ")}`;
  return {
    title: `Turn on ${which} of ${device.name}?`,
    action: `Turn on ${plural(numbers.length, "outlet", "outlets")}`, tone: "primary",
    targets: numbers.map(n => `${outletName(status, n)}, ${STATE(outletOf(status, n)?.state)} now`), noun: "outlet",
    impact: "Every outlet listed is switched on at once and the equipment on it powers up. A failed outlet does not stop the others.",
    phrase: device.name, note: starts ? starts(numbers.map(n => outletOf(status, n)?.label).filter(isServerLabel)) : null,
    revalidate: async () => turnOnAllChange(device, numbers, await reread(), blocked?.() || ""),
  };
}

// results: [{ number, ok, error? }] (App's handleTurnOnAll). The notice next to the button: what was switched, or the
// failure sentence Turn on all outlets always gave, with one line per outlet.
export function turnOnAllSummary(device, status, results) {
  const numbers = results.map(r => r.number);
  const failed = results.filter(r => !r.ok);
  const lines = results.map(r => ({ number: r.number, ok: r.ok, text: `${outletName(status, r.number)}: ${r.ok ? "switched on" : `failed: ${r.error}`}` }));
  if (!failed.length) return { tone: "status", text: `Turned on ${plural(numbers.length, "outlet", "outlets")} of ${device.name}: ${numbers.join(", ")}.`, lines: [] };
  const reasons = [...new Set(failed.map(r => r.error))].join("; ");
  return {
    tone: "error", lines,
    text: `Turn on all outlets: ${failed.length} of ${plural(numbers.length, "outlet", "outlets")} failed (${failed.map(r => r.number).join(", ")}). ${reasons}`,
  };
}
