// The map: a column per rack with its four floors (1 at the top), the storage shelves as the last column, and under them
// the PDUs and the KVMs, each as wide as the racks it serves. Every floor has one fixed size; its server is on top and
// its unit (or its connections) under it. Hovering or selecting draws the wires to the outlet and the port.
import { memo, useMemo, useRef } from "react";
import { floorName, rackLabel } from "../components/racks/floors.js";
import { midSplit } from "../components/racks/rackView.js";
import { STATES } from "../api/serverUse.js";
import { cx, Icon, IconBtn, Mark, Name } from "../ui/kit.jsx";
import { deviceTrouble, feedWords, freeText, kw, many, seenUse, shortKvm, unitTip, wattsText } from "./mapModel.js";
import { unnamedText } from "../pages/powerModel.js";
import { floorOf } from "./selection.js";
import Wires, { litBy } from "./Wires.jsx";
import "./use.css";

const LONG = 12;                                    // a longer name keeps its whole line
const USES = [["in_use", "over SSH"], ["running", "left running"], ["idle", "no key for an hour"], ["unknown", "not known"]];
const tileName = name => { const m = /^(optn?)\s*[-_]?\s*(\d+)/i.exec(name); return m ? <><small>{m[1]}</small>{m[2]}</> : <small className="k-cut">{name.split(/\s/)[0]}</small>; };
const givenTip = s => (s?.assigned ? [s.assigned.text, s.assigned.note, s.owner && `Owner ${s.owner}`] : []);
const autoTip = word => `This ${word} is not saved: it changes when the servers before it change. Pin it in the server's More menu.`;
const UNREAD = "The units are not read yet";
const sayHere = f => floorName(f.rack, f.n);
const isHit = (hits, f) => !hits || hits.has(f.key) || [f.server, ...f.more].some(s => s && hits.has(s.key));

