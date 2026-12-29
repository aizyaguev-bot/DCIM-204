// Add server (Operator): a new server on one screen, in the order a person knows it: its name, the free place it stands
// on (every free floor of the lab that has an outlet; the one it was opened for is chosen), the outlet that feeds it, and
// if wanted its console port, its owner and the address to ping. The Lab page's free floor has the same fields
// (map/DockPlace.jsx); both save through addServerSave.js, which pins the floor first, then writes the outlet's name, and
// takes the pin back when that is refused, so nothing is left half added.
// A name that already exists is refused, with Open. An outlet that names a server is never offered; one that draws power
// without a name has a ring. The outlet is chosen by its own name on the PDU ("spare" with the floor's number) or by the
// person, never by a guess: it is the one Power switches later. A place, an outlet or a port that somebody else takes
// while the dialog is open is said, never replaced by the next one.
// Props: { rack?: string, u?: number, name?: string, onClose(), onAdded?({ key, name, rack, u }) }
import { useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isStorageRack, rackLabel } from "../components/racks/floors.js";
import { floorOutlet, rackPdus } from "../components/racks/serverMove.js";
import { Btn, Field } from "../ui/kit.jsx";
import { useLabData } from "../window/labWindowContext.js";
import { addFloors, addOutlets, addRacks, defaultKvm, nameProblem, rackOwnPdus } from "./addServerModel.js";
import { saveNewServer } from "./addServerSave.js";
import DialogFrame from "./DialogFrame.jsx";
import { devicesUnread, moveServers } from "./moveModel.js";
import { consoleChoices, firstPlace, freePlaces, lostWords, outletHint, outletLoad } from "./moveText.js";
import { PlaceChoice, PortChips } from "./placeParts.jsx";

