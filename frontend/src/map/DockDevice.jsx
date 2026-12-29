// The details band of a PDU or a KVM (map/Dock.jsx): its figures, every outlet or port by name, and for the chosen one
// its name, its server and its power or console. An outlet is always switched after a question that names it and is read
// again first (outletConfirm.js), like in the PDU's own window.
import { Fragment, useEffect, useRef, useState } from "react";
import { api } from "../api/client.js";
import { useConfirm } from "../components/ConfirmDialog.jsx";
import { outletQuestion } from "../outletConfirm.js";
import { sshNote } from "../server/SshNotice.jsx";
import { maintenanceWhy, outletWhy } from "../outletRules.js";
import { climate, focusSearch, loadTone, outletId } from "../pages/powerModel.js";
import { Btn, cx, MenuBtn } from "../ui/kit.jsx";
import { ActBtn, useCopyLink, Who } from "./dockParts.jsx";
import { deviceTrouble, freeText, kw, many, pduAlarm, portsText, racksText } from "./mapModel.js";
import usePortName from "./usePortName.js";

const nativeUrl = device => (device.ip ? `https://${device.ip}` : null);
const TONE = { bad: "k-bad", warn: "k-warn" };
const capital = words => words && words[0].toUpperCase() + words.slice(1);

// What is wrong with a device, in the words of the whole site (mapModel deviceTrouble) and with its own reason; nothing
// when it answers (heat, water and load stand with its figures). A request of Lab Manager itself that failed is not told
// as a device that is offline.
function Trouble({ device: d }) {
  const trouble = deviceTrouble(d);
  if (!trouble || d.reach === "online" && !d.maintenance && d.enabled) return null;
  const why = d.maintenance ? d.maintenance.reason : d.reach === "unavailable" ? `Lab Manager could not read it${d.error ? ` (${d.error})` : ""}` : d.enabled ? d.error : "an Admin can enable it in its window";
  return <p className={TONE[trouble.tone] || (d.enabled ? undefined : "k-warn")} dir="auto">{d.maintenance ? "In maintenance" : d.reach === "unknown" && d.enabled ? "Reading it now" : trouble.word}{why ? `: ${why}` : ""}</p>;
}

// On a phone the sheet starts at its top, so the chosen outlet or port is brought into sight.
const useInSight = (phone, n) => useEffect(() => { if (phone && n) document.querySelector(`.dock .d-cell[data-n="${n}"]`)?.scrollIntoView({ block: "nearest" }); }, [phone, n]);

