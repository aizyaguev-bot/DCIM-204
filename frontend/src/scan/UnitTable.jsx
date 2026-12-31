// Every unit of the inventory with its place: filtered by the bar's search and three filters, ordered by its heads. A
// click shows the unit at the top of the page, beside the map; its button opens the unit's window.
import { fullStamp, stamp } from "../monitor/time.js";
import { Icon, IconBtn, Name, Toggle } from "../ui/kit.jsx";
import { placeName, placeOf } from "./places.js";
import { UNIT_COLUMNS, UNIT_FILTERS, typeLabel } from "./unitList.js";

// items: every unit; rows: the ones to list (unitList.js findUnits); show, sort: the page's filter and order.
export default function UnitTable({ items, rows, show, onShow, sort, onSort, q, shown, onPick, onOpen, ready, onClear }) {
  const order = key => onSort(sort.key === key ? { key, dir: -sort.dir } : { key, dir: 1 });
  return <div className="sc-list">
    <div className="sc-filters" role="group" aria-label="Show only">{UNIT_FILTERS.map(f => { const n = ready ? items.filter(f.test).length : null, on = show === f.key; return <Toggle key={f.key} on={on && f.key !== "all"} aria-current={on && f.key === "all" ? "true" : undefined} disabled={!n && !on} onClick={() => onShow(on ? "all" : f.key)}><span><b>{n ?? "–"}</b> {f.word(n)}</span></Toggle>; })}</div>
    <div className="k-table-wrap"><table className="k-table sc-units" aria-label="Equipment">
      <thead><tr>{UNIT_COLUMNS.map(c => <th key={c.key} scope="col" data-c={c.key} aria-sort={sort.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
        <button type="button" onClick={() => order(c.key)}>{c.label}{sort.key === c.key && <Icon name={sort.dir === 1 ? "up" : "down"} size={12}/>}</button></th>)}<th scope="col"><span className="k-sr">Open</span></th></tr></thead>
      <tbody>{rows.map(u => <tr key={u.id} aria-selected={shown === u.id} onClick={() => onPick(u.id)}>
        <td data-c="name"><button type="button" className="sc-name" onClick={e => { e.stopPropagation(); onPick(u.id); }}><Name as="b">{u.name}</Name></button></td>
        <td data-c="type">{typeLabel(u.type)}</td>
        <td data-c="place" dir="auto" title={placeName(placeOf(u))}>{placeName(placeOf(u))}</td>
        <td data-c="serial" className="k-mono" dir="auto" title={u.serial_number || (u.barcode ? `${u.barcode}\nIts barcode; no serial number is recorded` : undefined)}>{u.serial_number || u.barcode || <span className="k-dim">No barcode</span>}</td>
        <td data-c="part" className="k-mono" dir="auto" title={u.part_number || undefined}>{u.part_number || ""}</td>
        <td data-c="seen" className="k-num" title={fullStamp(u.last_seen_at) || undefined}>{stamp(u.last_seen_at) || <span className="k-dim">Never</span>}</td>
        <td data-c="do"><IconBtn icon="edit" size="xs" kind="quiet" label={`Open ${u.name}`} onClick={e => { e.stopPropagation(); onOpen(u.id); }}/></td></tr>)}</tbody>
    </table>
      {!rows.length && <p className="sc-none">{!ready ? "Reading the equipment list" : items.length ? <>No unit fits{q.trim() ? <> “<bdi>{q.trim()}</bdi>”</> : " this filter"}. <button type="button" className="k-lk" onClick={() => { onShow("all"); onClear(); }}>Show all units</button></> : "No equipment yet. Scan a barcode to register the first unit."}</p>}
    </div>
  </div>;
}
