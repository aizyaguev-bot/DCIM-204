// What was deleted and what a restore brings back, the earlier places of the cooling units, and the question before the
// outlet counts are saved: the texts of Equipment's Deleted list and of its dialogs. Pure (no React, no DOM).
import { KIND_TEXT, openEntries } from "../api/serversList.js";
import { placeChanges } from "../components/racks/chillers.js";
import { restoredText } from "../lab/deletePlan.js";
import { hasWords, many, searchWords } from "../map/mapModel.js";
import { windowKey } from "../server/serverKey.js";
import { dayText, msOf } from "./equipmentModel.js";

const asArray = value => (Array.isArray(value) ? value : []);
const KEPT_DAYS = 90;

// "22 Dec 2026, 15:04"
export const timeText = value => {
  const ms = msOf(value);
  return Number.isFinite(ms) ? new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
};

// ── the Deleted list ──
export const nameOf = entry => String(entry?.name || entry?.id || "");
// The saved list says "device" for a PDU and for a KVM; which of the two it was, its name tells.
export function typeWord(entry) {
  const word = (KIND_TEXT[entry?.kind] || String(entry?.kind || "")).replace(" / ", " or ");
  if (!["device", "dev"].includes(entry?.kind)) return word;
  const pdu = /pdu/i.test(nameOf(entry)), kvm = /kvm/i.test(nameOf(entry));
  return pdu === kvm ? word : pdu ? "PDU" : "KVM";
}
export const keptUntil = batch => { const ms = msOf(batch?.at); return Number.isFinite(ms) ? dayText(ms + KEPT_DAYS * 86400000) : ""; };

// "" while it can be restored.
export function entryNote(entry) {
  if (entry?.restored_at) return `Restored on ${timeText(entry.restored_at)}`;
  return entry?.restorable === false ? `Cannot be restored${entry.why_not ? `: ${entry.why_not}` : ""}` : "";
}

// The window of an entry that is back in the lab, or null (a 3D record has none).
const KIND = { server: "server", device: "dev", dev: "dev", rack: "rack", unit: "unit", cooling: "cooling" };
export const entryTarget = entry => (KIND[entry?.kind] && entry.id != null ? { kind: KIND[entry.kind], id: String(entry.id) } : null);

const batchText = batch => [batch.by, batch.reason, ...asArray(batch.entries).flatMap(e => [e.name, e.id, typeWord(e)])].filter(Boolean).join(" ").toLowerCase();
export function filterDeleted(batches, q) {
  const words = searchWords(q);
  return words.length ? asArray(batches).filter(batch => hasWords(batchText(batch), words)) : asArray(batches);
}
const legacyText = s => [s.name, s.key, s.removed_by, s.reason, ...asArray(s.ports).map(p => p.device_name)].filter(Boolean).join(" ").toLowerCase();
export function filterLegacy(servers, q) {
  const words = searchWords(q);
  return words.length ? servers.filter(s => hasWords(legacyText(s), words)) : servers;
}
// "PDU-Rack-01 outlet 3, KVM-Unit-1 port 5"
export const portsText = ports => asArray(ports).map(p => `${p.device_name || p.device_id} ${p.kind === "kvm" ? "port" : "outlet"} ${p.port}`).join(", ");

// A removed server without a delete in the list: where its name still is and where it was. Its ports are those of the day
// it was removed; since then one may have got another name, or its default name back. devices: as they are saved.
export function removedNote(server, devices) {
  const labelAt = p => asArray(devices).find(d => String(d.id) === String(p.device_id))?.labels?.[p.port];
  const ports = asArray(server.ports), still = ports.filter(p => windowKey(labelAt(p)) === server.key), was = ports.filter(p => !still.includes(p));
  return [server.active === false && "Shown again: its name is on a new port", still.length > 0 && `Its name is still on ${portsText(still)}`, was.length > 0 && `Its name was on ${portsText(was)}`, server.reason].filter(Boolean).join(". ");
}

// The backend's own sentences, in the page's words.
const tidy = value => String(value || "").replace(/ — not restored$/, "").replace(/ · (outlet|port) /g, " $1 ").replace(/ · /g, ", ").replace(/^(.+) → (.+) \((.+) is gone\)$/, "$1 is in $2 now, because $3 is gone")
  .replace(/ → /g, " to ").replace(/Storage-Main/g, "Main storage").replace(/Restore… in its window/, "Restore in its window");
const sentence = value => (value && !/[.!?]$/.test(value) ? `${value}.` : value);

