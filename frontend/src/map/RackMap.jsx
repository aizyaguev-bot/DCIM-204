// The map: a column per rack with its four floors (1 at the top), the storage shelves as the last column, and under them
// the PDUs and the KVMs, each as wide as the racks it serves. Every floor has one fixed size; its server is on top and
// its unit (or its connections) under it. Hovering or selecting draws the wires to the outlet and the port.
import { memo, useMemo, useRef } from "react";
import { cx, Icon, IconBtn, Mark, Name } from "../ui/kit.jsx";
import { deviceTrouble, kw, many, shortKvm, wattsText } from "./mapModel.js";
import { floorOf } from "./selection.js";
import Wires, { litBy } from "./Wires.jsx";

const LONG = 12;                                    // a longer name keeps its whole line
const tileName = name => { const m = /^(optn?)\s*[-_]?\s*(\d+)/i.exec(name); return m ? <><small>{m[1]}</small>{m[2]}</> : <small className="k-cut">{name.split(/\s/)[0]}</small>; };

export default function RackMap({ map, lab, thing, hits, moving, peek, seat, phone, under, onFloor, onDevice, onRack, onPeek, onDragServer }) {
  const root = useRef(null);
  const { can, act } = lab;
  const selectedKey = thing.kind === "server" ? thing.server.key : null;
  const selectedFloor = thing.floor?.key || floorOf(map, thing.server)?.key || null;
  const columns = map.racks.length + map.storages.length;
  const lit = useMemo(() => litBy(map, thing, seat), [map, thing, seat]);
  const soft = useMemo(() => (peek && peek !== selectedKey ? litBy(map, { kind: "server", server: map.byKey.get(peek) }, {}) : null), [map, peek, selectedKey]);
  const show = soft || lit;
  const tabStop = selectedFloor || map.racks[0]?.floors[0]?.key;
  const trace = e => {
    if (e.pointerType === "touch") return;
    const at = e.target.closest?.("[data-key]");
    onPeek(at?.dataset.key || null);
  };
  const floor = f => <Floor key={f.key} floor={f} under={under} selected={selectedFloor === f.key} hit={!hits || hits.has(f.server?.key) || hits.has(f.key)} moving={!!moving} self={!!moving && f.server?.key === moving.key}
    tabStop={tabStop === f.key} operate={can.operate} onFloor={onFloor} onDrag={onDragServer} onAddUnit={() => act.openDialog("add-unit", { rack: f.rack, u: f.n })}/>;
  return <section className="lab-map" ref={root} data-map="" data-dim={hits ? "" : undefined} data-soft={soft ? "" : undefined} aria-label="Map of the lab" style={{ "--n": columns }}
    onPointerOver={trace} onPointerLeave={() => onPeek(null)}>
    <div className="map-grid">
      <div className="map-racks">
        <div className="map-nums" aria-hidden="true">{[1, 2, 3, 4].map(n => <span key={n}>{n}</span>)}</div>
        {map.racks.map((rack, i) => <section key={rack.name} className="map-rack" aria-label={rack.name} style={{ gridColumn: i + 2 }}>
          <header><h2><button type="button" data-on={thing.kind === "rack" && thing.rack.name === rack.name ? "" : undefined} onClick={() => onRack(rack.name)}><RackName name={rack.name}/></button></h2>
            {rack.maintenance ? <span className="k-warn">Maintenance</span> : rack.status === "offline" ? <span className="k-bad">PDU offline</span> : null}
            {rack.other.length > 0 && <button type="button" className="map-other" onClick={() => onRack(rack.name)} title={rack.other.map(o => o.name).join(", ")}>+{rack.other.length}<span className="k-sr"> saved outside its floors</span></button>}</header>
          {rack.floors.map(floor)}
        </section>)}
      </div>
      {map.storages.map((storage, i) => <section key={storage.name} className="map-rack map-store" aria-label={storage.name} style={{ gridColumn: map.racks.length + 2 + i }}>
        <header><h2><button type="button" data-on={thing.kind === "rack" && thing.rack.name === storage.name ? "" : undefined} onClick={() => onRack(storage.name)}>{storage.name}</button></h2><span>{storage.used} of {storage.floors.length}</span></header>
        {[0, 4, 8, 12].map(from => <div key={from} className="map-group">{storage.floors.slice(from, from + 4).map(f =>
          <Shelf key={f.key} floor={f} selected={selectedFloor === f.key} hit={!hits || hits.has(f.key) || hits.has(f.server?.key)} tabStop={tabStop === f.key} onFloor={onFloor}/>)}</div>)}
      </section>)}
      <span className="map-bi" data-row="pdu" aria-hidden="true"><Icon name="bolt" size={13}/></span>
      <Band kind="pdu" title="Power" note={map.loads.length ? `${many(map.loads.length, "outlet")} draw ${kw(map.totals.loadsWatts)} without a name` : ""} cells={map.bands.pdus} devices={map.pdus} columns={columns}>
        {pdu => <PduStrip key={pdu.id} pdu={pdu} map={map} hits={hits} selected={thing.kind === "pdu" && thing.device.id === pdu.id} at={thing.kind === "pdu" && thing.device.id === pdu.id ? thing.n : 0} lit={show} soft={!!soft} onDevice={onDevice}/>}
      </Band>
      <span className="map-bi" data-row="kvm" aria-hidden="true"><Icon name="console" size={13}/></span>
      <Band kind="kvm" title="Consoles" note={many(map.totals.freePorts, "free port")} cells={map.bands.kvms} devices={map.kvms} columns={columns}>
        {kvm => <KvmStrip key={kvm.id} kvm={kvm} map={map} hits={hits} selected={thing.kind === "kvm" && thing.device.id === kvm.id} at={thing.kind === "kvm" && thing.device.id === kvm.id ? thing.n : 0} lit={show} soft={!!soft} onDevice={onDevice}/>}
      </Band>
      <div className="map-key" style={{ gridColumn: columns + 1 }}>
        {map.looseCooling.length > 0 && <p>Not on a floor: <button type="button" className="k-lk" onClick={() => act.open({ kind: "cooling", id: map.looseCooling[0].id })}>{map.looseCooling[0].name}</button>{map.looseCooling.length > 1 && <> and <button type="button" className="k-lk" onClick={() => act.goTo("inventory", { params: { type: "cooling" } })}>{map.looseCooling.length - 1} more</button></>}</p>}
        <span><i className="map-o" data-kind="server"/>Server</span><span><i className="map-o" data-kind="anon"/>No name</span><span><i className="map-o" data-kind="unknown"/>No reading</span><span><i className="map-o"/>Free</span>
      </div>
      {!phone && <Wires root={root} map={map} thing={soft ? { kind: "server", server: map.byKey.get(peek) } : thing} seat={soft ? {} : seat} soft={!!soft} under={under}/>}
    </div>
  </section>;
}

