// What saving a typed name on one outlet or console port does, told before it is saved (map/usePortName.js). A name is
// never only a word in this lab: the outlets of a server are the ones that carry its name, so a name can add a server, or
// give one a second outlet that its Power off then switches too. Pure, so node --test imports it.
import { serverIdentity } from "../api/locations.js";
import { isServerLabel } from "../server/serverKey.js";

const text = value => String(value ?? "").trim();
const nth = n => ["", "first", "second", "third"][n] || `${n}th`;
const keyOf = label => (isServerLabel(label) ? serverIdentity(label) : null);
export const isDefaultPort = label => !text(label) || /^(outlet|port)\s*\d+$/i.test(text(label));

// byKey: the lab's servers (mapModel.js); device: { id, kind }; n: its outlet or port; now: the name it has; next: the
// typed one; removed: the servers that were removed. null when there is nothing worth a word, else
//   text     what saving does
//   sure     Enter in the field must not save it yet: it goes to the button, which says what it does (button)
//   refused  it cannot be saved
// known: false while the list of servers could not be read, so that nobody is told that a name is new.
export function portNameEffect({ byKey, device, n, now, next, removed = [], known = true }) {
  const name = text(next), pdu = device.kind === "pdu", word = pdu ? "outlet" : "console port", key = keyOf(name);
  if (name === text(now) || (key && key === keyOf(now))) return null;
  const others = s => (pdu ? s.feeds.filter(f => f.pduId !== device.id || f.n !== n) : s.ports.filter(p => p.kvmId !== device.id || p.n !== n)).length;
  const gone = key && (removed || []).find(r => r?.key === key && r.active !== false);
  if (gone) return { text: `${text(gone.name) || name} was removed from the lab. Restore it first, or use another name.`, refused: true };
  if (!known) return key ? { text: "The list of servers could not be read, so it is not known whether this is the name of a server already.", sure: true } : null;
  const from = byKey.get(keyOf(now)) || null, to = key ? byKey.get(key) || null : null;
  // Nothing else names this server: no other port, no saved place or switch port, no monitor.
  const only = from && from.feeds.length + from.ports.length === 1 && !from.monitor && !from.switchPort && !from.record?.kept_position?.rack;
  const loses = !from ? "" : only ? `${from.name} is known only by this name, so it disappears from the lab.` : others(from) ? `${from.name} loses this ${word}.`
    : pdu ? `${from.name} is left without an outlet: its power is not known then and cannot be switched.` : `${from.name} is left without a console port.`;
  if (to) {
    const has = others(to), its = `${nth(has + 1)} ${word}`;
    return { text: [has ? `Saving makes this the ${its} of ${to.name}.${pdu ? ` Power off then switches ${has === 1 ? "both" : `all ${has + 1}`}.` : ""}` : `Saving makes this the ${word} of ${to.name}.`, loses].filter(Boolean).join(" "),
      sure: has > 0, button: has ? `Save as its ${its}` : "" };
  }
  if (key) return { text: from ? `Save asks first: ${from.name} gets this name everywhere, or only here.` : `This adds a server called ${name}.` };
  return loses ? { text: loses } : null;
}

// What an Undo sends after a port was named or cleared: the name to bring back, and the one the server holds by then. A
// port without a name keeps "Outlet 5" or "Port 5" there, never an empty one (backend routers/devices.py, _clear_port). A
// name that only the device itself had (saved is empty, shown is not) is saved, so that it comes back.
export const undoPortName = ({ what, n, saved, shown, next }) => ({ label: text(saved) || text(shown), expected: text(next) || `${what === "outlet" ? "Outlet" : "Port"} ${n}` });

// The name of a port as a sentence says it.
export const nowNamed = label => (isDefaultPort(label) ? "has no name" : `is named “${text(label)}”`);
