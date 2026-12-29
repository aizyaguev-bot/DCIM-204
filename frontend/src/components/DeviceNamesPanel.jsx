import { useEffect, useRef, useState } from "react";
import { getDeviceNames, pushDeviceNames } from "../api/deviceNames";
import {
  applyResults, COMPARE_TEXT, failedResultPorts, MODE_TEXT, nameSyncErrorText, nameText,
  normalizeCompare, normalizeResults, portNoun, pushBody, resultHeadline, syncSummary, writablePorts, writeBlock,
} from "../deviceNames";
import { comparedWords, neverWritten, showsNames, syncText, writeLine, writtenLine } from "../devices/deviceModel.js";
import { many } from "../map/mapModel.js";
import { Btn, cx } from "../ui/kit.jsx";
import { WindowSection } from "../window/WindowShell.jsx";
import { useConfirm } from "./ConfirmDialog.jsx";
import NameSyncBadge, { NameSyncNotice } from "./NameSyncBadge";

const CHANGED_HERE = "The names here changed after this comparison. Compare again before writing.";

// The end of a PDU's or a KVM's window: the names that the device keeps itself, beside the names here. Quiet until they
// differ. An Operator compares (that reads the device), chooses and writes; a question lists every change first. A write
// sends the chosen ports with the names this comparison showed: when a name changed meanwhile, nothing is written and it
// compares again. A Viewer sees what became of the names that were sent. Names from a device are only ever shown as text.
// sync: useNameSync(...) of the same device (read again after a write).
export default function DeviceNamesPanel({ device, kind, sync, can = { operate: false, admin: false } }) {
  const confirm = useConfirm();
  const noun = portNoun(kind), word = noun.toLowerCase();
  const [compare, setCompare] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [selected, setSelected] = useState(() => new Set());
  const [everything, setEverything] = useState(false);    // the names that are the same, too
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState(null);           // { ok, results } or { error, body }
  const seq = useRef(0);
  const controller = useRef(null);
  const alive = useRef(true);
  const busyRef = useRef(false);
  const compareRef = useRef(null);
  const saved = useRef(device);
  saved.current = device;

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; seq.current++; controller.current?.abort(); };
  }, []);

  // Names saved here since the comparison: it no longer shows what would be written. One that was read after them (a
  // refused write compares again before the page hears of the change) stays.
  const seenRevision = useRef(device.labels_revision);
  const compared = useRef(null);
  compared.current = compare;
  useEffect(() => {
    if (seenRevision.current === device.labels_revision) return;
    seenRevision.current = device.labels_revision;
    if (!compared.current || showsNames(compared.current, device.labels)) return;
    setNote(CHANGED_HERE);
    setCompare(null);
  }, [device.labels_revision]);   // eslint-disable-line react-hooks/exhaustive-deps

  const summary = syncSummary(sync.ports), sent = syncText(summary);
  const mode = compare?.mode ?? sync.mode;
  const options = { enabled: device.enabled };
  const blocked = writeBlock(compare, options);
  const writable = writablePorts(compare, options);
  const writableSet = new Set(writable.map(p => p.port));
  const chosen = [...selected].filter(p => writableSet.has(p));
  const working = busy || loading;
  // Its buttons are switched off while it works and lose the focus; then Compare has it.
  const worked = useRef(false);
  useEffect(() => {
    if (worked.current && !working && document.activeElement === document.body) compareRef.current?.focus({ preventScroll: true });
    worked.current = working;
  }, [working]);
  // Names go only to the outlets or ports of the saved number (backend/app/name_sync.py): without one, to none.
  const counted = Number(device.port_count) > 0;
  const canRetrySummary = can.operate && mode !== "off" && device.enabled !== false && summary.failedPorts.length > 0;

  if (!can.operate) return sent ? <WindowSection title="Names on the device" id="device-names"><p>{sent}</p></WindowSection> : null;

  // select: only these are chosen at the start, and the question opens at once; notice: said after the comparison.
  async function runCompare({ select, ask = false, notice = "" } = {}) {
    if (busyRef.current) return;
    controller.current?.abort();
    const ctrl = new AbortController();
    controller.current = ctrl;
    const id = ++seq.current;
    setLoading(true);
    setError(""); setNote(""); setOutcome(null);
    try {
      const next = normalizeCompare(await getDeviceNames(device.id, { signal: ctrl.signal }));
      if (id !== seq.current) return;
      const writableNow = writablePorts(next, options).map(p => p.port);
      const pick = select ? writableNow.filter(p => select.includes(p)) : writableNow;
      setCompare(next);
      setSelected(new Set(pick));
      requestAnimationFrame(() => compareRef.current?.closest("section")?.scrollIntoView({ block: "nearest" }));   // the end of a long window
      if (select && !pick.length) setNote("Nothing to retry: those names are the same on the device now, or cannot be written.");
      else if (notice && !writeBlock(next, options)) setNote(notice);
      if (ask && pick.length) write(next, pick);
    } catch (e) {
      if (id !== seq.current || ctrl.signal.aborted) return;
      setError(nameSyncErrorText(e));
      if (notice) setNote(notice);
    } finally {
      if (id === seq.current) setLoading(false);
    }
  }

  // Asks with every change in the list, then writes. from: the comparison that the question shows.
  async function write(from, ports) {
    const body = pushBody(from, ports), rows = from.ports.filter(p => body?.ports.includes(p.port)), read = saved.current.labels_revision;
    if (!body) return;
    const accepted = await confirm({ title: `Write ${many(rows.length, "name")} to ${device.name}?`, action: `Write ${many(rows.length, "name")}`, tone: "primary", targets: rows.map(p => writeLine({ ...p, device: p.device == null ? null : p.device && nameText(p.device), write: p.write && nameText(p.write) }, noun)),
      impact: "Only the names on the device change. Power and every other setting of it stay as they are.", revalidate: () => (saved.current.labels_revision === read || showsNames(from, saved.current.labels) ? null : CHANGED_HERE) });
    if (accepted) push(body);
  }

  // The write itself is never stopped from here: a request that reached the server finishes there, and a late answer is
  // only dropped when the window is gone.
  async function push(body) {
    if (busyRef.current || !body) return;
    controller.current?.abort();
    seq.current++;
    busyRef.current = true;
    setLoading(false); setBusy(true);
    setOutcome(null); setError(""); setNote("");
    let conflict = false;
    try {
      const result = normalizeResults(await pushDeviceNames(device.id, body));
      if (!alive.current) return;
      setOutcome(result);
      setCompare(c => applyResults(c, result.results));
      const written = new Set(result.results.filter(r => r.status === "synced").map(r => r.port));
      setSelected(s => new Set([...s].filter(p => !written.has(p))));
    } catch (e) {
      if (!alive.current) return;
      if (e.status === 409) conflict = true;
      else setOutcome({ error: nameSyncErrorText(e), body });
    } finally {
      busyRef.current = false;
      if (alive.current) {
        setBusy(false);
        sync.watch();
        if (conflict) runCompare({ notice: "A name changed meanwhile, so nothing was written. This is how they are now." });
      }
    }
  }

  const toggle = port => setSelected(s => { const next = new Set(s); if (!next.delete(port)) next.add(port); return next; });
  const allChosen = writable.length > 0 && chosen.length === writable.length;
  const rows = compare?.ports || [], differ = rows.filter(p => p.state !== "in_sync"), same = rows.length - differ.length;
  const shown = everything ? rows : differ;
  const failedNow = outcome?.results ? failedResultPorts(outcome.results) : [], retryBody = failedNow.length ? pushBody(compare, failedNow) : null;
  const notWritten = (outcome?.results || []).filter(r => r.status !== "synced");

  return <WindowSection title="Names on the device" id="device-names">
    <div className="dv-line" aria-busy={working}>
      <p>{loading ? <span role="status">Reading the names from {device.name}</span> : busy ? <span role="status">Writing the names to {device.name}</span>
        : <>{!counted && mode !== "off" ? `Its number of ${word}s is not set, so no name is written to it.` : mode ? MODE_TEXT[mode] : "The device keeps names of its own."}{sent && ` ${sent}.`} <NameSyncNotice notice={mode && sync.notice?.tone === "muted" ? null : sync.notice}/></>}</p>
      {canRetrySummary && <Btn size="sm" data-action="retry-names" disabled={working} aria-label={`Compare with the device, then write ${many(summary.failedPorts.length, "failed name")} again`} onClick={() => runCompare({ select: summary.failedPorts, ask: true })}>Retry {many(summary.failedPorts.length, "failed name")}</Btn>}
      <Btn ref={compareRef} size="sm" data-action="compare-names" disabled={working} title="Reads the names from the device and changes nothing" onClick={() => runCompare()}>{loading ? "Comparing" : compare ? "Compare again" : "Compare"}</Btn>
    </div>
    {note && <p role="status" className="k-warn dv-gap">{note}</p>}
    {error && <p role="alert" className="k-bad dv-gap">The names were not compared: {error}</p>}

    {compare && !loading && (!compare.reachable ? <p role="alert" className="k-bad dv-gap" dir="auto">The names on {device.name} could not be read: {compare.error || "it did not answer"}</p>
      : !rows.length ? <p className="dv-gap">{device.name} reported no {word}s.</p>
      : <>
        {blocked && compare.mode !== "off" && <p className="k-warn dv-gap">{blocked}</p>}
        <p className={cx("dv-gap", rows.some(p => p.state === "differs") && "k-warn")} data-differ={differ.length}>{comparedWords(rows)} {same > 0 && <button type="button" className="k-lk" aria-expanded={everything} onClick={() => setEverything(v => !v)}>{everything ? "Show only what differs" : `Show all ${rows.length}`}</button>}</p>
        {counted && neverWritten(rows, noun).map(line => <p key={line} className="k-dim">{line}</p>)}
        {shown.length > 0 && <table className="dv-diff">
          <caption className="k-sr">The names here beside the names stored on {device.name}</caption>
          <thead><tr>
            <th scope="col">{writable.length > 0 && <input type="checkbox" checked={allChosen} disabled={working} onChange={() => setSelected(allChosen ? new Set() : new Set(writable.map(p => p.port)))} aria-label={allChosen ? "Choose none" : `Choose all ${writable.length} that differ`}/>}</th>
            <th scope="col">{noun}</th><th scope="col">Here</th><th scope="col">On the device</th><th scope="col">State</th>
          </tr></thead>
          <tbody>{shown.map(p => <tr key={p.port}>
            <td>{writableSet.has(p.port) && <input type="checkbox" checked={selected.has(p.port)} disabled={working} onChange={() => toggle(p.port)} aria-label={`Write ${word} ${p.port}: ${nameText(p.write)}`}/>}</td>
            <td className="k-num">{p.port} <NameSyncBadge row={sync.ports[p.port] ?? p.sync} all/></td>
            <td dir="auto">{p.site ? nameText(p.site) : "–"}{p.write === "" && <span className="k-dim"> (default name)</span>}</td>
            <td dir="auto" className={p.device ? undefined : "k-dim"}>{p.device === "" ? "Default name" : p.device == null ? "Not known" : nameText(p.device)}</td>
            <td className={p.state === "differs" ? "k-warn" : "k-dim"}>{COMPARE_TEXT[p.state]}</td>
          </tr>)}</tbody>
        </table>}
        {writable.length > 0 && <div className="dv-line dv-gap"><p className="k-dim">{chosen.length} of {writable.length} chosen</p>
          <Btn kind="go" size="sm" data-action="write-names" disabled={working || !chosen.length} title={chosen.length ? undefined : `Choose the ${word}s to write`} onClick={() => write(compare, chosen)}>{busy ? "Writing" : `Write ${many(chosen.length, "name")} to the device`}</Btn></div>}
      </>)}

    <div aria-live="polite">
      {outcome?.error && <div className="dv-line dv-gap"><p className="k-bad">The names were not written: {outcome.error}</p><Btn size="sm" disabled={working} onClick={() => push(outcome.body)}>Try again</Btn></div>}
      {outcome?.results && <>
        <div className="dv-line dv-gap"><p className={failedNow.length ? "k-bad" : undefined}>{resultHeadline(outcome.results)}</p>
          {retryBody && <Btn size="sm" data-action="retry-written" disabled={working} onClick={() => push(retryBody)}>Retry {many(retryBody.ports.length, "failed name")}</Btn>}</div>
        {notWritten.length > 0 && <ul className="dv-list">{notWritten.map(r => <li key={r.port} dir="auto" className={r.status === "failed" ? "k-bad" : undefined}>{writtenLine({ ...r, device: r.device && nameText(r.device) }, noun)}</li>)}</ul>}
      </>}
    </div>
  </WindowSection>;
}
