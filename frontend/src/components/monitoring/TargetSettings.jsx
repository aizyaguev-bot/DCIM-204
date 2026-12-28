// The settings of one ping monitor (Operator): its address, "Monitor this server", the display name and whether it follows
// the inventory, saved with an explicit Save against the monitor's revision. The server window and the Ping monitor's
// panel both use it.
//
// base = the server version being edited, draft = what the user typed. New data (a poll, the change feed) never
// replaces a draft: a clean form follows the server, a dirty one keeps the typed values until saved or discarded, and
// says so when someone else saved meanwhile (or when the save meets the server's 409).
// Unticking "Monitor this server" asks first: pausing closes an open incident (backend monitoring.edit_target).
//
// Props: target (GET /api/monitoring target), onSaved() reloads the target list (awaited), during(fn) runs the save
// (the window passes act.during, so live reloads wait for it), onDirty(bool) says that something typed is not saved.
import { useEffect, useRef, useState } from "react";
import { monitorRequest } from "./MonitorDetails.jsx";
import { pausesMonitor } from "../../server/serverHistory.js";
import { Btn, Field } from "../../ui/kit.jsx";

const settingsOf = t => ({ name: t.name, syncName: t.name_synced !== false, host: t.host, enabled: t.enabled });
const sameSettings = (a, b) => a.name === b.name && a.syncName === b.syncName && a.host === b.host && a.enabled === b.enabled;
const runDirect = fn => fn();