export default function RackMap({ map, lab, thing, hits, moving, filling, peek, seat, phone, under, onFloor, onDevice, onRack, onShow, onAddServer, onPeek, onDragServer }) {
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
  // The floors keep the same handlers from one drawing to the next, so following the pointer redraws only the outlets.
  const latest = useRef(null);
  latest.current = { onFloor, onAddServer, onDragServer, addUnit: f => act.openDialog("scan-unit", { target: { rack: f.rack, u: f.n, position: "", label: f.server?.name || "" } }) };
  const on = useMemo(() => ({ floor: f => latest.current.onFloor(f), addServer: f => latest.current.onAddServer(f), addUnit: f => latest.current.addUnit(f), drag: key => latest.current.onDragServer?.(key) }), []);
  const common = f => ({ floor: f, selected: selectedFloor === f.key, hit: isHit(hits, f), moving: !!moving, self: !!moving && [f.server, ...f.more].some(s => s?.key === moving.key), tabStop: tabStop === f.key,
    drag: can.operate && !!onDragServer, adds: can.operate && !moving && !filling, known: map.known.units, phone: !!phone, on });
  const edges = useMemo(() => [["switch", "Switch"], ["ups", "UPS"], ["cooling", "Cooling"]].filter(([type]) => [...map.racks, ...map.storages].some(r => r.floors.some(f => f.slot[0] && (f.slot[0].kind === "cooling" ? "cooling" : f.slot[0].type) === type))), [map]);
  return <section className="lab-map" data-map="" data-dim={hits ? "" : undefined} data-soft={soft ? "" : undefined} aria-label="Map of the lab" style={{ "--n": columns, "--racks": map.racks.length }}
    onPointerOver={trace} onPointerLeave={() => onPeek(null)}>
    <div className="map-grid">
      <div className="map-racks">
        <div className="map-nums" aria-hidden="true">{[1, 2, 3, 4].map(n => <span key={n}>{n}</span>)}</div>
        {map.racks.map((rack, i) => <section key={rack.name} className="map-rack" data-rack={rack.name} aria-label={rack.name} style={{ gridColumn: i + 2 }}>
          <header><h2><button type="button" data-on={thing.kind === "rack" && thing.rack.name === rack.name ? "" : undefined} onClick={() => onRack(rack.name)}><RackName name={rack.name}/></button></h2>
            {rack.maintenance ? <span className="k-warn">Maintenance</span> : rack.status === "offline" ? <span className="k-bad">PDU offline</span> : null}
            <Others place={rack} onRack={onRack}/></header>
          {rack.floors.map(f => <Floor key={f.key} under={under} {...common(f)}/>)}
        </section>)}
      </div>
      {map.storages.map((storage, i) => <section key={storage.name} className="map-rack map-store" data-rack={storage.name} aria-label={rackLabel(storage.name)} style={{ gridColumn: map.racks.length + 2 + i }}>
        <header><h2><button type="button" data-on={thing.kind === "rack" && thing.rack.name === storage.name ? "" : undefined} onClick={() => onRack(storage.name)}>{rackLabel(storage.name)}</button></h2>
          <Others place={storage} onRack={onRack}/><span className="map-way" title={storage.used == null ? UNREAD : undefined}>{storage.used ?? "–"} of {storage.floors.length}</span></header>
        {[0, 4, 8, 12].map(from => <div key={from} className="map-group">{storage.floors.slice(from, from + 4).map(f => <Shelf key={f.key} {...common(f)}/>)}</div>)}
      </section>)}
      <span className="map-bi" data-row="pdu" aria-hidden="true"><Icon name="bolt" size={13}/></span>
      <Band kind="pdu" title="Power" note={map.loads.length ? unnamedText(map.loads) : ""} cells={map.bands.pdus} devices={map.pdus} columns={columns}>
        {pdu => <PduStrip key={pdu.id} pdu={pdu} map={map} hits={hits} selected={thing.kind === "pdu" && thing.device.id === pdu.id} at={thing.kind === "pdu" && thing.device.id === pdu.id ? thing.n : 0} lit={show} soft={!!soft} onDevice={onDevice}/>}
      </Band>
      <span className="map-bi" data-row="kvm" aria-hidden="true"><Icon name="console" size={13}/></span>
      <Band kind="kvm" title="Consoles" note={freePorts(map.totals.freePorts)} cells={map.bands.kvms} devices={map.kvms} columns={columns}>
        {kvm => <KvmStrip key={kvm.id} kvm={kvm} map={map} hits={hits} selected={thing.kind === "kvm" && thing.device.id === kvm.id} at={thing.kind === "kvm" && thing.device.id === kvm.id ? thing.n : 0} lit={show} soft={!!soft} onDevice={onDevice}/>}
      </Band>
      <div className="map-key" style={{ gridColumn: `${map.bands.pdus && map.bands.kvms && map.storages.length ? map.racks.length + 2 : columns + 1} / -1` }}>
        <Loose map={map} act={act} onShow={onShow}/>
        <span><i className="map-o" data-kind="server"/>Server</span><span><i className="map-o" data-kind="server" data-off=""/>Off</span><span><i className="map-o"/>Free</span>
        <span><i className="map-o" data-kind="anon"/>No name</span><span><i className="map-o" data-kind="unknown"/>No reading</span>
        {map.servers.some(s => s.assigned) && <span><i className="map-given"/>Assigned</span>}
        <span><i className="map-port is-used is-busy"/>Console in use</span>{edges.map(([type, word]) => <span key={type}><i className="map-edge" data-type={type}/>{word}</span>)}{map.known.use && USES.map(([state, say]) => <span key={state}><Use of={STATES[state]} state={state}/>{say}</span>)}
      </div>
      {!phone && <Wires map={map} thing={soft ? { kind: "server", server: map.byKey.get(peek) } : thing} seat={soft ? {} : seat} soft={!!soft} under={under}/>}
    </div>
  </section>;
}

const freePorts = n => (n ? many(n, "free port") : "no free port");

// "Rack-05" with its word quieter, so the numbers read as a row; any other name as it is. On a phone only the number.
function RackName({ name }) {
  const m = /^(rack)([-_\s]*)(\d+)$/i.exec(name);
  return m ? <><span className="map-word">{m[1]}{m[2]}</span>{m[3]}</> : name;
}

// What is saved for a rack or the storage outside its floors: counted at its name, listed in its details.
function Others({ place, onRack }) {
  if (!place.other.length) return null;
  return <button type="button" className="map-other" onClick={() => onRack(place.name)} title={place.other.map(o => o.name).join(", ")}>+{place.other.length}<span className="k-sr"> without a {place.pdus ? "floor" : "shelf"}</span></button>;
}

