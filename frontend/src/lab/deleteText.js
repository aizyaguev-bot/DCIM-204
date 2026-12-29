// The words of the one delete dialog (DeleteDialog.jsx). Its rules are deletePlan.js, what a delete does comes from the
// server's dry run; here its lines become short sentences beside the subject they are about. Pure (no React, no DOM),
// so node --test imports it (__tests__/delete-text.test.js).
import { eventTime, plain } from "../server/serverText.js";
import { GROUPS, groupPlan } from "./deletePlan.js";

const upperFirst = text => text.charAt(0).toUpperCase() + text.slice(1);

// The subject of each group of changes, in the words of the site.
const WHAT = {
  devices_deleted: "Also deleted", servers_deleted: "Servers deleted", servers_kept: "Servers kept", servers_lose_port: "Servers that lose a port",
  ports_freed: "Ports that get free", units_moved: "Units moved", units_deleted: "Units deleted", cooling_unassigned: "Cooling units",
  monitors_paused: "Ping monitor", alerts_closed: "Alerts closed", twin_deleted: "3D records", twin_unplaced: "3D records kept", setups_unmapped: "3D frame",
  layout: "Saved places", owners: "Owner", shared_kept: "PDUs that stay", notes: "Also",
};
// What is only cleaned up behind the scenes: shown when asked for.
const LATER = new Set(["alerts_closed", "twin_deleted", "twin_unplaced", "setups_unmapped", "layout"]);

// "PDU-Rack-04 · outlet 18 is on, drawing 46 W" -> "PDU-Rack-04 outlet 18 is on, drawing 46 W"; a time stamp ("since
// 2026-12-28T13:07:41+02:00") as every other time of the site ("since 13:07", "since 21 Dec 14:05").
const STAMP = /\d{4}-\d\d-\d\dT\d\d:\d\d[\d:.]*(?:Z|[+-]\d\d:\d\d)?/g;
export const deleteWords = value => plain(String(value ?? "").replace(STAMP, at => eventTime(Date.parse(at)) || at).replace(/ · (outlet|port) /g, " $1 ")).replaceAll("KVM port", "console port");

// The files behind a saved place (backend devices._LAYOUT_NAMES) in words: one server's entry, or the whole list of a rack.
const SAVED = { "rack slots": ["floor", "saved floors"], "rack assignments": ["rack", "saved racks"], "switch assignments": ["switch port", "switch ports"], "rack order": ["order in the rack", "order of its servers"] };
// What the subject at the left says already is not said again: "Opt34 loses PDU-Rack-04 · outlet 21" -> "Opt34: PDU-Rack-04 …".
const SHORTER = {
  monitors_paused: [/ping monitor paused \(history kept\)$/i, "paused, its history is kept"],
  owners: [/(^|: )owners? (.+) removed$/i, "$1$2, removed"],
  servers_kept: [/^(.+?) is kept \((.+)\); (.+)$/, "$1: $2, $3"],
  servers_lose_port: [/^(.+?) loses (.+)$/, "$1: $2"],
  alerts_closed: [/: alert closed$/i, ""],
  twin_deleted: [/: 3D record of .+$/, ""],
  layout: [/(rack slots|rack assignments|switch assignments|rack order)( entry)? removed$/, (_, file, one) => `${SAVED[file][one ? 0 : 1]} removed`],
};

// One line of a group. name: the one item that is deleted, so its name is not repeated in front of every line. nameOf(id):
// the name of a server whose floor is saved with this delete, so that it does not move ("opt12" -> "Opt12").
function line(key, value, name, nameOf) {
  const stays = key === "layout" && /^(.+) pinned on (.+) floor (\d+) \(so it does not move\)$/.exec(value);
  if (stays) return `${nameOf(stays[1])} stays on ${stays[2]}, floor ${stays[3]}`;
  const port = key === "ports_freed" && /^(.+) · (outlet|port) (\S+): (.*) → .*$/.exec(value);
  if (port) return `${port[1]} ${port[2]} ${port[3]}${port[4].trim() === name ? "" : `, named ${port[4].trim()} now`}`;
  const own = name && value.startsWith(`${name}: `);
  const words = (own ? value.slice(name.length + 2) : value).replace(...(SHORTER[key] || ["", ""]));
  return deleteWords(own ? upperFirst(words) : words);
}

