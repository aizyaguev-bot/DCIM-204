// The wires of the map: from a server's floor into the gap beside its rack, down, along the channel over the outlets or
// the ports, and in. A selected PDU or KVM shows everything on it as one bus. Drawn from where things really are on the
// screen, again whenever the map changes size. Decoration for the eye: the same facts are text in the details band.
import { useLayoutEffect, useRef, useState } from "react";
import { floorOf } from "./selection.js";

// Which outlets and ports belong to what is selected: { kind, outlets: Map(pduId -> Set(n)), ports: Map(kvmId -> Set(n)) }.
export function litBy(map, thing, seat = {}) {
  const outlets = new Map(), ports = new Map();
  const add = (to, id, n) => { if (!id || !n) return; if (!to.has(id)) to.set(id, new Set()); to.get(id).add(n); };
  const whole = s => { for (const f of s.feeds) add(outlets, f.pduId, f.n); for (const p of s.ports) add(ports, p.kvmId, p.n); };
  if (thing?.kind === "server" && thing.server) whole(thing.server);
  else if (thing?.kind === "pdu") for (const o of thing.device.outlets) { if (o.serverKey) add(outlets, thing.device.id, o.n); }
  else if (thing?.kind === "kvm") for (const p of thing.device.ports) { if (p.serverKey) add(ports, thing.device.id, p.n); }
  else if (thing?.kind === "rack") for (const f of thing.rack.floors) { if (f.server) whole(f.server); }
  else if (thing?.kind === "free") { add(outlets, seat.outlet?.pduId, seat.outlet?.n); add(ports, seat.port?.kvmId, seat.port?.n); }
  else return null;
  return { kind: thing.kind, outlets, ports };
}

const round = (points, r = 4) => points.map(([x, y], i) => {
  const p = points[i - 1], n = points[i + 1];
  if (!p) return `M${x} ${y}`;
  if (!n) return `L${x} ${y}`;
  const far = c => Math.hypot(c[0] - x, c[1] - y) || 1, k = Math.min(r, far(p) / 2, far(n) / 2), to = c => `${x + (c[0] - x) / far(c) * k} ${y + (c[1] - y) / far(c) * k}`;
  return `L${to(p)}Q${x} ${y} ${to(n)}`;
}).join("");

function draw(root, map, thing, seat) {
  const grid = root.querySelector(".map-grid");
  if (!grid) return "";
  const m = grid.getBoundingClientRect(), R = Math.round;
  const box = el => { const b = el.getBoundingClientRect(); return { l: R(b.left - m.left), r: R(b.right - m.left), t: R(b.top - m.top), b: R(b.bottom - m.top), x: R((b.left + b.right) / 2 - m.left), y: R((b.top + b.bottom) / 2 - m.top) }; };
  const find = (attr, value) => root.querySelector(`[${attr}="${CSS.escape(value)}"]`);
  const gap = parseFloat(getComputedStyle(grid).columnGap) || 14, lane = kind => R(gap * (kind === "pdu" ? .43 : .78));
  // Every rack uses the gap on its left; a PDU shared by two racks closes the gap between them, so its last rack uses the right one.
  const order = map.racks.map(r => r.name);
  const side = rack => (map.pdus.some(p => p.racks.length > 1 && [...p.racks].sort((a, b) => order.indexOf(a) - order.indexOf(b)).at(-1) === rack) ? 1 : -1);
  const exit = (el, kind, sd) => {
    const row = el.querySelector(`[data-w="${kind}"]`), f = box(el), b = box(el.querySelector("[data-focus]") || el);
    return { x: sd < 0 ? f.l : f.r, y: row ? box(row).y : R(b.t + (b.b - b.t) * (kind === "kvm" ? .32 : .68)) };
  };
  const portOf = (id, n) => find("data-device", id)?.querySelector(`[data-o="${n}"]`);
  const d = [];
  const wire = (el, rack, kind, id, n) => {
    const port = el && portOf(id, n);
    if (!port) return;
    const sd = side(rack), a = exit(el, kind, sd), b = box(port), x = a.x + sd * lane(kind);
    d.push(round([[a.x, a.y], [x, a.y], [x, b.t - 4], [b.x, b.t - 4], [b.x, b.t]]));
  };
  if (thing.kind === "server" && thing.server) {
    const floor = floorOf(map, thing.server), el = floor && find("data-floor", floor.key);
    if (el?.closest(".map-racks")) { for (const p of thing.server.ports) wire(el, thing.server.rack, "kvm", p.kvmId, p.n); for (const f of thing.server.feeds) wire(el, thing.server.rack, "pdu", f.pduId, f.n); }
  } else if (thing.kind === "free") {
    const el = find("data-floor", thing.floor.key);
    if (seat.port) wire(el, thing.floor.rack, "kvm", seat.port.kvmId, seat.port.n);
    if (seat.outlet) wire(el, thing.floor.rack, "pdu", seat.outlet.pduId, seat.outlet.n);
  } else if (thing.kind === "pdu" || thing.kind === "kvm") {
    const channel = {}, trunk = {}, list = thing.kind === "pdu" ? thing.device.outlets : thing.device.ports;
    for (const o of list) {
      const s = map.byKey.get(o.serverKey), floor = floorOf(map, s), el = floor && find("data-floor", floor.key), port = portOf(thing.device.id, o.n);
      if (!el?.closest(".map-racks") || !port) continue;
      const sd = side(s.rack), a = exit(el, thing.kind, sd), x = a.x + sd * lane("kvm"), b = box(port);
      d.push(`M${a.x} ${a.y}H${x}M${b.x} ${b.t}V${b.t - 4}`);
      (trunk[x] ||= []).push(a.y); (channel[b.t - 4] ||= []).push(b.x);
    }
    const lows = Object.keys(channel).map(Number), xs = Object.keys(trunk).map(Number).sort((a, b) => a - b);
    if (lows.length) {
      const low = Math.max(...lows);
      for (const x of xs) d.push(`M${x} ${Math.min(...trunk[x])}V${low}`);
      for (const y of lows) d.push(`M${Math.min(...xs, ...channel[y])} ${y}H${Math.max(...xs.slice(1), ...channel[y])}`);
    }
  }
  return d.join("");
}

export default function Wires({ map, thing, seat, soft, under }) {
  const [path, setPath] = useState("");
  const svg = useRef(null), latest = useRef(null);
  const root = () => svg.current.closest("[data-map]");      // not a ref of the map: that one is still empty while its parts are put on the page
  latest.current = () => draw(root(), map, thing, seat || {});
  useLayoutEffect(() => { setPath(latest.current()); }, [map, thing, seat, under]);
  useLayoutEffect(() => {
    let here = true;
    const again = () => { if (here) setPath(latest.current()); };
    const watch = new ResizeObserver(again);
    watch.observe(root());
    document.fonts?.ready.then(again).catch(() => {});
    return () => { here = false; watch.disconnect(); };
  }, []);
  return <svg ref={svg} className="map-wires" data-soft={soft ? "" : undefined} aria-hidden="true"><path d={path}/></svg>;
}