// "Rack-05" with its word quieter, so the numbers read as a row; any other name as it is. On a phone only the number.
function RackName({ name }) {
  const m = /^(rack)([-_\s]*)(\d+)$/i.exec(name);
  return m ? <><span className="map-word">{m[1]}{m[2]}</span>{m[3]}</> : name;
}

// The names a screen reader says start with the words on the screen, in their order, so "click OPT11 412 W" works by voice.
const said = (seen, ...more) => [seen.filter(Boolean).join(" "), ...more.filter(Boolean)].join(", ");

const Field = ({ label, value }) => <span className="map-id"><span>{label}</span>{value && <code className="k-cut" title={value}>{value}</code>}</span>;

const Floor = memo(function Floor({ floor, under, selected, hit, moving, self, tabStop, operate, onFloor, onDrag, onAddUnit }) {
  const s = floor.server, bad = !!s?.problem && ["bad", "warn"].includes(s.status.tone), tone = bad ? s.status.tone : undefined;
  const units = floor.slot, unit = units[0], others = floor.more.length;
  const drop = moving && !self;
  const dnd = {
    onDragOver: moving ? e => { if (drop) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; } } : undefined,
    onDrop: moving ? e => { e.preventDefault(); if (drop) onFloor(floor); } : undefined,
  };
  const place = `${floor.rack}, floor ${floor.n}`;
  const name = s && <b className={cx("map-nm k-cut", s.name.length > LONG && "is-long")} dir="auto" title={s.name}>{s.name}</b>;
  const draw = s && (s.power.state === "unknown" ? "– W" : wattsText(s)), who = s && (s.owner || (s.noOwner ? "No owner" : ""));
  const watts = s && <span className="map-w" title={s.power.state === "unknown" ? "The PDU gave no reading for its outlet" : undefined}>{draw}</span>;
  const long = s && s.name.length > LONG;
  return <div className={cx("map-floor", !s && "is-free", selected && "is-sel", hit && "is-hit", drop && "is-target", self && "is-self")} data-tone={tone} data-floor={floor.key} data-key={s?.key || undefined}
    onClick={e => { if (!e.target.closest("[data-own]")) onFloor(floor); }} {...dnd}>
    <button type="button" className="map-srv" data-focus="" tabIndex={tabStop ? 0 : -1} aria-pressed={selected}
      aria-label={s ? said([s.name, others > 0 && `+${others}`, !long && draw, who, bad ? s.status.word : long && draw], place, !bad && s.status.word, !who && "owner not read yet", s.power.state === "unknown" && "no power reading",
        others > 0 && `shares the floor with ${floor.more.map(x => x.name).join(", ")}`) : said(["Free"], place)}
      draggable={!!(s && operate && onDrag)} onDragStart={s && onDrag ? e => { e.dataTransfer.setData("text/plain", s.name); e.dataTransfer.effectAllowed = "move"; onDrag(s.key); } : undefined} onDragEnd={s && onDrag ? () => onDrag(null) : undefined}>
      {s ? <>
        <span className="map-ln">{bad && <Mark kind={s.status.mark} size={13}/>}{name}{others > 0 && <span className="map-xtra">+{others}</span>}{!long && watts}</span>
        <span className="map-ln">{s.owner ? <Name>{s.owner}</Name> : <span className="map-none">{who}</span>}{bad ? <span className="map-st">{s.status.word}</span> : long ? watts : null}</span>
        <span className="map-tile" aria-hidden="true">{bad && <Mark kind={s.status.mark} size={11}/>}{tileName(s.name)}</span>
      </> : <><span className="map-ln"><span className="map-nm">Free</span></span><span className="map-tile" aria-hidden="true">Free</span></>}
    </button>
    <div className="map-slot">
      {under === "connections" && s ? <dl className="map-con">
        <div data-w="kvm"><dt>Console</dt><dd className={s.ports.length ? "k-cut" : "map-no"}>{s.ports.length ? <><span className="map-short">{shortKvm(s.ports[0].kvmName)}</span><span className="map-full">{s.ports[0].kvmName}</span> port {s.ports[0].n}{s.ports.length > 1 ? ` +${s.ports.length - 1}` : ""}</> : "–"}</dd></div>
        <div data-w="pdu"><dt>Power</dt><dd className={s.feeds.length ? "k-cut" : "map-no"}>{s.feeds.length ? `Outlet ${s.feeds.map(f => f.n).join(", ")}` : "–"}</dd></div>
        <div><dt>Switch</dt><dd className={s.switchPort ? "k-cut" : "map-no"} title={s.switchPort || undefined}>{s.switchPort || "–"}</dd></div>
      </dl> : unit ? <div className="map-unit" data-type={unit.kind === "cooling" ? "cooling" : unit.type}>
        <span className="map-ln"><Name>{unit.name}</Name>{units.length > 1 && <span className="map-xtra" title={units.slice(1).map(u => u.name).join(", ")}>+{units.length - 1}</span>}</span>
        <Field label="P/N" value={unit.pn}/><Field label="S/N" value={unit.sn}/>
      </div> : <div className="map-unit is-none" aria-hidden="true"><Field label="Name"/><Field label="P/N"/><Field label="S/N"/></div>}
    </div>
    {operate && !moving && !unit && under !== "connections" && <IconBtn size="xs" className="map-add" icon="plus" iconSize={14} label={`Add a unit on ${place}`} data-own="" tabIndex={tabStop ? 0 : -1} onClick={onAddUnit}/>}
  </div>;
});

