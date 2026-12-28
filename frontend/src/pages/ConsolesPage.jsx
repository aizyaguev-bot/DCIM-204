// Consoles (?tab=consoles): every KVM with its ports by name; a port opens its server's console inside the page.
import { useMemo } from "react";
import { useLabData } from "../window/labWindowContext.js";
import { buildMap, many } from "../map/mapModel.js";
import { Btn, Icon, Page } from "../ui/kit.jsx";
import "./consoles.css";

export default function ConsolesPage() {
  const { data, can, act, errors, reload } = useLabData("all");
  const map = useMemo(() => buildMap(data, { operate: can.operate }), [data, can.operate]);
  if (!map.ready) return <Page name="consoles" title="Consoles">{errors.locations ? <div role="alert" className="k-note" data-tone="bad">The lab could not be read: {errors.locations} <Btn size="sm" onClick={() => reload()}>Try again</Btn></div> : <p role="status">Reading the KVMs…</p>}</Page>;
  return <Page name="consoles" title="Consoles" note={`${many(map.kvms.length, "KVM")}, ${many(map.totals.freePorts, "free port")}`}>
    <div className="cs-grid">{map.kvms.map(kvm => <section key={kvm.id} className="k-card" aria-label={kvm.name}>
      <header><h2><button type="button" className="k-lk" onClick={() => act.goTo("lab", { target: { kind: "dev", id: kvm.id } })}>{kvm.name}</button></h2><span>{kvm.racks.join(", ")}</span>
        {kvm.reach !== "online" && <b className="k-bad">{kvm.reach === "offline" ? "Offline" : "No reading"}</b>}</header>
      <ul>{kvm.ports.map(p => { const server = map.byKey.get(p.serverKey); return <li key={p.n} data-free={p.label ? undefined : ""}>
        <i>{p.n}</i><b className="k-cut" dir="auto">{server?.name || p.label || "Free"}</b>
        <span className="k-cut" dir="auto">{server ? [server.rack && `${server.rack}${server.floor ? `, floor ${server.floor}` : ""}`, server.owner].filter(Boolean).join(", ") : ""}</span>
        {p.inUse && <em className="k-warn">In use</em>}
        {can.operate && p.label && <Btn size="xs" onClick={() => act.app.openConsole(kvm.id, p.n)}><Icon name="console" size={14}/>Open</Btn>}</li>; })}</ul>
    </section>)}</div>
  </Page>;
}
