// The band at the bottom of the Power page. While nothing is chosen: what a person decides from (where a new unit fits,
// what draws power without a name, who draws the most, maintenance). Else everything about the chosen outlet or PDU, or
// what a filter or the search leaves. Built from the parts of the Lab page's band (map/dockParts.jsx, map/dock.css);
// its columns stand under the outlets above them (power.css).
import { useEffect, useRef, useState } from "react";
import { api, errorMessage } from "../api/client.js";
import { labelMoveHints, serverIdentity } from "../api/locations.js";
import { chooseRenames, knownIdentities, renameCandidates } from "../api/renameEverywhere.js";
import MaintenanceColumn, { maintenanceText, shortTime } from "../components/MaintenanceColumn.jsx";
import { useRenameEverywhere } from "../components/RenameEverywhereDialog.jsx";
import { floorName, placeWord, rackLabel } from "../components/racks/floors.js";
import { useMediaQuery } from "../components/racks/hooks.js";
import { notSent } from "../deviceNames.js";
import { ActBtn, Column, Links, Lk, Who } from "../map/dockParts.jsx";
import { freeText, kw, many, racksText, shortPdu } from "../map/mapModel.js";
import { portNameEffect, undoPortName } from "../map/portName.js";
import { floorTarget } from "../map/selection.js";
import { maintenanceWhy, NEEDS_OPERATOR, outletWhy, turnOnAllWhy } from "../outletRules.js";
import { Btn, IconBtn, Mark, MenuBtn } from "../ui/kit.jsx";
import { ampsText, climate, connectList, consumers, floorsFor, loadsText, logEntry, MAINTENANCE, nameField, outletId, outletName, outletReading, outletSays, outletWord, ownName, pduState, ranges, spareWatts, whole } from "./powerModel.js";
import "../map/dock.css";

const TONE = { bad: "k-bad", warn: "k-warn" };
const READ_ONLY = "Read only: switching and naming need the Operator role.";
const nativeUrl = device => (device?.ip ? `https://${device.ip}` : null);
const capital = word => word[0].toUpperCase() + word.slice(1);

// pick: what is chosen (powerModel.js pickOf); found: what a filter or the search leaves, or null; at: the result the
// keyboard is on; select(focus, { mouse }): choose an outlet, a PDU or the maintenance view.
export default function PowerBand(props) {
  const { pick, found, map, lab, maintenanceError, onClose } = props;
  const names = new Map(map.pdus.map(p => [String(p.id), p.name]));
  const log = (lab.data.maintenance?.log || []).map((e, i) => ({ id: `${e.at}:${i}`, at: e.at, by: e.by, ...logEntry(e, names.get(String(e.device_id))) }));
  const why = maintenanceWhy(lab.data.maintenance, { operate: lab.can.operate }), ready = !!lab.data.maintenance;
  // needs: nobody can do it now, because the server knows no password. whyOf: why it cannot be done to one PDU.
  const maintenance = { log, error: maintenanceError, ready, why, needs: ready && lab.can.operate ? why : "", whyOf: pdu => maintenanceWhy(lab.data.maintenance, { operate: lab.can.operate, pdu }) };
  const shared = { ...props, maintenance };
  const kind = pick?.kind || (found ? "found" : "overview");
  const box = useRef(null), shown = pick ? pick.o ? outletId(pick.pdu.id, pick.o.n) : pick.pdu?.id || kind : "";
  useEffect(() => { if (box.current) box.current.scrollTop = 0; }, [shown]);      // the phone's sheet starts at its top again
  const says = { outlet: "Details of the outlet", pdu: "Details of the PDU", maintenance: "Maintenance", missing: "Not found", found: "Outlets found", overview: "What to look at" }[kind];
  return <section ref={box} className="dock pw-dock" data-dock={kind} aria-label={says}>
    {kind === "outlet" ? <OutletView key={outletId(pick.pdu.id, pick.o.n)} {...shared} pdu={pick.pdu} o={pick.o}/>
      : kind === "pdu" ? <PduView key={pick.pdu.id} {...shared} pdu={pick.pdu}/>
      : kind === "maintenance" ? <Maintenance {...shared}/>
      : kind === "missing" ? <Who name="Not found" rail={<Btn onClick={onClose}>Show all PDUs</Btn>}><p>This PDU is not in the lab any more.</p></Who>
      : kind === "found" ? <Found {...shared}/> : <Overview {...shared}/>}
    {(pick || found) && <IconBtn kind="quiet" size="sm" icon="close" className="pw-x" label={pick ? "Close the details" : "Show every outlet"} onClick={onClose}/>}
  </section>;
}

// The outlets that draw power without a name, the biggest first.
const Loads = ({ list, select, children }) => list.length > 0 && <div className="pw-two">{list.map(l => <button key={outletId(l.pduId, l.n)} type="button" className="d-load" onClick={() => select(outletId(l.pduId, l.n), { mouse: true })}><span className="k-cut">{shortPdu(l.pduName)} outlet {l.n}</span><b>{l.watts == null ? "–" : kw(l.watts)}</b></button>)}{children}</div>;

