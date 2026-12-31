// The Ping monitor's list: every server on one line, what needs a look first. A line that needs a look is tinted and says
// why; a click opens its details beside the list, the arrows walk the lines, a click on a heading sorts by it. On a
// phone a server has two lines and its details open right under it.
import { useRef } from "react";
import { fullStamp } from "./time.js";
import { ownerText } from "../console/consoleModel.js";
import { Icon, Mark, Name } from "../ui/kit.jsx";
import { MONITOR_COLUMNS, checkedText, consoleCell, failureStrip, pingText, placeCell, powerCell, stripText } from "./monitorModel.js";

const TONE = { bad: "k-bad", warn: "k-warn", dim: "k-dim" };
// The mark is the ping answer's; a server that answers and still needs a look has the triangle.
const markOf = row => (row.tone === "warn" && ["up", "none"].includes(row.status.mark) ? "error" : row.status.mark);

// time: { timeZone, now }; strips: the last 24 hours can be drawn; onConsole: (port) => … for a role that may open it.
export default function MonitorTable({ rows, sort, onSort, selected, onPick, onConsole, strips, wide, time, phone, open }) {
  const root = useRef(null);
  if (phone) return <ul className="pm-rows">{rows.map(r => {
    const ping = pingText(r, time), on = selected === r.id, place = placeCell(r);
    return <li key={r.id} data-row={r.id} data-tone={r.tone || undefined} data-open={on ? "" : undefined}>
      <button type="button" className="pm-row" data-focus="" aria-expanded={on} onClick={() => onPick(r)}>
        <span><Mark kind={markOf(r)}/><Name as="b">{r.name}</Name><em className={r.tone ? TONE[r.tone] : "k-dim"}>{ping.word}</em></span>
        <span><span className="k-cut" dir="auto">{[place || "Not on a rack", r.owner].filter(Boolean).join(", ")}</span><em>{ping.rest.replace(/^[, ]+/, "") || powerCell(r, time).text}</em></span></button>
      {on && <div className="pm-under">{open}</div>}</li>;
  })}</ul>;

  const columns = MONITOR_COLUMNS.filter(c => (!c.strip || strips) && (!c.wide || wide));
  const flip = key => { const first = ["power", "checked", "strip"].includes(key) ? -1 : 1; onSort(sort.key !== key ? { key, dir: first } : sort.dir === first ? { key, dir: -first } : { key: "", dir: 1 }); };
  const onKeyDown = e => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const lines = [...root.current.querySelectorAll("[data-row]")], i = lines.findIndex(el => el.contains(document.activeElement));
    const next = lines[Math.max(0, Math.min(lines.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
    if (next) { e.preventDefault(); next.querySelector("[data-focus]").focus(); }
  };
  return <table className="pm-t" ref={root} aria-label="Servers and their ping monitors" onKeyDown={onKeyDown}>
    <colgroup>{columns.map(c => <col key={c.key} data-c={c.key}/>)}</colgroup>
    <thead><tr>{columns.map(c => <th key={c.key} scope="col" data-c={c.key} aria-sort={sort.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
      <button type="button" onClick={() => flip(c.key)}>{c.label}{sort.key === c.key && <Icon name={sort.dir === 1 ? "up" : "down"} size={13}/>}</button></th>)}</tr></thead>
    <tbody>{rows.map(r => <Line key={r.id} row={r} selected={selected === r.id} columns={columns} wide={wide} time={time} onPick={() => onPick(r)} onConsole={onConsole}/>)}</tbody>
  </table>;
}

function Line({ row: r, selected, columns, wide, time, onPick, onConsole }) {
  const cell = { ping, checked, address, place, owner, power, console: consoleOf, strip };
  return <tr data-row={r.id} data-tone={r.tone || undefined} aria-selected={selected} onClick={e => { if (!e.target.closest("[data-own]")) onPick(); }}>
    <th scope="row"><button type="button" data-focus="" aria-pressed={selected} onClick={e => { e.stopPropagation(); onPick(); }}><Mark kind={markOf(r)} size={13}/><Name as="b">{r.name}</Name></button></th>
    {columns.slice(1).map(c => cell[c.key]())}
  </tr>;

  function ping() {
    const { word, rest, tip } = pingText(r, time);
    return <td key="ping" data-c="ping" title={tip}><span className={r.tone ? TONE[r.tone] : r.status.key === "up" ? undefined : "k-dim"}>{word}</span>{rest && <span className="pm-rest">{rest}</span>}</td>;
  }
  function checked() {
    const at = checkedText(r, time);
    return <td key="checked" data-c="checked" className="k-num" title={fullStamp(r.target?.checked_at, time) || undefined}>{at.time || <span className="k-dim">{r.target ? "Never" : "–"}</span>}{at.rtt && <span className="pm-rest">, {at.rtt}</span>}</td>;
  }
  function address() { return <td key="address" data-c="address" className="k-mono" title={r.host || undefined}>{r.host || <span className={r.status.key === "noaddr" ? "k-warn" : "k-dim"}>{r.target ? "Not set" : "–"}</span>}</td>; }
  function place() { const text = placeCell(r); return <td key="place" data-c="place" title={text || undefined}>{text || <span className="k-dim">Not on a rack</span>}</td>; }
  function owner() { return <td key="owner" data-c="owner" dir="auto" title={r.owner || (r.server && ownerText(r.server)) || undefined}>{r.owner || (r.server && <span className="k-dim">{ownerText(r.server)}</span>)}</td>; }
  function power() { const c = powerCell(r, time); return <td key="power" data-c="power" title={c.tip || undefined}><span className={TONE[c.tone]}>{c.short || "–"}</span></td>; }
  function consoleOf() {
    const c = consoleCell(r, time), tip = [c.inUse && `${c.port.kvmName} port ${c.port.n} is marked in use: someone may be working on it.`, c.tip].filter(Boolean).join("\n");
    const text = c.inUse ? <>{wide ? c.text : c.short}<span className="k-warn"> in use</span></> : c.text;       // both do not fit on a small screen
    return <td key="console" data-c="console" title={tip || undefined}>{c.port && onConsole
      ? <button type="button" className="pm-con" data-own="" aria-label={`Open the console of ${r.name}, ${c.text}${c.inUse ? ", in use" : ""}`} title={`Open the console\n${tip}`} onClick={() => onConsole(c.port)}>{text}</button>
      : <span className={TONE[c.tone]}>{text}</span>}</td>;
  }
  function strip() {
    if (!r.target || r.status.key === "paused") return <td key="strip" data-c="strip"/>;
    const parts = failureStrip(r.incidents, { now: time.now });
    return <td key="strip" data-c="strip" title={stripText(parts)}><span className="pm-strip" role="img" aria-label={stripText(parts)}>
      {parts.map(p => <i key={p.id} style={{ left: `${p.from * 100}%`, width: `${(p.to - p.from) * 100}%` }}/>)}</span></td>;
  }
}
