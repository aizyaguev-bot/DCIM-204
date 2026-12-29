// Add a PDU, a KVM or a rack (Admin). kind: the one that was asked for; without it the dialog starts with that choice.
// What is wrong is said at its field and a refusal of the server above the buttons: the dialog stays open with everything
// that was typed. What was added opens in its window (onAdded). The rules: deviceEdit.js.
// Props: { kind?: "pdu" | "kvm" | "rack", rack?: string, racks: [rack name], onClose(), onAdded(device) }
import { useRef, useState } from "react";
import { api, errorMessage } from "../api/client.js";
import { rackLabel } from "../components/racks/floors.js";
import { Btn, Seg } from "../ui/kit.jsx";
import { useLabWindow } from "../window/labWindowContext.js";
import Dialog, { DialogField } from "./Dialog.jsx";
import { countHint, countLabel, modelChoices, newDevice, newDeviceBody, newDeviceProblem, NOUN, RACK_KINDS, withKind } from "./deviceEdit.js";

export default function AddDeviceDialog({ kind: asked = null, rack = "", racks = [], onClose, onAdded }) {
  const { data, act } = useLabWindow();
  const [kind, setKind] = useState(asked || "pdu");
  const [form, setForm] = useState(() => newDevice(asked || "pdu", rack));
  const [state, setState] = useState({ busy: false, field: "", error: "" });
  const busy = useRef(false), root = useRef(null), first = useRef(null);
  const noun = NOUN[kind], isRack = kind === "rack";
  const racksNow = form.rack && !racks.includes(form.rack) ? [...racks, form.rack] : racks;   // the lab's list changed meanwhile
  const wrong = field => (state.field === field ? state.error : "");
  const set = (field, value) => { setForm(f => ({ ...f, [field]: value })); setState(s => (s.error ? { ...s, field: "", error: "" } : s)); };
  const input = (field, rest = {}) => ({ className: "k-in", name: field, value: form[field], disabled: state.busy, dir: "auto", autoComplete: "off", spellCheck: false,
    "aria-invalid": state.field === field ? true : undefined, onChange: e => set(field, e.target.value), ...rest });

  async function add() {
    if (busy.current) return;
    const problem = newDeviceProblem(kind, form, data.devices, racks);
    if (problem) {
      setState({ busy: false, field: problem.field, error: problem.text });
      root.current?.querySelector(`[name="${problem.field}"]`)?.focus();
      return;
    }
    busy.current = true; setState({ busy: true, field: "", error: "" });
    try {
      const device = await act.during(() => api.createDevice(newDeviceBody(kind, form)));
      busy.current = false;
      onAdded?.(device);
      onClose?.();
    } catch (e) {
      busy.current = false;
      setState({ busy: false, field: "", error: `The ${noun} was not added: ${errorMessage(e)}` });
    }
  }

  return <Dialog name="add-device" title={`Add a ${noun}`} wide={!isRack} busyRef={busy} initialRef={first} onSubmit={add} onClose={onClose}
    typed={form.name.trim() || form.password || (!isRack && form.ip.trim()) ? `The new ${noun} is not added yet.` : ""}
    foot={<><Btn disabled={state.busy} onClick={onClose}>Cancel</Btn><Btn type="submit" kind="go" data-action="confirm-add-device" disabled={state.busy}>{state.busy ? "Adding" : `Add ${noun}`}</Btn></>}>
    <div ref={root} className="dv-form">
      {!asked && <DialogField as="div" wide label="What to add"><Seg label="What to add" value={kind} options={[["pdu", "PDU"], ["kvm", "KVM"], ["rack", "Rack"]]} onChange={next => { if (state.busy) return; setKind(next); setForm(f => withKind(f, next)); setState({ busy: false, field: "", error: "" }); }}/></DialogField>}
      <DialogField label="Name" error={wrong("name")} wide={isRack}><input ref={first} {...input("name", { maxLength: 80, placeholder: { pdu: "PDU-Rack-08", kvm: "KVM-Unit-4", rack: "Rack-08" }[kind] })}/></DialogField>
      {isRack ? <DialogField as="div" wide label="Kind"><Seg label="Kind of rack" value={form.model} options={RACK_KINDS} onChange={value => set("model", value)}/></DialogField> : <>
        <DialogField label="Address" error={wrong("ip")}><input {...input("ip", { maxLength: 253, placeholder: "10.7.30.x", inputMode: "url" })}/></DialogField>
        <DialogField label="Rack" hint={`A ${noun} stays in the rack it is added to`}><select {...input("rack")}><option value="">No rack</option>{racksNow.map(r => <option key={r} value={r}>{rackLabel(r)}</option>)}</select></DialogField>
        <DialogField label="Model"><select {...input("model")}>{modelChoices(kind).map(m => <option key={m} value={m}>{m}</option>)}</select></DialogField>
        {kind === "kvm" ? <DialogField as="div" wide label={countLabel(kind)} hint={countHint(kind, form.port_count)}><Seg label="Number of ports" value={form.port_count} options={["8", "16", "32"].map(n => [n, n])} onChange={value => set("port_count", value)}/></DialogField>
          : <DialogField wide label={countLabel(kind)} error={wrong("port_count")} hint={countHint(kind, form.port_count)}><input {...input("port_count", { inputMode: "numeric", maxLength: 3, className: "k-in dv-few" })}/></DialogField>}
        <DialogField label="User name"><input {...input("username", { maxLength: 120 })}/></DialogField>
        <DialogField label="Password" hint="Stored encrypted"><input {...input("password", { type: "password", autoComplete: "new-password" })}/></DialogField>
      </>}
    </div>
    {state.error && !state.field && <p role="alert" className="dlg-note" data-tone="bad" data-notice-for="add-device" dir="auto">{state.error}</p>}
  </Dialog>;
}
