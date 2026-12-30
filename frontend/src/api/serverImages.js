// PXE images (/api/server-images): which image of the lab's PXE menu every server was installed from, and the menu itself.
// The requests, the site's words for what the server says in codes, and what a page may say of one server: an image nobody
// can tell is "not known", never guessed. Pure but for the requests, so node --test imports it.
import { serverKey } from "./ssh.js";
import { atText, reasonText, requester } from "./serverUse.js";
import { stamp } from "../monitor/time.js";

const req = requester("/api/server-images"), of = key => `/${encodeURIComponent(key)}`;

// The list every page shows: { can_read, why_not, reading, read_at, servers, menu }. Most requests answer with it.
export const serverImagesApi = {
  get: () => req("GET", ""),
  readAll: () => req("POST", "/read"),                          // Operator: { started }; the change feed tells when it is done
  read: key => req("POST", `${of(key)}/read`),                  // Operator, up to a minute
  readMenu: () => req("POST", "/menu"),                         // Operator
  settings: () => req("GET", "/settings"),                      // Admin: { pxe_server, default_server, menu_path, menu_text, old_host, new_host }
  saveSettings: values => req("PUT", "/settings", values),      // Admin: any of them -> the settings with menu_error
};

const asArray = value => (Array.isArray(value) ? value : []);
const text = value => (value == null ? "" : String(value)).trim();
const either = names => (names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names.at(-1)}` : names[0] || "");

// ── the words ──
// How an image is known, a sentence of its own.
const HOW = {
  installer: "Its installer wrote down that it was started from this image",
  kickstart: "It was installed with the kickstart file of this image",
  repo: "It was installed from the repository of this image",
};
// Why the PXE menu could not be read.
const MENU = {
  no_answer: "The PXE server did not answer",
  no_file: "No menu was found on the PXE server",
  too_large: "What the PXE server sent is too large for a menu",
  no_address: "The address of the PXE server could not be found",
  no_images: "There is no image in the menu",
};
export const menuErrorText = error => (error ? MENU[error] || "The PXE menu could not be read" : "");

// ── one server ──
// images: the answer of get(), null before it was read. null: there is nothing to say of this server. Else its entry with
//   known   the image itself is known, not only the system on it
//   why     why this VM can sign in to no server now, or ""
export function imageOf(images, name) {
  const list = images?.servers, own = list ? serverKey(name) : null;
  if (!own) return null;
  const key = Object.hasOwn(list, own) ? own : Object.keys(list).find(k => serverKey(list[k]?.name) === own), entry = key && list[key];
  if (!entry || (images.can_read === false && !entry.read_at)) return null;
  return { ...entry, key, image: text(entry.image), os: text(entry.os), known: !!text(entry.image) && entry.how !== "system", several: asArray(entry.several), nics: asArray(entry.nics),
    why: images.can_read === false ? text(images.why_not).replace(/\.$/, "") : "" };
}

// Whether a server's own details have a word on it: a Viewer is told what was read, and an Operator can have it read.
export const tellsImage = (image, operate) => !!image && (!!operate || !!image.read_at);

// What the band and the window say of it: { title, dim, lines, how, trouble, read }
//   title     the image; or (dim) the system when only that is known, or that nothing is
//   lines     when it was installed, what its image can be; how: how the image is known
//   trouble   why it could not be read the last time; read: when what stands here was read
// options.short: for a narrow column, where the words of a time are left out.
export function factsOf(image, options = {}) {
  const at = value => (options.short ? stamp(value, options) : atText(value, options));
  const read = at(image.read_at), tried = at(image.tried_at), failed = image.reason && !(image.reason === "waiting" && image.read_at);
  const installed = image.installed_at ? `Installed ${at(image.installed_at)}` : "";
  const lines = !image.read_at && !image.image ? [] : image.known ? [installed] : [image.several.length ? `Its PXE image is ${either(image.several)}` : options.short ? "PXE image not known" : "Its PXE image is not known", installed];
  return { title: image.image || image.os || (image.read_at ? "Not known" : "Not read yet"), dim: !image.known, lines: lines.filter(Boolean), how: HOW[image.how] || "",
    trouble: failed && image.reason !== "waiting" ? `${reasonText(image.reason)}${tried ? `, tried ${tried}` : ""}` : "", read: read && `Read ${read}` };
}

// "Red Hat Enterprise Linux 9.4 (Plow)" without its nickname, where room is short.
export const plainSystem = os => text(os).replace(/\s*\([^)]*\)$/, "");
// In one line, for a list and a file: "RHEL 9.4 dev", "Red Hat Enterprise Linux 9.4, image not known", "Not known".
export const cellOf = image => (image?.known ? image.image : image?.os ? `${image.os}, image not known` : "Not known");
// What a server is found by, and what a text found there. has(value): the text, or a word of it, is in it.
export const wordsOf = image => [image.known && `pxe image ${image.image}`, image.os, ...image.several, image.host, image.model, image.serial,
  ...image.nics.flatMap(nic => [nic.mac, portOf(nic)])].filter(Boolean);
export function foundImage(image, has) {
  if (image.known && has(`pxe image ${image.image}`)) return `PXE image ${image.image}`;
  if (image.several.some(has)) return `Its PXE image is ${either(image.several)}`;
  if (has(image.os)) return `System ${image.os}`;
  const nic = image.nics.find(card => has(card.mac) || has(portOf(card)));
  if (nic) return has(nic.mac) ? `MAC ${nic.mac}` : `Switch ${portOf(nic)}`;
  return has(image.host) ? `Host name ${image.host}` : has(image.model) || has(image.serial) ? [image.model, image.serial && `S/N ${image.serial}`].filter(Boolean).join(", ") : "";
}
// The card its address is on: where it hangs in the network, by what the switch says of itself (LLDP).
export const mainCard = image => image.nics.find(nic => nic.main) || image.nics.find(nic => nic.up) || null;
export const portOf = nic => (nic?.switch ? [nic.switch, nic.port].filter(Boolean).join(", port ") : "");
const speedText = megabits => (!megabits ? "" : megabits >= 1000 ? `${megabits / 1000} Gb/s` : `${megabits} Mb/s`);
// The rest of what a server told of itself, for its window: [[what, value]]. A Viewer is not sent it.
export function detailsOf(image, options) {
  const list = parts => parts.filter(Boolean).join(", ");
  return [["System", list([image.known && image.os, image.kernel && `kernel ${image.kernel}`])], ["Computer", list([image.model, image.serial && `S/N ${image.serial}`, image.bios && `BIOS ${image.bios}`])],
    ["Host name", list([image.host, image.running_since && `running since ${stamp(image.running_since, options)}`])], ["Repository", image.repo], ["Kickstart", image.kickstart],
    ...image.nics.map(nic => [nic.name, list([nic.mac, nic.up ? speedText(nic.speed) : "no link", portOf(nic) && `on ${portOf(nic)}`, nic.pxe && `PXE server ${nic.pxe}`])]),
  ].filter(([, value]) => value);
}

// The menu by its groups, in the menu's own order: [{ group, images }].
export function menuGroups(images) {
  const groups = new Map();
  for (const entry of asArray(images)) { const group = text(entry.group); if (!groups.has(group)) groups.set(group, []); groups.get(group).push(entry); }
  return [...groups].map(([group, list]) => ({ group, images: list }));
}
// Two entries of the menu may have one title: then the group, or the repository, tells them apart.
export const entryName = (entry, all) => (all.some(other => other !== entry && other.title === entry.title && text(other.group) === text(entry.group)) && entry.repo ? `${entry.title} (${entry.repo})` : entry.title);
