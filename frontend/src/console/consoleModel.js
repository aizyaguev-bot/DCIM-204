// What the console screens show, read from the one model of the lab (map/mapModel.js buildMap): the console that is open
// and the list of servers beside it (ConsolePane.jsx), what its viewer answered, and the ports of the Consoles page
// (pages/ConsolesPage.jsx). Pure: no React and no DOM, so the tests read it as it is.
import { floorName, placeWord, rackLabel } from "../components/racks/floors.js";
import { findInMap, hasWords, many, searchWords, serverText } from "../map/mapModel.js";

export const NO_PORT = "No KVM port carries this server's name. Choose one on the Lab page: More, Choose ports.";
// Said wherever a port is marked: the server keeps no more than the mark itself.
export const IN_USE = "Marked in use: somebody may be working on it now. Lab Manager does not record who or since when.";

const text = value => (value == null ? "" : String(value).trim());
const listed = names => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] || "");

export const placeOf = server => (!server.rack ? "Not on a rack" : server.floor ? floorName(server.rack, server.floor) : `${rackLabel(server.rack)}, no ${placeWord(server.rack)}`);
// Whose it is, with the place: "No owner" is said only when the owners were read (map/mapModel.js noOwner).
export const ownerText = server => server.owner || (server.noOwner ? "No owner" : "Owner not known");
export const portText = port => `${port.kvmName} port ${port.n}`;
export const feedText = feed => `${feed.pduName} outlet ${feed.n}, ${feed.state === "on" ? `on${feed.watts != null ? `, ${Math.round(feed.watts)} W` : ""}` : ["off", "cycling"].includes(feed.state) ? feed.state : "no reading"}`;

// ── the console that is open ──
// open: App's { deviceId, port, name }. A port without a known server is a console like any other: it has the name on the
// port, or only its number.
export function openConsole(map, open) {
  const n = Number(open.port), kvm = map.kvmById.get(open.deviceId) || null;
  const port = kvm?.ports.find(p => p.n === n) || null, server = (port && map.byKey.get(port.serverKey)) || null;
  const kvmName = kvm?.name || text(open.name) || "KVM";
  return { n, kvm, kvmName, port, server, name: server?.name || port?.label || `Port ${n}`, where: `${kvmName} port ${n}` };
}

// What is said once a tab was asked for, as the arguments of a toast, or null. how: what App's openConsole answered.
export const newTabWords = (how, name) => ({
  popup: [`The console of ${name} is in a new tab. Closing that tab frees the port.`],
  inline: ["The browser did not allow a new tab, so the console opened here.", { tone: "error", timeout: 8000 }],
}[how] || null);

// ── the servers beside it ──
// Racks in their order, their servers by floor, what is on no rack last. q leaves what the bar's search finds, by the same
// words as on the Lab page. here: the open console; inUse: marked by a console somewhere else; why: it has no console port.
export function consoleGroups(map, open, q = "") {
  const hits = findInMap(map, { q }), found = hits && new Set(hits.servers.map(s => s.key));
  const groups = [];
  for (const server of map.servers) {
    if (found && !found.has(server.key)) continue;
    const rack = server.rack || "";
    let group = groups.find(g => g.rack === rack);
    if (!group) { group = { rack, name: rackLabel(rack) || "Not on a rack", rows: [] }; groups.push(group); }
    const here = server.ports.some(p => p.kvmId === open?.deviceId && p.n === Number(open?.port));
    const inUse = server.ports.some(p => p.inUse && !(p.kvmId === open?.deviceId && p.n === Number(open?.port)));
    group.rows.push({ key: server.key, name: server.name, server, floor: server.floor, ports: server.ports, here, inUse, why: server.ports.length ? "" : NO_PORT,
      say: [server.name, placeOf(server), server.status.word.toLowerCase(), server.ports.length ? listed(server.ports.map(portText)) : "no console port", here ? "open now" : inUse ? "in use" : ""].filter(Boolean).join(", ") });
  }
  return groups;
}
export const rowsOf = groups => groups.flatMap(g => g.rows);

// The row a key goes to from the row at `key` (Home, End and the arrows; it stops at the ends), or null.
export function stepRow(rows, key, pressed) {
  if (!rows.length) return null;
  const i = rows.findIndex(r => r.key === key), last = rows.length - 1;
  const to = { ArrowDown: Math.min(last, i + 1), ArrowUp: i < 0 ? last : Math.max(0, i - 1), Home: 0, End: last }[pressed];
  return to == null ? null : rows[to];
}