// What the map cannot show: the servers that stand on no floor (a filter lists them) and the loose cooling units.
function Loose({ map, act, onShow }) {
  const servers = map.unplaced, cooling = map.looseCooling;
  if (!servers.length && !cooling.length) return null;
  const worst = ["bad", "warn"].map(tone => servers.find(s => s.problem && s.status.tone === tone)).find(Boolean);
  return <p>Not on a floor: {servers.length > 0 && <button type="button" className="k-lk" onClick={() => onShow("unplaced")}>{worst && <Mark kind={worst.status.mark} size={11}/>}{many(servers.length, "server")}</button>}{servers.length > 0 && cooling.length > 0 && ", "}
    {cooling.length > 0 && <button type="button" className="k-lk" dir="auto" onClick={() => act.open({ kind: "cooling", id: cooling[0].id })}>{cooling[0].name}</button>}
    {cooling.length > 1 && <> and <button type="button" className="k-lk" onClick={() => act.goTo("inventory", { params: { type: "cooling" } })}>{cooling.length - 1} more</button></>}</p>;
}

// The names a screen reader says start with the words on the screen, in their order, so "click OPT11 412 W" works by voice.
// (The spaces between the parts of a tile show nowhere; without them its text would be "OPT11412 W".)
const said = (seen, ...more) => [seen.filter(Boolean).join(" "), ...more.filter(Boolean)].join(", ");

// Too long for its line, a name or a number is cut before its last characters: they tell "adapter 1" from "adapter 2".
function Mid({ as: Tag = "span", className, children, ...rest }) {
  const { head, tail } = midSplit(children, 6);
  return <Tag className={cx("map-mid", className)} dir="auto" {...rest}><span>{head}</span>{tail && <span>{tail}</span>}</Tag>;
}
const Field = ({ label, value }) => <span className="map-id"><span>{label}</span>{value && <Mid as="code">{value}</Mid>}</span>;
const Plus = ({ of }) => of.length > 0 && <span className="map-xtra" title={of.map(x => x.name).join(", ")}>+{of.length}</span>;

// Dragging a server: its own tile starts it, every other floor and shelf takes it.
const dragged = (s, drag, on) => (s && drag ? { draggable: true, onDragStart: e => { e.dataTransfer.setData("text/plain", s.name); e.dataTransfer.effectAllowed = "move"; on.drag(s.key); }, onDragEnd: () => on.drag(null) } : { draggable: false });
const dropped = (floor, moving, drop, on) => (moving ? { onDragOver: e => { if (drop) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; } }, onDrop: e => { e.preventDefault(); if (drop) on.floor(floor); } } : {});

// Its status word, mark and colour on the map: a problem in its own colour, a server that is off with its ring. use: who
// uses it over SSH, while that is known or nothing else is wrong; its word stands where a problem has its own.
function seenAs(s) {
  const bad = !!s?.problem && ["bad", "warn"].includes(s.status.tone), off = s?.power.state === "off", burning = s?.status.key === "burning", use = burning ? { state: "burning", short: "Burning", text: s.status.detail } : s && seenUse(s);
  return { bad, off, tone: bad ? s.status.tone : undefined, mark: bad ? s.status.mark : off ? "off" : null, use: bad && use?.state === "unknown" ? null : use };
}
const Use = ({ of, state = of.state }) => <span className="use-word" data-use={state}>{of.short}</span>;

