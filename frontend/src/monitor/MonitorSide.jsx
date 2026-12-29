// The panel at the right of the Ping monitor's list: the open server (its actions, then what the page puts in it), the
// form for a new monitor, or, when nothing is open, the latest failures of all servers.
import { useId, useRef, useState } from "react";
import { monitorRequest } from "../components/monitoring/MonitorDetails.jsx";
import { ownerText } from "../console/consoleModel.js";
import { saveMonitorAddress } from "../server/monitorAddress.js";
import { defaultMonitorHost } from "../server/serverHistory.js";
import { useIncidents } from "../server/useIncidents.js";
import { Btn, Field, IconBtn, Mark, Name } from "../ui/kit.jsx";
import { FAILURES_READ, failsMost, failureText, placeCell } from "./monitorModel.js";
import { span } from "./time.js";

const many = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
const LATEST = 8, OWN = 4;
const LENGTH = "From the first failed check to the last one, or to the reply";

export function ServerPanel({ row, can, act, headRef, onClose, phone, children }) {
  const port = row.server?.ports?.[0] || null, place = placeCell(row), linked = row.reasons.filter(r => r.includes("("));
  return <section className="pm-panel" aria-label={`Details of ${row.name}`}>
    {!phone && <header><div><h2 ref={headRef} tabIndex={-1} data-panel-heading="" dir="auto">{row.name}</h2>
      <p dir="auto">{[row.server && row.server.name !== row.name && `Server ${row.server.name}`, place || "Not on a rack", row.server ? ownerText(row.server) : "Not a server of the lab"].filter(Boolean).join(", ")}</p></div>
      <IconBtn icon="close" kind="quiet" label="Close the details" onClick={onClose}/></header>}
    {row.server && <div className="pm-acts">
      {can.operate && port && <Btn size="sm" icon="console" title={`${port.kvmName} port ${port.n}`} onClick={() => act.app.openConsole(port.kvmId, port.n)}>Console</Btn>}
      <Btn size="sm" onClick={() => act.openServer(row.key)}>Open server</Btn>
      {row.rack && <Btn size="sm" kind="quiet" icon="map" onClick={() => act.showOnRacks(row.rack, { kind: "server", id: row.key })}>Show on the map</Btn>}
    </div>}
    {port?.inUse && <p className="k-warn">Its console port is marked in use: someone may be working on it.</p>}
    {linked.map(reason => <p key={reason} className="k-warn">{reason}</p>)}
    {children}
  </section>;
}

// A server without a monitor: one address starts it.
export function StartMonitoring({ row, can, act, onSaved }) {
  const [host, setHost] = useState(() => defaultMonitorHost(row)), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const from = useRef(null);                        // it had none when the form opened: an address that somebody saves meanwhile is told, not replaced
  async function save(event) {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      await act.during(async () => { await saveMonitorAddress({ key: row.key, name: row.name, rack: row.rack, host, from: from.current }); await onSaved(); });
      act.toast(`${row.name} is monitored now, at ${host.trim()}.`);
    } catch (e) { if (e.now) from.current = e.now; setError(e.message); setBusy(false); }
  }
  if (!can.operate) return <p>No ping monitor checks this server. An Operator can start one.</p>;
  return <form className="pm-form" onSubmit={save}>
    <p>No ping monitor checks this server.</p>
    <Field label="Address to ping, an IP or a DNS name"><input className="k-in k-mono" aria-label={`Address for ${row.name}`} value={host} maxLength={253} disabled={busy} placeholder="opt133 or 10.7.30.25" onChange={e => setHost(e.target.value)}/></Field>
    {error && <p role="alert" className="k-bad">{error}</p>}
    <Btn type="submit" disabled={busy || !host.trim()}>{busy ? "Saving" : "Monitor this server"}</Btn>
  </form>;
}

