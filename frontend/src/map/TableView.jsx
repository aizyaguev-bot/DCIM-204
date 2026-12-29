// The Lab page's table: the same servers as the map, one line each, with the sums of every rack. A click on a line
// selects it (its details are in the band below, as on the map); a click on a heading sorts by it.
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import SshButton from "../components/SshButton.jsx";
import { Icon, IconBtn, Mark, Name } from "../ui/kit.jsx";
import { placeWord, rackLabel } from "../components/racks/floors.js";
import { useMediaQuery } from "../components/racks/hooks.js";
import { cellOf } from "../api/serverUse.js";
import { feedWords, kw, many, seenUse, whyFound, wattsText } from "./mapModel.js";
import { columnsFor, consoleShort, groupRows, placeLong, placeText } from "./tableModel.js";
import "./table.css";
import "./use.css";

const ORDER = { key: "", dir: 1 };                 // the lab's own

// sort { key, dir }, onSort(next): kept by the page, so the CSV file has the order on the screen. units: server key -> the
// unit that was searched for (mapModel findInMap), shown instead of the first one on that floor.
export default function TableView({ map, lab, thing, rows, sort: asked, onSort, filtered, phone, units, onSelect }) {
  const { can, act } = lab;
  const [folded, setFolded] = useState(() => new Set());
  const root = useRef(null);
  const tight = useMediaQuery("(max-width: 1535px)");
  const given = map.servers.some(s => s.assigned), columns = columnsFor(can.operate, map.known.use, given, tight), sums = columns.findIndex(c => c.key === "power");
  const sort = columns.some(c => c.key === asked.key) ? asked : ORDER;      // a column that is gone orders nothing
  const groups = useMemo(() => groupRows(rows, sort), [rows, sort]);
  const max = useMemo(() => Math.max(1, ...map.servers.map(s => s.power.watts || 0)), [map]);
  const selected = thing.kind === "server" ? thing.server.key : null;
  useEffect(() => { if (selected) root.current?.querySelector(`[data-row="${CSS.escape(selected)}"]`)?.scrollIntoView({ block: "nearest" }); }, [selected]);
  const flip = key => { const first = key === "power" ? -1 : 1; onSort(sort.key !== key ? { key, dir: first } : sort.dir === first ? { key, dir: -first } : { key: "", dir: 1 }); };
  const fold = key => setFolded(old => { const next = new Set(old); if (!next.delete(key)) next.add(key); return next; });
  const pick = s => onSelect({ kind: "server", id: s.key });
  // The arrows walk the lines from the selected one; the page's own keys do the rest (Enter opens the console).
  const onKeyDown = e => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const lines = [...root.current.querySelectorAll("[data-row]")], i = lines.findIndex(el => el.contains(document.activeElement));
    const next = lines[Math.max(0, Math.min(lines.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
    if (next) { e.preventDefault(); next.querySelector("[data-focus]").focus(); }
  };
  if (!rows.length) return <section className="lab-table is-empty" aria-label="Table of the servers"><p className="k-empty">{filtered ? "No server matches." : "No servers yet."}</p></section>;
  if (phone) return <section className="lab-table" ref={root} aria-label="List of the servers">
    {groups.map(g => <Fragment key={g.key}>
      {g.title && <h2 className="tb-gh">{g.title}<span>{many(g.rows.length, "server")}, {kw(g.watts)}{g.missing > 0 && g.watts != null ? "+" : ""}</span></h2>}
      <ul>{g.rows.map(s => <li key={s.key} data-row={s.key}><button type="button" data-focus="" data-tone={s.problem ? s.status.tone : undefined} aria-pressed={selected === s.key} onClick={() => pick(s)}>
        <span><Mark kind={s.status.mark}/><Name as="b">{s.name}</Name><em>{wattsText(s)}</em></span>
        <span><span className="k-cut" dir="auto">{[s.owner || (s.noOwner ? "No owner" : ""), sort.key ? placeText(s) : s.floor ? `${placeWord(s.rack)} ${s.floor}` : ""].filter(Boolean).join(", ")}</span><em>{s.status.word}<Used of={seenUse(s)}/></em></span></button></li>)}</ul>
    </Fragment>)}
  </section>;
  return <section className="lab-table" ref={root} aria-label="Table of the servers" onKeyDown={onKeyDown}>
    <table className="tb" data-grouped={sort.key ? undefined : ""} data-use={map.known.use ? "" : undefined} data-given={given ? "" : undefined}>
      <colgroup>{columns.map(c => <col key={c.key} data-c={c.key}/>)}{can.operate && <col data-c="do"/>}</colgroup>
      <thead><tr>{columns.map(c => <th key={c.key} scope="col" data-c={c.key} aria-sort={sort.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
        <button type="button" onClick={() => flip(c.key)}>{c.label}{sort.key === c.key && <Icon name={sort.dir === 1 ? "up" : "down"} size={13}/>}</button></th>)}
        {can.operate && <th><span className="k-sr">Actions</span></th>}</tr></thead>
      {groups.map(g => <tbody key={g.key}>
        {g.title && <tr className="tb-g"><th scope="rowgroup" colSpan={sums}>
          <button type="button" aria-expanded={!folded.has(g.key)} onClick={() => fold(g.key)}><Icon name="down" size={14}/><b>{g.title}</b>{many(g.rows.length, "server")}{g.problems > 0 && <span className="k-bad">{g.problems} to look at</span>}</button></th>
          <td className="tb-n" title={g.missing ? `At least: ${many(g.missing, "server")} gave no reading, or only a part of it` : undefined}>{kw(g.watts)}{g.missing > 0 && g.watts != null ? "+" : ""}</td><td colSpan={columns.length - sums - (can.operate ? 0 : 1)}/></tr>}
        {!folded.has(g.key) && g.rows.map(s => <Line key={s.key} server={s} unit={units?.get(s.key) || s.units[0]} selected={selected === s.key} grouped={!sort.key} max={max} can={can} act={act} use={map.known.use} given={given} switches={columns.some(c => c.key === "switch")} onPick={() => pick(s)}/>)}
      </tbody>)}
    </table>
  </section>;
}

// On a phone, after the status: ", in use". Nothing is said when it is not known.
const Used = ({ of }) => of && of.state !== "unknown" && <>, <span className="use-word" data-use={of.state}>{of.word.toLowerCase()}</span></>;

function Line({ server: s, unit, selected, grouped, max, can, act, use: uses, given, switches, onPick }) {
  const use = seenUse(s);
  const port = s.ports[0], bad = s.problem && ["bad", "warn"].includes(s.status.tone), feeds = feedWords(s), where = placeText(s);
  return <tr data-row={s.key} data-tone={bad ? s.status.tone : undefined} aria-selected={selected} onClick={e => { if (!e.target.closest("[data-own]")) onPick(); }}>
    <th scope="row"><button type="button" data-focus="" onClick={e => { e.stopPropagation(); onPick(); }}><Mark kind={s.status.mark}/><Name as="b">{s.name}</Name></button></th>
    <td title={s.problem ? whyFound(s).text : s.status.detail} className={bad ? (s.status.tone === "bad" ? "k-bad" : "k-warn") : "k-dim"}>{s.status.word}</td>
    {uses && <td dir="auto" title={use?.text}>{use ? <><span className="use-word" data-use={use.state}>{["running", "idle"].includes(use.state) ? <><span className="lab-whole">{use.word}</span><span className="lab-brief">{use.short}</span></> : use.word}</span>{cellOf(use).slice(use.word.length)}</> : <span className="k-dim">–</span>}</td>}
    <td dir="auto" title={s.owner || undefined}>{s.owner || (s.noOwner && <span className="k-dim">No owner</span>)}</td>
    {given && <td dir="auto">{s.assigned ? <span className="use-given" title={[s.assigned.text, s.assigned.note].filter(Boolean).join("\n")}><span className="k-cut">{s.assigned.name}</span>{s.assigned.late && <> <b className="map-late">late</b></>}</span> : <span className="k-dim">–</span>}</td>}
    <td title={placeLong(s) || undefined}>{grouped && s.floor ? <>{placeWord(s.rack) === "shelf" ? "Shelf" : "Floor"} {s.floor}{s.auto && <span className="k-dim">, auto</span>}</> : grouped ? <span className="k-dim">–</span> : where || <span className="k-dim">Not on a rack</span>}</td>
    <td className="tb-n"><span className="tb-bar">{s.power.watts > 0 && <i style={{ width: `${(s.power.watts / max) * 100}%` }}/>}</span><span title={s.power.off ? wattsText(s) : undefined} className={s.power.off ? "k-warn" : s.power.state === "on" && s.power.watts != null ? undefined : "k-dim"}>{s.power.off ? `${s.power.off} of ${s.feeds.length} off` : wattsText(s)}</span></td>
    <td className={feeds.away ? "k-warn" : undefined} title={s.feeds.map(f => `${f.pduName} outlet ${f.n}${f.away ? `, a PDU that does not serve ${rackLabel(s.rack) || "its place"}` : ""}`).join("; ") || undefined}>{feeds.text || <span className="k-dim">–</span>}</td>
    <td className={port?.inUse ? "k-warn" : undefined} title={s.ports.map(p => `${p.kvmName} port ${p.n}${p.inUse ? ", in use now" : ""}`).join("; ") || undefined}>{port?.inUse ? `Port ${port.n} in use` : consoleShort(s) || <span className="k-dim">–</span>}</td>
    {switches && <td title={s.switchPort || undefined}>{s.switchPort || <span className="k-dim">–</span>}</td>}
    {can.operate && <td className="k-mono" title={s.address || undefined}>{s.address || <span className="k-dim">–</span>}</td>}
    <td dir="auto" title={s.units.map(u => u.name).join(", ") || undefined}>{unit ? <>{unit.name}{s.units.length > 1 && <span className="k-dim"> +{s.units.length - 1}</span>}</> : <span className="k-dim">–</span>}</td>
    <td className="k-mono" title={unit?.pn || undefined}>{unit?.pn || <span className="k-dim">–</span>}</td>
    <td className="k-mono" title={unit?.sn || undefined}>{unit?.sn || <span className="k-dim">–</span>}</td>
    {can.operate && <td className="tb-do" data-own=""><div>
      {port && <IconBtn size="xs" kind="quiet" icon="console" label={`Console of ${s.name}`} onClick={() => act.app.openConsole(port.kvmId, port.n)}/>}
      <SshButton name={s.name} look="k" className="xs quiet"/></div></td>}
  </tr>;
}
