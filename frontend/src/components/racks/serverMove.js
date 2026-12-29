// The free outlets of a rack and the words of a changed port name, for moving, swapping and adding servers (the owner's
// rules of 2026-11-10). Pure (no React, no DOM), so node --test can import it.
//
// - The PDU outlet and the KVM port belong to the FLOOR, never to the server: a server that lands on a floor takes over
//   that floor's outlet and port (the labels on the PDU / KVM are rewritten; the PDU and KVM devices never move). The
//   server does that with POST /api/devices/move-server (port labels, rack layout and the units that go along together
//   or not at all; a dry run previews it): a swap is { server, target_server, swap: true } (each takes the other's ports
//   and place), a move to an empty floor is { server, target_ports, target_rack, target_slot } (its outlet: the floor's
//   when known, else the one the person chose, else its own; its KVM port stays). The server also leaves "empty",
//   "KVM Power" and other placeholder labels out of rack_slots / rack_positions / rack_overrides when it writes them.
// - Everything on the floor moves with the server: the units (rack items) on the floor it leaves go to the floor it
//   lands on (a swap swaps both floors' units), unless the person turned that off. The server works them out itself
//   (units_follow in the move-server request; the server window's MoveDialog sends it).

// Outlet labels that say "nothing runs here": a free outlet. "KVM Power" and "PDU" feed equipment: never free.
const PLACEHOLDER_LABEL = /^(empty|free|spare|n\/a|-+)$/i;
const DEFAULT_LABEL = /^((outlet|port)\s*\d+)?$/i;

export const isSpareLabel = label => PLACEHOLDER_LABEL.test(String(label ?? "").trim());      // somebody wrote that it is free
export const isFreeOutletLabel = label => DEFAULT_LABEL.test(String(label ?? "").trim()) || isSpareLabel(label);

// The PDUs that feed a rack: its own and those shared with it ("shared:<rack>" in the PDU's notes).
export const rackPdus = (pdus, rack) => (pdus || []).filter(p => p && p.kind !== "rack" && (p.rack === rack ||
  String(p.notes || "").split(",").map(s => s.trim()).includes(`shared:${rack}`)));

// The free outlets of a rack's PDUs, each { pduId, pduName, outlet, label }: the outlets a PDU has (its outlet count, its
// saved labels and, with statuses, those a PDU that answers reports now) whose label is blank, a default name or a
// placeholder ("empty"). A label is what the pages show: the reading's, else the saved one.
// empty: the server's list of empty ports (GET /api/devices/locations empty_ports.pdu) when known; an outlet missing from
// it names a server there. That list only covers a PDU's outlet count, so an outlet beyond it (every outlet of a PDU
// whose count is not filled in: 0) goes by its label alone, as addOutlets (server/addServerModel.js) does.
export function freeOutlets(pdus, rack, empty = null, statuses = null) {
  const open = Array.isArray(empty) ? new Set(empty.map(p => `${p.device_id}:${Number(p.port)}`)) : null;
  const out = [];
  for (const pdu of rackPdus(pdus, rack)) {
    const labels = pdu.labels && typeof pdu.labels === "object" ? pdu.labels : {};
    const status = statuses?.[pdu.id];
    const live = new Map((status?.reachable && Array.isArray(status.outlets) ? status.outlets : []).map(o => [Number(o?.number), o]));
    const numbered = [...Object.keys(labels).map(Number), ...live.keys()].filter(n => Number.isInteger(n) && n > 0);
    const listed = Number(pdu.port_count) || 0;
    const count = Math.min(Math.max(listed, ...numbered, 0), 96);
    for (let outlet = 1; outlet <= count; outlet++) {
      const label = String((live.has(outlet) ? live.get(outlet).label : labels[String(outlet)]) ?? "").trim();
      if (!isFreeOutletLabel(label)) continue;
      if (open && outlet <= listed && !open.has(`${pdu.id}:${outlet}`)) continue;
      out.push({ pduId: pdu.id, pduName: pdu.name || pdu.id, outlet, label });
    }
  }
  return out;
}

// The outlet that feeds an empty floor, when the PDU says so: the one outlet on the rack's PDUs that is labelled as
// free ("empty", "spare") and has the floor's number. null otherwise: the dialog asks which outlet feeds the floor
// (default: the server keeps its own). A free label on an outlet of another number says nothing about this floor
// (QA 2026-11-10: "Spare" on outlet 1 was offered for every floor), and two such outlets of that number are a guess.
export function floorOutlet(free, floor) {
  const numbered = (free || []).filter(o => !o.shared && PLACEHOLDER_LABEL.test(o.label) && o.outlet === floor);
  return numbered.length === 1 ? numbered[0] : null;
}

// One port label change of a move preview: "PDU 01 outlet 3: OPT13 → OPT11".
export function labelChangeText(change) {
  const word = change?.kind === "kvm" ? "port" : "outlet";
  return `${change?.device_name || change?.device_id} ${word} ${change?.port}: ${change?.before || "—"} → ${change?.after || "—"}`;
}
