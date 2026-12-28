// Power (?tab=power): every PDU with its outlets by name, the lab's load, and where a new unit can be connected.
import { useMemo } from "react";
import { useLabData } from "../window/labWindowContext.js";
import MaintenanceColumn from "../components/MaintenanceColumn.jsx";
import { buildMap, kw, many } from "../map/mapModel.js";
import { Btn, Page } from "../ui/kit.jsx";
import "./power.css";

export default function PowerPage({ maintenanceError = "" }) {
  const { data, can, act, errors, reload } = useLabData("all");
  const map = useMemo(() => buildMap(data, { operate: can.operate }), [data, can.operate]);
  if (!map.ready) return <Page name="power" title="Power">{errors.locations ? <div role="alert" className="k-note" data-tone="bad">The lab could not be read: {errors.locations} <Btn size="sm" onClick={() => reload()}>Try again</Btn></div> : <p role="status">Reading the PDUs…</p>}</Page>;
  const { totals } = map;
  const show = (pdu, n) => act.goTo("lab", { target: { kind: "dev", id: pdu.id, port: n } });
  return <Page name="power" title="Power" note={`${kw(totals.watts)}${totals.partial && totals.watts != null ? " or more" : ""} on ${many(map.pdus.length, "PDU")}, ${many(totals.freeOutlets, "free outlet")}`}>
    <div className="pw-grid">{map.pdus.map(pdu => <section key={pdu.id} className="k-card pw-pdu" aria-label={pdu.name}>
      <header><h2><button type="button" className="k-lk" onClick={() => show(pdu)}>{pdu.name}</button></h2><span>{pdu.racks.join(", ")}</span>
        {pdu.maintenance ? <b className="k-warn">Maintenance</b> : pdu.reach !== "online" ? <b className="k-bad">{pdu.reach === "offline" ? "Offline" : "No reading"}</b> : null}
        <p><b>{kw(pdu.watts)}{pdu.partial && pdu.watts != null ? "+" : ""}</b>{pdu.amps != null && <> {pdu.ampsEstimated ? "about " : ""}{pdu.amps.toFixed(1)} A of {pdu.ratedAmps} A</>}</p></header>
      <div className="pw-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, (pdu.load || 0) * 100)}%` }}/></div>
      <div className="pw-outs">{pdu.outlets.map(o => { const server = map.byKey.get(o.serverKey); return <button key={o.n} type="button" data-kind={o.kind} data-off={o.state === "off" ? "" : undefined} onClick={() => show(pdu, o.n)}>
        <i>{o.n}</i><b className="k-cut" dir="auto">{server?.name || o.label || (o.kind === "anon" ? "No name" : o.kind === "unknown" ? "No reading" : "Free")}</b><span>{o.state === "off" ? "Off" : o.kind === "free" || o.watts == null ? "" : `${Math.round(o.watts)} W`}</span></button>; })}</div>
    </section>)}</div>
    {can.operate && map.pdus.length > 0 && <MaintenanceColumn pdus={map.pdus.map(p => p.device)} pduStatuses={data.pduStatuses} maintenance={data.maintenance} error={maintenanceError}
      onShutdown={p => act.app.openMaintenance("shutdown", p.id)} onRestore={p => act.app.openMaintenance("restore", p.id)}/>}
  </Page>;
}