export function DockPdu({ device: pdu, n, map, lab, phone, onSelect }) {
  const { act, can, data } = lab;
  const confirm = useConfirm();
  const copyLink = useCopyLink();
  useInSight(phone, n);
  const [busy, setBusy] = useState("");
  const o = pdu.outlets.find(x => x.n === n) || null, server = o && map.byKey.get(o.serverKey);
  const loads = pdu.outlets.filter(x => x.kind === "anon").length, named = new Set(pdu.outlets.map(x => x.serverKey).filter(Boolean)).size;
  const open = () => lab.open({ kind: "dev", id: pdu.id, sec: "full" }), at = o ? outletId(pdu.id, n) : pdu.id;
  const maintenance = mode => act.app.openMaintenance(mode, pdu.id);
  const noMaintenance = maintenanceWhy(data.maintenance, { operate: can.operate, pdu });
  const why = action => outletWhy(action, { pdu, outlet: o, operate: can.operate, busy: !!busy, protection: data.maintenance?.protection });
  async function power(action) {
    const accepted = await confirm(outletQuestion({ device: pdu.device, shown: pdu.status, before: data.pduStatuses?.[pdu.id], number: n, action, ssh: sshNote(data.use), reread: () => api.getPduStatus(pdu.id) }));
    if (!accepted) return;
    setBusy(action);
    try {
      const result = await act.app.outletAction(pdu.device, n, action, true);
      act.toast(result?.ok === false ? result.error : `${pdu.name} outlet ${n}${server ? ` (${server.name})` : o.label ? ` (${o.label})` : ""} is ${action === "cycle" ? "cycled" : action}.`, { tone: result?.ok === false ? "error" : "ok" });
    } finally { setBusy(""); }
  }
  const more = () => [
    phone && { id: "open", label: "Open PDU", icon: "bolt", onSelect: open },
    nativeUrl(pdu.device) && { id: "native", label: "Web page", icon: "external", href: nativeUrl(pdu.device), newTab: true },
    pdu.maintenance ? { id: "restore", label: "Restore from maintenance", icon: "tool", disabled: !!noMaintenance, note: noMaintenance || undefined, onSelect: () => maintenance("restore") }
      : { id: "shutdown", label: "Shut down for maintenance", icon: "tool", disabled: !!noMaintenance, note: noMaintenance || undefined, onSelect: () => maintenance("shutdown") },
    { id: "power-page", label: "Show on Power", icon: "bolt", href: `/${focusSearch("?tab=power", at)}`, onSelect: () => act.goTo("power", { params: { focus: at } }) },
    { id: "link", label: "Copy link", icon: "link", onSelect: () => copyLink(`open=dev:${encodeURIComponent(pdu.id)}${n ? `&port=${n}` : ""}`, `${pdu.name}${n ? ` outlet ${n}` : ""}`) },
  ];
  const watts = pdu.watts == null ? "" : `${kw(pdu.watts)}${pdu.partial ? " at least" : ""}`, air = climate(pdu), full = !!pduAlarm({ load: pdu.load });
  const amps = pdu.amps == null ? "" : `${pdu.ampsEstimated ? "about " : ""}${pdu.amps.toFixed(1)} of ${pdu.ratedAmps} A${pdu.volts ? ` at ${Math.round(pdu.volts)} V` : ""}${full ? `, ${Math.round(pdu.load * 100)} % load` : ""}`;
  const say = o && capital([o.state === "unknown" ? "no reading" : o.state, !["off", "cycling"].includes(o.state) && o.watts != null && `${o.watts} W`, o.protected && "protected"].filter(Boolean).join(", "));
  const called = o && (server?.name || o.label || { anon: "no name", dark: "no name", free: "free" }[o.kind]);
  return <>
    <Who name={pdu.name} rail={<>
      {!phone && <Btn icon="bolt" data-action="open-device" onClick={open}>Open PDU</Btn>}
      {pdu.maintenance && <ActBtn why={noMaintenance} onClick={() => maintenance("restore")}>Restore</ActBtn>}
      <MenuBtn icon="more" square className="d-more" label={`More for ${pdu.name}`} items={more}/></>}>
      <Trouble device={pdu}/>
      {(watts || amps) && <p>{watts}{watts && amps && ", "}{amps && <span className={TONE[loadTone(pdu.load)]}>{amps}</span>}</p>}
      <p>{freeText(pdu)}</p>
      {air.length > 0 && <p>{air.map((a, i) => <Fragment key={a.key}>{i > 0 && ", "}<span className={TONE[a.tone]}>{a.text}</span></Fragment>)}</p>}
      <p className="k-dim">{racksText(pdu)}{pdu.model && `, ${pdu.model}`}{pdu.ip && <>, <span className="k-mono">{pdu.ip}</span></>}</p>
    </Who>
    <section className="d-c d-six" aria-label={`Outlets of ${pdu.name}`}>
      <div className="d-cells">{pdu.outlets.map(x => {
        const s = map.byKey.get(x.serverKey), text = s?.name || x.label || { anon: "No name", dark: "No name", unknown: "No reading" }[x.kind] || "Free";
        return <button key={x.n} type="button" className="d-cell" data-n={x.n} data-kind={x.kind} data-off={x.state === "off" && x.kind !== "free" ? "" : undefined} aria-pressed={x.n === n} title={text}
          onClick={() => onSelect({ kind: "dev", id: pdu.id, port: x.n })}><i>{x.n}</i><em>{x.state === "off" ? "Off" : x.state === "cycling" ? "Cycling" : x.watts != null && x.kind !== "free" ? `${x.watts} W` : ""}</em><strong dir="auto">{text}</strong></button>;
      })}</div>
      <PortRail key={`${pdu.id}:${n}`} what="outlet" device={pdu} n={o ? n : 0} label={o?.label || ""} map={map} lab={lab}
        idle={`${many(named, "server")}${loads ? `, ${many(loads, "outlet")} with power but no name` : ""}. Choose an outlet to ${can.operate ? "name it or switch it" : "see it"}.`}
        text={o && <><b>Outlet {n}</b>{called && <>, <span dir="auto">{called}</span></>}. {say}</>}
        server={server} onSelect={onSelect}>
        {can.operate && o && ["on", "off", "cycle"].map(a => <ActBtn key={a} data-power={a} why={why(a)} aria-label={`Power ${a}, ${pdu.name} outlet ${n}`} onClick={() => power(a)}>{busy === a ? "Switching" : a[0].toUpperCase() + a.slice(1)}</ActBtn>)}
      </PortRail>
    </section>
  </>;
}

