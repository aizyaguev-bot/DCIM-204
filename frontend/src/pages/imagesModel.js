// What the page "PXE images" shows (pages/ImagesPage.jsx), on top of the lab's one model (map/mapModel.js) and the words for
// an image (api/serverImages.js). Pure, so node --test imports it.
import { entryName, mainCard, menuErrorText, menuGroups, menuIsOlder, onlyText, plainSystem, portOf, whyText } from "../api/serverImages.js";
import { atText, reasonText } from "../api/serverUse.js";
import { hasWords, many, searchWords, serverText } from "../map/mapModel.js";
import { stamp } from "../monitor/time.js";
import { toMs } from "../server/serverHistory.js";

const asArray = value => (Array.isArray(value) ? value : []);
const natural = new Intl.Collator("en", { numeric: true, sensitivity: "base" }).compare;

// The columns that sort; the first click on "Installed" shows the newest first. A Viewer is not told the switch port.
export const COLUMNS = [["name", "Server"], ["image", "PXE image"], ["installed", "Installed"], ["os", "System"], ["port", "Switch port"]];
export const columnsFor = operate => COLUMNS.filter(([key]) => operate || key !== "port");
export const firstDown = column => column === "installed";

// The image as one cell of the table: { text, tone, note }. tone: "" known, "dim" not known, "warn" it could not be read,
// "burn" one is being burnt. note: that this is from before, and why.
export function imageCell(image) {
  if (image?.burn) return { text: `Burning ${image.burn.image}`, tone: "burn", note: "" };
  if (!image || (!image.read_at && !image.image)) return image?.reason && image.reason !== "waiting" ? { text: reasonText(image.reason), tone: "warn", note: "" } : { text: "Not read yet", tone: "dim", note: "" };
  const text = image.known ? image.image : image.several.length ? `One of ${image.several.join(", ")}${image.more ? ` and ${image.more} more` : ""}` : "Not known";
  return { text, tone: image.known && !image.doubt ? "" : "dim", note: image.note };
}

// The lines of the table. q: the bar's search, over everything the Lab page finds a server by.
export function imageRows(map, { q = "", sort = "name", down = false, options = {} } = {}) {
  const words = searchWords(q);
  const rows = map.servers.filter(server => !words.length || hasWords(serverText(server), words)).map(server => {
    const { image } = server, cell = imageCell(image), at = toMs(image?.installed_at);
    return { key: server.key, name: server.name, server, cell, os: image?.os || "", system: plainSystem(image?.os), at, installed: at == null ? "" : stamp(at, options), port: portOf(image && mainCard(image)),
      by: { name: server.name, image: image?.known || image?.burn ? cell.text : "", installed: at, os: image?.os || "", port: portOf(image && mainCard(image)) } };
  });
  // What is not known stands last, whichever way the column is sorted.
  const empty = value => value == null || value === "";
  return rows.sort((a, b) => {
    const x = a.by[sort], y = b.by[sort];
    if (empty(x) || empty(y)) return empty(x) - empty(y) || natural(a.name, b.name);
    return (typeof x === "number" ? x - y : natural(x, y)) * (down ? -1 : 1) || natural(a.name, b.name);
  });
}

// The image is known, and nothing speaks against it.
const sure = image => !!image?.known && !image.doubt && !image.burn;

// The line under the page's title.
export function noteOf(map, images, options) {
  const count = test => map.servers.filter(server => server.image && test(server.image)).length, old = count(image => image.note), at = atText(images.read_at, options);
  return `The image of ${count(sure)} of ${many(map.servers.length, "server")} is known${at ? `, read ${at}` : ""}${old ? `. ${many(old, "server")} could not be read again` : ""}`;
}

// The PXE menu by its groups: [{ group, images: [{ id, name, n, why, only, from }] }], and how many images are found.
// n: the servers that have it, by its name, which no other image has. why: not where it holds for the whole menu (menuNote).
export function menuRows(map, images, q = "") {
  const all = asArray(images?.menu?.images), words = searchWords(q), counts = new Map();
  for (const { image } of map.servers) if (sure(image)) counts.set(image.image, (counts.get(image.image) || 0) + 1);
  const shown = all.filter(entry => !words.length || hasWords([entry.name, entry.group, entry.repo].filter(Boolean).join(" ").toLowerCase(), words));
  return { n: shown.length, groups: menuGroups(shown).map(({ group, images: list }) => ({ group, images: list.map(entry => ({ id: entry.id, name: entryName(entry), n: counts.get(entry.name) || 0, why: entry.why === "older" ? "" : whyText(entry.why), only: onlyText(entry), from: entry.repo || "" })) })) };
}
// What stands of the menu: "28 images, read today at 16:02", and why it could not be read. Neither while it is read for the
// first time.
export function menuNote(menu, options) {
  const at = atText(menu?.read_at, options), n = asArray(menu?.images).length, tried = atText(menu?.tried_at, options), error = menu?.reading ? "" : menu?.error;
  return { text: n ? `${many(n, "image")}, ${menu.pasted ? "pasted by an Admin" : `read ${at}`.trim()}` : error || menu?.reading ? "" : "It was not read yet",
    error: error ? `${menuErrorText(error)}${tried ? `, tried ${tried}` : ""}${n ? ". What you see is from before" : ""}` : menuIsOlder(menu) && !menu.reading ? "An earlier version of the site read it. It must be read again before an image is burnt" : "" };
}

// The burns: those under way, then the newest others. most: how many of those.
export function burnRows(images, most = 5) {
  const all = asArray(images?.burns), busy = all.filter(burn => burn.busy), rest = all.filter(burn => !burn.busy);
  return { rows: [...busy, ...rest.slice(0, most)], more: Math.max(0, rest.length - most) };
}

export const mayBeBurnt = images => Object.values(images?.servers || {}).filter(server => server.burnable).length;

// A burn as the list of the burns tells it: what to do about its new host key only as long as nobody did it.
export const toldBurn = (burn, server) => (burn.state === "done" && server?.image?.last?.id !== burn.id ? { ...burn, reason: "" } : burn);

// The page's address with the search's text in it, so that a link and Back keep it.
export function imagesSearch(search, q) {
  const params = new URLSearchParams(search || "");
  params.set("tab", "images");
  if (q) params.set("q", q); else params.delete("q");
  return `?${params.toString().replace(/%3A/gi, ":")}`;
}

// ── the settings ──
// The servers that may be burnt, { key: address }. now: the settings of this moment, which another Admin may have changed;
// saved: those this form began with; wanted: what is ticked in it. Only its own changes are made. A server that was ticked
// here counts with the address this form knew: at a new one another computer may answer, and the site refuses that.
export function mergedServers(now, saved, wanted) {
  const had = key => Object.hasOwn(saved.burn_servers, key);
  const kept = Object.entries(now.burn_servers).filter(([key]) => !had(key) || wanted.has(key)), more = [...wanted].filter(key => !had(key));
  return Object.fromEntries([...kept, ...more.map(key => [key, saved.addresses[key] ?? now.addresses[key] ?? ""])]);
}
// What of the form differs from what is saved: only that is sent, so two Admins do not undo each other's work.
export function changedSettings(saved, form) {
  const changed = {};
  for (const field of ["pxe_server", "menu_path", "menu_text"]) if (form[field].trim() !== (saved[field] || "")) changed[field] = form[field].trim();
  const before = Object.keys(saved.burn_servers || {}).sort().join("\n"), now = [...form.burn_servers].sort();
  if (now.join("\n") !== before) changed.burn_servers = now;
  return changed;
}
