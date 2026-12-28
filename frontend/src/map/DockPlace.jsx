// The details band of a place (map/Dock.jsx): a free floor, ready to take a new server; a storage shelf with its unit;
// a whole rack; or an address that names something that is not here.
import { useEffect, useMemo, useRef, useState } from "react";
import { addKvmPorts, addOutlets, defaultKvm, defaultOutlet, nameProblem } from "../server/addServerModel.js";
import { saveNewServer } from "../server/addServerSave.js";
import { useSearch } from "../shell/searchContext.js";
import { rackRef, TWIN_ENABLED } from "../twinLinks.js";
import { unitTypeText } from "../units/unitModel.js";
import { Btn, IconBtn, Mark, MenuBtn } from "../ui/kit.jsx";
import { Column, Links, Lk, useCopyLink, Who } from "./dockParts.jsx";
import { kw, many, wattsText } from "./mapModel.js";
import { floorTarget, targetOf } from "./selection.js";

// ── a free floor: the new server's facts, one per column; the wires on the map follow the chosen outlet and port ──
export function DockFree({ floor, map, lab, focusForm, onSelect, onSeat, onFill, onLabels, placeName }) {
  const { data, act, can } = lab;
  const rack = map.racks.find(r => r.name === floor.rack);
  const [form, setForm] = useState({ name: "", address: "", owner: "" });
  const [outletChoice, setOutlet] = useState(null), [portChoice, setPort] = useState(null);   // null: this floor's default
  const [state, setState] = useState({ busy: false, error: "", touched: false });
  const nameRef = useRef(null);
  const outlets = useMemo(() => addOutlets(data.devices, data.pduStatuses, floor.rack, data.locations?.empty_ports?.pdu), [data.devices, data.pduStatuses, data.locations, floor.rack]);
  const ports = useMemo(() => addKvmPorts(data.devices, floor.rack, data.locations?.empty_ports?.kvm), [data.devices, data.locations, floor.rack]);
  // What an outlet without a server's name does now, as the map draws it: one that draws power is in use by something.
  const kindOf = o => map.pduById.get(o.pduId)?.outlets.find(x => x.n === o.outlet)?.kind || "free";
  const unused = outlets.filter(o => kindOf(o) === "free");
  const outletId = outletChoice && outlets.some(o => o.value === outletChoice) ? outletChoice : defaultOutlet(unused.length ? unused : outlets, floor.n);
  const portId = portChoice != null && (portChoice === "" || ports.some(p => p.value === portChoice)) ? portChoice : defaultKvm(ports, floor.n);
  const outlet = outlets.find(o => o.value === outletId) || null, port = ports.find(p => p.value === portId) || null;
  useEffect(() => { onSeat({ outlet: outlet ? { pduId: outlet.pduId, n: outlet.outlet } : null, port: port ? { kvmId: port.kvmId, n: Number(port.port) } : null }); }, [outletId, portId]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (focusForm && can.operate) nameRef.current?.focus({ preventScroll: true }); }, [focusForm]);   // eslint-disable-line react-hooks/exhaustive-deps
  const problem = nameProblem(form.name, data.locations, data.removed), showProblem = problem && (state.touched || form.name.trim());
  const shared = map.pdus.find(p => p.racks.includes(floor.rack) && p.device.rack !== floor.rack);
  // Why nothing can be added here: a server is drawn on the rack of its outlet, so its PDU decides.
  const blocked = !rack?.pdus.length ? `${floor.rack} has no PDU, so a server here has no outlet. Add a PDU to it in Equipment first.`
    : outlets.length ? "" : shared ? `${floor.rack} has no PDU of its own (it shares ${shared.name} with ${shared.device.rack}). Add the server on ${shared.device.rack}, then move it here.`
    : `${floor.rack} has no free outlet that Lab Manager knows of.`;
  const set = (name, value) => { setForm(f => ({ ...f, [name]: value })); setState(s => ({ ...s, error: "" })); };
  async function save() {
    setState(s => ({ ...s, touched: true }));
    if (state.busy) return;
    if (problem || blocked || !outlet) { nameRef.current?.focus(); return; }
    setState({ busy: true, error: "", touched: true });
    try {
      const added = await saveNewServer({ act, devices: data.devices, rack: floor.rack, floor: floor.n, outlet, port, name: form.name, engineerId: form.owner || null, address: form.address });
      const where = `${placeName(floor.rack, floor.n)}, ${outlet.pduName} outlet ${outlet.outlet}${port ? `, ${port.kvmName} port ${port.port}` : ""}`;
      act.toast(added.notSaved.length ? `Added ${added.name} (${where}), but ${added.notSaved.join(" Also, ")}` : `Added ${added.name}: ${where}.`, { tone: added.notSaved.length ? "error" : "ok" });
      if (added.key) onSelect({ kind: "server", id: added.key });
    } catch (e) { setState({ busy: false, error: e.message || String(e), touched: true }); }
  }
  const units = floor.slot, place = { rack: floor.rack, u: floor.n, position: "", label: "" };
  const more = () => [
    can.operate && { id: "scan", label: "Scan a unit here", icon: "scan", onSelect: () => act.openDialog("scan-unit", { target: place }) },
    can.operate && { id: "unit", label: "Add a unit here", icon: "plus", onSelect: () => act.openDialog("add-unit", { rack: floor.rack, u: floor.n }) },
    units.length > 0 && { id: "label", label: "Print its shelf label", icon: "label", onSelect: () => onLabels({ rack: floor.rack, u: floor.n }) },
    { id: "rack", label: `Show ${floor.rack}`, icon: "racks", onSelect: () => onSelect({ kind: "rack", id: floor.rack }) },
  ];
  const who = rail => <Who name={placeName(floor.rack, floor.n)} rail={rail}>
    <p>Free</p>
    {units.length > 0 && <p>Here now: <Links items={units} onPick={u => act.open({ kind: u.kind, id: u.id })}/></p>}
    {state.error && <p role="alert" className="k-bad" dir="auto">{state.error}</p>}
    {blocked && can.operate && <p className="k-warn">{blocked}</p>}
  </Who>;
  if (!can.operate) return who(<MenuBtn icon="more" square label="More" items={more}/>);
  const SAYS = { anon: "draws power without a name", unknown: "no reading", named: "named" };
  const chips = (list, chosen, pick, device, number, kind = () => "") => {
    const groups = [...new Set(list.map(device))];
    return groups.map(name => <div key={name}>{groups.length > 1 && <p className="k-dim">{name}</p>}<div className="d-chips">{list.filter(x => device(x) === name).map(x => {
      const says = [x.label, SAYS[kind(x)]].filter(Boolean).join(", ");
      return <button key={x.value} type="button" data-kind={kind(x) || undefined} aria-pressed={chosen === x.value} disabled={state.busy} title={says || undefined} aria-label={`${name} ${number(x)}${SAYS[kind(x)] ? `, ${SAYS[kind(x)]}` : ""}`} onClick={() => pick(x.value)}>{number(x)}</button>;
    })}</div></div>);
  };
  const loads = outlets.filter(o => kindOf(o) === "anon").length;
  const enter = e => { if (e.key === "Enter") { e.preventDefault(); save(); } };
  return <>
    {who(<>
      <Btn icon="plus" kind="go" data-action="create-server" disabled={state.busy || !!blocked} onClick={save}>{state.busy ? "Adding" : "Add server"}</Btn>
      <Btn icon="move" data-action="move-here" onClick={() => onFill(floor)}>Move a server here</Btn>
      <MenuBtn icon="more" square label="More" items={more}/>
    </>)}
    <Column title="Name" className="d-free">
      <input ref={nameRef} className="k-in" dir="auto" aria-label="Name" maxLength={80} autoComplete="off" spellCheck={false} disabled={state.busy || !!blocked} value={form.name} aria-invalid={showProblem ? true : undefined} onChange={e => set("name", e.target.value)} onKeyDown={enter}/>
      {showProblem && <p role="alert" className="k-bad" dir="auto">{problem.text} {problem.key && !problem.removed && <Lk onClick={() => onSelect({ kind: "server", id: problem.key })}>Show it</Lk>}{problem.removed && <Lk onClick={() => act.open({ kind: "server", id: problem.key, sec: "full" })}>Open it</Lk>}</p>}
    </Column>
    <Column title="Address, optional" className="d-free">
      <input className="k-in" dir="auto" aria-label="Address to ping" maxLength={253} autoComplete="off" spellCheck={false} disabled={state.busy || !!blocked} value={form.address} onChange={e => set("address", e.target.value)} onKeyDown={enter}/>
    </Column>
    <Column title="Owner" className="d-free">
      <select className="k-in" aria-label="Owner" disabled={state.busy || !!blocked || !data.engineers} value={form.owner} onChange={e => set("owner", e.target.value)}>
        <option value="">No owner</option>{(data.engineers || []).filter(e => e.active).map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
      </select>
    </Column>
    <Column title={outlets.length ? `Free outlets${new Set(outlets.map(o => o.pduId)).size === 1 ? ` on ${outlets[0].pduName}` : ""}` : "No free outlet"} className="d-two d-free">{chips([...outlets].sort((a, b) => a.pduName.localeCompare(b.pduName, undefined, { numeric: true }) || a.outlet - b.outlet), outletId, setOutlet, o => o.pduName, o => o.outlet, kindOf)}
      {loads > 0 && <p className="k-dim d-hint">{kindOf(outlet || {}) === "anon" ? `Outlet ${outlet.outlet} draws power now` : `A ring: draws power without a name`}</p>}</Column>
    <Column title={ports.length ? `Console port${new Set(ports.map(p => p.kvmId)).size === 1 ? `, ${ports[0].kvmName}` : ""}` : "No free console port"} className="d-free">{chips(ports, portId, v => setPort(portId === v ? "" : v), p => p.kvmName, p => p.port)}</Column>
  </>;
}