const Floor = memo(function Floor({ floor, under, selected, hit, moving, self, tabStop, drag, adds, known, phone, on }) {
  const s = floor.server, { bad, off, tone, mark, use } = seenAs(s);
  const units = floor.slot, unit = units[0], others = floor.more.length, drop = moving && !self, place = sayHere(floor);
  const long = !!s && s.name.length > LONG, label = s?.feeds.find(f => f.label && f.label !== s.name)?.label;        // "Optn114 (VM)" as its outlet names it
  const draw = s && (s.power.off ? `${s.power.off} of ${s.feeds.length} off` : s.power.state === "unknown" ? "– W" : wattsText(s)), given = s?.assigned, who = s && (given ? `${given.name}${given.late ? " late" : ""}` : s.owner || (s.noOwner ? "No owner" : ""));
  const watts = s && <span className={cx("map-w", s.power.off > 0 && "k-warn")} title={s.power.waiting ? "Its outlet is being read now" : s.power.state === "unknown" ? "The PDU gave no reading for its outlet" : s.power.off ? wattsText(s) : s.power.partial ? "At least: one of its outlets gave no reading" : undefined}>{draw}</span>;
  const auto = s?.auto && <span className="map-auto">auto</span>, tip = s && [label || s.name, ...givenTip(s), use?.text, s.auto && autoTip("floor")].filter(Boolean).join("\n");
  const feeds = s && feedWords(s), word = !bad && use?.short;        // on a phone the tile shows the name and this word, nothing else
  return <div className={cx("map-floor", !s && "is-free", selected && "is-sel", hit && "is-hit", drop && "is-target", self && "is-self")} data-tone={tone} data-off={off ? "" : undefined} data-given={given ? "" : undefined} data-floor={floor.key} data-key={s?.key || undefined}
    onClick={e => { if (!e.target.closest("[data-own]")) on.floor(floor); }} {...dropped(floor, moving, drop, on)}>
    <button type="button" className="map-srv" data-focus="" tabIndex={tabStop ? 0 : -1} aria-pressed={selected}
      aria-label={s ? said([s.name, phone && word, others > 0 && `+${others}`, !long && auto && "auto", !long && draw, who, long && auto && "auto", bad ? s.status.word : long && draw, !phone && word], place, ...givenTip(s), s.auto && "automatic floor", !bad && use?.state !== "burning" && s.status.word, use?.text, !who && "owner not read yet", s.power.waiting ? "power is being read" : s.power.state === "unknown" && "no power reading",
        others > 0 && `shares the floor with ${floor.more.map(x => x.name).join(", ")}`) : said([moving ? "Move here" : "Free"], place)} {...dragged(s, drag, on)}>
      {s ? <>
        <span className="map-ln" title={tip}>{mark && <Mark kind={mark} size={13}/>}<Mid as="b" className={cx("map-nm", long && "is-long")}>{s.name}</Mid> <Plus of={floor.more}/> {!long && <span className="map-way is-two">{auto} {watts}</span>}</span>{" "}
        <span className={cx("map-ln", given && "is-given")} title={[...givenTip(s), use?.text].filter(Boolean).join("\n") || undefined}>{given ? <><Name as="b">{given.name}</Name>{given.late && <> <b className="map-late">late</b></>}</> : s.owner ? <Name>{who}</Name> : <span className="map-none map-way">{who}</span>} {long && word ? <span className="map-way is-two">{auto} {watts}</span> : long && auto} {bad ? <span className="map-st">{s.status.word}</span> : word ? <Use of={use}/> : long && watts}</span>
        <span className="map-tile" aria-hidden="true">{mark && <Mark kind={mark} size={11}/>}{tileName(s.name)} {word && <Use of={use}/>}</span>
      </> : <><span className="map-ln"><span className="map-nm">{moving ? "Move here" : "Free"}</span></span><span className="map-tile" aria-hidden="true">{moving ? "Move here" : "Free"}</span></>}
    </button>
    {adds && !s && <button type="button" className="k-btn xs map-new" data-own="" tabIndex={tabStop ? 0 : -1} aria-label={`Add server on ${place}`} onClick={() => on.addServer(floor)}><Icon name="plus" size={13}/>Add server</button>}
    <div className="map-slot">
      {under === "connections" && s ? <dl className="map-con">
        <div data-w="kvm"><dt>Console</dt><dd className={s.ports.length ? "map-mid" : "map-no"} title={s.ports.map(p => `${p.kvmName} port ${p.n}`).join("; ") || undefined}>{s.ports.length ? <><span><span className="map-short">{shortKvm(s.ports[0].kvmName)}</span><span className="map-full">{s.ports[0].kvmName}</span></span><span> port {s.ports[0].n}{s.ports.length > 1 ? ` +${s.ports.length - 1}` : ""}</span></> : "–"}</dd></div>
        <div data-w="pdu" data-away={feeds.away ? "" : undefined}><dt>Power</dt><dd className={s.feeds.length ? cx("k-cut", feeds.away && "k-warn") : "map-no"} title={s.feeds.map(f => `${f.pduName} outlet ${f.n}${f.away ? `, a PDU that does not serve ${rackLabel(s.rack)}` : ""}`).join("; ") || undefined}>{s.feeds.length ? feeds.long : "–"}</dd></div>
        <div><dt>Switch</dt><dd className={s.switchPort ? "k-cut" : "map-no"} title={s.switchPort || undefined}>{s.switchPort || "–"}</dd></div>
      </dl> : unit ? <div className="map-unit" data-type={unit.kind === "cooling" ? "cooling" : unit.type} title={unitTip(unit)}>
        <span className="map-ln"><Mid>{unit.name}</Mid><Plus of={units.slice(1)}/></span>
        <Field label="P/N" value={unit.pn}/><Field label="S/N" value={unit.sn}/>
      </div> : <div className="map-unit is-none" aria-hidden="true" title={known ? undefined : UNREAD}><Field label="Name" value={known ? "" : "…"}/><Field label="P/N"/><Field label="S/N"/></div>}
    </div>
    {adds && known && !(s && under === "connections") && <IconBtn size="xs" className={cx("map-add", unit && "is-up")} icon="plus" iconSize={14} label={`Scan a unit into ${place}`} data-own="" tabIndex={tabStop ? 0 : -1} onClick={() => on.addUnit(floor)}/>}
  </div>;
});