const failedOn = outlets => `Failed on ${outlets.length > 1 ? "outlets" : "outlet"} ${outlets.join(", ")}`;
// The PDUs that are in maintenance: since when, by whom, why, and what failed.
const Down = ({ pdus, select }) => pdus.map(p => <p key={p.id} dir="auto" className="k-warn"><Mark kind="error" size={12}/><Lk onClick={() => select(p.id)}>{p.name}</Lk> {maintenanceText(p.maintenance)}{p.maintenance.failed?.length > 0 && <span className="k-bad">. {failedOn(p.maintenance.failed)}</span>}</p>);

// ── nothing chosen ──
const HIGH = "(min-height: 1000px) and (min-width: 1181px) and (max-width: 1699px), (min-height: 1060px) and (min-width: 1700px)";     // eight lines (power.css)
function Overview({ map, lab, select, setShow, maintenance }) {
  const { act, data } = lab;
  const phone = useMediaQuery("(max-width: 699px)"), tight = useMediaQuery("(max-width: 359px), (min-width: 1181px) and (max-width: 1269px)"), small = useMediaQuery("(max-width: 1000px), (min-width: 1181px) and (max-width: 1420px)");
  const large = useMediaQuery("(min-width: 1700px)"), huge = useMediaQuery("(min-width: 1900px)"), room = huge ? 19 : large ? 13 : small ? 4 : 9;      // letters for the free outlets' numbers
  const high = useMediaQuery(HIGH), most = phone ? 6 : high ? 16 : 12;                 // as many as stand there without scrolling
  const places = connectList(map), loads = map.loads, top = consumers(map, phone ? 5 : 10), down = map.pdus.filter(p => p.maintenance);
  const shown = loads.length > most ? loads.slice(0, most - 1) : loads, unread = map.pdus.every(p => p.unknown === p.outlets.length);
  const openMaintenance = (mode, pdu) => act.app.openMaintenance(mode, pdu.id);
  const last = maintenance.log[0];
  return <>
    <Column title={<>Connect a new unit <small>{whole("16 A per PDU is an assumption")}</small></>} className="d-list pw-connect">
      <ul>{places.map(p => <li key={p.pdu.id}><button type="button" className="pw-row" title={p.free.length ? `Free outlets of ${p.pdu.name}: ${ranges(p.free)}` : undefined} onClick={() => select(p.first && !p.why ? outletId(p.pdu.id, p.first) : p.pdu.id)}>
        <b className="k-cut">{p.pdu.name}</b>
        <span className={p.why || p.amps == null ? "k-dim" : undefined}>{p.why ? capital(p.why) : p.amps == null ? "Load not known" : `${p.amps.toFixed(1)} A left`}</span>
        <span className="k-cut k-dim">{p.why ? "" : p.full ? <span className="k-warn">nearly full</span> : tight ? `${p.free.length} free` : `free ${ranges(p.free, room)}`}</span>
      </button></li>)}</ul>
    </Column>
    <Column title={loadsText(map)} className="d-list pw-loads">
      {unread && <p className="k-dim">No reading yet</p>}
      <Loads list={shown} select={select}>{loads.length > shown.length && <button type="button" className="d-load" data-action="all-loads" onClick={() => setShow("noname")}><span>{loads.length - shown.length} more</span><b>{kw(loads.slice(shown.length).reduce((sum, l) => sum + l.watts, 0))}</b></button>}</Loads>
    </Column>
    <Column title="Biggest consumers with a name" className="d-list pw-top">
      {!top.length && <p className="k-dim">{unread ? "No reading yet" : "Nothing with a name draws power"}</p>}
      {top.length > 0 && <div className="pw-two">{top.map(c => <button key={c.key} type="button" className="d-load" title={c.partial ? "At least: one of its outlets gave no reading" : undefined} onClick={() => select(outletId(c.pduId, c.n))}><span className="k-cut" dir="auto">{c.name}</span><b>{kw(c.watts)}{c.partial && "+"}</b></button>)}</div>}
    </Column>
    <Column title="Maintenance" className="d-list pw-maint" rail={<>
      {down.length === 1 ? <ActBtn why={maintenance.why} aria-label={`Restore power on ${down[0].name}`} onClick={() => openMaintenance("restore", down[0])}>Restore</ActBtn>
        : down.length > 1 && (maintenance.why ? <ActBtn why={maintenance.why}>Restore</ActBtn>
          : <MenuBtn menuLabel="Restore power on" items={() => ["Restore power on", ...down.map(p => ({ id: p.id, label: p.name, hint: `since ${shortTime(p.maintenance.started_at)}`, onSelect: () => openMaintenance("restore", p) }))]}>Restore</MenuBtn>)}
      {down.length < map.pdus.length && (maintenance.why ? <ActBtn icon={down.length ? undefined : "tool"} why={maintenance.why}>Shut down</ActBtn>
        : <MenuBtn icon={down.length ? undefined : "tool"} menuLabel="Shut down all outlets on" items={() => ["Shut down all outlets on", ...map.pdus.map(p => ({ id: p.id, label: p.name, hint: p.maintenance ? "in maintenance" : p.enabled ? `${p.on} on` : "disabled", disabled: !!p.maintenance || !p.enabled, onSelect: () => openMaintenance("shutdown", p) }))]}>Shut down</MenuBtn>)}
      <Btn data-action="history" onClick={() => select(MAINTENANCE)}>History</Btn></>}>
      {maintenance.error && <p role="alert" className="k-bad">Its state could not be read: {maintenance.error}</p>}
      <Down pdus={down} select={select}/>
      {!down.length && (data.maintenance ? <p>No PDU is in maintenance.</p> : !maintenance.error && <p className="k-dim">Reading its state</p>)}
      {last && !down.length && <p className="k-dim">Last: {last.what}, {shortTime(last.at)}{last.by && ` by ${last.by}`}</p>}
      {maintenance.needs ? <p className="k-warn">{maintenance.needs}.</p> : !down.length && <p className="k-dim">Shut down switches off every outlet of a PDU; Restore power switches the same ones on again.</p>}
    </Column>
  </>;
}