// ── a storage shelf ──
export function DockShelf({ floor, lab, onLabels, placeName }) {
  const { act, can, data } = lab;
  const copyLink = useCopyLink();
  const [first, ...rest] = floor.slot, cooling = first?.kind === "cooling";
  const open = (entry, sec) => act.open({ kind: entry.kind, id: entry.id, ...(sec ? { sec } : {}) });
  const owner = first && !cooling ? data.owners?.[`item:${first.id}`] || "" : "";
  const place = { rack: floor.rack, u: floor.n, position: "", label: "" };
  const add = <>
    <Btn icon="scan" data-action="scan-unit" kind={first ? "" : "go"} onClick={() => act.openDialog("scan-unit", { target: place })}>Scan barcode</Btn>
    <Btn icon="plus" data-action="add-unit" onClick={() => act.openDialog("add-unit", { rack: floor.rack, u: floor.n })}>Add unit</Btn>
  </>;
  const more = () => [
    first && { id: "label", label: "Print its shelf label", icon: "label", onSelect: () => onLabels({ rack: floor.rack, u: floor.n }) },
    { id: "link", label: "Copy link", icon: "link", onSelect: () => copyLink(`open=floor:${encodeURIComponent(floor.key)}`, placeName(floor.rack, floor.n)) },
    first && { id: "delete", label: "Delete", icon: "trash", tone: "danger", disabled: !can.operate, note: can.operate ? undefined : "Needs the Operator role", onSelect: () => act.openDelete([{ kind: first.kind, id: first.id }]) },
  ];
  return <>
    <Who name={first?.name || placeName(floor.rack, floor.n)} rail={<>
      {first && <Btn icon="box" kind="go" data-action="open-unit" onClick={() => open(first)}>Open unit</Btn>}
      {first && can.operate && <Btn icon="move" data-action="move-unit" onClick={() => open(first, "move")}>Move</Btn>}
      {!first && can.operate && add}
      <MenuBtn icon="more" square className="d-more" label="More" items={more}/>
    </>}>
      <p>{first ? placeName(floor.rack, floor.n) : "Free"}</p>
      {first && <p className="k-dim">{cooling ? "Cooling unit" : unitTypeText(first.type)}{owner && <>, <span dir="auto">{owner}</span></>}</p>}
    </Who>
    {first && <>
      <Column title="P/N" className="d-two"><p className="d-f1 k-mono">{first.pn || "–"}</p></Column>
      <Column title="S/N" className="d-two" rail={can.operate && add}><p className="d-f1 k-mono">{first.sn || "–"}</p></Column>
      <Column title={rest.length ? `${many(rest.length, "more unit")} here` : "Notes"} className="d-two">{rest.length ? rest.map(u => <p key={u.id}><Lk dir="auto" onClick={() => open(u)}>{u.name}</Lk>{u.pn && <span className="k-dim"> {u.pn}</span>}</p>) : <p dir="auto">{first.item?.notes || <span className="k-dim">None</span>}</p>}</Column>
    </>}
  </>;
}

