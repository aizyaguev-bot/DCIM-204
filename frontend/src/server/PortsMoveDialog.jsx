// More › Choose ports (v1 §1.7): the server's outlets (add a second feed, drop one), its console port, and optionally a
// rack and a U (above the floors too, 1-999). A port is taken off with its x and a free one is added by its number.
// What the choice changes is read at once from the server (one POST /api/devices/move-server dry run, units_follow:
// true) and saved with its plan_revision. Another server's place is Swap with a server or Take over a place; a port or a
// slot that another server holds is refused (409) and offered as a swap with that server instead.
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api/client.js";
import { applyBody, buildMoveRequest, groupByDevice, moveResultIsEmpty, normalizeLocations, normalizeMoveResult, parsePortInUse, portKey } from "../api/locations.js";
import { floorsFor, rackLabel } from "../components/racks/floors.js";
import { Btn, Field, IconBtn } from "../ui/kit.jsx";
import { useLabWindow } from "../window/labWindowContext.js";
import DialogFrame from "./DialogFrame.jsx";
import { undoMove } from "./MoveDialog.jsx";
import { devicesUnread, moveDataKey, moveError, moveServers, moveSummary, resultLines, undoBody } from "./moveModel.js";
import { outletLoad, portChoices, portHolders, portWords, rebasePorts, spotWords, takenWords, unitMoves } from "./moveText.js";
import { ChangeTable, PortChips, ReadAgain, Unchecked, useLastPlan } from "./placeParts.jsx";

// The server's 409 when a move to ports names a slot another server holds: "U3 in Rack-01 is used by OPTN44. Choose
// OPTN44 as the target to swap the two servers (their outlets and KVM ports swap too), or choose an empty slot."
const SLOT_IN_USE = /^U(\d+) in (.+?) is used by (.+?)\. Choose \3 as the target to swap/;
function parseSlotInUse(detail) {
  const match = SLOT_IN_USE.exec(String(detail || ""));
  return match ? { slot: Number(match[1]), rack: match[2], owner: match[3] } : null;
}
const sameKey = (a, b) => a.map(portKey).sort().join() === b.map(portKey).sort().join();