// ── a filter or the search ──
const SAYS = { noreading: ["gave no reading", "gave no reading"], off: ["is off", "are off"] };
function Found({ map, lab, found, show, q, at, select, clearSearch }) {
  const text = q.trim(), list = useRef(null);
  useEffect(() => { if (text) list.current?.querySelector(".is-at")?.scrollIntoView({ block: "nearest" }); }, [at]);     // eslint-disable-line react-hooks/exhaustive-deps
  if (show === "free" && !text) return <Column title={<>{many(found.length, "free outlet")} <small>the PDU with the most left first; {whole("16 A per PDU is an assumption")} and the watts are an estimate</small></>} className="d-list pw-all">
    <ul>{connectList(map).filter(p => p.free.length).map(p => {
      const floors = floorsFor(map, p.pdu), rack = rackLabel(p.pdu.device.rack);
      return <li key={p.pdu.id} className="pw-row pw-free">
        <button type="button" className="k-cut" onClick={() => select(p.pdu.id)}><b>{p.pdu.name}</b></button>
        <span className={p.why || p.amps == null ? "k-dim" : undefined}>{p.why ? capital(p.why) : p.amps == null ? "Load not known" : `${p.amps.toFixed(1)} A left, about ${whole(kw(p.watts))}`}</span>
        <Nums inPlace numbers={p.free} name={n => `Outlet ${n} of ${p.pdu.name}, free`} onPick={n => select(outletId(p.pdu.id, n))}/>
        <span className="k-cut k-dim">{p.full && !p.why && <span className="k-warn">Nearly full. </span>}{floors.length ? `Room for a server: ${rack} floor ${floors.map(f => f.n).join(", ")}` : rack ? `No free floor in ${rack}` : "On no rack"}</span>
      </li>;
    })}</ul>
  </Column>;
  if (show === "noname" && !text) return <Column title={<>{loadsText(map)} <small>{lab.can.operate ? "Choose one and type its name; Enter saves it, Enter again goes on to the next one" : READ_ONLY}</small></>} className="d-list pw-all">
    <Loads list={map.loads} select={select}/>
  </Column>;
  const title = text ? <>{many(found.length, "outlet")} for <span dir="auto">“{text}”</span></> : `${many(found.length, "outlet")} ${SAYS[show]?.[found.length === 1 ? 0 : 1]}`;
  return <Column title={title} className="d-list pw-all">
    {found.length ? <div ref={list} className="pw-hits" style={{ "--rows": Math.max(1, Math.ceil(found.length / 4)) }}>{found.map((h, i) => {
      const named = !!h.server || !!h.o.label, here = i === at && !!text;
      return <button key={h.id} type="button" className={here ? "d-load is-at" : "d-load"} aria-current={here ? "true" : undefined} title={`${h.pdu.name}: ${outletSays(h.o, h.server)}`} onClick={() => select(h.id, { mouse: true })}>
        <span className="k-cut pw-hit" data-kind={named ? undefined : h.o.kind} dir="auto">{outletWord(h.o, h.server) || "No name"}</span><span>{shortPdu(h.pdu.name)} outlet {h.o.n}</span>{h.o.state === "unknown" ? <em>No reading</em> : <b>{h.o.kind === "free" && h.o.state === "on" ? "" : outletReading(h.o)}</b>}</button>;
    })}</div>
      : <p>{text ? <>No outlet, PDU or name matches. <Lk onClick={() => lab.act.goTo("lab", { params: { q: text } })}>Search the whole lab</Lk> or <Lk onClick={clearSearch}>clear the search</Lk>.</> : "None now."}</p>}
  </Column>;
}

