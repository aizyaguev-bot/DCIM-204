// Owner & network (one-place spec v1 §1.3, WP-2): the owner (Operator edits with OwnerSelect; written under every key
// of ownerWriteKeys(record), in order, stopping at the first failure; a guarded Undo), the switch port (draft and an
// explicit Save, PUT /api/switch-assignments with If-Match; withSwitch writes the value under every DCIM id) and the
// project (derived from the floor's first unit, read-only). Viewers read the same values. Props: { record, can, act }.
import { useEffect, useRef, useState } from "react";
import { OwnerSelect } from "../../engineers.jsx";
import { useLabWindow } from "../../window/labWindowContext.js";
import { WindowSection } from "../../window/WindowShell.jsx";
import { perKeyText, sameSwitch, switchText, switchValue } from "../serverIdentity.js";
import { useOwnerSave } from "../useOwnerSave.js";
import { useSwitchSave } from "../useSwitchSave.js";
import "../../units/units.css";

function OwnerField({ record, can, act }) {
  const { data } = useLabWindow();
  const owner = record.owner;
  const choose = useOwnerSave(record, act);   // OwnerSelect shows "Saving…", then "Saved" or the error this throws

  return <div className="unit-form-pair" data-owner-block="">
    <dt>Owner</dt>
    <dd>
      {can.operate
        ? <OwnerSelect owner={owner.value} label={`Owner for ${record.name}`} disabled={data.owners == null} onChange={choose}/>
        : <span dir="auto" data-owner-value="">{owner.value || "No owner"}</span>}
      {owner.disagree && <p className="lab-window-muted mt-1" dir="auto" data-owner-disagree="">
        Feeds disagree: {perKeyText(record, owner.perKey)}{can.operate ? " — choosing an owner sets both." : "."}
      </p>}
      <p className="lab-window-muted mt-1">Units on this floor show this owner.</p>
    </dd>
  </div>;
}

function SwitchField({ record, can, act }) {
  const { data } = useLabWindow();
  const base = record.switch.value;
  // Draft and base (MonitoringView's pattern): the fields follow the saved value until they are edited here.
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const busyRef = useRef(false);
  const saveSwitch = useSwitchSave(record, act);
  const shown = draft || { switch: base?.switch || "", port: base?.port || "" };
  let value = null, invalid = "";
  try { value = switchValue(shown); } catch (e) { invalid = e.message; }
  const dirty = !!draft && !sameSwitch(value, base);
  // The saved value caught up with the draft (this save, or the same value saved elsewhere): back to following it.
  useEffect(() => { if (draft && !invalid && sameSwitch(value, base)) setDraft(null); }, [base?.switch, base?.port]);   // eslint-disable-line react-hooks/exhaustive-deps

  async function save(e) {
    e?.preventDefault();
    if (busyRef.current || !dirty || invalid) return;
    busyRef.current = true; setBusy(true); setError(""); setSaved(false);
    try {
      await saveSwitch(value);
      setSaved(true);
    } catch (err) {
      setError(err.message || String(err));
    } finally { busyRef.current = false; setBusy(false); }
  }

  return <div className="unit-form-pair" data-switch-block="">
    <dt>Switch</dt>
    <dd>
      {can.operate ? <form className="unit-form-row" onSubmit={save}>
        <label className="unit-form-inline"><span>Switch</span>
          <input value={shown.switch} dir="auto" maxLength={120} disabled={busy} aria-label={`Switch for ${record.name}`} autoComplete="off"
            onChange={e => { setSaved(false); setError(""); setDraft({ ...shown, switch: e.target.value }); }}/></label>
        <label className="unit-form-inline unit-form-narrow"><span>Port</span>
          <input value={shown.port} dir="auto" maxLength={40} disabled={busy} aria-label={`Switch port for ${record.name}`} autoComplete="off"
            onChange={e => { setSaved(false); setError(""); setDraft({ ...shown, port: e.target.value }); }}/></label>
        <button type="submit" className="lab-window-btn" data-action="save-switch" disabled={busy || !dirty || !!invalid || data.switches == null}>{busy ? "Saving…" : "Save"}</button>
        {dirty && !busy && <button type="button" className="lab-window-link" onClick={() => { setDraft(null); setError(""); }}>Reset</button>}
      </form> : <span dir="auto" data-switch-value="">{switchText(base)}</span>}
      {invalid && <p role="alert" className="unit-form-error">{invalid}</p>}
      {error && <p role="alert" className="unit-form-error" dir="auto" data-switch-error="">{error}</p>}
      {saved && !dirty && !error && <p role="status" className="lab-window-muted mt-1">Saved.</p>}
      {record.switch.disagree && <p className="lab-window-muted mt-1" dir="auto" data-switch-disagree="">
        The feeds have different switch ports: {perKeyText(record, record.switch.perKey, switchText)}{can.operate ? " — saving sets every feed." : "."}
      </p>}
    </dd>
  </div>;
}

export default function OwnerNetworkBlock({ record, can, act }) {
  return <WindowSection title="Owner & network" id="owner">
    <dl className="lab-window-dl unit-form-dl">
      <OwnerField record={record} can={can} act={act}/>
      <SwitchField record={record} can={can} act={act}/>
      <div className="unit-form-pair">
        <dt>Project</dt>
        <dd dir="auto" data-project="">{record.project || "—"}{record.project ? <span className="lab-window-muted"> (from the first unit on its floor)</span> : null}</dd>
      </div>
    </dl>
  </WindowSection>;
}
