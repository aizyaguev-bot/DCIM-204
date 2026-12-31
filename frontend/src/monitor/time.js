// Times as Scan & Track and the Ping monitor write them: English, 24 hours, "08:44" today or "21 Dec 08:44", long ago
// "21 Dec 2025". In the lab's time zone when it is known, never in the browser's language. Pure (no React).
import { toMs } from "../server/serverHistory.js";

const formats = new Map();
function format(timeZone) {
  const key = timeZone || "";
  if (!formats.has(key)) {
    const options = { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" };
    let made;
    try { made = new Intl.DateTimeFormat("en-GB", { ...options, ...(timeZone ? { timeZone } : {}) }); }
    catch { made = new Intl.DateTimeFormat("en-GB", options); }      // a time zone this browser does not know
    formats.set(key, made);
  }
  return formats.get(key);
}
function partsOf(value, timeZone) {
  const ms = toMs(value);
  if (ms == null) return null;
  const parts = Object.fromEntries(format(timeZone).formatToParts(ms).map(p => [p.type, p.value]));
  return { day: `${parts.day} ${parts.month.slice(0, 3)}`, year: parts.year, time: `${parts.hour}:${parts.minute}`, seconds: parts.second };
}

// "08:44" today, "21 Dec 08:44" on another day, "21 Dec 2025" more than ten months back; "" when there is no time. Not by
// the calendar year: in January last week's times would get longer and no longer fit their columns.
const LONG_AGO = 300 * 24 * 3600000;
export function stamp(value, { timeZone, now = Date.now() } = {}) {
  const at = partsOf(value, timeZone), today = partsOf(now, timeZone);
  if (!at) return "";
  if (Math.abs(toMs(now) - toMs(value)) > LONG_AGO) return `${at.day} ${at.year}`;
  return at.day === today.day ? at.time : `${at.day} ${at.time}`;
}

// The whole time for a tooltip: "21 Dec 2026, 08:44:12".
export function fullStamp(value, { timeZone } = {}) {
  const at = partsOf(value, timeZone);
  return at ? `${at.day} ${at.year}, ${at.time}:${at.seconds}` : "";
}

// How long: "45 s", "12 min", "3 h 5 min", "2 d 4 h".
export function span(seconds) {
  const s = seconds == null ? NaN : Number(seconds);
  if (!Number.isFinite(s) || s < 0) return "";
  if (s < 60) return `${Math.round(s)} s`;
  const minutes = Math.floor(s / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
  return `${Math.floor(hours / 24)} d${hours % 24 ? ` ${hours % 24} h` : ""}`;
}