// Outlet numbers as small buttons. inPlace: each under the same number of the row above (power.css .pw-free).
function Nums({ numbers, name, inPlace = false, onPick }) {
  return <span className="pw-nums">{numbers.map(n => <button key={n} type="button" style={inPlace ? { gridColumn: n } : undefined} aria-label={name(n)} title={name(n)} onClick={() => onPick(n)}>{n}</button>)}</span>;
}

// ── one outlet ──
function OutletView({ pdu, o, map, lab, running, power, select, maintenance, copyLink, ...rest }) {
  const { act, can, data } = lab;
  const id = outletId(pdu.id, o.n), server = map.byKey.get(o.serverKey) || null, busy = running[id], trouble = pduState(pdu);
  const raw = (pdu.status?.outlets || []).find(x => Number(x.number) === o.n), on = o.state === "on", unread = o.state === "unknown";
  const state = { on: "On", off: "Off", cycling: "Cycling" }[o.state] || "No reading";
  const figures = on ? [o.watts != null && `${Math.round(o.watts)} W`, raw?.current != null && `${raw.current.toFixed(2)} A`].filter(Boolean).join(", ") : "";
  const rules = { pdu, outlet: o, operate: can.operate, busy: !!busy, protection: data.maintenance?.protection };
  const [fill, setFill] = useState(null);          // a suggested name for its field: { text }
  const more = () => [
    { id: "pdu", label: `Open ${pdu.name}`, icon: "bolt", onSelect: () => act.open({ kind: "dev", id: pdu.id }) },
    { id: "map", label: "Show on the map", icon: "map", onSelect: () => act.goTo("lab", { target: { kind: "dev", id: pdu.id, port: o.n } }) },
    nativeUrl(pdu.device) && { id: "native", label: `Web page of ${pdu.name}`, icon: "external", href: nativeUrl(pdu.device), newTab: true },
    { id: "link", label: "Copy link", icon: "link", onSelect: () => copyLink(id, `${pdu.name} outlet ${o.n}`) },
  ];
  return <>
    <Who name={`${pdu.name}, outlet ${o.n}`} flag={o.protected ? <span className="d-flag" title="Lab Manager never switches it off">Protected</span> : null} rail={<>
      {["on", "off", "cycle"].map(a => <ActBtn key={a} icon={a === "cycle" ? "cycle" : a === "off" ? "power" : undefined} data-power={a} why={outletWhy(a, rules)} aria-label={`Power ${a}, ${pdu.name} outlet ${o.n}`} onClick={() => power(pdu, o, a)}>{busy === a ? "Switching" : capital(a)}</ActBtn>)}
      <MenuBtn icon="more" square className="d-more" label={`More for ${pdu.name} outlet ${o.n}`} items={more}/></>}>
      <p className="d-f1">{o.kind === "free" ? `Free, ${state.toLowerCase()}` : state}{figures && `, ${whole(figures)}`}{on && raw?.voltage != null && ` at ${whole(`${Math.round(raw.voltage)} V`)}`}</p>
      {trouble && <p className={TONE[trouble.tone]}>{trouble.detail}</p>}
      {pdu.maintenance && <p className="k-warn" dir="auto">{pdu.name} is in maintenance {maintenanceText(pdu.maintenance)}</p>}
      {o.protected && <p>Lab Manager never switches it off, not in a shutdown of the PDU either.</p>}
      {o.kind === "anon" && <p className="k-warn">{on && o.watts == null ? "It is on, its power is not known, and nothing says what is plugged in." : "Something draws power here and nothing says what it is."}</p>}
      {o.kind === "dark" && o.state === "off" && !pdu.maintenance && <p>Nothing says what is plugged in. It may have been switched off on purpose, so look at it before you switch it on or use it.</p>}
      {o.kind === "free" && o.state === "off" && <p>Switch it on before a unit is connected.</p>}
      {!can.operate && <p className="k-dim">{READ_ONLY}</p>}
    </Who>
    <OutletName pdu={pdu} o={o} server={server} map={map} lab={lab} select={select} fill={fill} {...rest}/>
    <Connected pdu={pdu} o={o} server={server} map={map} lab={lab} select={select} fillName={text => setFill({ text })}/>
    <Column title={pdu.name} className="pw-side" rail={<Btn data-action="pdu-details" onClick={() => select(pdu.id)}>PDU details</Btn>}>
      <Figures pdu={pdu}/>
    </Column>
  </>;
}

// What a PDU gives and what is left of it. 16 A is the lab's assumption, so what is left is an estimate.
function Figures({ pdu }) {
  const amps = ampsText(pdu);
  return <>
    <p className="d-f1">{pdu.watts == null ? "No reading" : `${pdu.partial ? "At least " : ""}${whole(kw(pdu.watts))}`}{pdu.volts ? ` at ${whole(`${Math.round(pdu.volts)} V`)}` : ""}</p>
    <p>{amps ? whole(`${capital(amps)}, ${pdu.headroomAmps.toFixed(1)} A left`) : whole(`Its current is not known, so what is left of ${pdu.ratedAmps} A is not known either`)}</p>
    {amps && <p className="k-dim">{whole(`About ${kw(spareWatts(pdu))} more, if its limit is ${pdu.ratedAmps} A`)}</p>}
    <p className="k-dim">{freeText(pdu)}</p>
  </>;
}