// ── a whole rack, or the storage ──
export function DockRack({ rack, map, lab, isStorage, onSelect, onLabels, placeName }) {
  const { act, can } = lab;
  const storage = isStorage(rack.name);
  const devices = [...(rack.pdus || []).map(id => map.pduById.get(id)), ...(rack.kvms || []).map(id => map.kvmById.get(id))].filter(Boolean);
  const free = rack.floors.find(f => !f.server && !f.slot.length) || rack.floors.find(f => !f.server);
  const used = storage ? rack.floors.filter(f => f.server || f.slot.length) : rack.floors;
  const more = () => [
    { id: "details", label: "All details", icon: "racks", onSelect: () => lab.open({ kind: "rack", id: rack.name, sec: "full" }) },
    { id: "equipment", label: "Its equipment as a list", icon: "table", onSelect: () => act.goTo("inventory", { params: { q: rack.name } }) },
    TWIN_ENABLED && !storage && { id: "3d", label: "Show in 3D", icon: "box", onSelect: () => act.showIn3d(rackRef(rack.name)) },   // the storage has no place in the 3D
  ];
  return <>
    <Who name={rack.name} rail={<>
      {can.operate && !storage && free && <Btn icon="plus" onClick={() => onSelect(floorTarget(free))}>Add server</Btn>}
      {can.operate && storage && free && <Btn icon="scan" kind="go" onClick={() => act.openDialog("scan-unit", { target: { rack: rack.name, u: free.n, position: "", label: "" }, floors: [0, ...rack.floors.map(f => f.n)] })}>Scan units in</Btn>}
      <Btn icon="label" onClick={() => onLabels({ rack: rack.name })}>Shelf labels</Btn>
      <MenuBtn icon="more" square className="d-more" label={`More for ${rack.name}`} items={more}/>
    </>}>
      {storage ? <p>{rack.used} of {rack.floors.length} shelves used</p> : <>
        <p>{kw(rack.watts)}{rack.partial && rack.watts != null && " at least"}{rack.shared && ", its PDU is shared"}, {rack.free ? many(rack.free, "free floor") : "no free floor"}</p>
        <p>{devices.length ? <Links items={devices} onPick={d => onSelect({ kind: "dev", id: d.id })}/> : "No PDU and no KVM"}</p>
        {rack.maintenance && <p className="k-warn">Its PDU is in maintenance</p>}
      </>}
    </Who>
    <section className="d-c d-list d-three"><h3>{storage ? "On the shelves" : "Floors"}</h3><div className="d-rows">{used.map(f => {
      const s = f.server, unit = f.slot[0];
      return <button key={f.key} type="button" className="d-row d-place" onClick={() => onSelect(targetOf(f))}><span className="k-dim">{f.n}</span><b className="k-cut" dir="auto">{s?.name || unit?.name || "Free"}</b><span className="k-cut" dir="auto">{s ? s.owner || (s.noOwner ? "No owner" : "") : unit?.pn || ""}</span><span>{s ? wattsText(s) : ""}</span></button>;
    })}</div></section>
    {rack.other.length > 0 && <section className="d-c d-list d-three"><h3>Saved outside its {storage ? "shelves" : "floors"}</h3><div className="d-rows">{rack.other.map(o => <button key={`${o.kind}:${o.id}`} type="button" className="d-row d-place" onClick={() => (o.kind === "server" ? onSelect({ kind: "server", id: o.id }) : act.open({ kind: o.kind, id: o.id }))}>
      <span className="k-dim">{o.at || "–"}</span><b className="k-cut" dir="auto">{o.name}</b><span className="k-cut">{o.kind === "server" ? "Server" : o.kind === "cooling" ? "Cooling unit" : unitTypeText(o.type)}</span><span>{o.at ? `U ${o.at}` : "Rack level"}</span></button>)}</div></section>}
  </>;
}

// ── an address that names something that is not here ──
export function DockMissing({ thing, lab, onClose }) {
  const { data } = lab;
  const { setQ } = useSearch();
  const removed = thing.what === "server" && (data.removed?.servers || []).find(r => r?.key === thing.name && r.active !== false);
  const reading = thing.what === "device" && !(data.devices || []).length;
  if (reading) return <Who name={thing.name}><p role="status">Reading the devices</p></Who>;
  return <Who mark={<Mark kind="none" size={18}/>} name={removed?.name || thing.name} rail={<>
    {removed && <Btn icon="restore" kind="go" onClick={() => lab.open({ kind: "server", id: thing.name, sec: "full" })}>Open its record</Btn>}
    <Btn icon="search" onClick={() => { onClose(); setQ(thing.name); }}>Search for it</Btn>
    <IconBtn icon="close" label="Close" onClick={onClose}/>
  </>}>
    <p role="status">{removed ? "This server was removed from the lab" : { server: "No server has this name now", device: "No PDU or KVM has this id now", rack: "No rack has this name now", floor: "There is no such floor" }[thing.what]}</p>
  </Who>;
}
