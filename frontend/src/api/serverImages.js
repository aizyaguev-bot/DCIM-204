// PXE images (/api/server-images): which image of the lab's PXE menu every server was installed from, the menu itself, and
// burning one of its images on a server. The requests, the site's words for what the server says in codes, and what a page
// may say of one server: an image nobody can tell is "not known", never guessed. Pure but for the requests, so node --test
// imports it.
import { serverKey, toMillis } from "./ssh.js";
import { atText, reasonText, requester, sentenceOf, sinceText, usedBy } from "./serverUse.js";
import { stamp } from "../monitor/time.js";

const req = requester("/api/server-images"), of = key => `/${encodeURIComponent(key)}`;

// The list every page shows: { can_read, why_not, reading, read_at, servers, menu, burns }. Most requests answer with it.
export const serverImagesApi = {
  get: () => req("GET", ""),
  readAll: () => req("POST", "/read"),                          // Operator: { started }; the change feed tells when it is done
  read: key => req("POST", `${of(key)}/read`),                  // Operator, up to a minute
  readMenu: () => req("POST", "/menu"),                         // Operator: { started }, as readAll
  burn: (key, what) => req("POST", `${of(key)}/burn`, what),    // Operator: { image, name, seen, although: what heldBy() says to tell, password }
  cancel: key => req("POST", `${of(key)}/burn/cancel`),         // Operator, until the server restarts
  settings: () => req("GET", "/settings"),                      // Admin: { pxe_server, default_server, menu_path, menu_text, burn_servers and addresses: { key: address }, old_host, new_host }
  saveSettings: values => req("PUT", "/settings", values),      // Admin: any of them -> the settings; when its place changed, the menu is read after that
};