const Shelf = memo(function Shelf({ floor, selected, hit, moving, self, tabStop, drag, adds, known, on }) {
  const s = floor.server, unit = floor.slot[0], more = [...floor.more, ...(s ? floor.slot : floor.slot.slice(1))], { bad, off, tone, mark, use } = seenAs(s);
  const title = s?.name || unit?.name, drop = moving && !self, here = drop && !s && !unit, type = !s && unit ? (unit.kind === "cooling" ? "cooling" : unit.type) : undefined;
  const given = s?.assigned, under = s ? [bad ? s.status.word : off ? "Off" : "", given ? `${given.name}${given.late ? ", late" : ""}` : s.owner || (s.noOwner ? "No owner" : "")].filter(Boolean).join(", ") : unit?.pn || unit?.sn || "";
  const taken = !bad && ["in_use", "running", "burning"].includes(use?.state) && use;        // the rest is in its tooltip: a shelf has no room for it
  return <><button type="button" className={cx("map-shelf", title && "has", selected && "is-sel", hit && "is-hit", drop && "is-target", here && "is-open", self && "is-self")} data-focus="" data-floor={floor.key} data-key={s?.key || undefined} data-tone={tone} data-off={off ? "" : undefined} data-given={given ? "" : undefined} data-type={type} tabIndex={tabStop ? 0 : -1} aria-pressed={selected}
    title={s ? [s.name, under, ...givenTip(s), use?.text, s.auto && autoTip("shelf")].filter(Boolean).join("\n") : unit && unitTip(unit)} aria-label={title ? said([floor.n, title, s?.auto && "auto", taken && taken.short, more.length > 0 && `+${more.length}`, under], sayHere(floor), ...givenTip(s), use?.text, s?.auto && "automatic shelf", unit?.pn && unit.sn && !s && `S/N ${unit.sn}`, !s && unit?.owner && `owner ${unit.owner}`) : said([floor.n, here && "Move here"], sayHere(floor), known ? "free" : "not read yet")}
    onClick={() => on.floor(floor)} {...dragged(s, drag, on)} {...dropped(floor, moving, drop, on)}>
    <i>{floor.n}</i> {title ? <><span className="map-ln">{mark && <Mark kind={mark} size={11}/>}<Mid>{title}</Mid> {(s?.auto || taken) && <span className="map-way is-two">{s.auto && <span className="map-auto">auto</span>} {taken && <Use of={taken}/>}</span>} <Plus of={more}/></span> {under && (s ? <span className={cx("map-sub k-cut", given && "is-given")} dir="auto">{under}</span> : <Mid as="code">{under}</Mid>)}</> : here && <span className="map-ln">Move here</span>}
  </button>
    {/* beside the shelf, not in it: a button holds no other button */}
    {adds && known && <span className="map-in"><IconBtn size="xs" className="map-add" icon="plus" iconSize={14} label={`Scan a unit into ${sayHere(floor)}`} tabIndex={tabStop ? 0 : -1} onClick={() => on.addUnit(floor)}/></span>}</>;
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

const outletTitle = (o, server) => `Outlet ${o.n}: ${server?.name || o.label || { anon: "no name", dark: "no name", unknown: "no reading" }[o.kind] || "free"}${o.state === "off" || o.state === "cycling" ? `, ${o.state}` : o.watts != null && o.kind !== "free" ? `, ${o.watts} W` : ""}`;
const partWords = d => `At least: ${d.unknown ? `${many(d.unknown, "outlet")} gave no reading` : "a part of its outlets gave no reading"}`;
// The one outlet or port to name beside the device: the selected server's, or the one chosen for a new server.
const oneOf = (own, lit) => (own && (lit.kind === "server" || lit.kind === "free") ? [...own][0] : null);
const numberAt = e => Number(e.target.closest?.("[data-o]")?.dataset.o) || null;

const PduStrip = memo(function PduStrip({ pdu, map, hits, selected, at, lit, soft, onDevice }) {
  const own = lit?.outlets.get(pdu.id), say = oneOf(own, lit);
  const trouble = say ? null : deviceTrouble(pdu), known = pdu.unknown < pdu.outlets.length;      // no reading at all: how many are free is not known
  const watts = `${kw(pdu.watts)}${pdu.partial && pdu.watts != null ? "+" : ""}`;
  return <button type="button" className={cx("map-dev map-pdu", selected && "is-sel", hits?.has(pdu.id) && "is-found")} data-device={pdu.id} aria-pressed={selected} onClick={e => onDevice({ kind: "dev", id: pdu.id, port: numberAt(e) })}
    aria-label={said([pdu.name, trouble ? trouble.word : !say && watts, say ? `outlet ${say}` : known && many(pdu.free, "free outlet")])}>
    <span className="map-cap"><b className="k-cut">{pdu.name}</b> {trouble ? <Trouble of={pdu} say={trouble}/> : !say && <span className="map-kw" title={pdu.partial && pdu.watts != null ? partWords(pdu) : undefined}>{watts}</span>}{" "}
      <span className={cx("map-free", say && "is-hot", say && soft && "is-soft")} title={say ? undefined : freeText(pdu)}>{say ? `outlet ${say}` : known ? `${pdu.free} free` : ""}</span></span>
    <span className="map-outs">{pdu.outlets.map(o => <i key={o.n} className={cx("map-o", own?.has(o.n) && (soft ? "is-peek" : "is-lit"), at === o.n && "is-at", hits && (hits.has(o.serverKey) || hits.has(`${pdu.id}:${o.n}`)) && "is-hit")} data-kind={o.kind === "free" ? undefined : o.kind} data-off={o.state === "off" ? "" : undefined}
      data-o={o.n} data-key={o.serverKey || undefined} title={outletTitle(o, map.byKey.get(o.serverKey))}/>)}</span>
  </button>;
});

const KvmStrip = memo(function KvmStrip({ kvm, map, hits, selected, at, lit, soft, onDevice }) {
  const own = lit?.ports.get(kvm.id), say = oneOf(own, lit);
  // The trouble stays beside the port of the selected server: without a reading nobody can tell whether its console is in use.
  const found = deviceTrouble(kvm), trouble = say && found?.word === "Reading" ? null : found, free = trouble?.word === "Reading" ? "" : kvm.free ? `${kvm.free} free` : "no free port";   // one word while it is read, as beside a PDU
  return <button type="button" className={cx("map-dev map-kvm", selected && "is-sel", hits?.has(kvm.id) && "is-found")} data-device={kvm.id} aria-pressed={selected} onClick={e => onDevice({ kind: "dev", id: kvm.id, port: numberAt(e) })} style={{ "--ports": Math.max(1, kvm.ports.length) }}
    aria-label={said([kvm.name, trouble?.word, say ? `port ${say}` : free], say && free)}>
    <span className="map-cap"><b className="k-cut">{kvm.name}</b> {trouble && <Trouble of={kvm} say={trouble}/>} <span className={cx("map-free", say && "is-hot", say && soft && "is-soft")} title={`${kvm.ports.length - kvm.free} of ${kvm.ports.length} ports have a server`}>{say ? `port ${say}` : free}</span></span>
    <span className={cx("map-ports", kvm.ports.length > 8 && "is-many")} aria-hidden="true">{kvm.ports.map(p => <i key={p.n} className={cx("map-port", p.label && "is-used", p.inUse && "is-busy", own?.has(p.n) && (soft ? "is-peek" : "is-lit"), at === p.n && "is-at", hits && (hits.has(p.serverKey) || hits.has(`${kvm.id}:${p.n}`)) && "is-hit")} data-o={p.n} data-key={p.serverKey || undefined}
      title={`Port ${p.n}: ${map.byKey.get(p.serverKey)?.name || p.label || "free"}${p.inUse ? ", its console is in use" : ""}`}/>)}</span>
  </button>;
});
