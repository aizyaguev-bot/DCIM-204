// What waits to be saved, with one Save, and under it what this session has done, newest first, each step with its Undo.
import { useState } from "react";
import { useMediaQuery } from "../components/racks/hooks.js";
import { fullStamp, stamp } from "../monitor/time.js";
import { Btn, IconBtn, Name } from "../ui/kit.jsx";
import { placeName, samePlace } from "./places.js";

const SHORT = 6;
const units = n => `${n} ${n === 1 ? "unit" : "units"}`;

export function Waiting({ state, session }) {
  const { waiting, notes, busy } = state;
  const phone = useMediaQuery("(max-width: 1000px)");      // there Save stays at the lower edge of the screen
  if (!waiting.length && !notes.length) return null;
  const one = waiting.length > 0 && waiting.every(w => samePlace(w.to, waiting[0].to)) ? placeName(waiting[0].to) : null;
  const save = waiting.length > 0 && <Btn kind="go" disabled={busy} onClick={() => session.save()}>{busy ? "Saving" : `Save ${units(waiting.length)}`}</Btn>;
  return <section className="sc-wait" aria-label="Waits to be saved">
    <header><h2 className="k-h2">{waiting.length ? "Not saved yet" : "Changed elsewhere"}</h2>
      {save ? !phone && save : <Btn size="sm" onClick={() => session.clearNotes()}>OK</Btn>}</header>
    {notes.length > 0 && <div className="k-note" data-tone="warn" role="alert">{notes.map((n, i) => <p key={i}>{n}</p>)}</div>}
    <ul>{waiting.map(w => <li key={w.id}>
      <button type="button" className="sc-name" onClick={() => session.pick(w.id)} title={`Show ${w.name}`}><Name as="b">{w.name}</Name></button>
      <p dir="auto">{samePlace(w.was, w.to) ? <>Stays in {placeName(w.to)}</> : <><span>{placeName(w.was)}</span> to <b>{placeName(w.to)}</b></>}</p>
      <IconBtn icon="close" size="xs" kind="quiet" label={`Do not save ${w.name}`} disabled={busy} onClick={() => session.drop(w.id)}/></li>)}</ul>
    {phone && save && <div className="sc-savebar"><p>Not saved yet{one && <span dir="auto">{one}</span>}</p>{save}</div>}
  </section>;
}

// A line of the session in words, after the unit's name. operate: a Viewer saves nothing, so nothing is "not saved".
function lineText(e, operate) {
  switch (e.kind) {
    case "new": return e.undone ? "New, removed again" : `New in ${placeName(e.place)}`;
    case "moved": return e.undone ? `Back in ${placeName(e.from)}` : `Moved to ${placeName(e.place)}`;
    case "confirmed": return `Confirmed in ${placeName(e.place)}`;
    case "linked": return "Barcode linked";
    case "found": return `Found in ${placeName(e.place)}${operate ? ", not saved" : ""}`;
    case "fresh": return "New barcode, not registered";
    case "several": return "Fits several units, none chosen";
    case "missed": return "Not processed, scan it again";
    default: return "";
  }
}

export function SessionLog({ state, session, operate }) {
  const [all, setAll] = useState(false);
  const { log, busy } = state, shown = all ? log : log.slice(0, SHORT);
  if (!log.length) return null;
  const show = e => (e.kind === "fresh" ? session.reopen(e.code) : e.kind === "missed" || e.kind === "several" ? session.scan(e.code) : session.pick(e.id));
  const gone = e => ["new"].includes(e.kind) && e.undone;
  return <section className="sc-log" aria-label="Scanned in this session">
    <header><h2 className="k-h2">Scanned in this session</h2><Btn kind="quiet" size="sm" onClick={() => session.clearLog()} title="Empties this list; what is saved stays saved">Clear list</Btn></header>
    <ol>{shown.map(e => <li key={e.n} data-tone={e.kind === "missed" ? "bad" : ["fresh", "several"].includes(e.kind) ? "warn" : undefined} data-undone={e.undone ? "" : undefined}>
      <time dateTime={new Date(e.at).toISOString()} title={fullStamp(e.at)}>{stamp(e.at)}</time>
      {gone(e) ? <Name as="b">{e.name}</Name> : <button type="button" className="sc-name" disabled={busy} onClick={() => show(e)} title={e.kind === "missed" ? `Read ${e.name} again` : `Show ${e.name}`}><Name as="b">{e.name}</Name></button>}
      <p dir="auto">{lineText(e, operate)}</p>
      {e.undo && <Btn size="xs" disabled={busy} aria-label={`Undo ${e.name}`} onClick={() => session.undo([e.n])}>Undo</Btn>}</li>)}</ol>
    {log.length > SHORT && <Btn kind="quiet" size="sm" onClick={() => setAll(a => !a)}>{all ? "Show the last ones" : `Show all ${log.length}`}</Btn>}
  </section>;
}
