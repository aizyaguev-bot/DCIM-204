// The details band of a PDU or a KVM (map/Dock.jsx): its figures, every outlet or port by name, and for the chosen one
// its name, its server and its power or console. An outlet is always switched after a question that names it and is read
// again first (outletConfirm.js), like in the PDU's own window.
import { useEffect, useRef, useState } from "react";
import { api, errorMessage } from "../api/client.js";
import { labelMoveHints } from "../api/locations.js";
import { useConfirm } from "../components/ConfirmDialog.jsx";
import { outletQuestion } from "../outletConfirm.js";
import { Btn, cx, MenuBtn } from "../ui/kit.jsx";
import { ActBtn, useCopyLink, Who } from "./dockParts.jsx";
import { kw, many } from "./mapModel.js";

const nativeUrl = device => (device.ip ? `https://${device.ip}` : null);

export function DockPdu({ device: pdu, n, map, lab, onSelect }) {
  const { act, can, data } = lab;
  const confirm = useConfirm();
  const copyLink = useCopyLink();
  const [busy, setBusy] = useState("");
  const o = pdu.outlets.find(x => x.n === n) || null, server = o && map.byKey.get(o.serverKey);
  const loads = pdu.outlets.filter(x => x.kind === "anon").length, named = new Set(pdu.outlets.map(x => x.serverKey).filter(Boolean)).size;
  const open = () => lab.open({ kind: "dev", id: pdu.id, sec: "full" });
  const maintenance = mode => act.app.openMaintenance(mode, pdu.id);
  const passwords = data.maintenance?.password_mode, noMaintenance = !can.operate ? "Needs the Operator role" : passwords == null ? "The maintenance state is not loaded yet" : passwords === "unavailable" ? "Maintenance needs a configured password" : "";

  // Why an action does nothing: the same rules as server/serverPower.js.
  const why = action => {
    if (busy) return "A power request is in progress";
    if (!pdu.enabled) return `${pdu.name} is disabled; an Admin can enable it in its window`;
    if (pdu.reach !== "online") return `${pdu.name} is not reachable; its outlets cannot be switched`;
    if (pdu.maintenance && action !== "off") return `${pdu.name} is in maintenance; restore it first`;
    if (o.protected && action !== "on") return "This outlet is protected; it is never switched off from Lab Manager";
    if (o.state === action) return `It is already ${action}`;
    return action === "cycle" && o.state === "off" ? "It is off; switch it on instead" : "";
  };
  async function power(action) {
    const accepted = await confirm(outletQuestion({ device: pdu.device, shown: pdu.status, before: data.pduStatuses?.[pdu.id], number: n, action, reread: () => api.getPduStatus(pdu.id) }));
    if (!accepted) return;
    setBusy(action);
    try {
      const result = await act.app.outletAction(pdu.device, n, action, true);
      act.toast(result?.ok === false ? result.error : `${pdu.name} outlet ${n}${server ? ` (${server.name})` : o.label ? ` (${o.label})` : ""} is ${action === "cycle" ? "cycled" : action}.`, { tone: result?.ok === false ? "error" : "ok" });
    } finally { setBusy(""); }
  }
  const more = () => [
    nativeUrl(pdu.device) && { id: "native", label: "Its own web page", icon: "external", href: nativeUrl(pdu.device), newTab: true },
    pdu.maintenance ? { id: "restore", label: "Restore from maintenance", icon: "tool", disabled: !!noMaintenance, note: noMaintenance || undefined, onSelect: () => maintenance("restore") }
      : { id: "shutdown", label: "Shut down for maintenance", icon: "tool", disabled: !!noMaintenance, note: noMaintenance || undefined, onSelect: () => maintenance("shutdown") },
    { id: "power-page", label: "All PDUs", icon: "bolt", href: "/?tab=power", onSelect: () => act.goTo("power") },
    { id: "link", label: "Copy link", icon: "link", onSelect: () => copyLink(`open=dev:${encodeURIComponent(pdu.id)}${n ? `&port=${n}` : ""}`, `${pdu.name}${n ? ` outlet ${n}` : ""}`) },
  ];
  const figures = [pdu.watts == null ? "" : `${kw(pdu.watts)}${pdu.partial ? " at least" : ""}`,
    pdu.amps == null ? "" : `${pdu.ampsEstimated ? "about " : ""}${pdu.amps.toFixed(1)} of ${pdu.ratedAmps} A${pdu.volts ? ` at ${Math.round(pdu.volts)} V` : ""}`].filter(Boolean).join(", ");
  const say = o && [o.state === "unknown" ? "no reading" : o.state, o.state !== "off" && o.watts != null && `${o.watts} W`, o.protected && "protected"].filter(Boolean).join(", ");
  return <>
    <Who name={pdu.name} rail={<>
      <Btn icon="bolt" data-action="open-device" onClick={open}>Open PDU</Btn>
      {pdu.maintenance && <ActBtn why={noMaintenance} onClick={() => maintenance("restore")}>Restore</ActBtn>}
      <MenuBtn icon="more" square className="d-more" label={`More for ${pdu.name}`} items={more}/></>}>
      {pdu.maintenance ? <p className="k-warn" dir="auto">In maintenance{pdu.maintenance.reason ? `: ${pdu.maintenance.reason}` : ""}</p>
        : pdu.reach === "offline" ? <p className="k-bad">Not reachable{pdu.error ? `: ${pdu.error}` : ""}</p> : pdu.reach !== "online" && <p className="k-warn">No reading from it yet</p>}
      {figures && <p>{figures}</p>}
      <p>{pdu.free} of {many(pdu.outlets.length, "outlet")} free{pdu.unknown > 0 && `, ${pdu.unknown} without a reading`}</p>
      {(pdu.temperature != null || pdu.leak) && <p>{pdu.temperature != null && `${pdu.temperature} °C`}{pdu.humidity != null && `, ${pdu.humidity}% humidity`}{pdu.leak && <span className="k-bad"> Water leak detected</span>}</p>}
      <p className="k-dim">{pdu.racks.join(" and ") || "No rack"}{pdu.model && `, ${pdu.model}`}{pdu.ip && <>, <span className="k-mono">{pdu.ip}</span></>}</p>
    </Who>
    <section className="d-c d-six" aria-label={`Outlets of ${pdu.name}`}>
      <div className="d-cells">{pdu.outlets.map(x => {
        const s = map.byKey.get(x.serverKey), text = s?.name || x.label || (x.kind === "anon" ? "No name" : x.kind === "unknown" ? "No reading" : "Free");
        return <button key={x.n} type="button" className="d-cell" data-kind={x.kind} data-off={x.state === "off" && x.kind !== "free" ? "" : undefined} aria-pressed={x.n === n} title={text}
          onClick={() => onSelect({ kind: "dev", id: pdu.id, port: x.n })}><i>{x.n}</i><em>{x.state === "off" ? "Off" : x.watts != null && x.kind !== "free" ? `${x.watts} W` : ""}</em><strong dir="auto">{text}</strong></button>;
      })}</div>
      <PortRail key={`${pdu.id}:${n}`} what="outlet" device={pdu} n={o ? n : 0} label={o?.label || ""} lab={lab}
        idle={`${many(named, "server")}${loads ? `, ${many(loads, "outlet")} with power but no name` : ""}. Choose an outlet to name it or switch it.`}
        text={o && <><b>Outlet {n}</b> <span dir="auto">{server?.name || o.label || (o.kind === "anon" ? "no name" : "")}</span> {say}</>}
        server={server} onSelect={onSelect}>
        {can.operate && o && ["on", "off", "cycle"].map(a => <ActBtn key={a} data-power={a} why={why(a)} aria-label={`Power ${a}, ${pdu.name} outlet ${n}`} onClick={() => power(a)}>{busy === a ? "Switching" : a[0].toUpperCase() + a.slice(1)}</ActBtn>)}
      </PortRail>
    </section>
  </>;
}