export function DockKvm({ device: kvm, n, map, lab, phone, onSelect }) {
  const { act, can } = lab;
  const copyLink = useCopyLink();
  useInSight(phone, n);
  const p = kvm.ports.find(x => x.n === n) || null, server = p && map.byKey.get(p.serverKey);
  const busy = kvm.ports.filter(x => x.inUse), cells = Math.max(8, Math.ceil(kvm.ports.length / 2));
  const open = () => lab.open({ kind: "dev", id: kvm.id, sec: "full" });
  const more = () => [
    phone && { id: "open", label: "Open KVM", icon: "console", onSelect: open },
    nativeUrl(kvm.device) && { id: "native", label: "Web page", icon: "external", href: nativeUrl(kvm.device), newTab: true },
    { id: "free", label: "Mark all free", icon: "check", disabled: !can.operate || !busy.length, note: !can.operate ? "Needs the Operator role" : !busy.length ? "No port is in use" : undefined, onSelect: () => act.app.markKvmFree(kvm.id) },
    { id: "consoles-page", label: "All consoles", icon: "console", href: "/?tab=consoles", onSelect: () => act.goTo("consoles") },
    { id: "link", label: "Copy link", icon: "link", onSelect: () => copyLink(`open=dev:${encodeURIComponent(kvm.id)}${n ? `&port=${n}` : ""}`, `${kvm.name}${n ? ` port ${n}` : ""}`) },
  ];
  return <>
    <Who name={kvm.name} rail={<>{!phone && <Btn icon="console" data-action="open-device" onClick={open}>Open KVM</Btn>}<MenuBtn icon="more" square className="d-more" label={`More for ${kvm.name}`} items={more}/></>}>
      <Trouble device={kvm}/>
      <p>{portsText(kvm)}{busy.length > 0 && <span className="k-warn">, {busy.length === 1 ? "one console" : `${busy.length} consoles`} in use now</span>}</p>
      <p className="k-dim">{racksText(kvm)}{kvm.model && `, ${kvm.model}`}{kvm.ip && <>, <span className="k-mono">{kvm.ip}</span></>}</p>
    </Who>
    <section className="d-c d-six" aria-label={`Ports of ${kvm.name}`}>
      <div className="d-cells" style={{ "--cells": cells, "--rows": Math.max(1, Math.ceil(kvm.ports.length / cells)) }}>{kvm.ports.map(x => {
        const s = map.byKey.get(x.serverKey), text = s?.name || x.label || "Free";
        return <button key={x.n} type="button" className="d-cell" data-n={x.n} data-kind={x.label ? "server" : "free"} aria-pressed={x.n === n} title={text} onClick={() => onSelect({ kind: "dev", id: kvm.id, port: x.n })}><i>{x.n}</i><em className={x.inUse ? "k-warn" : undefined}>{x.inUse ? "In use" : ""}</em><strong dir="auto">{text}</strong></button>;
      })}</div>
      <PortRail key={`${kvm.id}:${n}`} what="port" device={kvm} n={p ? n : 0} label={p?.label || ""} map={map} lab={lab}
        idle={`Choose a port to ${can.operate ? "open its console or name it" : "see it"}.`}
        text={p && <><b>Port {n}</b>, <span dir="auto">{server?.name || p.label || "free"}</span>{p.inUse && <span className="k-warn">. In use now</span>}</>}
        server={server} onSelect={onSelect} first={can.operate && p && <Btn icon="console" kind="go" data-action="console" onClick={() => act.app.openConsole(kvm.id, n)}>Console</Btn>}/>
    </section>
  </>;
}

// The chosen outlet or port: what it is, its server, its name and its actions. Naming it is one form in the same line
// (usePortName.js); after it the focus is on the button that opened it.
function PortRail({ what, device, n, label, map, lab, idle, text, server, onSelect, first = null, children }) {
  const { can } = lab;
  const name = usePortName({ device, n, what, label, byKey: map.byKey });
  const rail = useRef(null), was = useRef(false);
  useEffect(() => { if (was.current && !name.open) rail.current?.querySelector('[data-action="name-port"]')?.focus({ preventScroll: true }); was.current = name.open; }, [name.open]);
  if (!n) return <div className="d-rail"><p>{idle}</p></div>;
  return <>{name.open ? <form className="d-rail d-name" {...name.form}>
    <p><b>{what === "outlet" ? "Outlet" : "Port"} {n}</b></p>
    <input className="k-in" aria-label={`Name of ${name.where}`} placeholder="Name" {...name.field}/>
    <Btn kind="go" {...name.save}>{name.button}</Btn><Btn disabled={name.busy} onClick={name.stop}>Cancel</Btn>
    {name.note && <p role={name.alert ? "alert" : "status"} className={cx("d-note", { bad: "k-bad", warn: "k-warn" }[name.tone])} dir="auto">{name.note}</p>}
  </form> : <div className="d-rail" ref={rail}>
    <p>{text}</p>
    {first}
    {server && <Btn data-action="show-server" onClick={() => onSelect({ kind: "server", id: server.key })}>Show server</Btn>}
    {can.operate && <Btn icon="edit" data-action="name-port" onClick={name.start}>{label ? "Rename" : "Name"}</Btn>}
    {children}
    {!can.operate && <p className="k-dim">Read only</p>}
  </div>}{name.dialog}</>;
}
