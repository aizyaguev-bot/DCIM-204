// Edit the details of a PDU or a KVM (Admin): its name, address, model, number of outlets or ports, notes, the account that
// Lab Manager signs in with, and whether it is enabled. The server previews the change first (PATCH /api/devices/{id},
// api/devices.js), so what it refuses is said before anything is saved; a new address or account asks once more.
// Its rack is only told: a PDU and a KVM never move.
// Fields that were not touched follow the saved device while the dialog is open, and only the touched ones are sent. When
// another session saves a field that is touched here, its value is said under the field, because Save replaces it.
// Props: { device (as it is saved, live), onClose() }
import { useEffect, useRef, useState } from "react";
import { patchDevice } from "../api/devices.js";
import { useConfirm } from "../components/ConfirmDialog.jsx";
import { rackLabel } from "../components/racks/floors.js";
import { Btn, Seg } from "../ui/kit.jsx";
import { useLabWindow } from "../window/labWindowContext.js";
import Dialog, { DialogField } from "./Dialog.jsx";
import { countHint, countLabel, disabledText, editBody, editForm, editProblem, editQuestion, modelChoices, movedFields, movedText, NOUN } from "./deviceEdit.js";

const CHANGED = /since the preview/;

export default function DeviceEditDialog({ device, onClose }) {
  const { data, act } = useLabWindow();
  const confirm = useConfirm();
  const [draft, setDraft] = useState({}), was = useRef({});       // was: what was saved when a field was first touched
  const [state, setState] = useState({ busy: false, field: "", error: "" });
  const busy = useRef(false), root = useRef(null), first = useRef(null), alive = useRef(true), live = useRef(device);
  live.current = device;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const noun = NOUN[device.kind], form = { ...editForm(device), ...draft }, body = editBody(device, form), changed = Object.keys(body).length;
  const wrong = field => (state.field === field ? state.error : ""), moved = state.busy ? {} : movedFields(device, draft, was.current);
  const says = field => ({ error: wrong(field), warn: field in moved ? movedText(field, moved[field]) : "" });
  const set = (field, value) => { if (!(field in draft)) was.current[field] = editForm(device)[field]; setDraft(d => ({ ...d, [field]: value })); setState(s => (s.error ? { ...s, field: "", error: "" } : s)); };
  const input = (field, rest = {}) => ({ className: "k-in", name: field, value: form[field], disabled: state.busy, dir: "auto", autoComplete: "off", spellCheck: false,
    "aria-invalid": state.field === field ? true : undefined, onChange: e => set(field, e.target.value), ...rest });
  const running = on => { busy.current = on; if (alive.current) setState(s => ({ ...s, busy: on })); };

  async function save() {
    if (busy.current) return;
    const problem = editProblem(device, form, data.devices);
    if (problem) {
      setState({ busy: false, field: problem.field, error: problem.text });
      root.current?.querySelector(`[name="${problem.field}"]`)?.focus();
      return;
    }
    if (!changed) { onClose(); return; }
    setState({ busy: true, field: "", error: "" });
    running(true);
    try {
      const plan = await patchDevice(device.id, body, { dryRun: true });
      if (plan.blockers?.length) throw new Error(plan.blockers.join(" "));
      const question = editQuestion(device, plan.changes);
      if (question) {
        running(false);
        if (!(await confirm(question)) || !alive.current) return;
        running(true);
      }
      await act.during(() => patchDevice(device.id, body, { planRevision: plan.plan_revision }));
      Promise.resolve(act.app.refresh?.()).catch(() => {});      // it reads every device again: a slow one does not hold this up
      act.reload(["devices", "layout"]);
      // The window under this dialog shows the new details by the time they are called saved (two seconds at the most).
      const shown = () => !Object.keys(editBody(live.current, { ...form, username: "", password: "" })).length;
      for (let i = 0; i < 40 && alive.current && !shown(); i++) await new Promise(done => setTimeout(done, 50));
      running(false);
      act.toast(`Saved the details of ${body.name || device.name}.`);
      onClose();
    } catch (e) {
      running(false);
      if (alive.current) setState({ busy: false, field: "", error: CHANGED.test(e.message) ? `${device.name} was changed in another session meanwhile, so nothing was saved. Check it and save again.` : `Not saved: ${e.message || e}` });
    }
  }

  return <Dialog name="device-edit" title={`Edit ${device.name}`} sub={`${device.rack ? `In ${rackLabel(device.rack)}` : "In no rack"}. A ${noun} stays where it is.`} wide busyRef={busy} initialRef={first} onSubmit={save} onClose={onClose}
    typed={changed ? `The changes to ${device.name} are not saved.` : ""}
    foot={<><p>{changed ? "" : "Nothing changed yet"}</p><Btn disabled={state.busy} onClick={onClose}>Cancel</Btn><Btn type="submit" kind="go" data-action="save-device" disabled={state.busy || !changed}>{state.busy ? "Saving" : "Save"}</Btn></>}>
    <div ref={root} className="dv-form">
      <DialogField label="Name" {...says("name")}><input ref={first} {...input("name", { maxLength: 80 })}/></DialogField>
      <DialogField label="Address" {...says("ip")}><input {...input("ip", { maxLength: 253, inputMode: "url" })}/></DialogField>
      <DialogField label="Model" {...says("model")}><select {...input("model")}>{!form.model && <option value="">Not set</option>}{modelChoices(device.kind, device.model).map(m => <option key={m} value={m}>{m}</option>)}</select></DialogField>
      <DialogField label={countLabel(device.kind)} {...says("port_count")} hint={countHint(device.kind, form.port_count)}><input {...input("port_count", { inputMode: "numeric", maxLength: 3 })}/></DialogField>
      <DialogField wide label="Notes" {...says("notes")} hint={device.kind === "pdu" ? "\"shared:Rack-07\" in the notes says that it feeds Rack-07 too" : null}><textarea rows={2} {...input("notes", { maxLength: 500 })}/></DialogField>
      <DialogField label="User name" hint="Empty keeps the saved one"><input {...input("username", { maxLength: 120, placeholder: "Saved, not shown" })}/></DialogField>
      <DialogField label="Password" hint="Empty keeps the saved one"><input {...input("password", { type: "password", autoComplete: "new-password", placeholder: "Saved, not shown" })}/></DialogField>
      <DialogField as="div" wide label="State" {...says("enabled")} hint={form.enabled ? null : disabledText(device.kind)}><Seg label="State" value={form.enabled ? "on" : "off"} options={[["on", "Enabled"], ["off", "Disabled"]]} onChange={value => { if (!busy.current) set("enabled", value === "on"); }}/></DialogField>
    </div>
    {state.error && !state.field && <p role="alert" className="dlg-note" data-tone="bad" data-notice-for="device-edit" dir="auto">{state.error}</p>}
  </Dialog>;
}