export function DockKvm({ device: kvm, n, map, lab, onSelect }) {
  const { act, can } = lab;
  const copyLink = useCopyLink();
  const p = kvm.ports.find(x => x.n === n) || null, server = p && map.byKey.get(p.serverKey);
  const busy = kvm.ports.filter(x => x.inUse), cells = Math.max(8, Math.ceil(kvm.ports.length / 2));
  const more = () => [
    nativeUrl(kvm.device) && { id: "native", label: "Its own web page", icon: "external", href: nativeUrl(kvm.device), newTab: true },
    { id: "free", label: "Clear its IN USE marks", icon: "check", disabled: !can.operate || !busy.length, note: !can.operate ? "Needs the Operator role" : !busy.length ? "No port is marked IN USE" : undefined, onSelect: () => act.app.markKvmFree(kvm.id) },
    { id: "consoles-page", label: "All consoles", icon: "console", href: "/?tab=consoles", onSelect: () => act.goTo("consoles") },
    { id: "link", label: "Copy link", icon: "link", onSelect: () => copyLink(`open=dev:${encodeURIComponent(kvm.id)}${n ? `&port=${n}` : ""}`, `${kvm.name}${n ? ` port ${n}` : ""}`) },
  ];
  return <>
    <Who name={kvm.name} rail={<><Btn icon="console" data-action="open-device" onClick={() => lab.open({ kind: "dev", id: kvm.id, sec: "full" })}>Open KVM</Btn><MenuBtn icon="more" square className="d-more" label={`More for ${kvm.name}`} items={more}/></>}>
      {kvm.reach === "offline" ? <p className="k-bad">Not reachable{kvm.error ? `: ${kvm.error}` : ""}</p> : kvm.error ? <p className="k-warn">{kvm.error}</p> : kvm.reach !== "online" && <p className="k-warn">No reading from it yet</p>}
      <p>{kvm.ports.length - kvm.free} of {many(kvm.ports.length, "port")} used{busy.length > 0 && <span className="k-warn">, {busy.length} in use now</span>}</p>
      <p className="k-dim">{kvm.racks.join(", ") || "No rack"}{kvm.model && `, ${kvm.model}`}{kvm.ip && <>, <span className="k-mono">{kvm.ip}</span></>}</p>
    </Who>
    <section className="d-c d-six" aria-label={`Ports of ${kvm.name}`}>
      <div className="d-cells" style={{ "--cells": cells, "--rows": Math.max(1, Math.ceil(kvm.ports.length / cells)) }}>{kvm.ports.map(x => {
        const s = map.byKey.get(x.serverKey), text = s?.name || x.label || "Free";
        return <button key={x.n} type="button" className="d-cell" data-kind={x.label ? "server" : "free"} aria-pressed={x.n === n} title={text} onClick={() => onSelect({ kind: "dev", id: kvm.id, port: x.n })}><i>{x.n}</i><em className={x.inUse ? "k-warn" : undefined}>{x.inUse ? "IN USE" : ""}</em><strong dir="auto">{text}</strong></button>;
      })}</div>
      <PortRail key={`${kvm.id}:${n}`} what="port" device={kvm} n={p ? n : 0} label={p?.label || ""} lab={lab}
        idle={`${kvm.free ? many(kvm.free, "free port") : "No free port"}. Choose a port to open its console or name it.`}
        text={p && <><b>Port {n}</b> <span dir="auto">{server?.name || p.label || "free"}</span>{p.inUse && <span className="k-warn"> in use now</span>}</>}
        server={server} onSelect={onSelect} first={can.operate && p && <Btn icon="console" kind="go" data-action="console" onClick={() => act.app.openConsole(kvm.id, n)}>Console</Btn>}/>
    </section>
  </>;
}

