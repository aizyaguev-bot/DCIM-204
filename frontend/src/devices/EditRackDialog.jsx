// Edit a rack (Admin): its name, and whether it has floors or storage shelves. A new name is written everywhere the rack is
// named (devices/rackRename.js); nothing moves. Its PDUs and KVMs are changed in their own windows.
// Props: { rack (from devices/rackModel.js rackOf), onClose(), onRenaming(on), onRenamed(from, to) }   data-dialog="edit-rack"
// onRenamed is called after a rename and after its Undo.
import { useMemo, useRef, useState } from "react";
import { api, errorMessage } from "../api/client.js";
import { loadLayout, saveLayout } from "../api/layout.js";
import { STORAGE_SHELVES, RACK_FLOORS, rackLabel } from "../components/racks/floors.js";
import { many } from "../map/mapModel.js";
import { Btn, Seg } from "../ui/kit.jsx";
import { useLabWindow } from "../window/labWindowContext.js";
import Dialog, { DialogField } from "./Dialog.jsx";
import { RACK_KINDS } from "./deviceEdit.js";
import { rackKind } from "./rackModel.js";
import { RACK_NAME_MAX, rackNamesIn, renameProblem, renameRack, renamedText } from "./rackRename.js";

async function putRackLayout(body) {
  const response = await fetch("/api/rack-layout", { method: "PUT", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (response.ok) return;
  const answer = await response.json().catch(() => ({}));
  throw Object.assign(new Error(typeof answer.detail === "string" ? answer.detail : `The rack layout was not saved (HTTP ${response.status}).`), { status: response.status });
}
const requests = { devices: () => api.getDevices(), load: loadLayout, saveDevice: (id, body) => api.updateDevice(id, body), saveLayout: putRackLayout, saveChillers: edit => saveLayout("/api/chillers", edit) };

export default function EditRackDialog({ rack, onClose, onRenaming, onRenamed }) {
  const { data, act } = useLabWindow();
  const kind = useMemo(() => rackKind(data.devices, rack.name), [data.devices, rack.name]);
  const [name, setName] = useState(rack.name), [storage, setStorage] = useState(null);   // null: as it is saved
  const [state, setState] = useState({ busy: false, wrong: "", error: "" });
  const busy = useRef(false), input = useRef(null);
  const next = name.trim(), renamed = next !== rack.name, wants = storage ?? kind.storage, changesKind = wants !== kind.storage, changed = renamed || changesKind;
  const servers = rack.floors.filter(f => f.server).length, over = wants ? 0 : rack.floors.slice(RACK_FLOORS).filter(f => f.server || f.slot.length).length;
  const kindHint = kind.why || (!changesKind ? "" : wants ? `It gets ${STORAGE_SHELVES} shelves. What is on floors 1 to ${RACK_FLOORS} is then on shelves 1 to ${RACK_FLOORS}.`
    : `It gets ${RACK_FLOORS} floors.${over ? ` What is on ${many(over, "higher shelf", "higher shelves")} keeps its number and is listed under the rack.` : ""}`);

  async function rename(from, to) {
    const count = await act.during(() => renameRack({ from, to }, requests));
    act.app.refresh?.();
    await act.reload();
    return count;
  }
  async function save() {
    if (busy.current) return;
    if (!changed) { onClose(); return; }
    const wrong = renamed ? renameProblem(rack.name, next, rackNamesIn({ devices: data.devices, layout: { rack_items: data.rackItems }, chillers: data.chillers })) : "";
    if (wrong) { setState({ busy: false, wrong, error: "" }); input.current?.focus(); return; }
    busy.current = true; setState({ busy: true, wrong: "", error: "" });
    const from = rack.name;
    try {
      if (changesKind) {
        const d = kind.row;
        await act.during(() => api.updateDevice(d.id, { name: d.name, kind: d.kind, ip: d.ip, rack: d.rack, port_count: d.port_count || 0, notes: d.notes || "", model: wants ? "Storage" : "Compute" }));
        act.app.refresh?.();
        setStorage(null);
      }
      if (renamed) {
        onRenaming(true);
        const count = await rename(from, next);
        act.toast(renamedText(from, next, count), { undo: async () => {
          try { await rename(next, from); onRenamed(next, from); act.toast(`The rack is called ${from} again.`); }
          catch (e) { act.toast(`Not undone. ${errorMessage(e)}`, { tone: "error" }); }
        } });
      } else { await act.reload(); act.toast(`${from} has ${wants ? "storage shelves" : "floors"} now.`); }
      busy.current = false;
      onClose();
      if (renamed) onRenamed(from, next);
    } catch (e) { busy.current = false; onRenaming(false); act.app.refresh?.(); act.reload(); setState({ busy: false, wrong: "", error: errorMessage(e) }); }
  }
  return <Dialog name="edit-rack" title={`Edit ${rackLabel(rack.name)}`} busyRef={busy} initialRef={input} onSubmit={save} onClose={onClose} typed={changed ? `The changes to ${rack.name} are not saved.` : ""}
    foot={<><p>{changed ? "" : "Nothing changed yet"}</p><Btn disabled={state.busy} onClick={onClose}>Cancel</Btn><Btn type="submit" kind="go" data-action="save-rack" disabled={state.busy || !changed}>{state.busy ? (renamed ? "Renaming" : "Saving") : "Save"}</Btn></>}>
    <div className="dv-form">
      <DialogField wide label="Name" error={state.wrong} hint={renamed ? `Its ${[servers && many(servers, "server"), "units", "outlets and consoles"].filter(Boolean).join(", ")} stay where they are. Printed labels keep the old name; print them again.` : null}>
        <input ref={input} className="k-in" dir="auto" value={name} maxLength={RACK_NAME_MAX} disabled={state.busy} autoComplete="off" spellCheck={false} aria-invalid={state.wrong ? true : undefined}
          onChange={e => { setName(e.target.value); if (state.wrong || state.error) setState({ busy: false, wrong: "", error: "" }); }}/></DialogField>
      <DialogField as="div" wide label="Kind" hint={kindHint}>{kind.why ? <p className="dv-fixed">{RACK_KINDS[kind.storage ? 1 : 0][1]}</p>
        : <Seg label="Kind of rack" value={wants ? "Storage" : "Compute"} options={RACK_KINDS} onChange={value => { if (!busy.current) setStorage(value === "Storage"); }}/>}</DialogField>
    </div>
    {state.error && <p role="alert" className="dlg-note" data-tone="bad" dir="auto">{state.error}</p>}
  </Dialog>;
}
