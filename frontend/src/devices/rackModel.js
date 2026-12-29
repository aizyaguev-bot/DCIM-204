// What the window of a rack says (devices/RackWindow.jsx): its state in words, its power, its consoles, and one row per
// floor or shelf. Pure (no React, no DOM), on top of the one model of the lab (map/mapModel.js).
import { MAIN_STORAGE } from "../api/inventory.js";
import { rackLabel } from "../components/racks/floors.js";
import { deviceTrouble, freeText, kw, many } from "../map/mapModel.js";

const list = value => (Array.isArray(value) ? value : []);
const join = names => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

// The rack of the map by its name, or null: { name, storage, floors, other, servers, used, read, watched, pdus, kvms }, its
// PDUs and KVMs as the map has them. read: the list of units was read; until then nobody can say what is free in it.
// watched: the ping monitors were read; until then nobody can say that its servers are fine. wired: the list of PDUs and
// KVMs was read. Main storage is always there, also when nothing is in it.
export function rackOf(map, name) {
  const rack = map.racks.find(r => r.name === name), store = rack ? null : map.storages.find(s => s.name === name) || (name === MAIN_STORAGE ? { name, floors: [], other: [], used: 0 } : null);
  if (!rack && !store) return null;
  const { floors, other } = rack || store, used = floors.filter(f => f.server || f.slot.length).length;
  const servers = [...floors.flatMap(f => [f.server, ...f.more]), ...other.map(o => o.server)].filter(Boolean);
  return { name, storage: !rack, floors, other, servers, used, read: map.known.units, watched: map.known.monitoring, wired: map.known.devices !== false, pdus: map.pdus.filter(p => p.racks.includes(name)),
    kvms: rack ? rack.kvms.map(id => map.kvmById.get(id)).filter(Boolean) : map.kvms.filter(k => k.rack === name) };
}

// What is marked at its servers, in a sentence: "Optn84 does not reply", "2 servers do not reply", "Opt34: check failed".
// Red comes before yellow; null when nothing is marked.
function serversTrouble(servers) {
  const marked = servers.map(server => ({ server, mark: serverMark(server) })).filter(x => x.mark?.tone), bad = marked.filter(x => x.mark.tone === "bad"), of = bad.length ? bad : marked;
  if (!of.length) return null;
  const one = of.length === 1, who = one ? of[0].server.name : many(of.length, "server"), words = [...new Set(of.map(x => x.mark.word))];
  return { tone: of[0].mark.tone, word: of.every(x => x.server.status.key === "down") ? `${who} ${one ? "does" : "do"} not reply` : words.length === 1 ? `${who}: ${words[0].toLowerCase()}` : `${who} need a look` };
}

// The head: { word, tone, facts }. What is wrong with its power comes first, then with its servers, then its load; a total
// that misses a reading says "at least", and no reading is never 0 W. "ok" means that nothing in the rack is marked.
export function rackWords(rack) {
  const free = rack.floors.filter(f => !f.server).length;
  if (rack.storage) return { word: "Storage", tone: "off", facts: [!rack.read ? "Its units are not read yet" : rack.floors.length ? `${rack.used} of ${rack.floors.length} shelves used` : "Nothing is in it"] };
  const floors = free ? many(free, "free floor") : "No free floor", servers = serversTrouble(rack.servers);
  const none = rack.wired === false ? "Its PDU is not read yet" : "No PDU";
  if (!rack.pdus.length) return servers ? { ...servers, facts: [none, floors] } : { word: none, tone: "off", facts: [floors] };
  const wrong = rack.pdus.map(p => ({ p, trouble: deviceTrouble(p) })).find(x => x.trouble?.tone === "bad") || rack.pdus.map(p => ({ p, trouble: deviceTrouble(p) })).find(x => x.trouble?.tone);
  const known = rack.pdus.map(p => p.watts).filter(w => w != null), watts = known.length ? known.reduce((a, b) => a + b, 0) : null;
  const load = watts == null ? "" : `${kw(watts)}${rack.pdus.some(p => p.partial) ? " at least" : ""}`;
  const spare = rack.pdus.reduce((n, p) => n + p.free, 0), outlets = !rack.pdus.some(p => p.unknown < p.outlets.length) ? "" : spare ? many(spare, "free outlet") : "No free outlet";
  if (wrong) return { tone: wrong.trouble.tone, word: { Offline: `${wrong.p.name} does not answer`, Maintenance: `${wrong.p.name} is in maintenance`, Error: `${wrong.p.name} reports an error`, "No reading": `${wrong.p.name}: no reading` }[wrong.trouble.word]
    || `${wrong.p.name}: ${wrong.trouble.word}`, facts: [servers?.word, load, floors, outlets] };   // what the PDU itself reports: water, heat, a load near its limit
  if (servers) return { ...servers, facts: [load, floors, outlets] };
  const waiting = rack.pdus.some(p => deviceTrouble(p)?.word === "Reading"), off = rack.pdus.every(p => !p.enabled);
  return { word: load || (off ? `${rack.pdus.map(p => p.name).join(" and ")} ${rack.pdus.length > 1 ? "are" : "is"} disabled` : waiting ? "Reading its PDU" : "No reading"), tone: load && rack.watched ? "ok" : "unknown", facts: [floors, outlets] };
}

