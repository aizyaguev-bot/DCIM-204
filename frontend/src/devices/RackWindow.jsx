// open=rack:<name>: the window of a rack or of a storage: its power, its consoles, and what is on every floor or shelf,
// with the way to put something there. Admins edit it (name, floors or shelves) and delete it.
// Everything is read from the one model of the lab (map/mapModel.js), like the map and the band under it.
// Props: { target: { kind: "rack", id: <rack name>, sec? }, onClose }
import { useEffect, useMemo, useRef, useState } from "react";
import { MAIN_STORAGE } from "../api/inventory.js";
import { rackLabel } from "../components/racks/floors.js";
import ScanUnitDialog from "../components/racks/ScanUnitDialog.jsx";
import { Lk, useCopyLink } from "../map/dockParts.jsx";
import { buildMap, wattsText } from "../map/mapModel.js";
import ShelfLabels from "../map/ShelfLabels.jsx";
import { Section } from "../server/sections/parts.jsx";
import { TWIN_ENABLED, rackRef } from "../twinLinks.js";
import { Btn, cx, Mark, MenuBtn } from "../ui/kit.jsx";
import AddUnitDialog from "../units/AddUnitDialog.jsx";
import DeletedNotice from "../units/DeletedNotice.jsx";
import { useDeletedEntry } from "../units/deletedList.js";
import { typeWords } from "../units/unitText.js";
import { useLabWindow } from "../window/labWindowContext.js";
import WindowShell from "../window/WindowShell.jsx";
import { NEEDS_ADMIN } from "./deviceModel.js";
import EditRackDialog from "./EditRackDialog.jsx";
import { kvmLine, pduLine, rackOf, rackWords, ranges, serverMark, wiresOf } from "./rackModel.js";
import "./devices.css";

