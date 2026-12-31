// The details band of a place (map/Dock.jsx): a free floor, ready to take a new server; a storage shelf with its unit;
// a whole rack; or an address that names something that is not here.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { floorName, rackLabel } from "../components/racks/floors.js";
import { floorOutlet } from "../components/racks/serverMove.js";
import { addOutlets, defaultKvm, nameProblem } from "../server/addServerModel.js";
import { saveNewServer } from "../server/addServerSave.js";
import { moveServers } from "../server/moveModel.js";
import { consoleChoices } from "../server/moveText.js";
import { renamedTo } from "../server/serverRecord.js";
import { useSearch } from "../shell/searchContext.js";
import { rackRef, TWIN_ENABLED } from "../twinLinks.js";
import { unitTypeText } from "../units/unitModel.js";
import { Btn, IconBtn, Mark, MenuBtn } from "../ui/kit.jsx";
import { ActBtn, Column, Links, Lk, NoEngineers, seenMonitors, UnitAway, useCopyLink, useFocusHold, Who } from "./dockParts.jsx";
import { kw, many, unitAway, unitFirst, unitName, unitRef, wattsText } from "./mapModel.js";
import { floorTarget, freeFloors, targetOf } from "./selection.js";

const ReadOnly = () => <p className="k-dim">Read only</p>;
const SAYS = { anon: "draws power without a name", unknown: "no reading", named: "named", dark: "switched off, without a name" };