export default function PortsMoveDialog({ record, act, close }) {
  const { data } = useLabWindow();
  // Every server stays in this list, removed ones too: their ports still count as taken.
  const locations = useMemo(() => normalizeLocations(data.locations), [data.locations]);
  const servers = useMemo(() => moveServers(data.locations, data.hidden), [data.locations, data.hidden]);
  const server = useMemo(() => locations.servers.find(s => s.key === record.key) || {
    key: record.key, name: record.name, rack: record.rack, slot: record.slot,
    pdu: record.pdu.map(p => ({ device_id: p.device_id, device_name: p.device_name, port: p.port, label: p.label })),
    kvm: record.kvm.map(p => ({ device_id: p.device_id, device_name: p.device_name, port: p.port, label: p.label })),
  }, [locations, record]);
  const [draft, setDraft] = useState(() => ({ mode: "ports", slotSwap: false, swap: false, rack: "", slot: "",
    pdu: server.pdu.map(p => ({ ...p, current: true })), kvm: server.kvm.map(p => ({ ...p, current: true })) }));
  const base = useRef(server);                                        // the server as the choice started from it
  const [changedElsewhere, setChangedElsewhere] = useState(false);
  const [answer, setAnswer] = useState({ key: "", preview: null });   // the dry run of `key`: normalized, with its body
  const [refusal, setRefusal] = useState(null);                       // { error, inUse, slotTaken, saving }: the last refused try; saving: of a save
  const [again, setAgain] = useState(0);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // The server got other ports elsewhere while this is open: the choice goes on from those.
  useEffect(() => {
    const was = base.current;
    if (busyRef.current || (sameKey(was.pdu, server.pdu) && sameKey(was.kvm, server.kvm))) return;
    base.current = server;
    setDraft(d => ({ ...d, pdu: rebasePorts(d.pdu, was.pdu, server.pdu), kvm: rebasePorts(d.kvm, was.kvm, server.kvm) }));
    setRefusal(null);
    setChangedElsewhere(true);
  }, [server, busy]);

  const pduOptions = useMemo(() => portChoices("pdu", { locations: data.locations, devices: data.devices, server, statuses: data.pduStatuses }), [data.locations, data.devices, server, data.pduStatuses]);
  const kvmOptions = useMemo(() => portChoices("kvm", { locations: data.locations, devices: data.devices, server }), [data.locations, data.devices, server]);
  const racks = useMemo(() => [...new Set([...locations.racks, server.rack].filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), [locations, server.rack]);
  const held = kind => portHolders(draft[kind], { locations: data.locations, key: server.key, kind, inUse: refusal?.inUse });
  const taken = { ...held("pdu"), ...held("kvm") };
  // The server that holds a port or the slot of this choice, offered as a swap (never a removed server).
  const holderName = refusal?.slotTaken?.owner || Object.values(taken)[0] || "";
  const slotOwner = holderName ? servers.find(s => !s.removed && s.key !== server.key && s.name.toLowerCase() === holderName.toLowerCase()) || null : null;
  const rack = draft.rack || server.rack || "", keepsSlot = server.slot != null && (!draft.rack || draft.rack === server.rack);

  // ── the dry run of the choice: read again after every change of it, of the lab data and after a refused save ──
  const changed = !sameKey(draft.pdu, server.pdu) || !sameKey(draft.kvm, server.kvm) || !!draft.rack || String(draft.slot).trim() !== "";
  const built = buildMoveRequest(server, draft, true, { maxSlot: 999 });
  const planKey = changed && !built.error ? `${JSON.stringify(built.body)}|${moveDataKey(data.locations, data.etags?.rackItems, data.devices, data.etags?.switches)}|${again}` : "";
  useEffect(() => {
    if (!planKey) return;
    let alive = true;
    const timer = setTimeout(() => {
      api.moveServer(built.body)
        .then(raw => {
          if (!alive) return;
          setAnswer({ key: planKey, preview: { ...normalizeMoveResult(raw), raw, body: built.body } });
          setRefusal(r => (r?.saving && !r.inUse && !r.slotTaken ? r : null));      // only why a save was refused stays, beside the new preview
        })
        .catch(e => { if (alive) refused(e); });
    }, 250);
    return () => { alive = false; clearTimeout(timer); };
  }, [planKey]);   // eslint-disable-line react-hooks/exhaustive-deps
  const preview = planKey && answer.key === planKey ? answer.preview : null, shown = useLastPlan(preview);
  const nothing = !!preview && moveResultIsEmpty(preview);
  const canApply = !!preview && !nothing && !busy;
  const undoOf = plan => undoBody("ports", record, null, plan);

  function update(patch) {
    setDraft(d => ({ ...d, ...patch }));
    setRefusal(null);
  }
  function refused(err, saving = false) {
    const inUse = err.status === 409 ? parsePortInUse(err.detail) : null, slotTaken = err.status === 409 ? parseSlotInUse(err.detail) : null;
    setRefusal({ error: takenWords({ slotTaken, inUse }) || moveError(err), inUse, slotTaken, saving });
  }

  async function apply() {
    if (busyRef.current || !canApply) return;
    busyRef.current = true;
    setBusy(true);
    setRefusal(null);
    try {
      const raw = await act.during(() => api.moveServer(applyBody(preview)));
      busyRef.current = false;
      const title = moveSummary("ports", record), undo = undoOf(raw);
      act.showResult({ title, lines: resultLines(raw) });
      act.toast(title, undo ? { undo: () => undoMove(act, undo, record.name, raw) } : {});
      act.reload?.();
      close();
    } catch (err) {
      busyRef.current = false;
      if (!mounted.current) return;
      refused(err, true);
      setBusy(false);
      setAgain(n => n + 1);   // read the latest and preview again, every choice kept
    }
  }

  const typed = String(draft.slot).trim() !== "", unread = devicesUnread(data.devices, data.locations);
  const error = !refusal?.error ? (changed && built.error ? built.error : null)
    : slotOwner ? <><p>{refusal.error}</p><p data-slot-taken=""><Btn size="sm" icon="swap" disabled={busy} onClick={() => act.openMove({ mode: "swap", swapWith: slotOwner.name })}>Swap with {slotOwner.name} instead</Btn></p></>
    : refusal.saving ? refusal.error : <ReadAgain onAgain={() => { setRefusal(null); setAgain(n => n + 1); }}>{refusal.error}</ReadAgain>;
  return <DialogFrame data-dialog="ports-move" title={<>Choose ports for <bdi>{server.name}</bdi></>} wide busyRef={busyRef} onClose={close} error={error}
    sub={server.rack ? <>It is on {spotWords({ rack: server.rack, slot: server.slot })}. A port you take off gets its default name back.</> : "It has no place yet. A port you take off gets its default name back."}
    note={!changed || nothing ? "Nothing changes yet." : canApply && undoOf(preview.raw) ? "You can undo it right after." : null}
    actions={<><Btn disabled={busy} onClick={close}>Cancel</Btn><Btn kind="go" data-action="apply-ports" disabled={!canApply} onClick={apply}>{busy ? "Saving" : "Save ports"}</Btn></>}>
    <div className="pl-grid">
      <PortPicker kind="pdu" title="Outlets" options={pduOptions} chosen={draft.pdu} taken={taken} statuses={data.pduStatuses} devices={data.devices} unread={unread} rack={rack} disabled={busy} onChange={pdu => update({ pdu })}/>
      <PortPicker kind="kvm" title="Console port" options={kvmOptions} chosen={draft.kvm} taken={taken} devices={data.devices} unread={unread} rack={rack} disabled={busy} onChange={kvm => update({ kvm })}/>
      <Field label="Rack">
        <select className="k-in" value={draft.rack} disabled={busy} onChange={e => update({ rack: e.target.value })}>
          <option value="">{server.rack ? `Keep ${rackLabel(server.rack)}` : "None"}</option>
          {racks.filter(r => r !== server.rack).map(r => <option key={r} value={r}>{rackLabel(r)}</option>)}
        </select>
      </Field>
      <Field label="Floor or U" hint={typed ? <span data-slot-hint="">{`1 to ${floorsFor(rack || null)} are the ${rack && floorsFor(rack) > 4 ? "shelves" : "floors"}, a higher U is above them. It must be free: to take the place of another server, swap with it.`}</span> : null}>
        <input className="k-in" type="number" inputMode="numeric" min="1" max="999" value={draft.slot} disabled={busy}
          onChange={e => update({ slot: e.target.value })} placeholder={keepsSlot ? `Keep ${server.slot}` : "None"}/>
      </Field>
    </div>
    {changedElsewhere && <p className="k-warn pl-line" role="status" dir="auto" data-ports-changed="">{server.name} got other ports elsewhere meanwhile. This list goes on from the ones it has now.</p>}
    <div data-move-preview="" aria-live="polite">
      {changed && !built.error && (preview || !refusal || refusal.saving) && (shown ? <>
        <ChangeTable plan={shown.raw} servers={servers} only={server.key} busy={!preview}/>
        {unitMoves(shown.raw).map(m => <p key={m.server} className="pl-line" dir="auto" data-list="units">{m.text}</p>)}
      </> : <p className="k-dim pl-line" role="status">Checking what changes</p>)}
      {preview && <Unchecked list={preview.unchecked}/>}
    </div>
  </DialogFrame>;
}

// The ports of one kind the server has, each with its x, and the free ones of one PDU or KVM as numbers: a click adds one.
// It starts at a device of the server's own rack.
function PortPicker({ kind, title, options, chosen, taken, statuses = null, devices, unread, rack, disabled, onChange }) {
  const groups = useMemo(() => groupByDevice(options), [options]);
  const [picked, setPicked] = useState("");
  const near = groups.find(g => chosen.some(p => p.device_id === g.device_id)) || groups.find(g => (devices || []).find(d => d.id === g.device_id)?.rack === rack);
  const group = groups.find(g => g.device_id === picked) || near || groups[0] || null;
  const keys = new Set(chosen.map(portKey)), noun = kind === "kvm" ? "console port" : "outlet";
  const none = words => <p className="k-dim">{unread ? `Reading the free ${noun}s` : words}</p>;
  const chips = (group?.ports || []).map(p => ({ ...p, value: portKey(p), words: `${group.device_name} ${kind === "kvm" ? "port" : "outlet"} ${p.port}`,
    watts: kind === "kvm" || keys.has(portKey(p)) || p.current ? 0 : outletLoad(p.device_id, p.port, statuses) }));
  return <fieldset className="pl-side" disabled={disabled} data-port-picker={kind}>
    <legend>{title}</legend>
    {chosen.length ? <ul className="pl-ports">{chosen.map(p => {
      const owner = taken[portKey(p)], words = portWords(p, kind);
      return <li key={portKey(p)} data-taken={owner ? "" : undefined}><span dir="auto">{words}{owner ? <small>In use by {owner}</small> : !p.current && <small>Added</small>}</span>
        <IconBtn icon="close" size="sm" kind="quiet" label={`Take off ${words}`} onClick={() => onChange(chosen.filter(c => portKey(c) !== portKey(p)))}/></li>;
    })}</ul> : <p className="k-dim">None</p>}
    {group ? <>
      <label className="pl-add"><span>Free on</span><select className="k-in" value={group.device_id} onChange={e => setPicked(e.target.value)}>
        {groups.map(g => <option key={g.device_id} value={g.device_id}>{g.device_name}</option>)}</select></label>
      {chips.every(p => p.current && keys.has(p.value)) ? none(`No other ${noun} of it is free.`)
        : <PortChips label={`Free ${noun}s of ${group.device_name}`} ports={chips} disabled={disabled} isOn={p => keys.has(p.value)}
          onPick={p => onChange(keys.has(p.value) ? chosen.filter(c => portKey(c) !== p.value) : [...chosen, group.ports.find(x => portKey(x) === p.value)])}/>}
    </> : none(`No free ${noun}.`)}
  </fieldset>;
}