export default function RackWindow({ target, onClose }) {
  const { data, act, can, open } = useLabWindow();
  const copyLink = useCopyLink();
  const map = useMemo(() => buildMap(data, { operate: can.operate }), [data, can.operate]);
  const found = useMemo(() => rackOf(map, target.id), [map, target.id]);
  const [dialog, setDialog] = useState(null);                // { type: "edit" | "scan" | "add" | "labels", n }
  const seen = useRef(null), renaming = useRef(false);       // while it gets its new name, the window keeps what it showed
  if (found) seen.current = found;
  const rack = found || (renaming.current ? seen.current : null);
  const read = map.ready && (data.devices || []).length > 0;
  const deleted = useDeletedEntry("rack", target.id, !rack && read ? "gone" : null);

  // sec=delete (a link) opens its dialog once; nothing is applied by itself.
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || !rack) return;
    asked.current = true;
    if (target.sec === "delete" && can.admin) act.openDelete([{ kind: "rack", id: rack.name }]);
  }, [!!rack]);   // eslint-disable-line react-hooks/exhaustive-deps

  if (!rack) {
    const [entry] = deleted, choices = [...map.racks, ...map.storages].map(r => ({ id: r.name, name: rackLabel(r.name) }));
    return <WindowShell kind="rack" name={rackLabel(target.id)} onClose={onClose} can={{ operate: false, admin: false }} readOnlyText="" mark="none" state={{ word: !read ? "Reading the rack" : entry ? "Deleted" : "Not found", tone: "unknown" }}>
      {read && <DeletedNotice deleted={deleted} canRestore={can.admin} act={act} noun="rack" choices={choices} onOpen={id => open({ kind: "rack", id }, { replace: true })}
        fallback={seen.current ? "It is no longer in the lab." : "No rack has this name now."}/>}
    </WindowShell>;
  }

  const { name, storage } = rack, label = rackLabel(name), words = rackWords(rack), word = storage ? "shelf" : "floor", free = rack.floors.find(f => !f.server && !f.slot.length) || rack.floors.find(f => !f.server);
  const show = target_ => act.showOnRacks(name, target_), showRack = () => show({ kind: "rack", id: name });
  const openThing = entry => act.open(entry.kind === "server" ? { kind: "server", id: entry.id } : { kind: entry.kind, id: entry.id });
  const place = n => ({ rack: name, u: n, position: "", label: "" });
  const floorMenu = f => () => [
    can.operate && !storage && !f.server && { id: "server", label: "Add a server", icon: "server", onSelect: () => act.openAddServer({ rack: name, shelf: f.n }) },
    can.operate && { id: "scan", label: "Scan units in", icon: "scan", onSelect: () => setDialog({ type: "scan", n: f.n }) },
    can.operate && { id: "unit", label: "Add a unit", icon: "plus", onSelect: () => setDialog({ type: "add", n: f.n }) },
    { id: "map", label: "Show on the map", icon: "map", onSelect: () => show({ kind: "floor", id: f.key }) },
  ];
  const more = [
    can.operate && { id: "unit", label: "Add a unit", icon: "plus", onSelect: () => setDialog({ type: "add", n: 0 }) },
    { id: "map", label: "Show on the map", icon: "map", anyone: true, onSelect: showRack },
    { id: "labels", label: "Shelf labels", icon: "label", anyone: true, onSelect: () => setDialog({ type: "labels" }) },
    !can.admin && can.operate && { id: "edit", label: "Edit", icon: "edit", disabled: true, title: NEEDS_ADMIN },
    { id: "equipment", label: "Its equipment as a list", icon: "table", anyone: true, onSelect: () => act.goTo("inventory", { params: { rack: name } }) },
    TWIN_ENABLED && !storage && { id: "3d", label: "Show in 3D", icon: "box", anyone: true, onSelect: () => act.showIn3d(rackRef(name)) },
    { id: "link", label: "Copy link", icon: "link", anyone: true, onSelect: () => copyLink(`open=rack:${encodeURIComponent(name)}`, label) },
  ];
  const empty = storage ? rack.floors.filter(f => !f.server && !f.slot.length).map(f => f.n) : [];

  return <WindowShell kind="rack" name={label} can={can} onClose={onClose} mark={words.tone === "off" ? "none" : null} state={{ word: words.word, tone: words.tone }} facts={words.facts}
    tools={<Btn size="sm" icon="map" className="sv-map" data-action="show-on-map" onClick={showRack}>Show on the map</Btn>}
    bar={<>
      {!storage && free && <Btn icon="plus" data-action="add-server" onClick={() => act.openAddServer({ rack: name, shelf: free.n })}>Add server</Btn>}
      <Btn icon="scan" data-action="scan-units" onClick={() => setDialog({ type: "scan", n: storage ? free?.n || 0 : free?.n || 1, choose: true })}>Scan units in</Btn>
      {can.admin && <Btn icon="edit" data-action="edit-rack" disabled={name === MAIN_STORAGE} title={name === MAIN_STORAGE ? "Main storage keeps its name and its shelves" : undefined} onClick={() => setDialog({ type: "edit" })}>Edit</Btn>}
    </>}
    more={more} deleteTarget={{ kind: "rack", id: name }} deleteRole="admin">
    {(rack.pdus.length > 0 || !storage) && <Section title="Power" id="power">
      {!rack.pdus.length && <p className="k-dim">{rack.wired ? "No PDU feeds it, so a server here has no outlet" : "The PDUs are not read yet"}</p>}
      {rack.pdus.map(pdu => { const line = pduLine(pdu, name); return <div key={pdu.id} className="dv-of"><div className="sv-line dv-wire">
        <span className="dv-wrap"><Lk dir="auto" onClick={() => act.open({ kind: "dev", id: pdu.id })}>{pdu.name}</Lk>{line.trouble && <Trouble of={line.trouble}/>}<span>{line.load}</span><span>{line.amps}</span></span><span>{line.free}</span></div>
        {line.shared && <p className="k-dim">{line.shared}</p>}</div>; })}
    </Section>}
    {rack.kvms.length > 0 && <Section title="Consoles" id="consoles">
      {rack.kvms.map(kvm => { const line = kvmLine(kvm, name); return <div key={kvm.id} className="sv-line dv-wire">
        <span className="dv-wrap"><Lk dir="auto" onClick={() => act.open({ kind: "dev", id: kvm.id })}>{kvm.name}</Lk>{line.trouble && <Trouble of={line.trouble}/>}{line.place && <span className="k-dim">{line.place}</span>}</span><span>{line.free}</span></div>; })}
    </Section>}
    {!storage && rack.floors.map(f => <Section key={f.key} title={`Floor ${f.n}`} id={`floor-${f.n}`} className="dv-floor">
      <div className="dv-on"><div className="sv-line">{f.server ? <><Server of={f.server} main onOpen={act.openServer}/><span dir="auto" className={cx(!f.server.owner && "k-dim")}>{f.server.owner || (f.server.noOwner ? "No owner" : "")}</span><span className="sv-end dv-num">{wattsText(f.server)}</span></>
        : <><span className="sv-value k-dim">Free</span>{can.operate && <Btn size="sm" className="sv-end" onClick={() => act.openAddServer({ rack: name, shelf: f.n })}>Add server</Btn>}</>}</div>
        <MenuBtn icon="more" kind="quiet" size="sm" square label={`More for floor ${f.n}`} items={floorMenu(f)}/></div>
      {f.server && <p className="k-dim">{wiresOf(f.server)}</p>}
      {f.more.map(s => <div key={s.key} className="sv-line"><Server of={s} onOpen={act.openServer}/><span dir="auto" className="k-dim">{s.owner || (s.noOwner ? "No owner" : "")}</span><span className="sv-end dv-num">{wattsText(s)}</span></div>)}
      <Things list={f.slot} owners={!f.server} onOpen={openThing}/>
    </Section>)}
    {storage && <Section title="Shelves" id="shelves">
      {!rack.read ? <p className="k-dim">Its units are not read yet</p> : !rack.floors.length && <p className="k-dim">Nothing is recorded in it</p>}
      <ol className="dv-shelves">{rack.floors.filter(f => f.server || f.slot.length).map(f => <li key={f.key}><span className="dv-n">{f.n}</span>
        <div>{[f.server, ...f.more].filter(Boolean).map(s => <div key={s.key} className="sv-line"><Server of={s} onOpen={act.openServer}/><span className="k-dim">Server</span></div>)}<Things list={f.slot} owners={!f.server} onOpen={openThing}/></div>
        <MenuBtn icon="more" kind="quiet" size="sm" square label={`More for shelf ${f.n}`} items={floorMenu(f)}/></li>)}</ol>
      {rack.read && empty.length > 0 && <p className="k-dim">{empty.length === rack.floors.length ? `All ${empty.length} are free` : `${empty.length === 1 ? "Shelf" : "Shelves"} ${ranges(empty)} ${empty.length === 1 ? "is" : "are"} free`}</p>}
    </Section>}
    {rack.other.length > 0 && <Section title={`On no ${word}`} id="other">
      {rack.other.map(o => <div key={`${o.kind}:${o.id}`} className="sv-line"><Lk dir="auto" onClick={() => openThing(o)}>{o.name}</Lk><span className="k-dim">{o.kind === "server" ? "Server" : o.kind === "cooling" ? "Cooling unit" : typeWords(o.type)}</span>{o.kind === "unit" && o.owner && <span dir="auto">{o.owner}</span>}<span className="sv-end k-dim">{o.at && !o.server?.auto ? `Saved at U ${o.at}` : o.kind === "server" ? `No ${word}` : storage ? "Whole storage" : "Whole rack"}</span></div>)}
    </Section>}
    {dialog?.type === "edit" && can.admin && <EditRackDialog rack={rack} onClose={() => setDialog(null)} onRenaming={on => { renaming.current = on; }} onRenamed={(from, to) => {
      // Its window follows the name (Undo too), when it is still the one that is open.
      if (new URLSearchParams(window.location.search).get("open") !== `rack:${from}`) return;
      open({ kind: "rack", id: to, ...(target.sec === "full" ? { sec: "full" } : {}) }, { replace: true });
    }}/>}
    {dialog?.type === "labels" && <ShelfLabels scope={{ rack: name }} onClose={() => setDialog(null)}/>}
    {dialog?.type === "add" && can.operate && <AddUnitDialog rack={name} u={dialog.n} onClose={() => setDialog(null)} onAdded={() => setDialog(null)}/>}
    {dialog?.type === "scan" && can.operate && <ScanUnitDialog target={place(dialog.n)} floorChoices={dialog.choose ? [0, ...(rack.floors.length ? rack.floors.map(f => f.n) : Array.from({ length: storage ? 16 : 4 }, (_, i) => i + 1))] : null}
      onClose={() => setDialog(null)} onItemsChanged={() => { act.reload(["inventory"]); }} onToast={(text, tone, undo) => act.toast(text, { tone: tone === "error" ? "error" : "ok", undo: undo || null })}/>}
  </WindowShell>;
}