const Shelf = memo(function Shelf({ floor, selected, hit, tabStop, onFloor }) {
  const s = floor.server, unit = floor.slot[0], more = floor.slot.length - 1 + floor.more.length + (s && unit ? 1 : 0);
  const title = s?.name || unit?.name;
  return <button type="button" className={cx("map-shelf", title && "has", selected && "is-sel", hit && "is-hit")} data-focus="" data-floor={floor.key} data-type={!s && unit ? (unit.kind === "cooling" ? "cooling" : unit.type) : undefined} tabIndex={tabStop ? 0 : -1} aria-pressed={selected}
    aria-label={title ? said(["Shelf", floor.n, title, more > 0 && `+${more}`, unit && (unit.pn || unit.sn)], unit?.pn && unit.sn && `S/N ${unit.sn}`) : `Shelf ${floor.n}, free`} onClick={() => onFloor(floor)}>
    <i>{floor.n}</i>{title && <><span className="map-ln"><Name>{title}</Name>{more > 0 && <span className="map-xtra">+{more}</span>}</span><code className="k-cut">{unit ? unit.pn || unit.sn : ""}</code></>}
  </button>;
});

// A row of devices lined up with the racks they serve; when they cannot be lined up, a plain row of equal cells.
function Band({ kind, title, note, cells, devices, columns, children }) {
  const byId = new Map(devices.map(d => [d.id, d]));
  const sorted = cells ? cells.map(cell => ({ ...cell, list: cell.ids.map(id => byId.get(id)).filter(Boolean) })) : null;
  return <div className="map-band" data-row={kind} data-plain={sorted ? undefined : ""} style={sorted ? undefined : { gridColumn: `2 / ${columns + 1}` }}>
    <h2 className="map-band-title">{title}<span>{note}</span></h2>
    {sorted ? sorted.map(cell => <div key={cell.ids.join()} className="map-cell" data-span={cell.to - cell.from + 1} style={{ gridColumn: `${cell.from + 2} / span ${cell.to - cell.from + 1}` }}>{cell.list.map(children)}</div>)
      : devices.map(d => <div key={d.id} className="map-cell">{children(d)}</div>)}
  </div>;
}