// ── its name ── Without one the field is open. What is typed is kept while another outlet is looked at (drafts), and a
// name that was saved elsewhere meanwhile is shown first, never overwritten unseen. A name is a server here, so what it
// does to the lab is said before it is saved (map/portName.js), as in the band of the Lab page.
function OutletName({ pdu, o, server, map, lab, select, drafts, typeIn, fill, phone, onClose }) {
  const { act, can, data } = lab;
  const id = outletId(pdu.id, o.n), key = String(o.n);
  const known = (data.devices || []).find(d => d.id === pdu.id) || pdu.device;
  const saved = String(known.labels?.[key] ?? ""), label = o.label;      // label: "" for a default or a removed server's name
  const [typed, setTyped] = useState(() => drafts.current.get(id) || null);         // { text, base: the name it replaces }
  const [open, setOpen] = useState(!!typed);
  const [state, setState] = useState({ busy: false, error: "" });
  const [done, setDone] = useState(false);
  const input = useRef(null), saveRef = useRef(null), renameRef = useRef(null), nextRef = useRef(null), seen = useRef(0), rewrite = useRef(false);
  const rename = useRenameEverywhere("outlet");
  const field = nameField({ typed, saved, label, open, operate: can.operate }), { editing } = field, changed = field.changed && !state.busy;      // while it is saved, the new name is this one
  const effect = typed ? portNameEffect({ byKey: map.byKey, device: { id: pdu.id, kind: "pdu" }, n: o.n, now: label, next: typed.text, removed: data.removed?.servers, known: data.locations != null }) : null;
  const loads = map.loads, i = loads.findIndex(l => l.pduId === pdu.id && l.n === o.n);
  const next = loads.length > (i < 0 ? 0 : 1) ? loads[(i + 1) % loads.length] : null;
  useEffect(() => { seen.current = changed ? Date.now() : 0; }, [changed, saved]);
  useEffect(() => { if (typeIn && o.kind !== "free") input.current?.focus({ preventScroll: true }); }, [typeIn]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (fill) { type(fill.text); input.current?.focus({ preventScroll: true }); } }, [fill]);      // eslint-disable-line react-hooks/exhaustive-deps
  // Rename: the old name is marked before the next key arrives, so that what is typed replaces it and is never lost itself.
  useEffect(() => { if (open && rewrite.current) { rewrite.current = false; input.current?.focus({ preventScroll: true }); input.current?.select(); } }, [open]);
  // The field is gone: the keyboard goes on from the button that stands in its place, after a save from the next outlet's.
  const wasEditing = useRef(false);
  useEffect(() => { if (wasEditing.current && !editing && document.activeElement === document.body) renameRef.current?.focus({ preventScroll: true }); wasEditing.current = editing; }, [editing]);
  useEffect(() => { if (done) nextRef.current?.focus({ preventScroll: true }); }, [done]);

  const keep = value => { if (value) drafts.current.set(id, value); else drafts.current.delete(id); setTyped(value); };
  const type = text => { setDone(false); setState(s => ({ ...s, error: "" })); keep({ text, base: typed ? typed.base : saved }); };
  const cancel = () => { keep(null); setOpen(false); setState({ busy: false, error: "" }); if (!phone) backToField(); };
  const escape = () => { if (typed || open) cancel(); else onClose(); };
  const again = () => Promise.all([act.app.refresh(), act.reload()]);
  const backToField = () => requestAnimationFrame(() => { if (document.activeElement === document.body) input.current?.focus({ preventScroll: true }); });      // it was locked while saving, or the button with the focus is gone
  async function save() {
    if (state.busy || !typed || effect?.refused) return;
    const name = typed.text.trim();
    if (changed && Date.now() - seen.current < 700) return;              // the other name has only just appeared
    const from = saved;                                                  // what the page shows now; the server refuses if it is another one
    if (name === from.trim() || (!name && !label)) { cancel(); return; }
    setState({ busy: true, error: "" });
    try {
      // A server's new name can go to its other outlets, its console port, its place, monitor and owner as well: asked
      // before anything is saved, like in the PDU's window.
      const groups = renameCandidates([{ port: key, before: label, after: name }], knownIdentities(data.devices));
      const chosen = await chooseRenames(groups, g => api.renameOpt(g.old_name, g.new_name, { dryRun: true }), rename.ask);
      if (!chosen) { setState({ busy: false, error: "" }); backToField(); return; }
      const all = chosen[0], old = undoPortName({ what: "outlet", n: o.n, saved: from, shown: label, next: name });
      const put = (to, expected) => act.during(() => api.setDirectLabel(pdu.id, o.n, to, expected));
      const sent = notSent(await (all ? act.during(() => api.renameOpt(all.group.old_name, all.group.new_name, { planRevision: all.preview.plan_revision })) : put(name, from)));
      await again();
      keep(null); setOpen(false); setState({ busy: false, error: "" }); setDone(true);
      const undo = all ? null : async () => {
        try { await put(old.label, old.expected); setDone(false); await again(); act.toast(`${pdu.name} outlet ${o.n} has ${ownName(old.label) ? "its old name" : "no name"} again.`); }
        catch (e) { act.toast(`Not undone: ${errorMessage(e)}`, { tone: "error" }); }
      };
      act.toast(`${all ? `${all.group.old_name} is ${all.group.new_name} now, everywhere in the lab.` : name ? `${pdu.name} outlet ${o.n} is named ${name}.` : `The name of ${pdu.name} outlet ${o.n} is cleared.`}${sent}`, { undo });
    } catch (e) {
      setState({ busy: false, error: errorMessage(e) });
      backToField();
      if (e.status === 409) act.app.refresh();                           // then the note says what it is named now
    }
  }
  function onKey(e) {
    // What needs a second look goes to the button first, which says what it does.
    if (e.key === "Enter" && effect?.sure && !e.nativeEvent.isComposing) { e.preventDefault(); saveRef.current?.focus({ preventScroll: true }); return; }
    if (e.key !== "Escape") return;
    e.preventDefault(); e.stopPropagation();
    escape();
  }
  // Where the typed server is connected now, unless the name says that this is another feed of it: perhaps it moved.
  const held = typed?.text ? labelMoveHints(known, { ...known.labels, [key]: typed.text }, known.labels, data.devices)[key]?.where : null, holder = held && map.byKey.get(serverIdentity(typed.text));
  const rail = <>
    {editing && typed ? <><Btn ref={saveRef} type="submit" kind="go" disabled={state.busy || !!effect?.refused}>{state.busy ? "Saving" : changed ? "Replace it" : effect?.button || "Save"}</Btn><Btn disabled={state.busy} onClick={cancel}>Cancel</Btn></>
      : editing && open ? <Btn onClick={cancel}>Cancel</Btn>
      : !editing && can.operate && <Btn ref={renameRef} icon="edit" data-action="rename" onClick={() => { rewrite.current = true; setOpen(true); }}>Rename</Btn>}
    {next && !typed && (o.kind === "anon" || done) && <Btn ref={nextRef} data-action="next" onClick={() => select(outletId(next.pduId, next.n), { mouse: true })}>Next without a name</Btn>}
  </>;
  return <Column title={editing ? <label htmlFor="pw-name">Name of outlet {o.n}</label> : "Name"} className="pw-side pw-name" rail={rail} onSubmit={save} onCancel={escape}>{/* always a form: its buttons keep the focus when the name arrives */}
    {editing ? <>
      <input ref={input} id="pw-name" className="k-in" dir="auto" maxLength={200} autoComplete="off" spellCheck={false} disabled={state.busy} placeholder="Server on this outlet"
        value={typed ? typed.text : open ? label : ""} onChange={e => type(e.target.value)} onKeyDown={onKey}/>
      {changed ? <p role="alert" className="k-warn" dir="auto">{ownName(saved) ? `It was named ${ownName(saved)} meanwhile.` : "Its name was cleared meanwhile."} Your text is kept.{effect && ` ${effect.text}`}</p>
        : state.error ? <p role="alert" className="k-bad" dir="auto">{state.error}</p>
        : effect ? <p role="status" className={effect.refused ? "k-bad" : effect.sure || server ? "k-warn" : undefined} dir="auto">{!typed.text.trim() && "Saving an empty name clears it. "}{effect.text}
          {holder && <> If it moved from {held.join(" and ")}, use Move in <Lk onClick={() => act.open({ kind: "server", id: holder.key })}>its window</Lk>.</>}</p>
        : typed && !typed.text.trim() && label ? <p role="status" className="k-dim">Saving an empty name clears it.</p>
        : !typed && <p className="k-dim">{label ? "Saving an empty name clears it." : o.kind === "free" ? "A server's name connects the two; a new name adds a server." : "The server's name, as on its label. A new name adds a server."}</p>}
    </> : <>
      <p className="d-f1" dir="auto">{label || <span className="k-dim">None</span>}</p>
      {done ? <p className="k-ok">Saved</p> : server && can.operate && <p className="k-dim">Renaming asks if its other outlets, console port and place change as well.</p>}
    </>}
    {rename.dialog}
  </Column>;
}