// A plan as rows [{ key, what, lines }]: main is what a person decides on, later what is cleaned up with it. When there
// is nothing but the latter (a 3D record), it is the main thing.
export function changeRows(plan, nameOf = id => id) {
  const shown = groupPlan(plan), name = shown.items.length === 1 ? String(shown.items[0].name || shown.items[0].id) : "";
  const all = shown.also.map(g => ({ key: g.key, what: WHAT[g.key] || g.title, lines: g.rows.map(value => line(g.key, String(value), name, nameOf)) }));
  const main = all.filter(g => !LATER.has(g.key));
  return main.length ? { main, later: all.filter(g => LATER.has(g.key)) } : { main: all, later: [] };
}
export const subjects = Object.fromEntries(GROUPS.map(([key]) => [key, WHAT[key]]));

// Where it disappears: "Lab, Equipment and Power".
export const screenWords = screens => { const list = (screens || []).map(s => deleteWords(s)); return list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}` : list.join(""); };

// The question: "Delete Opt94?" (its name is known once the preview is read), "Delete 3 items?", "Delete 2 of 3 items?"
// while some are not ticked.
export function deleteTitle(all, chosen, name) {
  if (all <= 1) return name ? `Delete ${name}?` : "Delete this item?";
  return chosen === all || !chosen ? `Delete ${all} items?` : `Delete ${chosen} of ${all} items?`;
}

// Under the question: until when it can come back, and what a restored server does not get back (lab_trash.py gives it its
// name on the ports and its monitor again, not its place, switch port and owner; a rack brings its places along).
export function restoreWords(targets, plan) {
  const list = targets || [], many = list.length > 1, back = `You can restore ${many ? "them" : "it"} for 90 days in Equipment, Deleted.`;
  if (list.length && list.every(t => t.kind === "server")) return `${back} ${many ? "Their places, switch ports and owners" : "Its place, switch port and owner"} do not come back.`;
  const servers = list.some(t => t.kind === "server") || (plan?.consequences?.servers_deleted || []).length > 0;
  return servers ? `${back} A server comes back without its switch port and owner.` : back;
}

// After a delete that was refused because the lab changed since its preview (deletePlan.js applyOrRepreview has read a new
// one, plan): what happened and what comes next. What blocks it now is listed by itself.
export const refusedWords = plan => (groupPlan(plan).blockers.length ? "The lab changed meanwhile. Nothing was deleted."
  : "The lab changed meanwhile, so nothing was deleted. What stands here is up to date now: check it and press Delete again.");

// An option that would change nothing is not offered: there is no 3D record, or no server, to delete with it.
const DELETES = { twin_records: "twin_deleted", orphan_servers: "servers_deleted" };
export const offered = (option, plan) => !DELETES[option.name] || !option.value || (plan?.consequences?.[DELETES[option.name]] || []).length > 0;

// The words of an option, for one item too: "Delete its 3D records", "Delete the server that is only on it".
export const optionWords = (option, bulk) => deleteWords(bulk ? option.label : option.label.replace(/^Delete their /, "Delete its ").replace("the 1 server", "the server").replace("only on these devices", "only on it"));

// What an item is: "PDU", "KVM", "Server" … device: its record, when the lab data has it.
const KINDS = { server: "Server", device: "PDU or KVM", rack: "Rack", unit: "Unit", cooling: "Cooling unit", twin: "3D record" };
export const kindWord = (item, device = null) => (item?.kind === "device" && device?.kind ? (device.kind === "rack" ? "Rack" : device.kind.toUpperCase()) : KINDS[item?.kind] || String(item?.kind ?? ""));