export default function AddServerDialog({ rack: askedRack = null, u: askedU = null, name: askedName = "", onClose, onAdded = null }) {
  const { data: now, errors, act, can, reload } = useLabData("servers");
  const nameRef = useRef(null), partsRef = useRef(null), busyRef = useRef(false), nameId = useId();
  const [form, setForm] = useState({ name: askedName || "", owner: "", address: "" });
  const [place, setPlace] = useState("");             // "": the one asked for, or the only one
  const [outletChoice, setOutlet] = useState(null);   // null: what the PDU itself names for this floor, or none
  const [kvmChoice, setKvm] = useState(null);         // null: the same of the KVM ("" = no console port)
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // While it is saved the dialog keeps the lab as it was: the lists that are read again have the new server already, and
  // it would be told that its name exists and its place is taken.
  const kept = useRef(now); if (!busy) kept.current = now;
  const data = kept.current, devices = data.devices || [], statuses = data.pduStatuses;

  // ── the free places, with the lab as it is now ──
  const empty = data.locations?.empty_ports, loading = data.locations == null || devicesUnread(devices, data.locations);
  const outletsOf = rack => addOutlets(devices, statuses, rack, empty?.pdu);
  const { places, blocked, not } = useMemo(() => freePlaces({
    racks: [...new Set([...addRacks(devices, askedRack), ...(data.locations?.racks || [])])].filter(r => r === askedRack || !isStorageRack(r)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
    asked: askedRack, floorsOf: rack => addFloors(data.locations, data.hidden, rack), outletsOf, hasPdu: rack => rackOwnPdus(devices, rack).length > 0,
    shares: rack => { const pdu = rackPdus(devices.filter(d => d.kind === "pdu"), rack).find(p => p.rack !== rack); return pdu ? { name: pdu.name || pdu.id, rack: pdu.rack } : null; },
  }), [devices, statuses, data.locations, data.hidden, askedRack]);   // eslint-disable-line react-hooks/exhaustive-deps
  // Every PDU was read. Before that a rack is not said to have no free outlet: some name theirs only when they are read.
  const read = !loading && devices.every(d => d.kind !== "pdu" || statuses?.[d.id] != null);
  const start = useRef(null);                         // the place it opened on (null until that is decided)
  if (start.current == null && !loading && devices.length) start.current = firstPlace(places, { rack: askedRack, u: askedU, read });
  const placeId = place || start.current || "", at = places.find(p => p.id === placeId) || null, gone = !!placeId && !at;

  // ── the ports of that place ──
  const outlets = useMemo(() => (at ? outletsOf(at.rack).sort((a, b) => a.pduName.localeCompare(b.pduName, undefined, { numeric: true }) || a.outlet - b.outlet) : []), [at?.rack, devices, statuses, empty]);   // eslint-disable-line react-hooks/exhaustive-deps
  const consoles = useMemo(() => consoleChoices({ devices: at ? devices : [], servers: moveServers(data.locations, data.hidden), rack: at?.rack, empty: empty?.kvm }), [at?.rack, devices, data.locations, data.hidden]);
  const ports = consoles.all, load = o => outletLoad(o.pduId, o.outlet, statuses);
  const outletId = outletChoice ?? (at && floorOutlet(outlets, at.u)?.value) ?? "", kvmId = kvmChoice ?? (at ? defaultKvm(consoles.own, at.u) : "");
  const outlet = outlets.find(o => o.value === outletId) || null, port = ports.find(p => p.value === kvmId) || null;
  const lostOutlet = at && outletId && !outlet ? lostWords("Outlet", outletId, { locations: data.locations }) : "";
  const lostPort = at && kvmId && !port ? lostWords("Port", kvmId, { locations: data.locations, kind: "kvm", others: ports.length > 0 }) : "";
  const problem = loading ? null : nameProblem(form.name, data.locations, data.removed), showProblem = problem && (touched || form.name.trim());

  const set = (field, value) => { setForm(f => ({ ...f, [field]: value })); setError(""); };
  function choose(id) { setPlace(id); setOutlet(null); setKvm(null); setError(""); }

  async function save() {
    setTouched(true);
    if (busyRef.current || loading || !can.operate) return;
    if (problem) { nameRef.current?.focus(); return; }
    if (!at || !outlet || lostPort) { partsRef.current?.querySelector(!at ? "[data-ask=place] input" : `[data-ask=${outlet ? "port" : "outlet"}] button`)?.focus(); return; }
    busyRef.current = true; setBusy(true); setError("");
    let added;
    try { added = await saveNewServer({ act, devices, rack: at.rack, floor: at.u, outlet, port, name: form.name, engineerId: form.owner || null, address: form.address }); }
    catch (err) { busyRef.current = false; setBusy(false); setError(err.message || String(err)); return; }
    busyRef.current = false;
    const where = `${at.words}, ${outlet.pduName} outlet ${outlet.outlet}${port ? `, ${port.kvmName} port ${port.port}` : ""}`;
    act.toast(added.notSaved.length ? `Added ${added.name} (${where}), but ${added.notSaved.join(" Also, ")}` : `Added ${added.name}: ${where}.`, { tone: added.notSaved.length ? "error" : "ok" });
    onAdded?.({ key: added.key, name: added.name, rack: at.rack, u: at.u });
    onClose?.();
    if (added.key) act.openServer(added.key);
  }
  function openExisting(key) {
    onClose?.();
    act.openServer(key);
  }

  const device = (list, name) => (new Set(list.map(name)).size === 1 ? ` of ${name(list[0])}` : "");
  const chips = (list, name, words, chosen, pick, watts = () => 0) => [...new Set(list.map(name))].map((group, _i, all) => <div key={group}>
    {all.length > 1 && <p className="k-dim pl-hint">{group}</p>}
    <PortChips label={`${words} of ${group}`} disabled={busy} isOn={p => p.value === chosen} onPick={p => pick(p.value)}
      ports={list.filter(x => name(x) === group).map(x => ({ value: x.value, port: x.outlet ?? x.port, words: `${group} ${x.outlet != null ? "outlet" : "port"} ${x.outlet ?? x.port}`, watts: watts(x) }))}/>
  </div>);
  return createPortal(<DialogFrame data-dialog="add-server" title={askedRack && !(blocked && read) ? <>Add a server to <bdi>{askedRack}</bdi></> : "Add a server"} wide busyRef={busyRef} initialRef={nameRef} onClose={onClose} onSubmit={save}
    error={error || null} actions={<><Btn disabled={busy} onClick={onClose}>Cancel</Btn><Btn type="submit" kind="go" data-action="add-server-save" disabled={busy || loading}>{busy ? "Adding" : "Add server"}</Btn></>}>
    <div ref={partsRef} className="pl-grid">
      <div className="pl-col">
        <div className="k-field"><label htmlFor={nameId}>Name</label>
          <input id={nameId} ref={nameRef} className="k-in" value={form.name} dir="auto" autoComplete="off" spellCheck={false} maxLength={80} placeholder="For example OPT52" disabled={busy}
            aria-invalid={showProblem ? true : undefined} aria-describedby={showProblem ? `${nameId}-says` : undefined} onChange={e => set("name", e.target.value)}/>
          {showProblem && <small id={`${nameId}-says`} className="k-bad" role="alert" dir="auto">{problem.text}{problem.key && <> <button type="button" className="k-lk" data-action="open-existing" onClick={() => openExisting(problem.key)}>Open {problem.name}</button></>}</small>}
        </div>
        <Field label="Owner"><select className="k-in" value={form.owner} disabled={busy || !data.engineers} onChange={e => set("owner", e.target.value)}>
          <option value="">No owner</option>{(data.engineers || []).filter(p => p.active).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select></Field>
        <Field label="Address to ping, optional"><input className="k-in" value={form.address} dir="auto" autoComplete="off" spellCheck={false} maxLength={253} disabled={busy} onChange={e => set("address", e.target.value)}/></Field>
      </div>
      <div className="pl-col" data-ask="place">
        {loading ? <p className={errors?.locations ? "k-warn" : "k-dim"} role="status">{errors?.locations ? <>The free places could not be read. <button type="button" className="k-lk" onClick={() => reload()}>Try again</button></> : "Reading the free places"}</p>
          : <>{!read && <p className="k-dim" role="status" data-add-reading="">Not every PDU was read yet, so more places may follow.</p>}
            {blocked && read && <p className="k-warn" role="status" data-add-blocked="asked">{blocked}{places.length > 0 && !/ then move it here\.$/.test(blocked) && " Choose a free place on another rack."}</p>}
            {places.length ? <PlaceChoice label="Free place" className="is-long" value={at?.id || ""} disabled={busy} onPick={choose} rows={places.map(p => ({ value: p.id, says: p.words }))}/>
              : read && <p className="k-warn" role="status">There is no free place for a server now.</p>}</>}
        {!loading && places.length > 0 && !at && (touched || gone) && <p className="k-bad" role="alert">{gone ? "That place is not free any more. Choose another one." : "Choose where it stands."}</p>}
        {!loading && read && not.length > 0 && <div className="k-dim pl-not" data-add-blocked="">{not.map(line => <p key={line}>{line}</p>)}</div>}
      </div>
      {at && <div className="pl-side" role="group" aria-label="Outlet that feeds it" data-ask="outlet"><p className="pl-label">{outlet ? `Outlet${device(outlets, o => o.pduName)} that feeds it` : `Which outlet${device(outlets, o => o.pduName)} feeds this floor?`}</p>
        {(lostOutlet || (touched && !outlet && !busy)) && <p className="k-bad pl-ask" role="alert" dir="auto">{lostOutlet || "Choose its outlet."}</p>}
        {chips(outlets, o => o.pduName, "Free outlets", outletId, setOutlet, load)}
        {outlet && outletChoice == null && <p className="k-dim pl-hint">{outletHint({ free: outlets, floor: at.u, rack: at.rack, chosen: outletId, own: false })}</p>}</div>}
      {at && <div className="pl-side" role="group" aria-label="Console port, optional" data-ask="port"><p className="pl-label">{ports.length ? `Console port${device(ports, p => p.kvmName)}, optional` : "Console port"}</p>
        {lostPort && <p className="k-bad pl-ask" role="alert" dir="auto">{lostPort} <button type="button" className="k-lk" onClick={() => setKvm("")}>Add it without a console port</button></p>}
        {ports.length ? chips(ports, p => p.kvmName, "Free ports", kvmId, v => setKvm(kvmId === v ? "" : v)) : <p className="k-dim">{rackLabel(at.rack)} has no {lostPort && "other "}free console port.</p>}</div>}
    </div>
  </DialogFrame>, document.body);
}