const asArray = value => (Array.isArray(value) ? value : []);
const text = value => (value == null ? "" : String(value)).trim();
const inside = sentence => sentence.replace(/^(Its?|The|An)\b/, word => word.toLowerCase());
const either = names => (names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names.at(-1)}` : names[0] || "");

// ── the words ──
// How an image is known, a sentence of its own.
const HOW = {
  burnt: "It was burnt from this site",
  installer: "Its installer wrote down that it was started from this image",
  kickstart: "It was installed with the kickstart file of this image",
  repo: "It was installed from the repository of this image",
};
// Why an image of the menu cannot be burnt from here.
const WHY = {
  variables: "Only the PXE server knows some of its values",
  no_kickstart: "It has no kickstart file, so its installer would wait at the screen",
  unsafe: "It has characters that the site does not pass on",
  address: "Its repository or its kickstart file has no http address",
  two_disks: "Its installer starts with more than one file (initrd)",
  some: "The PXE menu has it only for some servers",
  older: "An earlier version of the site read the menu. Have it read again",
};
export const whyText = why => (why ? WHY[why] || "It cannot be burnt from here" : "");
// The menu may ask a server whether it starts with UEFI or with BIOS. The images that one gets, or all while nobody knows.
export const imagesFor = (menu, image) => asArray(menu?.images).filter(entry => !entry.on || !image?.boot || entry.on === image.boot);
export const onlyText = entry => (entry.on ? `Only for servers that start with ${entry.on.toUpperCase()}` : "");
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

// Why a burn did not work: the rest of a sentence. detail is the server's own word (an Operator gets it).
const NOT_BURNT = {
  not_in_lab: "it is not in the lab any more, or it has another address",
  not_allowed_here: "an Admin does not allow burning on it any more",
  not_seen: "another computer or another system answers there than the page showed",
  assigned: detail => `it is assigned to ${detail || "somebody"}`,
  in_use: detail => (detail ? `it is in use, by ${detail}` : "it is in use"),
  too_late: "Lab Manager did not get to it within an hour",
  other_name: detail => `the server at its address calls itself ${detail || "something else"}`,
  other_hardware: "another computer has its address now",
  old_system: "it came back with the system it had, so the installer did not run",
  other_system: "another system answers there, which is older than this burn. It may have started from another disk",
  other_image: "somebody installed another image on it meanwhile",
  not_restarted: "it did not restart",
  installer_runs: "an installer is running on it",
  not_root: "Lab Manager does not sign in to it as root",
  not_x86: "its processor is not an x86-64 one",
  no_curl: "it has no curl to fetch the installer with",
  two_loaders: "it has the boot menus of two systems",
  no_grub: "its boot menu (GRUB) was not found",
  no_custom: "its boot menu takes no entry from outside (custom.cfg)",
  custom_used: "its boot menu has entries that somebody else added (custom.cfg)",
  secure_boot: "Secure Boot is on",
  boot_disk: "its boot menu cannot be changed on this kind of disk (LVM, RAID or encrypted)",
  starts_from_network: "it has no boot entry for its own disk",
  no_kickstart: "it could not get the kickstart file of the image",
  no_kernel: "it could not get the files of the installer",
  no_space: detail => { const [need, have] = detail.split(" "); return have ? `/boot has ${have} MB free and the installer needs ${need} MB` : "/boot has no room for the installer"; },
  busy: "an earlier try is still copying to it",
  no_write: "nothing could be written to its /boot",
  damaged: "the files of the installer came damaged",
  bad_entry: "its boot menu did not accept the new entry",
  changed: "the files on it changed before it restarted",
  no_card: "its network card is not known, and this image needs it",
  failed: "something went wrong in Lab Manager",
};
// What a burn that ended may have left on the server: in a sentence, where room is short, and what is done about it.
const LEFT = [null, ["The installer still stands in its boot menu, but does not start by itself", "The installer still stands in its boot menu", "Lab Manager takes it out when the server answers again"],
  ["Its next start may still be the installer, which erases it: to keep the system it had, choose that one in its boot menu", "Its next start may still be the installer", "Lab Manager takes this back when that system answers again"]];
const FOR_A_DAY = "It asks for a day, and after that when an Operator presses Read again";
// For a question that starts the server. "" when its next start is its own system, as far as anybody knows.
export const startText = image => (image?.last?.left === 2 ? `${image.last.image} was to be burnt on it. ${LEFT[2][0]}` : "");
const notBurnt = ({ reason, detail }) => { const said = NOT_BURNT[reason]; return typeof said === "function" ? said(text(detail)) : said || inside(reasonText(reason)); };

export const BURN_MINUTES = 45;           // so long an installation takes, by the lab's own guide
const OVERDUE = 75 * 60000;
// How a burn stands, in a word for a list; and in a sentence of its own. options: { timeZone, now } (monitor/time.js).
const STATES = { checking: "Checking", copying: "Copying", restarting: "Restarting", installing: "Installing", done: "Burnt", failed: "Not burnt", cancelled: "Cancelled", unknown: "Not known" };
export const burnWord = burn => STATES[burn.state] || STATES.unknown;
export function burnText(burn, options) {
  const left = LEFT[burn.left], told = options?.short && left && burn.state === "unknown" ? "How the burn ended is not known" : stateText(burn, options);
  return (!left ? [told] : options?.short ? [told, left[1]] : [told, left[0], left[2], FOR_A_DAY]).join(". ");
}
function stateText(burn, options) {
  const since = sinceText(burn.restart_at, options);
  switch (burn.state) {
    case "checking": return "The server is being checked, nothing is changed yet";
    case "copying": return "The installer is being copied to it";
    case "restarting": return "It restarts into the installer";
    case "installing": return since && (options?.now ?? Date.now()) - toMillis(burn.restart_at) > OVERDUE ? `No new system has answered ${since}, longer than an installation takes: look at its screen`
      : `The installer runs${since && ` ${since}`}, about ${BURN_MINUTES} minutes in all`;
    case "done": return burn.reason === "new_host_key" ? "It is burnt. The new system has a new host key, so Lab Manager does not connect to it yet. What to do about it stands in the SSH settings, under Host keys" : `It was burnt ${atText(burn.ended_at, options)}`.trim();
    case "cancelled": return burn.busy ? "It is being cancelled" : "The burn was cancelled before the restart";
    case "failed": return `Not burnt: ${notBurnt(burn)}`;
    default: return `How the burn ended is not known: ${notBurnt(burn)}`;
  }
}

// ── one server ──
// The server answers, but not as the one that was read: it may have been installed anew.
const DOUBT = ["host_key_changed", "auth_failed"];
// images: the answer of get(), null before it was read. null: there is nothing to say of this server. Else its entry with
//   known   the image itself is known, not only the system on it
//   note    why what is known of it is from before, and from when. doubt: it may be another system by now
//   started a burn restarted it into an installer after it was read, and how that ended is not known
//   burn    the burn that is under way, or null; last: the newest one, when there is something to say of it: for a day, and
//           for as long as something may be on the server, also when an earlier one left it (left)
//   why     why this VM can sign in to no server now, or ""
const DAY = 24 * 3600000;
export function imageOf(images, name, { hasAddress = true, ...time } = {}) {
  const list = images?.servers, own = list ? serverKey(name) : null;
  if (!own) return null;
  const key = Object.hasOwn(list, own) ? own : Object.keys(list).find(k => serverKey(list[k]?.name) === own);
  const entry = key ? list[key] : hasAddress ? null : { name, read_at: null, tried_at: null, reason: "no_address" };
  if (!entry) return null;
  const burns = key ? asArray(images.burns).filter(b => b.server === key) : [], burn = burns.find(b => b.busy) || null, last = burn || !burns.length ? null : { ...burns[0], left: Math.max(0, ...burns.map(b => b.left || 0)) }, ended = toMillis(last?.ended_at) || 0;
  if (images.can_read === false && !entry.read_at && !burns.length) return null;
  const says = !!last && (last.state !== "done" ? last.left > 0 || (time.now ?? Date.now()) - ended < DAY : last.reason === "new_host_key" && entry.reason === "host_key_changed" && ended > (toMillis(entry.read_at) || 0));
  // before_burn: it was not read since a burn restarted it. One that is done tells its image itself, after another one nobody knows.
  const started = !burn && !!entry.before_burn && entry.how !== "burnt", old = !burn && !entry.before_burn && !!entry.read_at && !!entry.reason && entry.reason !== "waiting";
  return { ...entry, key: key || own, image: text(entry.image), os: text(entry.os), known: !!text(entry.image) && entry.how !== "system", several: asArray(entry.several), more: entry.more || 0, nics: asArray(entry.nics), burn, last: says ? last : null, started,
    note: started || old ? `${started ? "A burn was started on it since" : reasonText(entry.reason)}, this is from ${stamp(entry.read_at, time)}` : "", doubt: started || (old && DOUBT.includes(entry.reason)), why: images.can_read === false ? text(images.why_not).replace(/\.$/, "") : "" };
}

const burnt = image => !!image.burn || !!image.last || image.how === "burnt";
// Whether a server's window has a word on it: a Viewer is told what was read, and an Operator can have it read.
export const tellsImage = (image, operate) => !!image && (!!image.read_at || burnt(image) || (!!operate && image.reason !== "no_address"));
// Whether the narrow details on the Lab page give it the place of "Recent activity": only once it was read, or tried.
export const showsImage = (image, operate) => !!image && (!!image.read_at || burnt(image) || (!!operate && !!image.tried_at));
// "RHEL 9.4 dev, RHEL 9.4 test or one of 2 more".
const canBe = image => (image.more ? `${image.several.join(", ")} or one of ${image.more} more` : either(image.several));

// What the band and the window say of it: { title, dim, lines, how, trouble, read }
//   title     the image; or (dim) the system when only that is known, or that nothing is
//   lines     when it was installed, what its image can be; how: how the image is known
//   trouble   why it may be another system by now, and why it could not be read the last time; read: when what stands here was read
// options.short: for a narrow column, where the words of a time are left out.
export function factsOf(image, options = {}) {
  const at = value => (options.short ? stamp(value, options) : atText(value, options));
  const read = at(image.read_at), tried = at(image.tried_at), failed = image.reason && !(image.reason === "waiting" && image.read_at);
  const installed = image.installed_at ? `Installed ${at(image.installed_at)}` : "";
  const lines = !image.read_at && !image.image ? [] : image.known ? [installed] : [image.several.length ? `Its PXE image is ${canBe(image)}` : options.short ? "PXE image not known" : "Its PXE image is not known", installed];
  return { title: image.image || image.os || (image.read_at ? "Not known" : "Not read yet"), dim: !image.known || image.doubt, lines: lines.filter(Boolean), how: HOW[image.how] || "",
    trouble: [image.started && "A burn was started on it after it was read", failed && image.reason !== "waiting" && `${reasonText(image.reason)}${tried ? `, tried ${tried}` : ""}`].filter(Boolean).join(". "),
    read: read && !(image.before_burn && image.how === "burnt") ? `Read ${read}` : "" };
}

// "Red Hat Enterprise Linux 9.4 (Plow)" without its nickname, where room is short.
export const plainSystem = os => text(os).replace(/\s*\([^)]*\)$/, "");
// In one line, for a file: "RHEL 9.4 dev", "Red Hat Enterprise Linux 9.4, image not known", "Not known", and why it is from before.
export const cellOf = image => [image?.known ? image.image : image?.os ? `${image.os}, image not known` : "Not known", image?.note].filter(Boolean).join(". ");
// What a server is found by, and what a text found there. has(value): the text, or a word of it, is in it.
export const wordsOf = image => [image.known && `pxe image ${image.image}`, image.os, ...image.several, image.burn && `burning ${image.burn.image}`, image.host, image.model, image.serial,
  ...image.nics.flatMap(nic => [nic.mac, portOf(nic)])].filter(Boolean);
export function foundImage(image, has) {
  if (image.burn && has(`burning ${image.burn.image}`)) return `Burning ${image.burn.image}`;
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

// ── burning ──
// Why nothing can be burnt on it now, "" when it can. An Admin allows it in the dialog itself.
export function burnBlock(image, images, { admin = false } = {}) {
  if (!image) return "What is on it is not known to Lab Manager yet";
  if (image.why) return image.why;
  if (image.burn) return "An image is being burnt on it now";
  if (image.reason === "no_address") return reasonText("no_address");
  const menu = images?.menu, list = asArray(menu?.images);
  if (!imagesFor(menu, image).some(entry => !entry.why)) return menu?.reading ? "The PXE menu is being read" : list.length ? (menuIsOlder(menu) ? WHY.older : "No image of the PXE menu can be burnt from here")
    : menu?.error ? `${menuErrorText(menu.error)}, so there is no list of images` : "The PXE menu was not read yet, so there is no list of images";
  if (!image.burnable && !admin) return "An Admin has not allowed burning on this server";
  // Only what the dialog shows is erased: it must say which computer it is, and that since the last burn.
  return image.seen ? "" : image.before_burn ? "It was not read since the last burn. Have it read first" : image.read_at ? "It did not say which computer it is. Its SSH user must be root" : "It was not read yet. Have it read first";
}
// The site was updated since the menu was read, and nothing of it can be burnt until it is read again.
export const menuIsOlder = menu => asArray(menu?.images).some(entry => entry.why === "older");

// Who loses something when it is burnt: [{ tell, text, who, must }].
//   tell   what the server is told that the dialog showed: "assigned:" and just which assignment, or "used"; "" for what is
//          only good to know
//   must   it has to be said that it may be erased all the same. Not where somebody was on it at an earlier try: the
//          server looks again by itself, and they may have gone. That has a tick of its own: whoever says yes to an
//          assignment has not said that nobody needs to look who is on the server
// assigned: assignedOf()'s (else image.assigned: a server whose name was written otherwise since); use: useOf()'s; refused:
// the server said a moment ago that somebody uses it, whether this page knows of them or not.
export function heldBy({ image, assigned, use, refused = false }, options) {
  const works = ["in_use", "running"].includes(use?.state), last = image?.last, tried = !works && last?.state === "failed" && last.reason === "in_use";
  const given = assigned || (image?.assigned && { ...image.assigned, text: `Assigned to ${image.assigned.name}` });
  return [given && { tell: `assigned:${given.rev}`, text: given.text, who: given.name, must: true }, works && { tell: "used", text: sentenceOf(use, options), who: usedBy(use), must: true },
    use?.state === "idle" && { tell: "", text: sentenceOf(use, options) }, tried && { tell: "used", text: `Somebody was on it at the last try${last.detail ? `: ${last.detail}` : ""}`, who: text(last.detail), must: refused },
    refused && !works && !tried && { tell: "used", text: "Somebody uses it", who: "", must: true }].filter(Boolean);
}
// Whether the server names that in its refusal (routers/server_images.py in_the_way).
export const refusedAsUsed = message => /uses it/.test(message);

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
  return list.length ? `Left out, because no repository and no kickstart file was found there: ${more ? `${named.join(", ")} and ${more} more` : named.join(", ")}` : "";
}