// ── what the viewer answered ──
// The viewer is a page of this site (/api/kvms/{id}/autologin), so its frame can be read once it has loaded. page: null when
// it cannot be read (the browser shows its own error page there), else { type, text }: a refused sign-in is a JSON answer
// with the reason in detail. Returns why there is no console, or "" when the viewer is there.
export function viewerProblem(page) {
  if (!page) return "Lab Manager did not answer. Check the connection to it.";
  const type = text(page.type).toLowerCase();
  if (type.includes("json")) {
    try { const { detail } = JSON.parse(page.text) || {}; if (typeof detail === "string" && text(detail)) return text(detail); } catch { /* not an answer we know */ }
    return "The KVM answered with something that is not a console.";
  }
  if (type.startsWith("text/plain")) return "Lab Manager failed while it opened the console.";
  return "";
}

// The Lab page shows this server already (its address: window/windowUrl.js), so there is no new step to go to.
export function shownOnLab(search, key) {
  const params = new URLSearchParams(search || "");
  return ["lab", null].includes(params.get("tab")) && params.get("srv") === key;
}

// ── the Consoles page ──
// "Rack-01 to Rack-04" for racks that stand side by side, else "Rack-01, Rack-03 and Rack-05". order: every rack's name.
export function rackSpan(racks, order = []) {
  const at = racks.map(rack => order.indexOf(rack)), names = racks.map(rackLabel);
  const side = racks.length > 2 && at.every((i, k) => i >= 0 && (!k || i === at[k - 1] + 1));
  return side ? `${names[0]} to ${names[names.length - 1]}` : listed(names);
}
// Where a KVM stands and which racks its servers are in.
export function kvmPlace(kvm, order = []) {
  const others = kvm.racks.filter(rack => rack !== kvm.rack);
  if (!kvm.rack) return kvm.racks.length ? `Serves ${rackSpan(kvm.racks, order)}` : "Not on a rack";
  return others.length ? `${rackLabel(kvm.rack)}, serves ${rackSpan(kvm.racks, order)}` : rackLabel(kvm.rack);
}
// "5 of 32 ports free": a port is free while it has no name. ("used" would read like "in use now", which is something else.)
export function freeText(kvms) {
  const all = kvms.reduce((n, k) => n + k.ports.length, 0), free = kvms.reduce((n, k) => n + k.free, 0);
  return !all ? "No port list" : free ? `${free} of ${many(all, "port")} free` : "No free port";
}
export const portsInUse = kvms => kvms.reduce((n, k) => n + k.ports.filter(p => p.inUse).length, 0);
// The marks come with a KVM's own answer: while it cannot be read, nobody knows which of its ports have one.
const marksKnown = kvm => ["online", "error"].includes(kvm.reach);
export const inUseText = kvms => { const n = portsInUse(kvms); return n ? `${kvms.every(marksKnown) ? "" : "at least "}${n} in use now` : ""; };
// What "Mark all free" does on this KVM now, or why there is nothing to do.
export function clearText(kvm) {
  const marked = kvm.ports.filter(p => p.inUse).map(p => p.n);
  if (!marked.length) return marksKnown(kvm) ? "No port is marked in use" : "Its In use marks cannot be read now";
  return `Clears the In use mark of ${marked.length === 1 ? "port" : "ports"} ${listed(marked.map(String))}`;
}

// Without who uses the server over SSH: this page does not show it, and "free" is a free port here.
const rowText = row => [row.kvm.name, row.kvm.ip, row.kvm.rack, rackLabel(row.kvm.rack), `port ${row.n}`, row.port.label, row.server && serverText({ ...row.server, use: null }), row.free && "free"]
  .filter(Boolean).join(" ").toLowerCase();

// Every KVM with its ports, or what the search leaves of them: a server's own words, its KVM, "port 5", "free", "in use".
// (Not the KVM's model: the page does not show it, and the saved one is not always right.)
// keep: the row whose name is being typed; it stays whatever is searched or arrives from the lab meanwhile.
export function consoleRows(map, q = "", keep = "") {
  const busy = /\bin use\b/i.test(q), words = searchWords(text(q).replace(/\bin use\b/gi, " ")), searching = busy || words.length > 0;
  const kvms = map.kvms.map(kvm => {
    const rows = kvm.ports.map(port => {
      const server = map.byKey.get(port.serverKey) || null;
      return { id: `${kvm.id}:${port.n}`, n: port.n, kvm, port, server, name: server?.name || port.label, free: !port.label, inUse: port.inUse };
    });
    return { kvm, rows: searching ? rows.filter(row => row.id === keep || ((!busy || row.inUse) && hasWords(rowText(row), words))) : rows };
  }).filter(entry => !searching || entry.rows.length);
  return { kvms, rows: kvms.flatMap(entry => entry.rows), searching };
}

// The page's address with the search text in it, so a link and Back keep what was looked for.
export function consolesSearch(search, q) {
  const params = new URLSearchParams(search || "");
  params.set("tab", "consoles");
  if (text(q)) params.set("q", q); else params.delete("q");
  return `?${params.toString().replace(/%3A/gi, ":")}`;
}