export default function TargetSettings({ target, onSaved, during = runDirect, onDirty = null }) {
  const [base, setBase] = useState(target);
  const [draft, setDraft] = useState(() => settingsOf(target));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [rejected, setRejected] = useState(false);
  const [askPause, setAskPause] = useState(false);
  const [saved, setSaved] = useState(false);
  const hostRef = useRef(null);
  const saveRef = useRef(null);
  const loadRef = useRef(null);
  const keepRef = useRef(null);
  const enabledRef = useRef(null);
  const pendingFocus = useRef(null);
  const dirty = !sameSettings(draft, settingsOf(base));
  // A poll that started before the last save must not move a clean form back to older values.
  const live = target.revision >= base.revision ? target : base;
  const current = dirty ? base : live;
  const value = dirty ? draft : settingsOf(live);
  // While a save is running, a poll may already carry the revision this save wrote: that is not someone else's change.
  const conflict = !busy && dirty && (rejected || target.revision > base.revision);
  const synced = value.syncName && target.source === "inventory";

  const tell = useRef(onDirty);
  tell.current = onDirty;
  useEffect(() => { tell.current?.(dirty); }, [dirty]);
  useEffect(() => () => { tell.current?.(false); }, []);
  // Disabled controls and removed buttons drop focus to BODY; put it back once the form settles.
  useEffect(() => {
    if (!pendingFocus.current || busy) return;
    const next = typeof pendingFocus.current === "function" ? pendingFocus.current() : pendingFocus.current;
    pendingFocus.current = null;
    const active = document.activeElement;
    if (next?.isConnected && !next.disabled && (!active || active === document.body || active === enabledRef.current)) next.focus();
  });

  function edit(patch) {
    // A new edit starts from the values on screen; a notice about the last save of a clean form no longer applies.
    if (!dirty) { setBase(live); setRejected(false); setError(""); }
    setSaved(false);
    setDraft({ ...value, ...patch });
  }
  function toggleEnabled(checked) {
    if (!checked && pausesMonitor(current, { enabled: false })) {
      setAskPause(true);
      pendingFocus.current = () => keepRef.current;
      return;
    }
    setAskPause(false);
    edit({ enabled: checked });
  }
  function confirmPause() {
    setAskPause(false);
    edit({ enabled: false });
    pendingFocus.current = () => saveRef.current;
  }
  function keepMonitoring() {
    setAskPause(false);
    pendingFocus.current = () => enabledRef.current;
  }
  function loadCurrent() {
    setBase(target); setDraft(settingsOf(target)); setRejected(false); setError(""); setAskPause(false);
    pendingFocus.current = hostRef.current;
  }
  function keepMine() {
    setBase(target); setRejected(false); setError("");
    pendingFocus.current = () => saveRef.current;
  }
  async function save(event) {
    event.preventDefault();
    if (busy || conflict || askPause) return;
    const sent = value;
    pendingFocus.current = document.activeElement;
    setBusy(true); setError(""); setSaved(false);
    await during(async () => {
      let answer;
      try {
        answer = await monitorRequest(`/targets/${encodeURIComponent(target.id)}`, "PUT", { host: sent.host, enabled: sent.enabled, name: sent.name, sync_name: sent.syncName, revision: current.revision });
      } catch (e) {
        if (e.status === 409) {
          // Load the server's current values for the conflict notice; the draft stays as typed.
          try { await onSaved(); } catch { /* the notice still offers both choices */ }
          setRejected(true);
          if (!dirty) setError("Someone else changed this server. The form now shows the current values.");
          pendingFocus.current = () => loadRef.current || saveRef.current;
        } else setError(e.message);
        setBusy(false);
        return;
      }
      const next = { ...current, ...answer, name: answer.name_synced && target.source === "inventory" ? current.inventory_name : answer.name, inventory_name: current.inventory_name };
      setBase(next); setDraft(settingsOf(next)); setRejected(false); setSaved(true);
      try { await onSaved(); }
      catch (e) { setError(`Saved. The server list could not refresh: ${e.message}`); }
      finally { setBusy(false); }
    });
  }
  return <form onSubmit={save} className="mon-form" data-monitor-settings={target.id}>
    <Field label="Address, an IP or a DNS name">
      <input ref={hostRef} aria-label={`Address for ${target.name}`} className="k-in k-mono" value={value.host} onChange={e => edit({ host: e.target.value })} maxLength={253} placeholder="opt133 or 10.7.30.25" autoComplete="off" spellCheck={false} disabled={busy}/>
    </Field>
    <label className="k-check"><input ref={enabledRef} type="checkbox" checked={value.enabled && !askPause} onChange={e => toggleEnabled(e.target.checked)} disabled={busy}/>Monitor this server</label>
    {askPause && <div role="group" aria-label="Stop monitoring?" className="k-note" data-tone="warn" data-confirm-pause="">
      <p>Stop monitoring {target.name}? An open failure is closed, not marked as answered, and no alerts are sent until you tick it again. Save settings to apply it.</p>
      <div>
        <Btn size="sm" onClick={confirmPause}>Stop monitoring</Btn>
        <Btn ref={keepRef} size="sm" onClick={keepMonitoring}>Keep monitoring</Btn>
      </div>
    </div>}
    <Field label="Display name">
      <input aria-label="Display name" className="k-in" dir="auto" value={synced ? target.inventory_name : value.name} onChange={e => edit({ name: e.target.value })} readOnly={synced} required maxLength={160} disabled={busy}/>
    </Field>
    {target.source === "inventory" && <label className="k-check"><input type="checkbox" checked={value.syncName} onChange={e => edit({ syncName: e.target.checked, name: current.name })} disabled={busy}/>Use the inventory name</label>}
    <p className="mon-hint">The display name does not change the checked address or the PDU and KVM links.</p>
    {conflict && <div role="alert" className="k-note" data-tone="warn">
      <p>Someone else changed this server while you were editing. Your changes are not saved yet.</p>
      <p>Current values: <bdi>{target.name}</bdi>, <span className="k-mono">{target.host || "no address"}</span>, {target.enabled ? "monitored" : "paused"}</p>
      <div>
        <Btn ref={loadRef} size="sm" onClick={loadCurrent}>Load current values</Btn>
        <Btn size="sm" onClick={keepMine}>Keep my changes</Btn>
      </div>
    </div>}
    {error && <p role="alert" className="k-bad">{error}</p>}
    <div className="mon-save"><Btn ref={saveRef} type="submit" disabled={busy || conflict || askPause}>{busy ? "Saving" : "Save settings"}</Btn>{saved && !dirty && !busy && <span role="status" className="k-ok">Saved</span>}</div>
  </form>;
}
