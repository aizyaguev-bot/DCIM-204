// What a question that cuts a server off (Power, PDU maintenance, Remote install) says about who has it. SSH: who is
// connected to the server now, or what was left running on it (api/serverUse.js). An option: while it is off, nothing is
// said. Assigned: who it was given to (api/assignments.js), with that option on or off. And whether an image is being burnt
// on it (api/serverImages.js). Pure, so node --test imports it (__tests__/ssh-words.test.js); server/SshNotice.jsx shows it.
// Times are the lab's: use.timeZone.
import { serverDisplayName } from "../components/racks/serverPower.js";
import { assignedOf } from "../api/assignments.js";
import { cellOf, factsOf, sentenceOf, useOf } from "../api/serverUse.js";
import { burnText, imageOf, startText } from "../api/serverImages.js";
import { toMillis } from "../api/ssh.js";
import { windowKey } from "./serverKey.js";

const USED = ["in_use", "running", "idle"];

const labTime = use => ({ timeZone: use?.timeZone });

// One server: { text, used } or null. used: somebody loses something. One that could not be read is said to be unknown.
export function sshLine(use, name, options = labTime(use)) {
  const own = name ? useOf(use, name) : null;
  return own && { text: own.state === "free" ? "Nobody is connected to it over SSH." : `${sentenceOf(own, options)}.`, used: USED.includes(own.state) };
}

// What is said behind that line when the server could not be asked again: how old it is.
export function notAsked(use, name, options = labTime(use)) {
  const read = factsOf(useOf(use, name), options).read;
  return `${read ? `${read}, it` : "It"} could not be checked again now.`;
}

// Several servers, each once, and only those that are used: ["OPT11: in use, Dana Levi", "OPT12: running a job, stress.sh"].
export function sshLines(use, names) {
  const seen = new Set();
  return names.flatMap(name => {
    const own = name ? useOf(use, name) : null;
    if (!own || !USED.includes(own.state) || seen.has(own.key)) return [];
    seen.add(own.key);
    const said = cellOf(own);
    return [`${serverDisplayName(name)}: ${said[0].toLowerCase()}${said.slice(1)}`];
  });
}

// … and the ones of them that nobody could look at: "SSH use not known: OPT21, OPT22.", or "".
export function sshUnread(use, names) {
  const unread = [...new Set(names.filter(name => name && useOf(use, name)?.state === "unknown").map(serverDisplayName))];
  return unread.length ? `SSH use not known: ${unread.join(", ")}.` : "";
}

// … and those that could not be asked again: what is said of them is as old as their last reading. keys: the servers.
export function notAskedOf(keys, use, names) {
  const own = names.filter(name => { const found = name && useOf(use, name); return found && found.state !== "unknown" && keys.includes(found.key); });
  return own.length ? `Not checked again just now, so this may be old: ${[...new Set(own.map(serverDisplayName))].join(", ")}.` : "";
}

// Who one server was given to: "It is assigned to Eden Levi until 5 Jan.", or "".
export function givenLine(assigned, name, now) {
  const own = assignedOf(assigned, windowKey(name), now);
  return own ? `It is a${own.brief.slice(1)}.` : "";
}

// … and several, each once: ["OPT11 to Eden Levi until 5 Jan"].
export function givenLines(assigned, names, now) {
  return [...new Map(names.map(name => [windowKey(name), name]))].flatMap(([key, name]) => {
    const own = assignedOf(assigned, key, now);
    return own ? [own.brief.replace(/^Assigned/, () => serverDisplayName(name))] : [];
  });
}

// The burn that is under way on one server, else what an ended one may do when the server starts, or "". data: the lab's.
export function burnLine(data, name, options = labTime(data?.use)) {
  const image = name ? imageOf(data?.images, name) : null, burn = image?.burn, start = startText(image);
  return burn ? `${burn.image} is being burnt on it. ${burnText(burn, options)}.${burn.restart_at ? " If that is interrupted now, the server may be left without a system." : ""}` : start && `${start}.`;
}

// … and several, each server once: ["OPT11: RHEL 9.4 dev. The installer runs since 14:05, about 45 minutes in all"].
export function burnLines(data, names, options = labTime(data?.use)) {
  return imagesOf(data, names, image => image.burn).map(([name, { burn }]) => `${serverDisplayName(name)}: ${burn.image}. ${burnText(burn, options)}`);
}

// … and those that may start into an installer although nothing is burnt on them now: ["OPT12: RHEL 9.4 dev"].
export const startLines = (data, names) => imagesOf(data, names, startText).map(([name, { last }]) => `${serverDisplayName(name)}: ${last.image}`);
const imagesOf = (data, names, test) => [...new Map(names.map(name => [name, name && imageOf(data?.images, name)]).filter(([, image]) => image && test(image)).map(pair => [pair[1].key, pair])).values()];

// What is not known because the list itself was not read (null in the lab's data): with no word about it the question would
// say that nobody is there. lab: { data, errors } of useLabWindow().
export function notRead(lab, several = false) {
  const { data, errors } = lab || {}, end = list => (errors?.[list] ? "could not be read." : "was not read yet.");
  return [data?.use === null && `Who uses ${several ? "these servers" : "it"} over SSH ${end("use")}`,
    data?.assigned === null && `${several ? "Which of these servers are assigned" : "Whether it is assigned to somebody"} ${end("assigned")}`,
    data?.images === null && `Whether an image is being burnt on ${several ? "them" : "it"} ${end("images")}`].filter(Boolean).join(" ");
}

// The lab data with a newer reading of one server in it: entry is the answer of a check of that server alone.
export function withReading(use, key, entry) {
  const had = use?.servers?.[key];
  if (!entry || !use?.servers || (toMillis(had?.checked_at) || 0) > (toMillis(entry.checked_at) || 0)) return use;
  return { ...use, servers: { ...use.servers, [key]: entry } };
}