// A server's name, with its mark and word when it does not answer, was not checked, or is off.
function Server({ of, main = false, onOpen }) {
  const mark = serverMark(of);
  return <span className="dv-srv">{mark && <Mark kind={mark.kind} size={main ? 13 : 11}/>}<Lk dir="auto" className={main ? "k-lk dv-main" : undefined} onClick={() => onOpen(of.key)}>{of.name}</Lk>{mark?.word && <span className={mark.tone === "bad" ? "k-bad" : "k-warn"} title={of.status.detail}>{mark.word}</span>}</span>;
}
const Trouble = ({ of }) => <span className={of.tone === "bad" ? "k-bad" : of.tone === "warn" ? "k-warn" : "k-dim"}>{of.word}</span>;

// The units and cooling units of a floor: name, then what identifies them. owners: no server stands there, so each unit has
// an owner of its own.
function Things({ list, owners = false, onOpen }) {
  return list.length ? <ul className="dv-things">{list.map(t => <li key={`${t.kind}:${t.id}`}><Lk dir="auto" onClick={() => onOpen(t)}>{t.name}</Lk>
    {t.kind === "cooling" ? <span className="k-dim">Cooling unit</span> : <>{t.pn && <span><small>P/N</small> <code>{t.pn}</code></span>}{t.sn && <span><small>S/N</small> <code>{t.sn}</code></span>}{!t.pn && !t.sn && <span className="k-dim">{typeWords(t.type)}</span>}{owners && t.owner && <span dir="auto">{t.owner}</span>}</>}</li>)}</ul> : null;
}
