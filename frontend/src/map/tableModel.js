// The table view of the Lab page: its columns, their order and its lines. Pure (no React, no DOM): the page, the CSV
// export and the tests read it. The rows are the map's own servers (mapModel.js), so the two views never disagree.
import { csvText } from "../api/serversList.js";
import { floorName, rackLabel } from "../components/racks/floors.js";
import { sumKnown } from "../power.js";
import { cellOf, usedBy } from "../api/serverUse.js";
import { cellOf as imageCell } from "../api/serverImages.js";
import { seenUse, shortKvm, wattsText } from "./mapModel.js";

const natural = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
const STATUS_ORDER = ["down", "error", "stale", "noaddr", "burning", "pending", "off", "paused", "unmonitored", "unread", "up"];

export const placeText = s => (!s.rack ? "" : s.floor ? floorName(s.rack, s.floor) : rackLabel(s.rack));
// … and that nobody chose it: a floor the site gave because it was the next free one.
export const placeLong = s => `${placeText(s)}${s.auto ? " (automatic)" : ""}`;
export const outletText = s => s.feeds.map(f => `${f.pduName} outlet ${f.n}`).join(", ");
export const portText = s => s.ports.map(p => `${p.kvmName} port ${p.n}`).join(", ");
const unitOf = s => s.units[0] || null;
// One value per unit of its floor; "-" only between the others, so a cell without anything stays empty.
const perUnit = (s, key) => (s.units.some(u => u[key]) ? s.units.map(u => u[key] || "-").join("; ") : "");

// key, label; sort: the value the column is ordered by ("" and null go last in both directions); csv: what the file says.
// use: only while the SSH use is checked (map.known.use); given: only when a server is assigned; imaged: only when the
// PXE image of one was read. file: only in the file.
export const COLUMNS = [
  { key: "name", label: "Server", sort: s => s.name, csv: s => s.name },
  { key: "status", label: "Status", sort: s => STATUS_ORDER.indexOf(s.status.key), csv: s => s.status.word },
  { key: "use", label: "SSH use", use: true, sort: s => { const use = seenUse(s); return use && use.state !== "unknown" ? `${use.order} ${cellOf(use)}` : null; }, csv: s => seenUse(s)?.word || "" },
  { key: "usedby", label: "Used by", use: true, file: true, csv: s => (seenUse(s) ? usedBy(s.use) : "") },
  { key: "owner", label: "Owner", sort: s => s.owner, csv: s => s.owner },
  { key: "assigned", label: "Assigned to", given: true, sort: s => s.assigned?.name || "", csv: s => (s.assigned ? [s.assigned.name, s.assigned.when, s.assigned.note].filter(Boolean).join(", ") : "") },
  { key: "place", label: "Place", sort: placeText, csv: placeLong },
  { key: "image", label: "PXE image", imaged: true, file: true, csv: s => (s.image ? imageCell(s.image) : "") },
  { key: "power", label: "Power", num: true, sort: s => s.power.watts, csv: s => (s.power.state === "on" && s.power.watts != null ? String(s.power.watts) : wattsText(s)) },
  { key: "outlet", label: "Outlet", sort: outletText, csv: outletText },
  { key: "console", label: "Console", sort: portText, csv: portText },
  { key: "switch", label: "Switch", sort: s => s.switchPort, csv: s => s.switchPort },
  { key: "address", label: "Address", operate: true, sort: s => s.address, csv: s => s.address },
  { key: "unit", label: "Unit", sort: s => unitOf(s)?.name || "", csv: s => perUnit(s, "name") },
  { key: "pn", label: "P/N", sort: s => unitOf(s)?.pn || "", csv: s => perUnit(s, "pn") },
  { key: "sn", label: "S/N", sort: s => unitOf(s)?.sn || "", csv: s => perUnit(s, "sn") },
];
const allowed = (operate, use, given, imaged = false) => COLUMNS.filter(c => (operate || !c.operate) && (use || !c.use) && (given || !c.given) && (imaged || !c.imaged));
// tight: a window in which the names would be cut: there the switch port gives its room to "Assigned to".
export const columnsFor = (operate, use = false, given = false, tight = false) => allowed(operate, use, given).filter(c => !c.file && !(given && tight && c.key === "switch"));

// sort: { key, dir: 1 | -1 }. Equal values keep the lab's own order (rack, then floor).
export function sortRows(rows, sort) {
  const column = COLUMNS.find(c => c.key === sort?.key);
  if (!column) return rows;
  const dir = sort.dir === -1 ? -1 : 1, none = v => v == null || v === "";
  return rows.map((row, i) => ({ row, i, v: column.sort(row) })).sort((a, b) => {
    if (none(a.v) || none(b.v)) return none(a.v) - none(b.v) || a.i - b.i;
    return dir * (typeof a.v === "number" && typeof b.v === "number" ? a.v - b.v : natural(a.v, b.v)) || a.i - b.i;
  }).map(x => x.row);
}

// The lab's order: a group per rack with its sums. In any other order: one group without a heading.
// watts: the sum of the servers' readings (null when none answered); missing: how many gave none, or only a part of it.
export function groupRows(rows, sort) {
  if (sort?.key) return [{ key: "", title: "", rows: sortRows(rows, sort) }];
  const groups = new Map();
  for (const row of rows) {
    const key = row.rack || "";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups].map(([key, list]) => ({
    key: key || "none", title: rackLabel(key) || "Not on a rack", rack: key || null, rows: list, watts: sumKnown(list.map(s => s.power.watts)),
    missing: list.filter(s => s.power.state === "unknown" || s.power.partial).length, problems: list.filter(s => s.problem).length,
  }));
}

export const consoleShort = s => (s.ports.length ? `${shortKvm(s.ports[0].kvmName)} port ${s.ports[0].n}` : "");
// The table as a file: the rows as they are shown, watts as numbers, every unit of a floor.
export const csvTable = (rows, operate, use = false) => csvText(allowed(operate, use, rows.some(s => s.assigned), rows.some(s => s.image?.read_at)).map(c => [c.key === "power" ? "Power (W)" : c.label, c.csv]), rows);