// ── what is connected ──
function Connected({ pdu, o, server, map, lab, select, fillName }) {
  const { act, can } = lab;
  if (server) {
    const others = server.feeds.filter(f => !(f.pduId === pdu.id && f.n === o.n)), ports = server.ports;
    const place = !server.rack ? "Not on a rack" : server.floor ? floorName(server.rack, server.floor) : `${rackLabel(server.rack)}, no ${placeWord(server.rack)}`;
    const why = !can.operate ? NEEDS_OPERATOR : ports.length ? "" : "No KVM port carries this server's name";
    return <Column title="Its server" className="pw-side" rail={<>
      {ports.length > 1 && can.operate ? <MenuBtn icon="console" menuLabel={`Console of ${server.name}`} items={() => ports.map(p => ({ id: `${p.kvmId}:${p.n}`, label: `${p.kvmName}, port ${p.n}`, icon: "console", note: p.inUse ? "In use now" : undefined, onSelect: () => act.app.openConsole(p.kvmId, p.n) }))}>Console</MenuBtn>
        : <ActBtn icon="console" data-action="console" why={why} title={ports[0] && `${ports[0].kvmName}, port ${ports[0].n}`} onClick={() => act.app.openConsole(ports[0].kvmId, ports[0].n)}>Console</ActBtn>}
      <Btn icon="map" data-action="show-server" onClick={() => act.goTo("lab", { target: { kind: "server", id: server.key } })}>Show on the map</Btn></>}>
      <p className="d-f1 pw-server"><Mark kind={server.status.mark}/><Lk dir="auto" title={`Open ${server.name}`} onClick={() => act.open({ kind: "server", id: server.key })}>{server.name}</Lk></p>
      <p className={TONE[server.status.tone]}>{server.status.detail}</p>
      <p>{place}{server.owner && <>, <span dir="auto">{server.owner}</span></>}</p>
      {others.length > 0 && <p>Also on <Links items={others.map(f => ({ id: outletId(f.pduId, f.n), name: `${f.pduName} outlet ${f.n}` }))} onPick={f => select(f.id)}/></p>}
    </Column>;
  }
  if (o.kind === "named") return <Column title="What it is" className="pw-side"><p>{map.known.servers === false ? "Whether this is a server is not known: the list of servers could not be read." : "Not a server: Lab Manager only knows its name."}</p></Column>;
  if (o.kind === "free") {
    if (map.known.servers === false) return <Column title="Free floors" className="pw-side"><p>Not known: the list of servers could not be read.</p></Column>;
    const floors = floorsFor(map, pdu), rack = rackLabel(pdu.device.rack);
    return <Column title={can.operate ? "Add a server on it" : "Free floors"} className="pw-side">
      {floors.length ? <><p>{can.operate ? "Choose a free floor:" : ""} <Links most={8} items={floors.map(f => ({ id: f.key, name: `${f.rack} floor ${f.n}`, floor: f }))} onPick={f => act.goTo("lab", { target: floorTarget(f.floor, outletId(pdu.id, o.n)) })}/></p>
        {can.operate && <p className="k-dim">Its form opens on the Lab page, with this outlet chosen.</p>}</> : <p>{rack ? `${rack} has no free floor` : "This PDU is on no rack"}{can.operate ? "; a name adds the server without one." : "."}</p>}
    </Column>;
  }
  const loose = map.servers.filter(s => !s.feeds.length);
  return <Column title={loose.length ? "Servers without an outlet" : "What it can be"} className="pw-side">
    {loose.length ? <p>{can.operate ? <Links most={12} items={loose.map(s => ({ id: s.key, name: s.name }))} onPick={s => fillName(s.name)}/> : loose.map(s => s.name).join(", ")}</p> : <p>Every server in Lab Manager has an outlet, so this is a second power supply{o.kind === "dark" ? ", other equipment or nothing at all" : " or other equipment"}.</p>}
    {loose.length > 0 && can.operate && <p className="k-dim">Choose one to fill in its name.</p>}
  </Column>;
}