// The chosen outlet or port: what it is, its server, its name (one port, PATCH direct-label with the name shown, so a
// name saved elsewhere meanwhile is never overwritten) and its actions.
function PortRail({ what, device, n, label, lab, idle, text, server, onSelect, first = null, children }) {
  const { act, can, data } = lab;
  const [draft, setDraft] = useState(null);        // the name being typed, or null
  const [state, setState] = useState({ busy: false, error: "" });
  const input = useRef(null);
  useEffect(() => { if (draft != null) input.current?.focus(); }, [draft == null]);   // eslint-disable-line react-hooks/exhaustive-deps
  const known = (data.devices || []).find(d => d.id === device.id) || device.device;
  const saved = String(known.labels?.[String(n)] ?? "");
  const hint = draft ? labelMoveHints(known, { ...known.labels, [n]: draft }, known.labels, data.devices)[n] : null;
  async function put(next, expected) {
    await act.during(() => api.setDirectLabel(device.id, n, next, expected));
    await Promise.all([act.app.refresh(), act.reload(["devices", "layout"])]);
  }
  async function save(e) {
    e.preventDefault();
    const next = draft.trim();
    if (state.busy) return;
    if (next === label) { setDraft(null); return; }
    setState({ busy: true, error: "" });
    try {
      await put(next, saved);
      setDraft(null); setState({ busy: false, error: "" });
      const undo = async () => { try { await put(saved, next); act.toast(`${device.name} ${what} ${n} has its old name again.`); } catch (err) { act.toast(`Not undone: ${errorMessage(err)}`, { tone: "error" }); } };
      act.toast(next ? `${device.name} ${what} ${n} is named ${next}.` : `The name of ${device.name} ${what} ${n} is cleared.`, { undo });
    } catch (err) {
      setState({ busy: false, error: errorMessage(err) });
      if (err.status === 409) act.app.refresh();
    }
  }
  if (!n) return <div className="d-rail"><p>{idle}</p></div>;
  if (draft != null) return <form className="d-rail" onSubmit={save}>
    <p><b>{what === "outlet" ? "Outlet" : "Port"} {n}</b></p>
    <input ref={input} className="k-in" dir="auto" aria-label={`Name of ${what} ${n} on ${device.name}`} placeholder="Name" maxLength={200} autoComplete="off" spellCheck={false} disabled={state.busy} value={draft} onChange={e => setDraft(e.target.value)}
      onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); setDraft(null); } }}/>
    <Btn type="submit" kind="go" disabled={state.busy}>{state.busy ? "Saving" : "Save"}</Btn><Btn disabled={state.busy} onClick={() => setDraft(null)}>Cancel</Btn>
    {(state.error || hint) && <p role={state.error ? "alert" : "status"} className={cx(state.error ? "k-bad" : "k-warn")} dir="auto">{state.error || `${hint.name} is on ${hint.where.join(", ")} already. To move it, use Move on the server.`}</p>}
  </form>;
  return <div className="d-rail">
    <p>{text}</p>
    {first}
    {server ? <Btn data-action="show-server" onClick={() => onSelect({ kind: "server", id: server.key })}>Show server</Btn>
      : can.operate && <Btn icon="edit" data-action="name-port" onClick={() => setDraft(label)}>{label ? "Rename" : "Name"}</Btn>}
    {children}
  </div>;
}
