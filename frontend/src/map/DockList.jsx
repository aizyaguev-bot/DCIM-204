// The details band when nothing is selected (map/Dock.jsx): what needs a look now, or what the search or a filter found,
// one row each with the reason and its console one click away. What the search found besides servers (units, PDUs, KVMs,
// racks, named outlets) stands in the same list, in the order the arrow keys walk it. Folded it is one line.
import { useEffect, useMemo, useRef } from "react";
import { floorName, rackLabel } from "../components/racks/floors.js";
import { Btn, cx, Icon, Mark, Name, Toggle } from "../ui/kit.jsx";
import { unnamedText } from "../pages/powerModel.js";
import { devicesNeedLook, FILTERS, foundRows, foundTitle, many, needLookText, serversNeedLook, shortPdu, whyFound } from "./mapModel.js";

const ICONS = { rack: "racks", pdu: "bolt", outlet: "bolt", kvm: "console", port: "console", unit: "box", cooling: "snow" };
const SPLIT = 6;                                    // more rows than this stand in two columns

export default function DockList({ map, lab, found, results, moving, filling, q, show, at, folded, onSelect, onCancelMove }) {
  const { act, can } = lab, list = useRef(null);
  const text = q.trim(), filter = found && FILTERS.find(f => f.key === show), asking = moving || filling;
  const devices = found ? [] : devicesNeedLook(map);
  // The servers the map cannot show (they stand on no floor) come first: nobody sees them anywhere else.
  const look = useMemo(() => { const all = serversNeedLook(map); return foundRows({ servers: [...all.filter(s => !s.floor), ...all.filter(s => s.floor)], floors: [], others: [] }); }, [map]);
  const rows = found ? results : look;
  useEffect(() => { if (text) list.current?.querySelector(".is-at")?.scrollIntoView({ block: "nearest" }); }, [at, text]);

  if (!map.servers.length && !map.racks.length && !found) return <Empty lab={lab} folded={folded}/>;
  const none = !map.servers.length;                 // racks, but no server yet
  const title = text ? foundTitle(results, text) : none ? "No servers yet" : filter ? filter.one ? many(rows.length, filter.one) : `${many(rows.length, "server")}, ${filter.word}`
    : [devices.length && `${many(devices.length, "device")} ${devices.length === 1 ? "has" : "have"} a problem`, needLookText(rows.length, map.known.monitoring)].filter(Boolean).join(", ");
  const heading = <>{moving && <>Swap <span dir="auto">{moving.name}</span> with: </>}{filling && <>Move to {floorName(filling.rack, filling.n)}: </>}{title}</>;
  if (folded) return <div className="d-strip"><h2>{heading}</h2>
    <div className="d-names">{rows.slice(0, 12).map(r => <Toggle key={r.id} onClick={() => onSelect(r.target)}>{r.server ? <Mark kind={r.server.status.mark}/> : <Icon name={iconOf(r)} size={13}/>}<span dir="auto">{nameOf(r)}</span></Toggle>)}</div>
    {asking && <div className="d-rail"><Btn onClick={onCancelMove}>Cancel</Btn></div>}</div>;

  const row = (r, i) => {
    const s = r.server, port = s?.ports[0], here = r.floor?.server, why = s ? whyFound(s, text, show) : null;
    const at0 = s || (r.floor && { rack: r.floor.rack, floor: r.floor.n }), place = at0 ? (at0.floor ? floorName(at0.rack, at0.floor) : rackLabel(at0.rack) || "Not on a rack") : r.other.place;
    // One storage: "Shelf 4" says it, and stays whole in two columns.
    const brief = half && at0?.floor && map.storages.length === 1 && at0.rack === map.storages[0].name ? `Shelf ${at0.floor}` : place;
    return <li key={r.id} data-kind={r.kind} className={cx("d-row", text && i === at && "is-at")} onClick={e => { if (!e.target.closest("[data-own]")) onSelect(r.target); }}>
      {s ? <Mark kind={s.status.mark} size={13}/> : <Icon name={iconOf(r)} size={14}/>}
      <button type="button" className="d-nm k-cut" dir="auto" title={nameOf(r)}>{nameOf(r)}</button>
      {s ? <span className={cx("d-why k-cut", { bad: "k-bad", warn: "k-warn" }[why.tone])} title={why.text}>{why.text}</span>
        : <Name className="d-why">{r.floor ? [here ? `With ${here.name}` : "Without a server", r.entry.sn ? `S/N ${r.entry.sn}` : r.entry.pn && `P/N ${r.entry.pn}`].filter(Boolean).join(", ") : [r.other.note, r.other.detail].filter(Boolean).join(", ")}</Name>}
      <span className="d-own k-cut" dir="auto">{s || here ? (s || here).owner || ((s || here).noOwner && <span className="k-dim">No owner</span>) : r.entry?.owner}</span>
      <span className="d-pl k-cut" title={place}>{brief}</span>
      {can.operate && port ? <Btn size="xs" icon="console" data-own="" aria-label={`Console of ${s.name}`} title={`${port.kvmName}, port ${port.n}${port.inUse ? ", in use now" : ""}`} onClick={() => act.app.openConsole(port.kvmId, port.n)}><span>Console</span></Btn> : <span/>}
    </li>;
  };
  const total = rows.length + devices.length, wide = !!found, half = wide && total > SPLIT ? Math.ceil(total / 2) : 0;
  return <>
    <section className={cx("d-c d-list", wide ? "d-wide" : "d-five")}><h3><span role="status">{heading}</span>{asking && <Btn size="xs" onClick={onCancelMove}>Cancel</Btn>}</h3>
      <ul ref={list} className="d-rows" data-half={half ? "" : undefined} style={half ? { "--half": half } : undefined}>
        {devices.map(d => <li key={d.id} className="d-row" onClick={() => onSelect({ kind: "dev", id: d.id })}>
          <Mark kind={d.mark} size={13}/><button type="button" className="d-nm k-cut">{d.name}</button><span className={cx("d-why k-cut", d.tone === "bad" ? "k-bad" : "k-warn")} title={d.text}>{d.text}</span><span className="d-own">{d.servers > 0 && many(d.servers, "server")}</span><span className="d-pl"/><span/></li>)}
        {rows.map(row)}
        {!found && !total && (none || map.known.monitoring) && <li className="d-all">{none ? "Add the first one on a free floor." : "Every server that is monitored answers, and every PDU and KVM can be reached."}</li>}
      </ul></section>
    {!found && map.loads.length > 0 && <section className="d-c d-list d-three d-loads-c"><h3><span className="k-cut" title={unnamedText(map.loads)}>{unnamedText(map.loads)}</span></h3>
      <div className="d-loads">{map.loads.slice(0, 18).map(l => <button key={`${l.pduId}:${l.n}`} type="button" className="d-load" title={`${l.pduName}, outlet ${l.n}`} onClick={() => onSelect({ kind: "dev", id: l.pduId, port: l.n })}><span className="k-cut">{shortPdu(l.pduName)} outlet {l.n}</span><b>{l.watts == null ? "–" : `${Math.round(l.watts)} W`}</b></button>)}</div></section>}
  </>;
}

const nameOf = r => (r.server || r.entry || r.other).name;
const iconOf = r => ICONS[r.kind === "place" ? r.entry.kind : r.kind] || "box";

// A lab without anything in it yet: a server stands on the rack of its outlet, so a PDU comes first.
function Empty({ lab, folded }) {
  const { act, can } = lab;
  const add = can.operate && <Btn icon="plus" kind="go" data-action="first-pdu" onClick={() => act.goTo("inventory", { params: { type: "pdu" } })}>Add the first PDU</Btn>;
  const say = "A server stands in the rack of its power outlet, so the first thing to add is a PDU.";
  return folded ? <div className="d-strip"><h2>The lab is empty</h2><p>{say}</p><div className="d-rail">{add}</div></div>
    : <section className="d-c d-who"><h2>The lab is empty</h2><div className="d-b"><p>{say}</p></div><div className="d-rail">{add}</div></section>;
}
