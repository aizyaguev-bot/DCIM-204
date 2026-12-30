// What the page "PXE images" shows (pages/ImagesPage.jsx), on top of the lab's one model (map/mapModel.js) and the words for
// an image (api/serverImages.js). Pure, so node --test imports it.
import { entryName, mainCard, menuErrorText, menuGroups, plainSystem, portOf, whyText } from "../api/serverImages.js";
import { atText, reasonText } from "../api/serverUse.js";
import { hasWords, many, searchWords, serverText } from "../map/mapModel.js";
import { stamp } from "../monitor/time.js";
import { toMs } from "../server/serverHistory.js";

const asArray = value => (Array.isArray(value) ? value : []);
const natural = new Intl.Collator("en", { numeric: true, sensitivity: "base" }).compare;

// The columns that sort; the first click on "Installed" shows the newest first.
export const COLUMNS = [["name", "Server"], ["image", "PXE image"], ["installed", "Installed"], ["os", "System"], ["port", "Switch port"]];
export const firstDown = column => column === "installed";

// The image as one cell of the table: { text, tone, title }. tone: "" known, "dim" not known, "warn" it could not be read,
// "burn" one is being burnt.
export function imageCell(image) {
  if (image?.burn) return { text: `Burning ${image.burn.image}`, tone: "burn", title: "" };
  if (!image || (!image.read_at && !image.image)) return image?.reason && image.reason !== "waiting" ? { text: reasonText(image.reason), tone: "warn", title: "" } : { text: "Not read yet", tone: "dim", title: "" };
  const trouble = image.reason && image.reason !== "waiting" ? `${reasonText(image.reason)} the last time` : "";
  return image.known ? { text: image.image, tone: "", title: trouble } : { text: image.several.length ? `One of ${image.several.join(", ")}` : "Not known", tone: "dim", title: trouble };
}

// The lines of the table. q: the bar's search, over everything the Lab page finds a server by.
export function imageRows(map, { q = "", sort = "name", down = false, options = {} } = {}) {
  const words = searchWords(q);
  const rows = map.servers.filter(server => !words.length || hasWords(serverText(server), words)).map(server => {
    const { image } = server, cell = imageCell(image), at = toMs(image?.installed_at);
    return { key: server.key, name: server.name, server, cell, os: image?.os || "", system: plainSystem(image?.os), at, installed: at == null ? "" : stamp(at, options), port: portOf(image && mainCard(image)),
      by: { name: server.name, image: cell.tone === "" || cell.tone === "burn" ? cell.text : "", installed: at, os: image?.os || "", port: portOf(image && mainCard(image)) } };
  });
  // What is not known stands last, whichever way the column is sorted.
  const empty = value => value == null || value === "";
  return rows.sort((a, b) => {
    const x = a.by[sort], y = b.by[sort];
    if (empty(x) || empty(y)) return empty(x) - empty(y) || natural(a.name, b.name);
    return (typeof x === "number" ? x - y : natural(x, y)) * (down ? -1 : 1) || natural(a.name, b.name);
  });
}

// The line under the page's title.
export function noteOf(map, images, options) {
  const known = map.servers.filter(server => server.image?.known).length, all = map.servers.length, at = atText(images.read_at, options);
  return `The image of ${known} of ${many(all, "server")} is known${at ? `, read ${at}` : ""}`;
}

// The PXE menu by its groups: [{ group, images: [{ id, name, n, why, from }] }], and how many images are found.
// n: the servers that have it, by its title, which is all a server can tell of it.
export function menuRows(map, images, q = "") {
  const all = asArray(images?.menu?.images), words = searchWords(q), counts = new Map();
  for (const { image } of map.servers) if (image?.known) counts.set(image.image, (counts.get(image.image) || 0) + 1);
  const shown = all.filter(entry => !words.length || hasWords([entry.title, entry.group, entry.repo].filter(Boolean).join(" ").toLowerCase(), words));
  return { n: shown.length, groups: menuGroups(shown).map(({ group, images: list }) => ({ group, images: list.map(entry => ({ id: entry.id, name: entryName(entry, all), n: counts.get(entry.title) || 0, why: whyText(entry.why), from: entry.repo || "" })) })) };
}
// What stands of the menu: "28 images, read today at 16:02", and why it could not be read.
export function menuNote(menu, options) {
  const at = atText(menu?.read_at, options), n = asArray(menu?.images).length, tried = atText(menu?.tried_at, options);
  return { text: n ? `${many(n, "image")}, ${menu.pasted ? "pasted by an Admin" : `read ${at}`.trim()}` : "It was not read yet",
    error: menu?.error ? `${menuErrorText(menu.error)}${tried ? `, tried ${tried}` : ""}${n ? ". What you see is from before" : ""}` : "" };
}

// The burns: those under way, then the newest others. most: how many of those.
export function burnRows(images, most = 5) {
  const all = asArray(images?.burns), busy = all.filter(burn => burn.busy), rest = all.filter(burn => !burn.busy);
  return { rows: [...busy, ...rest.slice(0, most)], more: Math.max(0, rest.length - most) };
}

export const mayBeBurnt = images => Object.values(images?.servers || {}).filter(server => server.burnable).length;

// The page's address with the search's text in it, so that a link and Back keep it.
export function imagesSearch(search, q) {
  const params = new URLSearchParams(search || "");
  params.set("tab", "images");
  if (q) params.set("q", q); else params.delete("q");
  return `?${params.toString().replace(/%3A/gi, ":")}`;
}

// ── the settings ──
// What of the form differs from what is saved: only that is sent, so two Admins do not undo each other's work.
export function changedSettings(saved, form) {
  const changed = {};
  for (const field of ["pxe_server", "menu_path", "menu_text"]) if (form[field].trim() !== (saved[field] || "")) changed[field] = form[field].trim();
  const before = [...asArray(saved.burn_servers)].sort().join("\n"), now = [...form.burn_servers].sort();
  if (now.join("\n") !== before) changed.burn_servers = now;
  return changed;
}
