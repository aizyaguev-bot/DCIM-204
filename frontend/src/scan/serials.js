// The words of the serial numbers panel: the automatic webpe lookup on the lab laptop, and what an import would change
// or has changed. Pure (no React), so node --test imports it.
import { LAUNCHER, webpeStatusText } from "../api/webpeStatus.js";
import { stamp } from "../monitor/time.js";
import { placeName } from "./places.js";

// The status of the automatic lookup: { state: active | problem | signin | stopped, text }, or null when it is unknown.
export function webpeLine(status, { now } = {}) {
  const state = webpeStatusText(status)?.state, time = value => stamp(value, now ? { now } : {});
  if (!state) return null;
  if (state === "signin") return { state, text: "The automatic webpe lookup needs a sign-in on the lab laptop." };
  if (state === "stopped") return { state, text: `The automatic webpe lookup does not run${status.seen_at ? `, last seen ${time(status.seen_at)}` : ""}. Start ${LAUNCHER} on the lab laptop.` };
  const checked = time(status.last_check || status.seen_at), pending = Number(status.pending) || 0;
  const parts = [checked && `last check ${checked}`, `${Number(status.looked_up_today) || 0} looked up today`, pending > 0 && `${pending} waiting`].filter(Boolean).join(", ");
  return { state, text: `The automatic webpe lookup runs: ${parts}.${state === "problem" ? ` Problem: ${String(status.last_error).trim()}` : ""}` };
}

export const OVERWRITE_LABEL = "Also replace names and models set by hand";
export const STATUS_WORDS = { updated: ["Will change", "Updated"], unchanged: ["No change", "No change"], not_found: ["Not found", "Not found"], ambiguous: ["Ambiguous", "Ambiguous"] };
export const unitPlace = unit => (unit?.rack ? placeName({ rack: unit.rack, u: unit.u ?? 0, position: unit.position }) : "");

// "3 will change, 1 unchanged, 2 not found": the report's counts. applied: the import is done.
export function reportText(counts, applied) {
  return [`${counts.updated} ${applied ? "updated" : "will change"}`, `${counts.unchanged} unchanged`, counts.not_found && `${counts.not_found} not found`, counts.ambiguous && `${counts.ambiguous} ambiguous`].filter(Boolean).join(", ");
}

// Why a value stayed as it is: the server's own notes in a person's words.
export function keptNotes(entry) {
  const type = entry.type_kept ? `${entry.type_kept[0].toUpperCase()}${entry.type_kept.slice(1)}.` : "";
  return [entry.name_kept && `Name kept: the unit already has its own name. Turn on "${OVERWRITE_LABEL}" to replace it.`, type].filter(Boolean);
}
