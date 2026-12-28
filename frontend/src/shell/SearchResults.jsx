// What the top bar's search finds on a page that has no list of its own: servers, units and devices, each opening on the
// Lab page (or over the page). The lab's data loads when something is typed, not before.
import { useEffect, useMemo } from "react";
import { useLabData } from "../window/labWindowContext.js";
import { buildMap, findInMap, wattsText } from "../map/mapModel.js";
import { filterRows } from "../lab/labIndex.js";
import { Icon, Mark, Name } from "../ui/kit.jsx";

const MOST = 8;
const KIND_ICON = { pdu: "bolt", kvm: "console", rack: "racks", unit: "box", cooling: "snow" };

// The results as one flat list: [{ id, kind, title, place, detail, status?, target }].
export function searchRows(lab, q) {
  const map = buildMap(lab.data, { operate: lab.can.operate });
  if (!map.ready || !q.trim()) return { ready: map.ready, rows: [] };
  const found = findInMap(map, { q }) || { servers: [], floors: [] };
  const servers = found.servers.map(s => ({ id: `srv:${s.key}`, kind: "server", title: s.name, status: s.status, detail: [s.owner || "No owner", wattsText(s)].join(", "),
    place: s.floor ? `${s.rack}, floor ${s.floor}` : s.rack || "Not on a rack", target: { kind: "server", id: s.key } }));
  const others = lab.index ? filterRows(lab.index.rows, { q }).filter(row => row.kind !== "server" && row.kind !== "twin")
    .map(row => ({ id: row.uid, kind: row.type, title: row.name, detail: row.kind === "unit" ? row.typeText || "" : row.address || "", place: row.place || row.rack || "", target: row.open })) : [];
  return { ready: true, rows: [...servers, ...others] };
}

export default function SearchResults({ q, at, listId, onRows, onChoose }) {
  const lab = useLabData("all");
  const { ready, rows } = useMemo(() => searchRows(lab, q), [lab.data, lab.index, lab.can, q]);
  const shown = rows.slice(0, MOST);
  useEffect(() => { onRows(shown); }, [rows]);   // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="sh-results" id={listId} role="listbox" aria-label="Search results">
    {!ready ? <p role="status">{lab.errors.locations ? `The lab could not be read: ${lab.errors.locations}` : "Reading the lab…"}</p>
      : !shown.length ? <p role="status">Nothing found for “{q.trim()}”</p>
      : shown.map((row, i) => <button key={row.id} id={`${listId}-${i}`} type="button" role="option" tabIndex={-1} aria-selected={i === at} className="sh-result"
        onPointerDown={e => e.preventDefault()} onClick={() => onChoose(row)}>
        {row.status ? <Mark kind={row.status.mark} size={13}/> : <Icon name={KIND_ICON[row.kind] || "box"} size={14}/>}
        <Name as="b">{row.title}</Name><Name className="k-dim">{row.detail}</Name><Name>{row.place}</Name></button>)}
    {rows.length > MOST && <p>{rows.length - MOST} more. Keep typing to narrow it down.</p>}
  </div>;
}
