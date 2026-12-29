// What a question that cuts a server off (Power, PDU maintenance, Remote install) says about SSH: who is connected to the
// server now, or what was left running on it (api/serverUse.js). An option: while it is off, nothing is said. Pure, so
// node --test imports it (__tests__/ssh-words.test.js); server/SshNotice.jsx shows it. Times are the lab's: use.timeZone.
import { serverDisplayName } from "../components/racks/serverPower.js";
import { cellOf, factsOf, sentenceOf, useOf } from "../api/serverUse.js";
import { toMillis } from "../api/ssh.js";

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

// The lab data with a newer reading of one server in it: entry is the answer of a check of that server alone.
export function withReading(use, key, entry) {
  const had = use?.servers?.[key];
  if (!entry || !use?.servers || (toMillis(had?.checked_at) || 0) > (toMillis(entry.checked_at) || 0)) return use;
  return { ...use, servers: { ...use.servers, [key]: entry } };
}
