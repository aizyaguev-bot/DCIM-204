// Servers that were given to an engineer ("Assign", backend app/assignments.py): the requests, and what the pages say of
// one. A mark for the people of the lab, beside the owner (whose server it is) and the SSH use (who is connected now): such
// a server is not free. Pure but for the requests, so node --test imports it.
import { requester } from "./serverUse.js";

const req = requester("/api/assignments");
export const assignmentsApi = {
  get: () => req("GET", ""),                                                          // { server key: { name, engineer_id, since, until, note, by, rev } }
  set: (key, entry) => req("PUT", `/${encodeURIComponent(key)}`, entry),              // Operator: { engineer_id | name, since, until, note, rev } -> the same list
  end: (key, rev) => req("DELETE", `/${encodeURIComponent(key)}?rev=${encodeURIComponent(rev)}`),
};

// "2026-12-29", the day of this computer: what a date field takes.
export function dayOf(ms = Date.now()) {
  const at = new Date(ms), two = n => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}
// "29 Dec", with the year when it is another one; "" when it is no day.
export function dayText(day, now = Date.now()) {
  const at = new Date(`${day}T12:00:00`);
  if (!day || Number.isNaN(at.getTime())) return "";
  return at.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(at.getFullYear() !== new Date(now).getFullYear() && { year: "numeric" }) });
}

// What a page shows of one server, or null when nobody has it: the entry with
//   late   its return date has passed
//   when   "since 29 Dec, until 5 Jan"
//   brief  "Assigned to Eden Levi until 5 Jan"; text: "Assigned to Eden Levi since 29 Dec, until 5 Jan"
export function assignedOf(all, key, now = Date.now()) {
  const entry = all && Object.hasOwn(all, key) ? all[key] : null;
  if (!entry?.name) return null;
  const late = !!entry.until && entry.until < dayOf(now), since = dayText(entry.since, now), until = dayText(entry.until, now);
  const when = [since && `since ${since}`, until && (late ? `was due back ${until}` : `until ${until}`)].filter(Boolean).join(", ");
  return { ...entry, late, when, brief: `Assigned to ${entry.name}${until && (late ? `, due back ${until}` : ` until ${until}`)}`, text: `Assigned to ${entry.name}${when && ` ${when}`}` };
}

// The body of a change: what stands there now (none: a new one), with what is changed.
export const entryOf = (assigned, change = {}) => ({ engineer_id: assigned?.engineer_id || null, name: assigned?.engineer_id ? "" : assigned?.name || "", since: assigned?.since || null,
  until: assigned?.until || null, note: assigned?.note || "", rev: assigned?.rev || "", ...change });
// … and what puts it back: an engineer who left the list meanwhile gets no server as one, so the name goes.
export const backOf = (assigned, engineers) => entryOf((engineers || []).some(e => e.id === assigned.engineer_id && e.active) ? assigned : { ...assigned, engineer_id: null });