// ── one PDU ──
function PduView({ pdu, map, lab, select, busyAll, turnOnAll, maintenance, copyLink }) {
  const { act, can } = lab;
  const trouble = pduState(pdu), air = climate(pdu), of = kind => pdu.outlets.filter(o => o.kind === kind).map(o => o.n), off = pdu.outlets.filter(o => o.state === "off").map(o => o.n);
  const fed = pdu.outlets.filter(o => o.serverKey || o.label);
  const row = (word, numbers, tone) => numbers.length > 0 && <><dt className={tone}>{word}</dt><dd><Nums numbers={numbers} name={n => `Outlet ${n} of ${pdu.name}`} onPick={n => select(outletId(pdu.id, n), { mouse: true })}/></dd></>;
  const more = () => [
    { id: "map", label: "Show on the map", icon: "map", onSelect: () => act.goTo("lab", { target: { kind: "dev", id: pdu.id } }) },
    nativeUrl(pdu.device) && { id: "native", label: "Web page", icon: "external", href: nativeUrl(pdu.device), newTab: true },
    { id: "link", label: "Copy link", icon: "link", onSelect: () => copyLink(pdu.id, pdu.name) },
  ];
  const state = pdu.maintenance, free = of("free"), read = pdu.unknown < pdu.outlets.length;
  return <>
    <Who name={pdu.name} rail={<>
      <Btn icon="bolt" data-action="open-device" onClick={() => act.open({ kind: "dev", id: pdu.id })}>Open PDU</Btn>
      <ActBtn icon="power" data-action="all-on" why={turnOnAllWhy(pdu, { operate: can.operate, busy: busyAll === pdu.id })} onClick={() => turnOnAll(pdu)}>{busyAll === pdu.id ? "Switching on" : "Turn on all"}</ActBtn>
      <MenuBtn icon="more" square className="d-more" label={`More for ${pdu.name}`} items={more}/></>}>
      {trouble && <p className={TONE[trouble.tone]}>{trouble.detail}</p>}
      <p>{racksText(pdu)}{pdu.model && `, ${pdu.model}`}{pdu.ip && <>, <span className="k-mono">{pdu.ip}</span></>}</p>
      {air.length > 0 && <p>{air.map((a, i) => <span key={a.key} className={TONE[a.tone]}>{i > 0 && ", "}{whole(a.text)}</span>)}</p>}
      {!can.operate && <p className="k-dim">{READ_ONLY}</p>}
    </Who>
    <Column title="Load" className="pw-side pw-load"><Figures pdu={pdu}/></Column>
    <Column title="Outlets" className="pw-side pw-outs">
      <p className="d-f1">{read ? `${pdu.on} of ${pdu.outlets.length} on` : `${many(pdu.outlets.length, "outlet")}, none with a reading`}</p>
      {read && <dl className="pw-dl">
        {row("No name", of("anon"), "k-warn")}
        {off.length < pdu.outlets.length && row("Off", off)}
        {row("No reading", of("unknown"))}
        {free.length > 0 && <><dt>Free</dt><dd className="pw-plain">{ranges(free)}</dd></>}
      </dl>}
    </Column>
    <Column title="What it feeds" className="pw-side pw-fed">
      {fed.length ? fed.map(o => { const server = map.byKey.get(o.serverKey); return <button key={o.n} type="button" className="d-load" title={outletSays(o, server)} onClick={() => select(outletId(pdu.id, o.n))}><i>{o.n}</i><b className="k-cut" dir="auto">{outletName(o, server)}</b><span className="k-cut" dir="auto">{server ? server.owner || (server.noOwner && "No owner") : map.known.servers === false ? "" : "Not a server"}</span></button>; }) : <p className="k-dim">Nothing with a name</p>}
    </Column>
    <Column title="Maintenance" className="pw-side pw-pmaint" rail={state ? <ActBtn icon="tool" why={maintenance.whyOf(pdu)} aria-label={`Restore power on ${pdu.name}`} onClick={() => act.app.openMaintenance("restore", pdu.id)}>Restore power</ActBtn>
      : <ActBtn icon="tool" why={maintenance.whyOf(pdu)} aria-label={`Shut down all outlets on ${pdu.name}`} onClick={() => act.app.openMaintenance("shutdown", pdu.id)}>Shut down</ActBtn>}>
      {state ? <><p className="k-warn" dir="auto">In maintenance {maintenanceText(state)}</p><p>{many((state.outlets_off || []).length, "outlet")} to restore</p>{state.failed?.length > 0 && <p className="k-bad">{failedOn(state.failed)}</p>}</>
        : <p>{maintenance.ready ? "Not in maintenance" : maintenance.error ? `Its state could not be read: ${maintenance.error}` : "Reading its state"}</p>}
      {!state && <p className="k-dim">Shut down switches off every outlet that is on.</p>}
    </Column>
  </>;
}

