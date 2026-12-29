// Power in the server window's bar (v1 §1.1, §1.6): the whole server or one feed. Every item goes through
// act.power.request(action, opener, { scope, feedId }), which always opens PowerConfirmDialog (useServerPower), Power on
// included and whatever the account's confirm_power says; the plan is checked again on the latest readings before
// anything switches. An item that would do nothing (a PDU in maintenance, a protected outlet, an unreachable PDU, a
// server that is already on) stays in the menu with its reason. The bar is rendered for Operators only (the API answers
// 403 to a Viewer anyway).
//
// More gets two items from here: Monitor settings (opens the ping monitor's part) and SSH settings (Admin).
// Export shape: window/CONTRACT.md.
import { useRef } from "react";
import { ADMIN_SSH_URL } from "../api/ssh";
import { planServerPower } from "../components/racks/serverPower.js";
import { MenuBtn } from "../ui/kit.jsx";
import { revealMonitor } from "./sections/ActivitySection.jsx";
import { plainLabel, refusalWords } from "./serverText.js";
import "./server-ops.css";

const VERB = { on: "Power on", off: "Power off", cycle: "Power cycle" };
const PENDING = { on: "Switching on", off: "Switching off", cycle: "Cycling" };

// Why an item would do nothing: a server whose name is on outlets of two floors is never switched as a whole; else a
// block of the outlet, or "already on".
function itemNote(group, action, scope, feedId) {
  if (scope === "server" && group?.wholeServerBlocked) return group.wholeServerBlocked;
  const plan = planServerPower(group, action, scope, feedId);
  return refusalWords(plan.disabledReason);
}

// The menu of one power group: [{ id, label, action, scope, feedId, note, separator? }].
//   one feed:   Power on, Power off, Power cycle
//   two feeds+: Power on all feeds, Power off all feeds, then per feed Power on / off / cycle <label>; two outlets that
//               carry the same name are told apart by the outlet itself ("PDU-Rack-04 outlet 2")
export function powerItems(group) {
  const feeds = group?.feeds || [];
  if (!feeds.length) return [];
  const item = (action, scope, feed, label, extra = {}) => ({ id: `${action}:${scope}:${feed.id}`, label, action, scope, feedId: feed.id,
    note: itemNote(group, action, scope, feed.id), ...extra });
  if (feeds.length === 1) return ["on", "off", "cycle"].map(a => item(a, a === "cycle" ? "feed" : "server", feeds[0], `${VERB[a]}…`));
  const out = ["on", "off"].map(a => item(a, "server", feeds[0], `${VERB[a]} all feeds…`));
  const called = feed => (feeds.some(f => f !== feed && f.label === feed.label) ? `${feed.pduName} outlet ${feed.outlet}` : feed.label);
  for (const feed of feeds) for (const a of ["on", "off", "cycle"]) out.push(item(a, "feed", feed, `${VERB[a]} ${called(feed)}…`, a === "on" ? { separator: true } : {}));
  return out;
}

function Bar({ record, act }) {
  const group = act.power?.group ?? record.powerGroup ?? null;
  const pending = act.power?.pending || null;
  const buttonRef = useRef(null);
  const items = powerItems(group);
  // The confirmation returns the focus to the element that had it when it opened: the Power button (the menu gives it back).
  function choose(item) {
    const asked = act.power?.request?.(item.action, buttonRef.current, { scope: item.scope, feedId: item.feedId });
    if (asked === false) act.toast?.(`${record.name}: no PDU outlet to switch.`, { tone: "error" });
  }
  return <MenuBtn ref={buttonRef} icon="power" caret={false} data-power="" data-action="power" disabled={!items.length || !!pending}
    title={items.length ? undefined : record.pdu?.length ? "Its outlets are being read now" : "No PDU outlet carries this server's name"} menuLabel={`Power of ${record.name}`}
    items={() => items.flatMap(item => [item.separator && "-", { id: item.id, label: plainLabel(item.label), icon: item.action === "cycle" ? "cycle" : "power", note: item.note || undefined,
      disabled: !!item.note, onSelect: () => choose(item) }])}>{pending ? PENDING[pending] || "Switching" : "Power"}</MenuBtn>;
}

// Admin, SSH with this server highlighted (focus=<key>): the page's own navigation (one history entry; Back returns to
// the window).
export function openSshSettings(key) {
  const url = `${ADMIN_SSH_URL}&focus=${encodeURIComponent(key)}`;
  window.history.pushState({ tab: "admin", view: { kind: "dashboard" }, adminSection: "ssh" }, "", url);
  window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
}

function more({ record, can }) {
  if (!record || record.missing) return [];
  const items = [{ id: "monitor-settings", label: "Monitor settings", onSelect: () => revealMonitor() }];
  if (can?.admin) items.push({ id: "ssh-settings", label: "SSH settings", onSelect: () => openSshSettings(record.key) });
  return items;
}

export default { Bar, more };
