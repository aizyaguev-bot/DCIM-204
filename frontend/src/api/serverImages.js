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
  readMenu: () => req("POST", "/menu"),                         // Operator: { started }, as readAll
  settings: () => req("GET", "/settings"),                      // Admin: { pxe_server, default_server, menu_path, menu_text, old_host, new_host }
  saveSettings: values => req("PUT", "/settings", values),      // Admin: any of them -> the settings; the menu is read after that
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
  no_part: "A part of the menu did not come from the PXE server",
  no_address: "The address of the PXE server could not be found",
  no_images: "There is no image in the menu",
};
export const menuErrorText = error => (error ? MENU[error] || "The PXE menu could not be read" : "");

// ── one server ──
// The server answers, but not as the one that was read: it may have been installed anew.
const DOUBT = ["host_key_changed", "auth_failed"];
// images: the answer of get(), null before it was read. null: there is nothing to say of this server. Else its entry with
//   known   the image itself is known, not only the system on it
//   note    it could not be read the last time: why, and from when is what is known of it. doubt: it may be another system by now
//   why     why this VM can sign in to no server now, or ""
export function imageOf(images, name, { hasAddress = true, ...time } = {}) {
  const list = images?.servers, own = list ? serverKey(name) : null;
  if (!own) return null;
  const key = Object.hasOwn(list, own) ? own : Object.keys(list).find(k => serverKey(list[k]?.name) === own);
  const entry = key ? list[key] : hasAddress ? null : { name, read_at: null, tried_at: null, reason: "no_address" };
  if (!entry || (images.can_read === false && !entry.read_at)) return null;
  const old = !!entry.read_at && !!entry.reason && entry.reason !== "waiting";
  return { ...entry, key: key || own, image: text(entry.image), os: text(entry.os), known: !!text(entry.image) && entry.how !== "system", several: asArray(entry.several), more: entry.more || 0, nics: asArray(entry.nics),
    note: old ? `${reasonText(entry.reason)}, this is from ${stamp(entry.read_at, time)}` : "", doubt: old && DOUBT.includes(entry.reason), why: images.can_read === false ? text(images.why_not).replace(/\.$/, "") : "" };
}

// Whether a server's window has a word on it: a Viewer is told what was read, and an Operator can have it read.
export const tellsImage = (image, operate) => !!image && (!!image.read_at || (!!operate && image.reason !== "no_address"));
// Whether the narrow details on the Lab page give it the place of "Recent activity": only once it was read, or tried.
export const showsImage = (image, operate) => !!image && (!!image.read_at || (!!operate && !!image.tried_at));
// "RHEL 9.4 dev, RHEL 9.4 test or one of 2 more".
const canBe = image => (image.more ? `${image.several.join(", ")} or one of ${image.more} more` : either(image.several));

// What the band and the window say of it: { title, dim, lines, how, trouble, read }
//   title     the image; or (dim) the system when only that is known, or that nothing is
//   lines     when it was installed, what its image can be; how: how the image is known
//   trouble   why it could not be read the last time; read: when what stands here was read
// options.short: for a narrow column, where the words of a time are left out.
export function factsOf(image, options = {}) {
  const at = value => (options.short ? stamp(value, options) : atText(value, options));
  const read = at(image.read_at), tried = at(image.tried_at), failed = image.reason && !(image.reason === "waiting" && image.read_at);
  const installed = image.installed_at ? `Installed ${at(image.installed_at)}` : "";
  const lines = !image.read_at && !image.image ? [] : image.known ? [installed] : [image.several.length ? `Its PXE image is ${canBe(image)}` : options.short ? "PXE image not known" : "Its PXE image is not known", installed];
  return { title: image.image || image.os || (image.read_at ? "Not known" : "Not read yet"), dim: !image.known || image.doubt, lines: lines.filter(Boolean), how: HOW[image.how] || "",
    trouble: failed && image.reason !== "waiting" ? `${reasonText(image.reason)}${tried ? `, tried ${tried}` : ""}` : "", read: read && `Read ${read}` };
}

// "Red Hat Enterprise Linux 9.4 (Plow)" without its nickname, where room is short.
export const plainSystem = os => text(os).replace(/\s*\([^)]*\)$/, "");
// In one line, for a file: "RHEL 9.4 dev", "Red Hat Enterprise Linux 9.4, image not known", "Not known", and why it is from before.
export const cellOf = image => [image?.known ? image.image : image?.os ? `${image.os}, image not known` : "Not known", image?.note].filter(Boolean).join(". ");
// What a server is found by, and what a text found there. has(value): the text, or a word of it, is in it.
export const wordsOf = image => [image.known && `pxe image ${image.image}`, image.os, ...image.several, image.host, image.model, image.serial,
  ...image.nics.flatMap(nic => [nic.mac, portOf(nic)])].filter(Boolean);
export function foundImage(image, has) {
  if (image.known && has(`pxe image ${image.image}`)) return `PXE image ${image.image}`;
  if (image.several.some(has)) return `Its PXE image is ${canBe(image)}`;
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

// The menu by its groups, in the menu's own order: [{ group, images }]. What stands in no group comes first, so that it does
// not look like a part of the one before it.
export function menuGroups(images) {
  const groups = new Map([["", []]]);
  for (const entry of asArray(images)) { const group = text(entry.group); if (!groups.has(group)) groups.set(group, []); groups.get(group).push(entry); }
  return [...groups].filter(([, list]) => list.length).map(([group, list]) => ({ group, images: list }));
}
// An image under the heading of its group: its name without the group that stands before it when two have one title.
export const entryName = entry => (text(entry.group) && entry.name.startsWith(`${entry.group}, `) ? entry.name.slice(entry.group.length + 2) : entry.name);
// The entries of the menu that are not shown, so that nobody takes the list for the whole menu.
export function leftOutText(titles, most = 8) {
  const list = asArray(titles), named = list.slice(0, most), more = list.length - named.length;
  return list.length ? `Left out, because no repository and no kickstart file is named there: ${more ? `${named.join(", ")} and ${more} more` : named.join(", ")}` : "";
}
