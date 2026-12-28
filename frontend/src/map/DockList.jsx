// The details band when nothing is selected (map/Dock.jsx): what needs a look now, or what the search or a filter found,
// one row each with the reason and its console one click away. Beside it: outlets that draw power without a name, or the
// units the search found in storage. Folded it is one line.
import { Btn, cx, Mark, Name, Toggle } from "../ui/kit.jsx";
import { needLookText, serversNeedLook } from "./DockServer.jsx";
import { FILTERS, kw, many, whyFound } from "./mapModel.js";
import { floorTarget } from "./selection.js";

// The PDUs and KVMs with a problem of their own: a check that failed (with the servers it hides), or no answer now.
export function devicesNeedLook(map) {
  const rows = map.deviceProblems.map(p => ({ id: p.device_id, name: p.device_name, text: p.detail || "Its check failed", servers: p.servers.length }));
  for (const d of [...map.pdus, ...map.kvms]) if (d.reach === "offline" && d.enabled && !rows.some(r => r.id === d.id)) rows.push({ id: d.id, name: d.name, text: d.error || "Not reachable", servers: 0 });
  return rows;
}

export default function DockList({ map, lab, found, q, show, at, folded, placeName, onSelect }) {
  const { act, can } = lab;
  const text = q.trim(), filter = FILTERS.find(f => f.key === show);
  const servers = found ? found.servers : serversNeedLook(map), floors = found?.floors || [], devices = found ? [] : devicesNeedLook(map);
  const quoted = `“${text}”`;
  const title = text ? servers.length ? `${many(servers.length, "server")} for ${quoted}` : floors.length ? `No server for ${quoted}` : `Nothing found for ${quoted}`
    : filter ? `${many(servers.length, "server")}, ${filter.word}` : [devices.length && `${many(devices.length, "device")} ${devices.length === 1 ? "has" : "have"} a problem`, needLookText(servers.length)].filter(Boolean).join(", ");
  if (folded) return <div className="d-strip"><h2>{title}</h2>
    <div className="d-names">{servers.slice(0, 12).map(s => <Toggle key={s.key} onClick={() => onSelect({ kind: "server", id: s.key })}><Mark kind={s.status.mark}/><span dir="auto">{s.name}</span></Toggle>)}</div></div>;
  const row = (s, i) => {
    const why = whyFound(s, text), port = s.ports[0];
    return <li key={s.key} className={cx("d-row", text && i === at && "is-at")} onClick={e => { if (!e.target.closest("[data-own]")) onSelect({ kind: "server", id: s.key }); }}>
      <Mark kind={s.status.mark} size={13}/>
      <button type="button" className="d-nm k-cut" dir="auto" title={s.name}>{s.name}</button>
      <span className={cx("d-why k-cut", { bad: "k-bad", warn: "k-warn" }[why.tone])} title={why.text}>{why.text}</span>
      <span className="d-own k-cut" dir="auto">{s.owner || <span className="k-dim">No owner</span>}</span>
      <span className="d-pl k-cut">{s.floor ? placeName(s.rack, s.floor) : s.rack || "Not on a rack"}</span>
      {can.operate && port ? <Btn size="xs" icon="console" data-own="" aria-label={`Console of ${s.name}`} title={`${port.kvmName}, port ${port.n}${port.inUse ? ", marked IN USE" : ""}`} onClick={() => act.app.openConsole(port.kvmId, port.n)}><span>Console</span></Btn> : <span/>}
    </li>;
  };
  return <>
    <section className="d-c d-list d-five"><h3 role="status">{title}</h3><ul className="d-rows">
      {devices.map(d => <li key={d.id} className="d-row" onClick={() => onSelect({ kind: "dev", id: d.id })}>
        <Mark kind="error" size={13}/><button type="button" className="d-nm k-cut">{d.name}</button><span className="d-why k-cut k-warn" title={d.text}>{d.text}</span><span className="d-own">{d.servers > 0 && many(d.servers, "server")}</span><span className="d-pl"/><span/></li>)}
      {servers.map(row)}
      {!found && !servers.length && !devices.length && <li className="d-all">Every server that is monitored answers, and every PDU and KVM can be reached.</li>}
    </ul></section>
    {floors.length > 0 ? <section className="d-c d-list d-three"><h3>{many(floors.length, "unit")} without a server</h3><div className="d-rows">{floors.map((f, i) =>
      <button key={f.floor.key} type="button" className={cx("d-row d-unit", text && servers.length + i === at && "is-at")} onClick={() => onSelect(floorTarget(f.floor))}><Name as="b">{f.entry.name}</Name><code className="k-cut k-mono">{f.entry.sn || f.entry.pn}</code><span>{placeName(f.floor.rack, f.floor.n)}</span></button>)}</div></section>
      : !text && map.loads.length > 0 && <section className="d-c d-list d-three d-loads-c"><h3>{many(map.loads.length, "outlet")} {map.loads.length === 1 ? "draws" : "draw"} {kw(map.totals.loadsWatts)} without a name</h3>
        <div className="d-loads">{map.loads.slice(0, 18).map(l => <button key={`${l.pduId}:${l.n}`} type="button" className="d-load" title={`${l.pduName}, outlet ${l.n}`} onClick={() => onSelect({ kind: "dev", id: l.pduId, port: l.n })}><span className="k-cut">{shortPdu(l.pduName)} outlet {l.n}</span><b>{Math.round(l.watts)} W</b></button>)}</div></section>}
  </>;
}

// "PDU-Raritan-05" -> "Raritan-05"-like short names where the common word only costs room.
const shortPdu = name => String(name).replace(/^PDU[-_\s]*/i, "") || name;
