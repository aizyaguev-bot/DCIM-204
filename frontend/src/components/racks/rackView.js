// A server's state and a rack's summary for the lab display (labDisplay.js), and a long value cut in the middle (the
// map). Pure (no DOM, no React).
import { deviceState } from "../../api/client.js";

export const maintenanceFor = (maintenance, pduId) => maintenance?.pdus?.[String(pduId)] || null;

// One server row's visual state. pduStatus is pduStatuses[server.pduId] (undefined until the first reading).
export function serverVisualState(server, pduStatus, maint) {
  const maintenance = !!maint;
  const pduName = server?.pduName || "the PDU";
  if (pduStatus === undefined || pduStatus === null) {
    return { state: "loading", maintenance, word: "Reading…", title: "Waiting for the first PDU reading" };
  }
  const reach = deviceState(pduStatus);
  if (reach === "offline" || reach === "unavailable") {
    return { state: "unreachable", maintenance, word: "No reading", title: `No reading from ${pduName}` };
  }
  if (server.state === "on") return { state: "on", maintenance, word: "ON", title: `Outlet ${server.outlet} of ${pduName} is on` };
  if (server.state === "off") return { state: "off", maintenance, word: "OFF", title: `Outlet ${server.outlet} of ${pduName} is off` };
  return { state: "unknown", maintenance, word: "Unknown", title: `${pduName} did not report this outlet` };
}

const STATUS_TEXT = { online: "Online", offline: "Offline", unavailable: "No reading", loading: "Loading…", "no-pdu": "No PDU", storage: "Storage" };

export function rackSummary(rackStat, { pduStatuses = {}, maintenance = null, cooling } = {}) {
  const pdus = rackStat.pduData || [];
  let status;
  if (rackStat.rackType === "storage") status = "storage";
  else if (!pdus.length) status = "no-pdu";
  else if (pdus.some(p => pduStatuses[p.id] === undefined)) status = "loading";
  else if (pdus.some(p => deviceState(pduStatuses[p.id]) === "offline")) status = "offline";
  else if (pdus.some(p => deviceState(pduStatuses[p.id]) === "unavailable")) status = "unavailable";
  else status = "online";
  let on = 0, off = 0, noReading = 0;
  for (const server of rackStat.servers || []) {
    const visual = serverVisualState(server, pduStatuses[server.pduId], null);
    if (visual.state === "on") on++;
    else if (visual.state === "off") off++;
    else if (visual.state === "unknown" || visual.state === "unreachable") noReading++;
  }
  const names = new Map(pdus.map(p => [String(p.id), p.name]));
  const maintenancePdus = [...names.keys()].filter(id => maintenanceFor(maintenance, id)).map(id => names.get(id));
  return {
    status, statusText: STATUS_TEXT[status], maintenancePdus,
    total: (rackStat.servers || []).length, on, off, noReading,
    partial: status === "online" && rackStat.wattsComplete === false,
    coolingUnplaced: cooling?.unplaced?.length || 0,
  };
}

// A value cut in the middle when it is too long for its place: the head (ends in "…") and the tail that always stays
// (the last keep characters), so "MCX75310AAS-NEAT-1" and "...-2", or "Spare adapter 1" and "... 2", stay apart. Short
// values are not split (tail ""). Counts characters, not UTF-16 units.
export function midSplit(value, keep = 5) {
  const chars = Array.from(String(value ?? ""));
  const k = Math.max(1, Math.floor(Number(keep) || 1));
  if (chars.length <= k + 3) return { head: chars.join(""), tail: "" };
  return { head: chars.slice(0, -k).join(""), tail: chars.slice(-k).join("") };
}
