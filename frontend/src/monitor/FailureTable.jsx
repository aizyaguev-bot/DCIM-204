// Every recorded failure as a list, newest first: who, from when to when, how it ended, how long and how many checks. A
// click opens the server beside it.
import { Mark, Name } from "../ui/kit.jsx";
import { failureText } from "./monitorModel.js";
import { fullStamp } from "./time.js";

const COLUMNS = [["fname", "Server"], ["first", "First failed check"], ["last", "Last failed check"], ["ended", "Ended"], ["length", "How long"], ["n", "Failed checks"]];

// An address that only repeats the name says nothing.
const other = i => i.host && String(i.host).toLowerCase() !== String(i.name || "").trim().toLowerCase();

// rowOf(incident): the list's row of its server, or null when that monitor no longer exists.
export default function FailureTable({ incidents, time, rowOf, selected, onPick, phone }) {
  if (phone) return <ul className="pm-rows">{incidents.map(i => {
    const f = failureText(i, time), row = rowOf(i);
    return <li key={i.id} data-tone={f.open ? "bad" : undefined}><button type="button" className="pm-row" disabled={!row} onClick={() => onPick(row)}>
      <span><Mark kind={f.open ? "down" : "none"}/><Name as="b">{i.name}</Name><em>{f.length}</em></span>
      <span><span className="k-cut">{f.when}</span></span></button></li>;
  })}</ul>;
  return <table className="pm-t" aria-label="Recorded failures, newest first">
    <colgroup>{COLUMNS.map(([key]) => <col key={key} data-c={key}/>)}</colgroup>
    <thead><tr>{COLUMNS.map(([key, label]) => <th key={key} scope="col" data-c={key}>{label}</th>)}</tr></thead>
    <tbody>{incidents.map(i => {
      const f = failureText(i, time), row = rowOf(i);
      return <tr key={i.id} data-tone={f.open ? "bad" : undefined} data-gone={row ? undefined : ""} aria-selected={!!row && row.id === selected} title={row ? undefined : "Its monitor no longer exists"} onClick={row ? e => { e.currentTarget.querySelector("[data-focus]").focus({ preventScroll: true }); onPick(row); } : undefined}>
        <th scope="row"><button type="button" data-focus="" disabled={!row} onClick={e => { e.stopPropagation(); onPick(row); }}><Mark kind={f.open ? "down" : "none"} size={13}/><Name as="b">{i.name}</Name>{other(i) && <span className="k-mono k-dim k-cut">{i.host}</span>}</button></th>
        <td data-c="first" className="k-num" title={fullStamp(i.first_failed_at, time)}>{f.first}</td>
        <td data-c="last" className="k-num" title={fullStamp(i.last_failed_at, time)}>{f.last}</td>
        <td data-c="ended" className="k-num" title={fullStamp(i.ended_at, time) || undefined}>{f.open ? <span className="k-bad">No reply yet</span> : <>{f.ended}<span className="k-dim">, {f.end}</span></>}</td>
        <td data-c="length" className="k-num">{f.length}</td>
        <td data-c="n" className="k-num">{f.n}</td>
      </tr>;
    })}</tbody>
  </table>;
}
