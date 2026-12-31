// Renaming a rack. Its name is written in many places: the records of its PDUs, KVMs and of the rack itself, the floors of
// its servers, its units and its cooling units. All of them are changed, one step after the other; when a step fails, the
// steps before it are taken back, so a rack is never split into two names. No server, PDU or unit moves.
// The requests are handed in, so node --test runs it (__tests__/rack-rename.test.js).
import { MAIN_STORAGE } from "../api/inventory.js";
import { many } from "../map/mapModel.js";

const list = value => (Array.isArray(value) ? value : []);
const doc = value => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
const same = (a, b) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();
const reason = e => e?.detail || e?.message || String(e);
const LAYOUT = { rack_slots: "/api/rack-slots", rack_positions: "/api/rack-positions", rack_overrides: "/api/rack-overrides", rack_items: "/api/rack-items" };
export const RACK_NAME_MAX = 80;

// Every name that a rack has in these lists.
export function rackNamesIn({ devices, layout = {}, chillers }) {
  return new Set([...list(devices).map(d => d?.rack), ...Object.keys(doc(layout.rack_slots)), ...Object.keys(doc(layout.rack_positions)), ...Object.keys(doc(layout.rack_items)),
    ...Object.values(doc(layout.rack_overrides)), ...list(chillers?.units).map(u => u?.rack)].filter(name => typeof name === "string" && name.trim()));
}
// What is wrong with the new name, or "".
export function renameProblem(from, to, names) {
  const next = String(to ?? "").trim();
  if (!next) return "Type a name for the rack.";
  if (from === MAIN_STORAGE) return "Main storage keeps its name.";
  if (next.length > RACK_NAME_MAX) return `The name can have at most ${RACK_NAME_MAX} characters.`;
  if (/[\x00-\x1f\x7f]/.test(next)) return "The name has a character that cannot be printed.";
  const taken = [...names].find(name => name !== from && same(name, next));
  return taken || same(next, MAIN_STORAGE) ? `${taken || next} is in the lab already.` : "";
}

const renameKey = (value, from, to) => Object.fromEntries(Object.entries(doc(value)).map(([rack, held]) => [rack === from ? to : rack, held]));
// The four layout lists with the new name, only the ones that name the rack: { rack_slots: data, ... }.
export function renamedLayout(layout, from, to) {
  const out = {};
  for (const name of ["rack_slots", "rack_positions", "rack_items"]) if (from in doc(layout[name])) out[name] = renameKey(layout[name], from, to);
  const overrides = doc(layout.rack_overrides);
  if (Object.values(overrides).includes(from)) out.rack_overrides = Object.fromEntries(Object.entries(overrides).map(([server, rack]) => [server, rack === from ? to : rack]));
  return out;
}
// The device records that name the rack, as they are saved then: its own devices, and a PDU elsewhere that feeds it too.
export function renamedDevices(devices, from, to) {
  return list(devices).flatMap(d => {
    const notes = String(d.notes || "").split(",").map(part => (part.trim() === `shared:${from}` ? part.replace(`shared:${from}`, `shared:${to}`) : part)).join(",");
    if (d.rack !== from && notes === (d.notes || "")) return [];
    return [{ id: d.id, body: { name: d.kind === "rack" && d.name === from ? to : d.name, kind: d.kind, model: d.model || "", ip: d.ip, rack: d.rack === from ? to : d.rack || "", port_count: d.port_count || 0, notes } }];
  });
}
export const renamedChillers = (chillers, from, to) => ({ ...chillers, units: list(chillers?.units).map(u => (u?.rack === from ? { ...u, rack: to } : u)) });

// api: { devices() -> list, load(path) -> { data, etag }, saveDevice(id, body), saveLayout(body), saveChillers(edit) }
// Resolves to { devices, units, cooling }: how many records were changed. A failure throws a sentence that says whether
// everything has the old name again.
export async function renameRack({ from, to: typed }, api) {
  const to = String(typed ?? "").trim();
  const readLayout = async () => Object.fromEntries(await Promise.all(Object.entries(LAYOUT).map(async ([name, path]) => [name, await api.load(path)])));
  const [devices, layout, chillers] = await Promise.all([api.devices(), readLayout(), api.load("/api/chillers")]);
  const plain = answer => Object.fromEntries(Object.entries(answer).map(([name, part]) => [name, part.data]));
  const wrong = renameProblem(from, to, rackNamesIn({ devices, layout: plain(layout), chillers: chillers.data }));
  if (wrong) throw new Error(wrong);

  // Each step on lists that are read now; a list that somebody saved in between is read once more.
  const layoutStep = async (a, b) => {
    for (let attempt = 1; ; attempt++) {
      const now = await readLayout(), next = renamedLayout(plain(now), a, b);
      if (!Object.keys(next).length) return;
      try { await api.saveLayout(Object.fromEntries(Object.entries(next).map(([name, data]) => [name, { data, if_match: now[name].etag }]))); return; }
      catch (e) { if (e.status !== 409 || attempt > 1) throw e; }
    }
  };
  const rows = renamedDevices(devices, from, to), byId = new Map(devices.map(d => [d.id, d]));
  const back = d => ({ name: d.name, kind: d.kind, model: d.model || "", ip: d.ip, rack: d.rack || "", port_count: d.port_count || 0, notes: d.notes || "" });
  const cooling = list(chillers.data?.units).filter(u => u?.rack === from).length, units = list(layout.rack_items.data?.[from]).length;
  const steps = [
    ...rows.map(row => ({ what: byId.get(row.id).name, run: () => api.saveDevice(row.id, row.body), undo: () => api.saveDevice(row.id, back(byId.get(row.id))) })),
    { what: "the floors and the units", run: () => layoutStep(from, to), undo: () => layoutStep(to, from) },
    ...(cooling ? [{ what: "the cooling units", run: () => api.saveChillers(now => renamedChillers(now, from, to)), undo: () => api.saveChillers(now => renamedChillers(now, to, from)) }] : []),
  ];
  const done = [];
  for (const step of steps) {
    try { await step.run(); done.push(step); }
    catch (e) {
      const left = [];
      for (const earlier of done.reverse()) try { await earlier.undo(); } catch { left.push(earlier.what); }
      throw Object.assign(new Error(left.length ? `The rack is only partly renamed. ${left.join(", ")} already ${left.length === 1 && !/^the /.test(left[0]) ? "says" : "say"} ${to}, the rest still says ${from}. Rename it again to finish. The reason: ${reason(e)}`
        : `Nothing was renamed: ${reason(e)}`), { partial: left.length > 0 });
    }
  }
  return { devices: rows.length, units, cooling };
}
export const renamedText = (from, to, { units = 0, cooling = 0 } = {}) => {
  const with_ = [units && many(units, "unit"), cooling && many(cooling, "cooling unit")].filter(Boolean).join(" and ");
  return `Renamed ${from} to ${to}${with_ && `, with its ${with_}`}.`;
};