// ── maintenance ──
function Maintenance({ map, lab, select, maintenance }) {
  const { act, can } = lab, down = map.pdus.filter(p => p.maintenance);
  const pdus = map.pdus.map(p => ({ id: p.id, name: p.name, state: p.maintenance, why: maintenance.whyOf(p), trouble: p.reach === "offline" ? "Offline" : "", count: [!p.enabled && "Disabled", p.on || p.reach === "online" ? `${p.on} of ${p.outlets.length} on` : p.enabled && "No reading"].filter(Boolean).join(", ") }));
  return <>
    <Who name="Maintenance">
      {maintenance.error && <p role="alert" className="k-bad">What is in maintenance could not be read: {maintenance.error}</p>}
      <Down pdus={down} select={select}/>
      <p>{!maintenance.ready && maintenance.error ? "Nothing can be shut down or restored until it is read. Lab Manager keeps trying."
        : down.length ? "Restore power switches on exactly the outlets that the shutdown switched off."
        : "Shut down switches off every outlet of a PDU, one after the other. Restore power switches the same ones on again."}</p>
      {maintenance.needs ? <p className="k-warn">{maintenance.needs}.</p>
        : (maintenance.ready || !maintenance.error) && <p className="k-dim">{can.operate ? "Both ask for a password and are written down here." : "Read only: both need the Operator role."}</p>}
    </Who>
    <MaintenanceColumn pdus={pdus} log={maintenance.log} ready={maintenance.ready} error={maintenance.error} onAction={act.app.openMaintenance} onPick={id => select(id)}/>
  </>;
}