export function AddPanel({ racks, onAdded, onClose }) {
  const [name, setName] = useState(""), [host, setHost] = useState(""), [rack, setRack] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const list = useId();
  async function save(event) {
    event.preventDefault();
    setBusy(true); setError("");
    try { await onAdded(await monitorRequest("/targets", "POST", { name, host, rack })); }
    catch (e) { setError(e.message); setBusy(false); }
  }
  return <section className="pm-panel" aria-label="Add a monitor" onKeyDown={e => { if (e.key === "Escape" && !e.defaultPrevented && !busy) { e.preventDefault(); onClose(); } }}>
    <header><h2>Add a monitor</h2><IconBtn icon="close" kind="quiet" label="Close the form" disabled={busy} onClick={onClose}/></header>
    <form className="pm-form" onSubmit={save}>
      <p>For a server that is not in the list. Servers named on a PDU outlet, a KVM port or in the computer inventory come into it by themselves at the next check.</p>
      <Field label="Server name"><input className="k-in" autoFocus required maxLength={160} value={name} disabled={busy} dir="auto" onChange={e => setName(e.target.value)}/></Field>
      <Field label="Address, an IP or a DNS name"><input className="k-in k-mono" required maxLength={253} value={host} disabled={busy} placeholder="opt133 or 10.7.30.25" onChange={e => setHost(e.target.value)}/></Field>
      <Field label="Rack (optional)"><input className="k-in" maxLength={120} list={list} value={rack} disabled={busy} onChange={e => setRack(e.target.value)}/></Field>
      <datalist id={list}>{racks.map(r => <option key={r} value={r}/>)}</datalist>
      {error && <p role="alert" className="k-bad">{error}</p>}
      <div><Btn type="submit" disabled={busy || !name.trim() || !host.trim()}>{busy ? "Adding" : "Add monitor"}</Btn><Btn kind="quiet" disabled={busy} onClick={onClose}>Cancel</Btn></div>
    </form>
  </section>;
}

// ── failures ──
// One failure on two lines: who (or when), how long, then the rest. onPick: null when its monitor no longer exists.
function Failure({ incident, time, named, onPick }) {
  const f = failureText(incident, time);
  const inside = <><Mark kind={f.open ? "down" : "none"}/>{named ? <Name as="b">{incident.name}</Name> : <b>{f.open ? `Since ${f.first}` : `${f.first} to ${f.ended}`}</b>}<em title={LENGTH}>{f.length}</em>
    <small>{named ? f.when : `${f.end[0].toUpperCase()}${f.end.slice(1)}, ${f.checks}`}</small></>;
  return <li data-open={f.open ? "" : undefined}>{onPick ? <button type="button" title={f.checks} onClick={onPick}>{inside}</button> : <div className="pm-f" title={f.checks}>{inside}</div>}</li>;
}
const Export = () => <Btn kind="quiet" size="sm" href="/api/monitoring/incidents.csv" download title="Every recorded failure as a CSV file">Export CSV</Btn>;

export function LatestFailures({ incidents, time, known, failed, onPick, onAll }) {
  return <section className="pm-panel" aria-label="Latest failures">
    <header><h2>Latest failures</h2><Export/></header>
    {!known ? <p role="status" className="k-dim">{failed ? "Nothing to show yet." : "Reading the failures"}</p> : !incidents.length ? <p className="k-dim">No failed ping check is recorded yet.</p>
      : <ol className="pm-fails">{incidents.slice(0, LATEST).map(i => <Failure key={i.id} incident={i} time={time} named onPick={onPick(i)}/>)}</ol>}
    {incidents.length > LATEST && <Btn kind="quiet" size="sm" onClick={onAll}>{incidents.length >= FAILURES_READ ? `The latest ${incidents.length} failures` : `All ${incidents.length} failures`}</Btn>}
  </section>;
}

// Beside the list of all failures: who fails most often in it.
export function OftenFailing({ incidents, onPick }) {
  const list = failsMost(incidents);
  return <section className="pm-panel" aria-label="Fails most often">
    <header><div><h2>Fails most often</h2><p>In the {incidents.length === 1 ? "one failure" : `${incidents.length} failures`} of this list</p></div><Export/></header>
    <ol className="pm-fails">{list.map(e => { const pick = onPick(e), inside = <><Mark kind={e.open ? "down" : "none"}/><Name as="b">{e.name}</Name><em>{many(e.n, "failure")}</em><small>{span(e.seconds)} in all{e.open ? ", no reply now" : ""}</small></>;
      return <li key={e.target_id} data-open={e.open ? "" : undefined}>{pick ? <button type="button" onClick={pick}>{inside}</button> : <div className="pm-f">{inside}</div>}</li>; })}</ol>
  </section>;
}

// The failures of one server: its last ones, the others on a click.
export function ServerFailures({ targetId, time }) {
  const { rows, error, loaded } = useIncidents(targetId), [all, setAll] = useState(false);
  return <>
    {error && <p role="alert" className="k-warn">Its failures could not be read: {error}</p>}
    {!loaded ? <p role="status" className="k-dim">Reading</p> : !rows.length ? !error && <p className="k-dim">No failure is recorded.</p>
      : <ol className="pm-fails">{(all ? rows : rows.slice(0, OWN)).map(i => <Failure key={i.id} incident={i} time={time}/>)}</ol>}
    {rows.length > OWN && <Btn kind="quiet" size="sm" aria-expanded={all} onClick={() => setAll(a => !a)}>{all ? "Show the last ones" : `Show all ${rows.length}`}</Btn>}
  </>;
}