// ── a free floor: the new server's facts, one per column; the wires on the map follow the chosen outlet and port ──
// The outlet is decided once: by its name on the PDU ("spare" with the floor's number), else by the person. Nobody else's
// change and no reading ever moves the choice, because the outlet saved here is the one Power switches later.
// draft (a ref): what is typed; it goes along to another free floor. onHold(key): the form holds text, so it stays when
// somebody else puts a server on this floor meanwhile (thing.taken).
export function DockFree({ floor, thing, map: mapNow, lab, focusForm, draft, onSelect, onSeat, onHold, onFill, onLabels }) {
  const { act, can } = lab;
  const [form, setForm] = useState(() => draft.current || { name: "", address: "", owner: "" });
  const [state, setState] = useState({ busy: false, error: "", touched: false });
  // While it is saved the band keeps the lab as it was: the lists that are read again have the new server already, and it
  // would be told that its name exists and its outlet is taken.
  const kept = useRef(null); if (!state.busy || !kept.current) kept.current = { data: lab.data, map: mapNow };
  const { data, map } = kept.current, rack = map.racks.find(r => r.name === floor.rack);
  const nameRef = useRef(null), hold = useFocusHold(state.busy);
  const outlets = useMemo(() => addOutlets(data.devices, data.pduStatuses, floor.rack, data.locations?.empty_ports?.pdu), [data.devices, data.pduStatuses, data.locations, floor.rack]);
  const { own, all: ports } = useMemo(() => consoleChoices({ devices: data.devices, servers: moveServers(data.locations, data.hidden), rack: floor.rack, empty: data.locations?.empty_ports?.kvm }), [data.devices, data.locations, data.hidden, floor.rack]);
  // undefined: not decided yet; "": none. An outlet that was chosen on the Power page is the one.
  const [outletId, setOutlet] = useState(() => (outlets.some(o => o.value === thing.outlet) ? thing.outlet : undefined)), [portId, setPort] = useState(undefined);
  // What an outlet without a server's name does now, as the map draws it: one that draws power is in use by something.
  const onMap = value => { const [, id, n] = /^(.*):(\d+)$/.exec(value || "") || []; return map.pduById.get(id)?.outlets.find(o => o.n === Number(n)) || null; };
  const kindOf = o => onMap(o?.value)?.kind || "free";
  const answered = (rack?.pdus || []).every(id => { const p = map.pduById.get(id); return !p?.enabled || p.reach !== "unknown"; });
  useEffect(() => { if (outletId === undefined && answered) setOutlet(floorOutlet(outlets, floor.n)?.value || ""); }, [answered]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (portId === undefined) setPort(defaultKvm(own, floor.n)); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const outlet = outlets.find(o => o.value === outletId) || null, port = ports.find(p => p.value === portId) || null;
  const taken = state.busy ? null : thing.taken || null, next = taken && freeFloors(map, floor.rack).find(f => f.key !== floor.key);
  // A choice that is not offered any more is said, never replaced.
  const lost = (id, chosen, word, now) => (!state.busy && id && !chosen ? `${word} ${/\d+$/.exec(id)[0]} ${now ? `was named ${now} meanwhile` : "is not free any more"}. Choose another ${word.toLowerCase()}.` : "");
  const gone = onMap(outletId), lostOutlet = lost(outletId, outlet, "Outlet", gone && (map.byKey.get(gone.serverKey)?.name || gone.label));
  const kvmPort = map.kvms.flatMap(k => k.ports.map(p => ({ ...p, value: `${k.id}:${p.n}` }))).find(p => p.value === portId);
  const lostPort = lost(portId, port, "Port", kvmPort && (map.byKey.get(kvmPort.serverKey)?.name || kvmPort.label));

  useEffect(() => { onSeat({ outlet: outlet ? { pduId: outlet.pduId, n: outlet.outlet } : null, port: port ? { kvmId: port.kvmId, n: Number(port.port) } : null }); }, [outlet?.value, port?.value]);   // eslint-disable-line react-hooks/exhaustive-deps
  const holds = !!(form.name.trim() || form.address.trim() || form.owner);
  useEffect(() => { onHold(holds ? floor.key : ""); }, [holds, floor.key, onHold]);
  useEffect(() => () => { onHold(""); onSeat({}); }, [onHold, onSeat]);
  useEffect(() => { if (focusForm && can.operate) nameRef.current?.focus({ preventScroll: true }); }, [focusForm]);   // eslint-disable-line react-hooks/exhaustive-deps

  const problem = nameProblem(form.name, data.locations, data.removed), showProblem = problem && (state.touched || form.name.trim());
  const shared = map.pdus.find(p => p.racks.includes(floor.rack) && p.device.rack !== floor.rack);
  // Why nothing can be added here: a server needs a free outlet of this rack's PDU, or of the one shared with it.
  const blocked = map.known.devices === false ? "The PDUs are not read yet, so it is not known which outlets are free."
    : !rack?.pdus.length ? `${floor.rack} has no PDU, so a server here has no outlet. Add a PDU to it in Equipment first.`
    : outlets.length || lostOutlet ? "" : `${shared ? `${shared.name}, which ${floor.rack} shares with ${shared.device.rack},` : floor.rack} has no free outlet that Lab Manager knows of.`;
  const set = (name, value) => { const now = { ...form, [name]: value }; draft.current = now; setForm(now); setState(s => ({ ...s, error: "" })); };
  async function save() {
    if (state.busy) return;
    setState(s => ({ ...s, touched: true }));
    if (blocked || taken) return;
    if (problem) { nameRef.current?.focus(); return; }
    if (!outlet || lostPort) { document.querySelector(`.dock [data-chips="${outlet ? "port" : "outlet"}"] button`)?.focus(); return; }
    hold();
    setState({ busy: true, error: "", touched: true });
    try {
      const added = await saveNewServer({ act, devices: data.devices, rack: floor.rack, floor: floor.n, outlet, port, name: form.name, engineerId: form.owner || null, address: form.address });
      const where = `${floorName(floor.rack, floor.n)}, ${outlet.pduName} outlet ${outlet.outlet}${port ? `, ${port.kvmName} port ${port.port}` : ""}`;
      act.toast(added.notSaved.length ? `Added ${added.name} (${where}), but ${added.notSaved.join(" Also, ")}` : `Added ${added.name}: ${where}.`, { tone: added.notSaved.length ? "error" : "ok" });
      draft.current = null; onHold("");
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
  const who = rail => <Who name={floorName(floor.rack, floor.n)} rail={rail}>
    {taken ? <p role="alert" className="k-warn"><span dir="auto">{taken.name}</span> was put on this floor meanwhile. {next ? <><Lk onClick={() => onSelect(floorTarget(next))}>Use {floorName(next.rack, next.n)}</Lk>; what you typed goes along.</> : "No other floor is free."}</p> : <p>Free</p>}
    {units.length > 0 && <p>Here now: <Links items={units.map(u => ({ ...u, name: unitName(u, units) }))} onPick={u => act.open({ kind: u.kind, id: u.id })}/></p>}
    {state.error && <p role="alert" className="k-bad" dir="auto">{state.error}</p>}
    {blocked && can.operate && <p className="k-warn">{blocked}</p>}
  </Who>;
  const menu = <MenuBtn icon="more" square className="d-more" label="More" items={more}/>;
  if (!can.operate) return who(<><ReadOnly/>{menu}</>);
  const chips = (list, what, chosen, pick, device, number, kind = () => "") => {
    const groups = [...new Set(list.map(device))];
    return groups.map(name => <div key={name}>{groups.length > 1 && <p className="k-dim">{name}</p>}<div className="d-chips" data-chips={what} role="group" aria-label={`${what === "port" ? "Ports" : "Outlets"} of ${name}`}>{list.filter(x => device(x) === name).map(x => {
      const says = [x.label, SAYS[kind(x)]].filter(Boolean).join(", ");
      return <button key={x.value} type="button" data-kind={kind(x) || undefined} aria-pressed={chosen === x.value} disabled={state.busy} title={says || undefined} aria-label={`${number(x)}${SAYS[kind(x)] ? `, ${SAYS[kind(x)]}` : ""}`} onClick={() => pick(x.value)}>{number(x)}</button>;
    })}</div></div>);
  };
  const pdus = new Set(outlets.map(o => o.pduId)).size, chosen = outlet && onMap(outlet.value), marked = kind => outlets.some(o => kindOf(o) === kind);
  const about = chosen?.kind === "anon" ? (chosen.watts == null ? `Outlet ${outlet.outlet} is on and has no name, and its power is not known` : `Outlet ${outlet.outlet} draws ${chosen.watts} W now: something runs on it`) : chosen?.kind === "dark" ? `Outlet ${outlet.outlet} was switched off, and nobody named it`
    : outlet ? "" : [marked("anon") && "a ring draws power without a name", marked("dark") && "a hatched one is off without a name"].filter(Boolean).join(", ");
  const enter = e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); save(); } };
  const off = state.busy || !!blocked;
  return <>
    {who(<>
      <Btn icon="plus" kind="go" data-action="create-server" disabled={off || !!taken} onClick={save}>{state.busy ? "Adding" : "Add server"}</Btn>
      {!taken && <Btn icon="move" data-action="move-here" onClick={() => onFill(floor)}>Move a server here</Btn>}
      {menu}
    </>)}
    <Column title="Name" className="d-free">
      <input ref={nameRef} className="k-in" dir="auto" aria-label="Name" maxLength={80} autoComplete="off" spellCheck={false} disabled={off} value={form.name} aria-invalid={showProblem ? true : undefined} onChange={e => set("name", e.target.value)} onKeyDown={enter}/>
      {showProblem && <p role="alert" className="k-bad" dir="auto">{problem.text} {problem.key && !problem.removed && <Lk onClick={() => onSelect({ kind: "server", id: problem.key })}>Show it</Lk>}{problem.removed && <Lk onClick={() => act.open({ kind: "server", id: problem.key, sec: "full" })}>Open it</Lk>}</p>}
    </Column>
    <Column title="Address, optional" className="d-free">
      <input className="k-in" dir="auto" aria-label="Address to ping" maxLength={253} autoComplete="off" spellCheck={false} disabled={off} value={form.address} onChange={e => set("address", e.target.value)} onKeyDown={enter}/>
    </Column>
    <Column title="Owner" className="d-free">
      <select className="k-in" aria-label="Owner" disabled={off || !data.engineers} value={form.owner} onChange={e => set("owner", e.target.value)}>
        <option value="">No owner</option>{(data.engineers || []).filter(e => e.active).map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
      </select>
      <NoEngineers/>
    </Column>
    <Column title={!outlets.length ? "No free outlet" : outlet ? `Free outlets${pdus === 1 ? ` on ${outlets[0].pduName}` : ""}` : `Which outlet${pdus === 1 ? ` of ${outlets[0].pduName}` : ""} feeds this floor?`} className="d-two d-free d-ask">
      {(lostOutlet || !outlet && state.touched && outlets.length > 0) && <p role="alert" className="k-bad">{lostOutlet || "Choose its outlet first."}</p>}
      {chips([...outlets].sort((a, b) => a.pduName.localeCompare(b.pduName, undefined, { numeric: true }) || a.outlet - b.outlet), "outlet", outletId, setOutlet, o => o.pduName, o => o.outlet, kindOf)}
      {about && <p className="k-dim d-hint">{about[0].toUpperCase() + about.slice(1)}</p>}</Column>
    <Column title={!ports.length ? "No free console port" : new Set(ports.map(p => p.kvmId)).size === 1 ? `Port of ${ports[0].kvmName}` : "Console port"} className="d-free">
      {lostPort && <p role="alert" className="k-bad">{lostPort}</p>}
      {chips(ports, "port", portId, v => setPort(portId === v ? "" : v), p => p.kvmName, p => p.port)}</Column>
  </>;
}

// ── a storage shelf ──
export function DockShelf({ floor, thing, map, lab, onSelect, onLabels }) {
  const { act, can, data } = lab, unread = map.known.units ? "" : "The units are not read yet";
  const copyLink = useCopyLink();
  const all = unitFirst(floor.slot, thing?.unit), away = unread ? null : unitAway(map, all, thing?.unit);      // the one that was searched for comes first
  const [first, ...rest] = away ? [undefined, ...all] : all, cooling = first?.kind === "cooling";
  const open = (entry, sec) => act.open({ kind: entry.kind, id: entry.id, ...(sec ? { sec } : {}) });
  const owner = first && !cooling ? data.owners?.[`item:${first.id}`] || "" : "";
  const place = { rack: floor.rack, u: floor.n, position: "", label: "" };
  // The first unit on a shelf draws these two in another column, and the last one that leaves draws them back. The one that
  // had the focus has it there too: React tells no blur of a button that is taken away, so held still names it.
  const held = useRef(""), hold = { onFocus: e => { held.current = e.currentTarget.dataset.action; }, onBlur: () => { held.current = ""; } };
  useLayoutEffect(() => {
    if (held.current && document.activeElement === document.body) document.querySelector(`.dock [data-action="${held.current}"]`)?.focus({ preventScroll: true });
  }, [!first]);                                    // eslint-disable-line react-hooks/exhaustive-deps
  const add = <>
    <ActBtn icon="scan" data-action="scan-unit" kind={first || unread ? "" : "go"} why={unread} {...hold} onClick={() => act.openDialog("scan-unit", { target: place })}>Scan barcode</ActBtn>
    <ActBtn icon="plus" data-action="add-unit" why={unread} {...hold} onClick={() => act.openDialog("add-unit", { rack: floor.rack, u: floor.n })}>Add unit</ActBtn>
  </>;
  const list = rest.map(u => <p key={u.id}><Lk dir="auto" onClick={() => open(u)}>{u.name}</Lk>{(u.sn || u.pn) && <span className="k-dim"> {u.sn ? `S/N ${u.sn}` : u.pn}</span>}</p>);
  const more = () => [
    first && { id: "label", label: "Print its shelf label", icon: "label", onSelect: () => onLabels({ rack: floor.rack, u: floor.n, unit: unitRef(first) }) },
    { id: "link", label: "Copy link", icon: "link", onSelect: () => copyLink(`open=floor:${encodeURIComponent(floor.key)}${first && thing?.unit ? `&unit=${encodeURIComponent(unitRef(first))}` : ""}`, floorName(floor.rack, floor.n)) },
    first && { id: "delete", label: "Delete", icon: "trash", tone: "danger", disabled: !can.operate, note: can.operate ? undefined : "Needs the Operator role", onSelect: () => act.openDelete([{ kind: first.kind, id: first.id }]) },
  ];
  return <>
    <Who name={first?.name || floorName(floor.rack, floor.n)} rail={<>
      {first && <Btn icon="box" kind="go" data-action="open-unit" onClick={() => open(first)}>Open unit</Btn>}
      {first && can.operate && <Btn icon="move" data-action="move-unit" onClick={() => open(first, "move")}>Move</Btn>}
      {!first && can.operate && add}
      {!can.operate && <ReadOnly/>}
      <MenuBtn icon="more" square className="d-more" label="More" items={more}/>
    </>}>
      {!(away && rest.length > 0) && <p>{first ? floorName(floor.rack, floor.n) : unread || "Free"}</p>}
      {away && <UnitAway away={away} unit={thing.unit} word="shelf" onSelect={onSelect}/>}
      {first && <p className="k-dim">{cooling ? "Cooling unit" : unitTypeText(first.type)}{owner && <>, <span dir="auto">{owner}</span></>}</p>}
    </Who>
    {first && <>
      <Column title="P/N" className="d-two"><p className="d-f1 k-mono">{first.pn || "–"}</p></Column>
      <Column title="S/N" className="d-two" rail={can.operate && add}><p className="d-f1 k-mono">{first.sn || "–"}</p></Column>
      <Column title={rest.length ? `${many(rest.length, "more unit")} here` : "Notes"} className="d-two">{rest.length ? list : <p dir="auto">{first.item?.notes || <span className="k-dim">None</span>}</p>}</Column>
    </>}
    {away && rest.length > 0 && <Column title={`${many(rest.length, "unit")} here`} className="d-two">{list}</Column>}
  </>;
}

// ── a whole rack, or the storage ──
// The number that was saved for what stands on none of its floors; 0 for none. A server that nobody placed is only counted
// on above the floors (auto), and that number changes when another name is added, so it is not shown.
const savedAt = o => (o.server?.auto ? 0 : o.at);
export function DockRack({ rack, map, lab, isStorage, onSelect, onAddServer, onLabels }) {
  const { act, can } = lab;
  const storage = isStorage(rack.name);
  const devices = [...(rack.pdus || []).map(id => map.pduById.get(id)), ...(rack.kvms || []).map(id => map.kvmById.get(id))].filter(Boolean);
  const free = rack.floors.find(f => !f.server && !f.slot.length) || rack.floors.find(f => !f.server);
  const scanIn = u => act.openDialog("scan-unit", { target: { rack: rack.name, u, position: "", label: "" }, floors: [0, ...rack.floors.map(f => f.n)] });
  // A row for every floor, and one more for each further server that stands on it.
  const rows = (storage ? rack.floors.filter(f => f.server || f.slot.length) : rack.floors).flatMap(f => (f.server ? [f.server, ...f.more].map(s => ({ f, s })) : [{ f, s: null }]));
  const more = () => [
    { id: "details", label: "All details", icon: "racks", onSelect: () => lab.open({ kind: "rack", id: rack.name, sec: "full" }) },
    can.operate && !storage && { id: "scan", label: "Scan units in", icon: "scan", onSelect: () => scanIn(free?.n || 1) },
    { id: "equipment", label: "Its equipment as a list", icon: "table", onSelect: () => act.goTo("inventory", { params: { rack: rack.name } }) },
    TWIN_ENABLED && !storage && { id: "3d", label: "Show in 3D", icon: "box", onSelect: () => act.showIn3d(rackRef(rack.name)) },   // the storage has no place in the 3D
  ];
  return <>
    <Who name={rackLabel(rack.name)} rail={<>
      {can.operate && !storage && free && <Btn icon="plus" onClick={() => onAddServer(free)}>Add server</Btn>}
      {can.operate && storage && free && <Btn icon="scan" kind="go" onClick={() => scanIn(free.n)}>Scan units in</Btn>}
      {!can.operate && <ReadOnly/>}
      <Btn icon="label" onClick={() => onLabels({ rack: rack.name })}>Shelf labels</Btn>
      <MenuBtn icon="more" square className="d-more" label={`More for ${rackLabel(rack.name)}`} items={more}/>
    </>}>
      {storage ? <p>{rack.used == null ? "The units are not read yet" : `${rack.used} of ${rack.floors.length} shelves used`}</p> : <>
        <p>{kw(rack.watts)}{rack.partial && rack.watts != null && " at least"}{rack.shared && ", its PDU is shared"}, {rack.free ? many(rack.free, "free floor") : "no free floor"}</p>
        <p>{devices.length ? <Links items={devices} onPick={d => onSelect({ kind: "dev", id: d.id })}/> : map.known.devices === false ? "Its PDUs and KVMs are not read yet" : "No PDU and no KVM"}</p>
        {rack.maintenance && <p className="k-warn">Its PDU is in maintenance</p>}
      </>}
    </Who>
    <section className="d-c d-list d-three"><h3>{storage ? "On the shelves" : "Floors"}</h3><div className="d-rows">{rows.map(({ f, s }) => {
      const unit = f.slot[0];
      return <button key={s ? `${f.key}:${s.key}` : f.key} type="button" className="d-row d-place" onClick={() => onSelect(s ? { kind: "server", id: s.key } : targetOf(f))}><span className="k-dim">{f.n}</span><b className="k-cut" dir="auto">{s?.name || unit?.name || "Free"}</b><span className="k-cut" dir="auto">{s ? s.owner || (s.noOwner ? "No owner" : "") : unit?.pn || ""}</span><span>{s ? wattsText(s) : ""}</span></button>;
    })}</div></section>
    {rack.other.length > 0 && <section className="d-c d-list d-three"><h3>Without a {storage ? "shelf" : "floor"}</h3><div className="d-rows">{rack.other.map(o => <button key={`${o.kind}:${o.id}`} type="button" className="d-row d-place" onClick={() => (o.kind === "server" ? onSelect({ kind: "server", id: o.id }) : act.open({ kind: o.kind, id: o.id }))}>
      <span className="k-dim">{savedAt(o) || "–"}</span><b className="k-cut" dir="auto">{o.name}</b><span className="k-cut">{o.kind === "server" ? "Server" : o.kind === "cooling" ? "Cooling unit" : unitTypeText(o.type)}</span><span>{savedAt(o) ? `U ${savedAt(o)}` : o.kind === "server" ? `No ${storage ? "shelf" : "floor"}` : storage ? "Whole storage" : "Whole rack"}</span></button>)}</div></section>}
  </>;
}

// ── an address that names something that is not here ──
export function DockMissing({ thing, lab, onSelect, onClose }) {
  const { data } = lab;
  const { setQ } = useSearch();
  const removed = thing.what === "server" && (data.removed?.servers || []).find(r => r?.key === thing.name && r.active !== false);
  const renamed = thing.what === "server" && !removed ? renamedTo(seenMonitors.get(thing.name), thing.name, data.monitoring?.targets) : null;
  const reading = thing.what === "device" && !(data.devices || []).length;
  if (reading) return <Who name={thing.name}><p role="status">Reading the devices</p></Who>;
  return <Who mark={<Mark kind="none" size={18}/>} name={removed?.name || thing.name} rail={<>
    {removed && <Btn icon="restore" kind="go" onClick={() => lab.open({ kind: "server", id: thing.name, sec: "full" })}>Open its record</Btn>}
    {renamed && <Btn icon="server" kind="go" data-action="open-renamed" onClick={() => onSelect({ kind: "server", id: renamed.key })}>Open <bdi>{renamed.name}</bdi></Btn>}
    {thing.what !== "floor" && !renamed && <Btn icon="search" onClick={() => setQ(thing.name)}>Search for it</Btn>}
    <IconBtn icon="close" label="Close" onClick={() => onClose()}/>
  </>}>
    <p role="status">{renamed ? <>Renamed to <bdi>{renamed.name}</bdi></> : removed ? "This server was removed from the lab" : { server: "No server has this name now", device: "No PDU or KVM has this id now", rack: "No rack has this name now", floor: "There is no such floor" }[thing.what]}</p>
  </Who>;
}