// One PDU: { load, amps, free, shared, trouble }. shared: the other racks it feeds.
export function pduLine(pdu, rackName) {
  const others = pdu.racks.filter(name => name !== rackName);
  return { load: pdu.watts == null ? "" : `${kw(pdu.watts)}${pdu.partial ? " at least" : ""}`, amps: pdu.amps == null ? "" : `${pdu.amps.toFixed(1)} of ${pdu.ratedAmps} A`,
    free: pdu.unknown < pdu.outlets.length ? freeText(pdu) : "",
    shared: others.length ? `Feeds ${join(others.map(rackLabel))} too` : "", trouble: deviceTrouble(pdu) };
}
// One KVM: { free, place, trouble }. place: only when it stands in another rack.
export const kvmLine = (kvm, rackName) => ({ free: !kvm.ports.length ? "" : kvm.free ? `${kvm.free} of ${many(kvm.ports.length, "port")} free` : `No free port of ${kvm.ports.length}`, place: kvm.rack && kvm.rack !== rackName ? `Stands in ${rackLabel(kvm.rack)}` : "", trouble: deviceTrouble(kvm) });

// What is marked at a server on its floor, by the rule of the map (map/RackMap.jsx seenAs): a problem with its word, or
// that it is off (its watts say so); nothing when it is fine.
export function serverMark(server) {
  if (server?.problem && ["bad", "warn"].includes(server.status.tone)) return { kind: server.status.mark, word: server.status.word, tone: server.status.tone };
  return server?.power?.state === "off" ? { kind: "off", word: "", tone: "" } : null;
}

// "Outlet 18 on PDU-Rack-04, console port 11 on KVM-Unit-1", or "No outlet, no console port".
export const wiresOf = server => [server.feeds.length ? join(server.feeds.map(f => `outlet ${f.n} on ${f.pduName}`)) : "no outlet",
  server.ports.length ? join(server.ports.map(p => `console port ${p.n} on ${p.kvmName}`)) : "no console port"].join(", ").replace(/^./, c => c.toUpperCase());

// "3, 5, 10 to 16"
export function ranges(numbers) {
  const out = [];
  for (const n of [...new Set(list(numbers))].sort((a, b) => a - b)) { const last = out[out.length - 1]; if (last && last[1] === n - 1) last[1] = n; else out.push([n, n]); }
  return out.map(([a, b]) => (a === b ? `${a}` : b === a + 1 ? `${a}, ${b}` : `${a} to ${b}`)).join(", ");
}

// The row that decides whether a rack is Storage: its own record, unless a PDU of it comes before it in the list
// (components/racks/floors.js storageRacksFromDevices). { row, storage, why }: why its kind cannot be changed, or "".
export function rackKind(devices, name) {
  const own = list(devices).filter(d => d?.rack === name && (d.kind === "rack" || d.kind === "pdu")), row = own.find(d => d.kind === "rack") || null;
  const why = name === MAIN_STORAGE ? "Main storage is always a storage." : !row ? "It has no record of its own, so it is a rack with floors." : own[0] !== row ? `${own[0].name} is in it, so it is a rack with floors.` : "";
  return { row, storage: name === MAIN_STORAGE || own[0]?.model === "Storage", why };
}