const Trouble = ({ of, say }) => <span className={cx("map-trouble k-cut", { bad: "k-bad", warn: "k-warn" }[say.tone])} title={of.error || undefined}>{say.word}</span>;

const outletTitle = (o, server) => `Outlet ${o.n}: ${server?.name || o.label || (o.kind === "anon" ? "no name" : o.kind === "unknown" ? "no reading" : "free")}${o.state === "off" ? ", off" : o.watts != null && o.kind !== "free" ? `, ${o.watts} W` : ""}`;

const PduStrip = memo(function PduStrip({ pdu, map, hits, selected, at, lit, soft, onDevice }) {
  const own = lit?.outlets.get(pdu.id);
  const say = own && (lit.kind === "server" || lit.kind === "free") ? [...own][0] : null;
  const trouble = deviceTrouble(pdu), known = pdu.unknown < pdu.outlets.length;      // no reading at all: how many are free is not known
  const pick = e => { const n = Number(e.target.closest?.("[data-o]")?.dataset.o) || null; onDevice({ kind: "dev", id: pdu.id, port: n }); };
  return <button type="button" className={cx("map-dev map-pdu", selected && "is-sel")} data-device={pdu.id} aria-pressed={selected} onClick={pick}
    aria-label={said([pdu.name, trouble ? trouble.word : !say && `${kw(pdu.watts)}${pdu.partial && pdu.watts != null ? "+" : ""}`, say ? `outlet ${say}` : known && many(pdu.free, "free outlet")])}>
    <span className="map-cap"><b className="k-cut">{pdu.name}</b>{trouble ? <Trouble of={pdu} say={trouble}/> : !say && <span className="map-kw">{kw(pdu.watts)}{pdu.partial && pdu.watts != null ? "+" : ""}</span>}
      <span className={cx("map-free", say && "is-hot", say && soft && "is-soft")}>{say ? `outlet ${say}` : known ? `${pdu.free} free` : ""}</span></span>
    <span className="map-outs">{pdu.outlets.map(o => <i key={o.n} className={cx("map-o", own?.has(o.n) && (soft ? "is-peek" : "is-lit"), at === o.n && "is-at", hits && hits.has(o.serverKey) && "is-hit")} data-kind={o.kind === "free" ? undefined : o.kind} data-off={o.state === "off" ? "" : undefined}
      data-o={o.n} data-key={o.serverKey || undefined} title={outletTitle(o, map.byKey.get(o.serverKey))}/>)}</span>
  </button>;
});

const KvmStrip = memo(function KvmStrip({ kvm, map, hits, selected, at, lit, soft, onDevice }) {
  const own = lit?.ports.get(kvm.id);
  const say = own && (lit.kind === "server" || lit.kind === "free") ? [...own][0] : null;
  const trouble = deviceTrouble(kvm);
  const pick = e => { const n = Number(e.target.closest?.("[data-o]")?.dataset.o) || null; onDevice({ kind: "dev", id: kvm.id, port: n }); };
  const used = `${kvm.ports.length - kvm.free} of ${kvm.ports.length} used`;
  return <button type="button" className={cx("map-dev map-kvm", selected && "is-sel")} data-device={kvm.id} aria-pressed={selected} onClick={pick} style={{ "--ports": Math.max(1, kvm.ports.length) }} aria-label={said([kvm.name, trouble?.word, say ? `port ${say}` : used], say && used)}>
    <span className="map-cap"><b className="k-cut">{kvm.name}</b>{trouble && <Trouble of={kvm} say={trouble}/>}<span className={cx("map-free", say && "is-hot", say && soft && "is-soft")}>{say ? `port ${say}` : used}</span></span>
    <span className="map-ports" aria-hidden="true">{kvm.ports.map(p => <i key={p.n} className={cx("map-port", p.label && "is-used", p.inUse && "is-busy", own?.has(p.n) && (soft ? "is-peek" : "is-lit"), at === p.n && "is-at", hits && hits.has(p.serverKey) && "is-hit")} data-o={p.n} data-key={p.serverKey || undefined}
      title={`Port ${p.n}: ${map.byKey.get(p.serverKey)?.name || p.label || "free"}${p.inUse ? ", IN USE" : ""}`}>{p.n}</i>)}</span>
  </button>;
});
