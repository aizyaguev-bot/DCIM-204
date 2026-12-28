// What the top bar's search finds on a page that has no list of its own: what the Lab page's search finds, in its order
// (map/mapModel.js). A unit opens over the page, everything else on the Lab page. The lab's data loads when something is
// typed, not before.
import { useEffect, useMemo } from "react";
import { useLabData } from "../window/labWindowContext.js";
import { buildMap, findInMap, foundBy, foundRows, wattsText } from "../map/mapModel.js";
import { placeText } from "../map/tableModel.js";
import { placeWord } from "../components/racks/floors.js";
import { Icon, Mark, Name } from "../ui/kit.jsx";

const MOST = 8;
const KIND_ICON = { pdu: "bolt", outlet: "bolt", kvm: "console", port: "console", rack: "racks", unit: "box", cooling: "snow" };

// The results as one flat list: [{ id, kind, title, place, detail, status?, target }].
export function searchRows(lab, q) {
  const map = buildMap(lab.data, { operate: lab.can.operate });
  if (!map.ready || !q.trim()) return { ready: map.ready, rows: [] };
  return { ready: true, rows: foundRows(findInMap(map, { q })).map(({ id, kind, server: s, floor, entry, other, target }) => {
    if (s) return { id, kind, title: s.name, status: s.status, detail: foundBy(s, q) || [s.owner || (s.noOwner && "No owner"), wattsText(s)].filter(Boolean).join(", "), place: placeText(s) || "Not on a rack", target };
    if (entry) return { id, kind: entry.kind, title: entry.name, detail: [entry.sn && `S/N ${entry.sn}`, entry.pn && `P/N ${entry.pn}`].filter(Boolean).join(", "), place: `${floor.rack}, ${placeWord(floor.rack)} ${floor.n}`, target: { kind: entry.kind, id: entry.id } };
    return { id, kind, title: other.name, detail: [other.note, other.detail].filter(Boolean).join(", "), place: other.place, target };
  }) };
}

export default function SearchResults({ q, at, listId, onRows, onChoose }) {
  const lab = useLabData("all");
  const { ready, rows } = useMemo(() => searchRows(lab, q), [lab.data, lab.can, q]);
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