// After a restore: { text: what is back, lost: [what did not come back, one sentence each] }. plan: the server's answer.
export function restoredResult(plan) {
  const said = name => asArray(plan?.consequences?.[name]).map(x => sentence(tidy(x?.text))).filter(Boolean);
  const servers = asArray(plan?.consequences?.servers_restored).length;
  return { text: sentence(restoredText(plan)), lost: [...said("ports_not_restored").map(t => `Not written back: ${t}`), ...said("units_to_storage"), ...said("notes"),
    ...(servers ? [servers === 1 ? "Its rack place, switch port, owner and assignment did not come back." : "The servers' rack places, switch ports, owners and assignments did not come back."] : [])] };
}

// useConfirm's options for "Delete for good" (Admin).
export function purgeQuestion(batch) {
  const entries = asArray(batch.entries), left = openEntries(batch).length;
  // "Unit CX7", but "PDU-Rack-01" and not "PDU PDU-Rack-01".
  const called = e => (nameOf(e).toLowerCase().startsWith(typeWord(e).toLowerCase()) ? nameOf(e) : `${typeWord(e)} ${nameOf(e)}`);
  return { title: entries.length === 1 ? `Delete ${nameOf(entries[0])} for good?` : `Delete these ${entries.length} items for good?`, action: "Delete for good",
    targets: entries.map(e => `${called(e)}${e.restored_at ? " (restored)" : ""}`),
    impact: !left ? "Only this line of the Deleted list is removed; what was restored stays in the lab."
      : entries.length === 1 ? "It cannot be restored after this. Its saved data is removed from the Deleted list."
      : left === entries.length ? "They cannot be restored after this. Their saved data is removed from the Deleted list."
      : `${left === 1 ? "One of them is" : `${left} of them are`} still deleted and cannot be restored after this. What was restored stays in the lab.` };
}

// ── earlier places of the cooling units ──
// versions: newest first ({ revision, at, by, units, places, removed }); units: the cooling units as they are now.
const lowerPlace = value => String(value).replace(/ · /g, ", ").replace(/\b(Floor|Shelf) (\d)/g, (_, word, n) => `${word.toLowerCase()} ${n}`);
function changeText(c) {
  if (c.from === null) return `${c.name} was added${c.to === "No rack" ? " without a rack" : `, ${lowerPlace(c.to)}`}`;
  if (c.to === null) return `${c.name} was left out${c.from === "No rack" ? "" : ` (${lowerPlace(c.from)})`}`;
  const moved = c.from === c.to ? "" : c.to === "No rack" ? "was taken off its rack" : `moved from ${c.from === "No rack" ? "no rack" : lowerPlace(c.from)} to ${lowerPlace(c.to)}`;
  return `${c.renamedFrom ? `${c.renamedFrom} was renamed ${c.name}${moved ? " and " : ""}` : `${c.name} `}${moved}`.trim();
}
export function coolingVersions(versions, units) {
  const now = asArray(units).filter(u => u && typeof u === "object").map(u => ({ id: u.id, name: u.name, rack: u.rack ?? null, u: u.u ?? null })), ids = new Set(now.map(u => u.id));
  return asArray(versions).slice(0, 20).map((v, i, all) => {
    const next = i === 0 ? now : all[i - 1].places, known = Array.isArray(v.places);
    return { revision: v.revision, when: timeText(v.at), by: v.by || "", units: v.units, first: i === 0,
      changes: known && Array.isArray(next) ? placeChanges(v.places, next).map(changeText) : null,
      head: i > 0 && all[i - 1].revision !== v.revision + 1 ? "Later saves" : i === 0 ? "The last save" : "The next save",
      missing: asArray(v.removed).filter(u => u && !ids.has(u.id)), kept: known ? now.filter(u => !v.places.some(p => p?.id === u.id)).length : 0 };
  });
}

// ── the outlet counts of the PDUs (Admin) ──
// list: outletCountCandidates (api/serversList.js). Name sync writes only to outlets inside the saved count, so saving
// it is what lets the site write its names to these PDUs: the question says so.
export const outletCountsQuestion = list => ({
  title: `Save the outlet count of ${list.length === 1 ? list[0].name : many(list.length, "PDU")}?`, action: "Save", tone: "primary",
  targets: list.map(p => `${p.name}: ${many(p.count, "outlet")}`),
  impact: "Add server then offers their free outlets even while they do not answer. Lab Manager may also start to write its outlet names to these PDUs: names are only sent to outlets inside the saved count.",
});
export const outletCountsText = lines => ({ tone: lines.some(l => l.error) ? "bad" : "ok", text: lines.map(l => (l.error ? `${l.name} was not saved: ${l.error}` : `${l.name} has ${many(l.count, "outlet")}`)).join(". ") });
