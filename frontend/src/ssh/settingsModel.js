// The SSH settings' rules and words (pure: no React, no DOM, no network). api/ssh.js reads the server's answers and has its
// sentences; this file says what they mean for the page: whether SSH works, what is missing, the table of servers with
// the changes that are not saved yet, the networks, the commands for the keys, and the log.
import {
  ADDRESS_SKIP_STATES, allowChange, APPROVAL_LABELS, buildConfigPayload, DISABLED_TEXT, endReasonLabel, eventLabel, formatBytes, formFromStatus, hasOptIn, hostKeyState,
  INSECURE_TEXT, keySourceOf, NO_KEY_TEXT, NOT_INSTALLED_TEXT, sameHost, sessionKeyLabel, supportsAutoAllow, SYSTEM_SSH_UNAVAILABLE_TEXT,
  systemSshReason, systemSshUnavailable, toMillis, transportBlocked, VM_NO_KEY_TEXT, vmKeyRows,
} from "../api/ssh.js";
import { fullStamp, span, stamp } from "../monitor/time.js";
import { sentence } from "./terminalModel.js";

const text = value => (value == null ? "" : String(value)).trim();
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
export const byName = (a, b) => collator.compare(text(a), text(b));
export const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
// "opt34", "opt34 and optn116", "opt1, opt2, opt3 and 4 more".
export function nameList(names, most = 3) {
  const list = names.map(text).filter(Boolean);
  if (list.length > most + 1) return `${list.slice(0, most).join(", ")} and ${list.length - most} more`;
  return list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
}
// Everywhere else these sentences send people to the SSH settings, which is this page.
export const onPage = value => text(value).replace(/\bin the SSH settings\b/g, "on this page").replace("(SSH settings)", "(on this page)");

// ── the parts of the page and their addresses (?tab=admin&section=ssh[&show=][&focus=<server>]) ──
export const PARTS = [
  { id: "", label: "Servers" }, { id: "use", label: "SSH use" }, { id: "keys", label: "Sign-in keys" }, { id: "networks", label: "Allowed networks" },
  { id: "host-keys", label: "Host keys" }, { id: "log", label: "Audit log", admin: true },
];
export function partOf(search) {
  const show = new URLSearchParams(search).get("show") || "";
  return PARTS.some(part => part.id === show) ? show : "";
}
export const focusOf = search => text(new URLSearchParams(search).get("focus"));
export const partParams = (show, focus = "") => ({ section: "ssh", ...(show ? { show } : {}), ...(focus ? { focus } : {}) });
export const partHref = (show, focus) => `/?${new URLSearchParams({ tab: "admin", ...partParams(show, focus) })}`;

// ── the saved settings ──
const BLANK = { allowed: false, approved_host: "", user: "", explicit: false, denied: false };

// mode says what a tick in the table means. "system": the VM's own ssh command opens every lab server, unticking turns one
// off. "auto": the same under "Allow every server with an address", for the addresses the last check saw. "manual": only
// the servers an Admin ticked.
export function savedSettings(status, config) {
  const optIn = hasOptIn(status), source = keySourceOf(status, config), system = source === "system" && optIn;
  const autoSupported = optIn && (system || supportsAutoAllow(status, config));
  const always = value => (system && value ? { ...value, auto_allow: true } : value);
  const base = formFromStatus(always(status), always(config)), auto = autoSupported && !!base.auto_allow;
  // An older approval whose address moved opens nothing while every server is allowed (and is not sent back): no tick.
  if (auto) for (const s of status.servers) {
    const entry = base.servers[s?.key];
    if (entry?.explicit && s.allowed === false && s.approval !== "denied") base.servers[s.key] = { ...entry, allowed: false, explicit: false, approved_host: "" };
  }
  return { source, optIn, system, autoSupported, auto, mode: system ? "system" : auto ? "auto" : "manual", base };
}
// The terminal can open for this server as it is saved now.
export const canOpen = (server, source) => server.allowed !== false && !(source !== "system" && hostKeyState(server).state === "changed");

// ── changes that are not saved yet ──
// Kept as differences from the saved settings, { mode, default_user?, servers: { key: { allow?, host?, user? } } }: what
// another Admin saves meanwhile stays, and nobody's older values are sent back with a newer revision.
export const NO_EDITS = Object.freeze({ mode: "", servers: Object.freeze({}) });
export const hasEdits = edits => edits.default_user != null || Object.keys(edits.servers).length > 0;

// host: the address the Admin saw when they allowed or approved the server. When it moves again before the save, the table
// asks again.
function entryWith(saved, server, edit) {
  let entry = { ...BLANK, ...saved.base.servers[server.key] };
  if (edit?.allow != null) {
    const alone = edit.allow && saved.auto && server.approval === "address_changed";       // the last check did not see its address: allowed by itself
    entry = allowChange(entry, edit.allow, { autoAllow: saved.auto && !alone, host: edit.host || server.host });
  } else if (edit?.host && entry.allowed) entry = { ...entry, approved_host: edit.host };
  return edit?.user != null ? { ...entry, user: edit.user } : entry;
}
const sameAccess = (a, b) => a.allowed === b.allowed && a.denied === b.denied && a.explicit === b.explicit && sameHost(a.approved_host, b.approved_host);

// Without the changes that are as saved again, and without servers that are gone.
export function cleanEdits(saved, edits, servers) {
  const next = {};
  for (const server of servers) {
    const edit = edits.servers[server?.key];
    if (!edit) continue;
    const base = { ...BLANK, ...saved.base.servers[server.key] }, after = entryWith(saved, server, edit), kept = {};
    if (!sameAccess(after, base)) { if (edit.allow != null) kept.allow = edit.allow; if (edit.host) kept.host = edit.host; }
    if (edit.user != null && text(edit.user) !== text(base.user)) kept.user = edit.user;
    if (Object.keys(kept).length) next[server.key] = kept;
  }
  const user = edits.default_user != null && text(edits.default_user) !== text(saved.base.default_user) ? { default_user: edits.default_user } : {};
  const out = { mode: edits.mode || saved.mode, ...user, servers: next };
  return hasEdits(out) ? out : NO_EDITS;
}
// patch: { allow } | { host } | { user } of one server, or, without a key, { default_user }.
export function withEdit(saved, edits, servers, key, patch) {
  const old = edits.servers[key] || {};
  const next = key ? { ...edits, servers: { ...edits.servers, [key]: patch.allow != null ? { ...(old.user != null ? { user: old.user } : {}), ...patch } : { ...old, ...patch } } } : { ...edits, ...patch };
  return cleanEdits(saved, { ...next, mode: edits.mode || saved.mode }, servers);
}
// A tick means something else since the changes were made (the sign-in keys or "Allow every server" were switched, here in
// another window): what was ticked is not carried over, SSH users are. null: nothing changed.
export function afterModeChange(saved, edits, servers) {
  if (!hasEdits(edits) || !edits.mode || edits.mode === saved.mode) return null;
  const users = Object.fromEntries(Object.entries(edits.servers).filter(([, e]) => e.user != null).map(([key, e]) => [key, { user: e.user }]));
  const ticked = Object.values(edits.servers).some(e => e.allow != null || e.host);
  const kept = cleanEdits(saved, { ...edits, mode: saved.mode, servers: users }, servers);
  const what = edits.mode === "system" || saved.mode === "system" ? "The sign-in keys were changed" : "“Allow every server with an address” was switched";
  return { edits: kept, said: ticked ? `${what} in the meantime, so the servers you turned on or off here were not kept. Review the table and make them again.${hasEdits(kept) ? " The SSH users you typed are still here, not saved." : ""}` : "" };
}

export const viewOf = (saved, edits, servers) => ({
  default_user: edits.default_user ?? saved.base.default_user, auto_allow: saved.base.auto_allow,
  servers: Object.fromEntries(servers.filter(s => s?.key).map(s => [s.key, entryWith(saved, s, edits.servers[s.key])])),
});
const hasMoved = (entry, server) => !!(entry.allowed && entry.approved_host && server.host && !sameHost(entry.approved_host, server.host));

// { ok, errors, payload } for PUT /api/ssh/config. servers: all of them, so that a server removed from the lab keeps its
// settings; shown: the ones on the page. Nobody could approve the moved address of a removed server here, and its old
// approval opens nothing, so it is left out instead of stopping every save.
export function payloadOf(saved, edits, servers, shown = servers) {
  const view = viewOf(saved, edits, servers), here = new Set(shown.map(s => s.key));
  for (const server of servers) if (server?.key && !here.has(server.key) && hasMoved(view.servers[server.key], server)) view.servers[server.key] = { ...view.servers[server.key], allowed: false, explicit: false };
  return buildConfigPayload(view, servers, { optIn: saved.optIn, autoAllow: saved.autoSupported ? saved.auto : undefined });
}
export function changesOf(saved, edits, servers) {
  const out = edits.default_user != null ? [`default user ${text(edits.default_user) || "empty"}`] : [];
  for (const server of [...servers].sort((a, b) => byName(a.name, b.name))) {
    const edit = edits.servers[server.key], name = text(server.name) || server.key;
    if (!edit) continue;
    if (edit.allow != null) out.push(`${name} ${edit.allow ? "allowed" : saved.auto ? "turned off" : "not allowed"}`);
    else if (edit.host) out.push(`${name} at ${edit.host}`);
    if (edit.user != null) out.push(text(edit.user) ? `${name} as ${text(edit.user)}` : `${name} as the default user`);
  }
  return out;
}

// ── the last session of each server (from the log, so only an Admin has it) ──
const FAILED = new Set(["unreachable", "refused", "auth_failed", "host_key_changed", "denied"]);
const FAILED_IF_SILENT = new Set(["connect_timeout", "connection_failed"]), STOPPED_IF_SILENT = new Set(["cancelled", "browser_disconnected"]);
const isSession = row => ["terminal", "connect_failed"].includes(row?.event || "terminal");
export function resultOf(row) {
  const reason = text(row?.end_reason), silent = !(row?.bytes_out > 0);
  if (toMillis(row?.ended_at) == null && row?.event !== "connect_failed") return { state: "open", word: "Open now" };
  if (row.event === "connect_failed" || FAILED.has(reason) || (silent && FAILED_IF_SILENT.has(reason))) return { state: "failed", word: endReasonLabel(reason) || eventLabel("connect_failed") };
  if (silent && STOPPED_IF_SILENT.has(reason)) return { state: "none", word: "Closed while connecting" };
  return reason === "service_interrupted" ? { state: "none", word: "Lab Manager restarted" } : { state: "worked", word: "Worked" };
}
export function lastResults(sessions, { now, timeZone } = {}) {
  const out = new Map();
  for (const row of sessions || []) {
    const key = text(row?.server_key), at = toMillis(row?.started_at);
    if (!key || !isSession(row) || (out.has(key) && !(at > out.get(key).at))) continue;
    out.set(key, { ...resultOf(row), key, at, by: text(row.user), when: stamp(at, { now, timeZone }), full: fullStamp(at, { timeZone }) });
  }
  return out;
}

// ── the table ──
// What a server's Allowed cell says: { word, tone: "" | "ok" | "warn" | "bad" | "new", why, part (where it is put right),
// off, ticked, can (a tick has an effect), unsaved }.
export function accessOf(server, entry, base, saved, servers = []) {
  const { approval = "" } = server, name = text(server.name) || server.key;
  const say = (word, tone = "", more = {}) => ({ word, tone, why: onPage(server.not_allowed_reason), part: "", off: false, ticked: !!entry.allowed, can: saved.optIn, unsaved: false, ...more });
  if (!saved.optIn) return say("Allowed", "ok", { ticked: true });
  if (!sameAccess(entry, base)) return say(`${entry.allowed ? "Allowed" : saved.auto ? "Turned off" : "Not allowed"}, not saved`, "new", { why: "", off: !entry.allowed, unsaved: true });
  if (approval === "denied" && !base.denied) {
    const host = value => text(value).toLowerCase().replace(/\.$/, "");
    const other = servers.find(s => s.key !== server.key && saved.base.servers[s.key]?.denied && host(s.host) === host(server.host));
    return say(other ? `Off, same address as ${text(other.name)}` : "Off, same address as another server", "", { off: true, ticked: false, can: false });
  }
  if (server.allowed) return canOpen(server, saved.source)
    ? say("Allowed", "ok", { why: approval === "explicit" && saved.auto ? "Allowed by itself: it stays allowed when “Allow every server with an address” is turned off" : "" })
    : say("Host key changed", "bad", { part: "host-keys", why: `The host key of ${name} changed. An Admin must check and accept the new key.` });
  if (approval === "denied") return say(APPROVAL_LABELS.denied, "", { off: true });
  if (ADDRESS_SKIP_STATES.includes(approval)) return say(APPROVAL_LABELS[approval], "warn", { part: "networks", can: false });
  if (approval === "address_changed") return say(saved.auto ? APPROVAL_LABELS.address_changed : "Address changed", "warn");
  return saved.auto ? say("Address not valid", "warn", { part: "networks", can: false }) : say(APPROVAL_LABELS.none, "", { off: true });
}

export function serverRows({ servers, saved, view, results = new Map(), errors = {} }) {
  return servers.map(server => {
    const entry = view.servers[server.key] || BLANK, base = { ...BLANK, ...saved.base.servers[server.key] };
    const access = accessOf(server, entry, base, saved, servers), last = results.get(server.key) || null, own = text(entry.user);
    const moved = saved.optIn && !saved.auto && hasMoved(entry, server);
    return {
      key: server.key, name: text(server.name) || server.key, host: text(server.host), address: (entry.allowed && text(entry.approved_host)) || text(server.host), moved,
      user: own || text(view.default_user), own, userNew: own !== text(base.user), approval: server.approval || "", allowed: server.allowed !== false,
      hostKey: saved.source === "system" ? "" : hostKeyState(server).state, access, last,
      errors: { user: errors[server.key] || "", host: errors[`${server.key}:host`] || "" },
      look: ["warn", "bad"].includes(access.tone) || moved || (last?.state === "failed" && server.allowed !== false), off: access.off,
    };
  }).sort((a, b) => byName(a.name, b.name));
}
// Every word of the filter text is somewhere in these fields.
export const has = (q, ...fields) => { const all = fields.map(text).join(" ").toLowerCase(); return text(q).toLowerCase().split(/\s+/).every(word => all.includes(word)); };
export const filterRows = (rows, q) => (text(q) ? rows.filter(r => has(q, r.name, r.address, r.host, r.user, r.access.word, r.last?.word, r.last?.by)) : rows);

// ── does SSH work, and what is missing ──
// What stops every terminal: [{ id, text, part (where it is put right), link (what an Admin does there) }].
export function blockersOf({ status, config = null, protocol = "", admin = false }) {
  if (!status) return [];
  const source = keySourceOf(status, config), out = [], add = (id, said, part = "", link = "") => out.push({ id, text: onPage(admin && link ? said.replace(/ An Admin (?:can|must) [^.]*\./, "") : said), part, link: admin ? link : "" });
  if (status.enabled === false) add("off", `${DISABLED_TEXT} The owner sets SSH_TERMINAL_ENABLED=true in the .env file on the VM, then restarts Lab Manager.`);
  if (status.installed === false) add("not-installed", NOT_INSTALLED_TEXT);
  if (transportBlocked(status, protocol)) add("insecure", INSECURE_TEXT);
  if (source === "system" && systemSshUnavailable(status)) add("system", `${SYSTEM_SSH_UNAVAILABLE_TEXT}${systemSshReason(status) ? ` Lab Manager reports: ${sentence(systemSshReason(status))}` : ""}`, "keys", "Choose other sign-in keys");
  if (!status.key_exists && source === "site") add("no-key", NO_KEY_TEXT, "keys", "Generate one");
  if (!status.key_exists && source === "vm" && Array.isArray(config?.vm_keys) && vmKeyRows(config).every(key => key.usable === false)) add("no-key", VM_NO_KEY_TEXT, "keys", "Generate one");
  return out;
}

const SIGNS_IN = { system: "Lab Manager signs in with this VM's ssh command.", vm: "Lab Manager signs in with the VM account's keys, then with its own key.", site: "Lab Manager signs in with its own key only." };
// The page's first line: { state: "up" | "error" | "down" | "none", word, text }. It says "works" only when the newest session did.
export function headOf({ status, saved, blockers, servers, results = new Map() }) {
  if (!status) return null;
  const open = servers.filter(s => canOpen(s, saved.source)).length;
  const known = servers.length ? `${open} of ${count(servers.length, "server")} can be opened` : "No server is known yet";
  if (blockers.length) return { state: "down", word: "SSH does not work", text: "" };
  if (servers.length && !open) return { state: "error", word: "SSH is on, but no server can be opened", text: SIGNS_IN[saved.source] || "" };
  const all = [...results.values()], running = all.filter(r => r.state === "open").length;
  const newest = all.filter(r => r.state !== "none").sort((a, b) => b.at - a.at)[0], name = newest && (text(servers.find(s => s.key === newest.key)?.name) || newest.key);
  const last = !newest ? "" : running ? ` ${count(running, "terminal")} open now.` : newest.state === "worked" ? ` Last session: ${name}, ${newest.when}.` : ` The last session, ${name} at ${newest.when}, failed: ${newest.word.toLowerCase()}.`;
  return { state: newest && newest.state !== "failed" ? "up" : "none", word: newest && newest.state !== "failed" ? "SSH works" : "SSH is on", text: `${known}. ${SIGNS_IN[saved.source] || ""}${last}` };
}

// What to put right, the most urgent first: [{ id, tone, text, link: { part, label } | null, check: true for "Check addresses again" }].
export function troublesOf({ rows, saved, admin = false }) {
  const out = [], add = (id, tone, list, said, more = {}) => { if (list.length) out.push({ id, tone, text: said(nameList(list.map(r => r.name)), list.length === 1), link: null, ...more }); };
  const by = test => rows.filter(test);
  if (saved.optIn && rows.length && !rows.some(r => r.allowed)) out.push({ id: "none", tone: "warn", link: null, text: saved.mode === "manual" ? `No server is allowed yet.${admin ? " Tick the servers in the table, or turn on “Allow every server with an address”." : " An Admin must allow the servers first."}` : "No server can be opened." });
  add("host-key", "bad", by(r => r.hostKey === "changed"), names => `The host key of ${names} changed, so Lab Manager refuses to connect.`, { link: { part: "host-keys", label: "Compare the keys" } });
  if (saved.mode === "auto") add("check", "warn", by(r => r.approval === "address_changed" && !r.access.unsaved), (names, one) => `${names} ${one ? "is" : "are"} new or moved since the addresses were checked, so SSH to ${one ? "it" : "them"} is off.${admin ? "" : " An Admin must check the addresses again."}`, { check: admin });
  else add("moved", "warn", by(r => r.moved), names => `The address of ${names} changed, so SSH is off until ${admin ? "you approve the new address in the table" : "an Admin approves the new address"}.`);
  add("address", "warn", by(r => r.access.part === "networks"), (names, one) => `${names} ${one ? "has" : "have"} no address Lab Manager can use.`, { link: { part: "networks", label: "See why" } });
  const failed = by(r => r.last?.state === "failed" && r.allowed && r.hostKey !== "changed");
  if (failed.length) out.push({ id: "failed", tone: "warn", link: { part: "log", label: "Open the log" }, text: `The last session failed on ${nameList(failed.map(r => `${r.name} (${r.last.word.toLowerCase()})`))}.` });
  add("unconfirmed", "warn", by(r => r.hostKey === "unconfirmed"), (names, one) => `The host ${one ? "key" : "keys"} of ${names} ${one ? "is" : "are"} not confirmed yet.`, { link: { part: "host-keys", label: admin ? "Confirm" : "See the keys" } });
  return out;
}

// ── the networks ──
// The network around one address, as the server's lab-network rule makes it: /24, for IPv6 /64. "" for a name.
function networkOf(value) {
  const ip = text(value).replace(/^::ffff:(?=\d+\.)/i, ""), v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (v4) return v4.slice(1).every(n => Number(n) <= 255) ? `${v4.slice(1, 4).map(Number).join(".")}.0/24` : "";
  if (!/^[0-9a-f]*:[0-9a-f:]+$/i.test(ip)) return "";
  const [head, tail] = ip.split("::"), left = head ? head.split(":") : [], right = tail ? tail.split(":") : [];
  const groups = tail == null ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  if (groups.length !== 8) return "";
  const first = groups.slice(0, 4).map(g => g.replace(/^0+(?=.)/, "").toLowerCase());
  while (first.length && first.at(-1) === "0") first.pop();
  return `${first.join(":")}::/64`;
}
// [{ network, names }]: every network a saved PDU or KVM address opens, and whose addresses they are.
export function labNetworks(devices) {
  const found = new Map();
  for (const device of devices || []) {
    const network = ["pdu", "kvm"].includes(device?.kind) ? networkOf(device.ip) : "";
    if (network) found.set(network, [...(found.get(network) || []), text(device.name) || text(device.ip)]);
  }
  return [...found].map(([network, names]) => ({ network, names: names.sort(byName) })).sort((a, b) => byName(a.network, b.network));
}
// The servers that have no address Lab Manager can use, with the server's own reason.
export const leftOut = rows => rows.filter(r => r.access.part === "networks").map(r => ({ key: r.key, name: r.name, host: r.host, word: r.access.word, why: sentence(r.access.why) }));

// ── the commands for the Lab Manager key ──
const commandRows = list => (Array.isArray(list) ? list : []).filter(row => row && typeof row.command === "string" && row.command);
// Servers with the same command share one block: [{ id, command, other, line, noAddress, moved, reason, servers: [{ name, key, fromVm }] }].
export function installGroups(rows) {
  const groups = new Map();
  for (const row of commandRows(rows)) {
    const moved = row.address_changed === true, reason = moved ? sentence(onPage(row.reason)).slice(0, 400) : "", id = JSON.stringify([row.command, row.manual, row.authorized_keys, moved, reason]);
    if (!groups.has(id)) groups.set(id, { id, command: row.command, other: row.manual && row.manual !== row.command ? row.manual : "", line: text(row.authorized_keys), noAddress: row.source_ip === "<VM IP>" || /<VM IP>/.test(row.command), moved, reason, servers: [] });
    groups.get(id).servers.push({ name: text(row.server), key: text(row.key), fromVm: text(row.copy_command) });
  }
  return [...groups.values()].map(group => ({ ...group, servers: group.servers.sort((a, b) => byName(a.name, b.name)) }));
}
// [{ fingerprint, current, commands: [{ command, servers: [name] }] }], a replaced key before the current one.
export function revokeGroups(rows, current = "") {
  const keys = new Map();
  for (const row of commandRows(rows)) {
    const print = text(row.fingerprint), commands = keys.get(print) || new Map();
    commands.set(row.command, [...(commands.get(row.command) || []), text(row.server)]);
    keys.set(print, commands);
  }
  return [...keys].map(([fingerprint, commands]) => ({ fingerprint, current: !!fingerprint && fingerprint === current, commands: [...commands].map(([command, servers]) => ({ command, servers: servers.sort(byName) })) }))
    .sort((a, b) => Number(a.current) - Number(b.current));
}

// ── host keys ── { changed, unconfirmed, confirmed, none }, each [{ key, name, pinned, offered }] by name
export function hostKeyRows(servers) {
  const out = { changed: [], unconfirmed: [], confirmed: [], none: [] };
  for (const server of [...servers].sort((a, b) => byName(a.name, b.name))) { const { state, pinned, offered } = hostKeyState(server); out[state].push({ key: server.key, name: text(server.name) || server.key, pinned, offered }); }
  return out;
}

// ── the log ──
export const openSessions = sessions => (sessions || []).filter(row => (row.event || "terminal") === "terminal" && toMillis(row.ended_at) == null).length;
export function logRows(sessions, { names = new Map(), now, timeZone } = {}) {
  return (sessions || []).map((row, i) => {
    const start = toMillis(row.started_at), end = toMillis(row.ended_at), session = isSession(row), key = text(row.server_key || row.server);
    const reason = text(row.end_reason), running = session && end == null && row.event !== "connect_failed";
    return {
      id: row.id ?? i, started: stamp(start, { now, timeZone }), full: fullStamp(start, { timeZone }), session, event: eventLabel(row.event),
      user: text(row.user), person: text(row.user_name), server: names.get(key) || key, key, host: text(row.host),
      signedIn: session ? sessionKeyLabel(row) : "", running, duration: session && !running && start != null && end != null ? span(Math.max(0, (end - start) / 1000)) : "",
      ended: running ? "" : endReasonLabel(reason), failed: session && !running && resultOf(row).state === "failed",
      sent: session ? formatBytes(row.bytes_in) : "", received: session ? formatBytes(row.bytes_out) : "",
    };
  });
}
export const filterLog = (rows, q) => (text(q) ? rows.filter(r => has(q, r.event, r.user, r.person, r.server, r.host, r.signedIn, r.ended, r.started, r.running ? "open" : "")) : rows);

// ── what is said after a setting was saved by itself ──
export const KEY_SOURCE_SAVED = {
  system: "Lab Manager now signs in with this VM's ssh command, like typing ssh on the VM.",
  vm: "Lab Manager now signs in with this VM account's SSH keys, then the Lab Manager key.",
  site: "Lab Manager now signs in with the Lab Manager key only.",
};
// What else changes with other sign-in keys: the VM's ssh command opens every lab server that is not turned off, the other
// two only what "Allow every server" or the ticks allow. "" when the same servers stay allowed.
export function sourceEffect(from, to, { config, servers }) {
  if (!config || (from === "system") === (to === "system") || config.auto_allow === true) return "";
  if (to === "system") return "Then every lab server can be opened, except the ones that are turned off.";
  const same = (a, b) => !!text(a) && text(a).toLowerCase() === text(b).toLowerCase(), targets = config.targets || config.allowed || {};
  const n = servers.filter(s => same(targets[s.key], s.host) && !(config.denied || []).includes(s.key)).length;
  return n ? `Then only ${count(n, "server")} can be opened, until you allow more under Servers.` : "Then no server can be opened until you allow it under Servers.";
}
export const autoSaved = (on, again) => (!on ? "Only the servers ticked below are allowed now." : again ? "Every server's address was checked again." : "Every server with an address is now allowed.");
export const skippedText = skipped => (skipped?.length ? ` ${count(skipped.length, "server has", "servers have")} no usable address (listed under Allowed networks).` : "");
// Servers the save left out because the VM cannot reach their address: ["OPT13: why"].
export const refusedLines = skipped => (Array.isArray(skipped) ? skipped : []).map(s => `${text(s?.name || s?.key)}: ${onPage(s?.reason)}`.slice(0, 400));
// What makes the VM account forget the old key of a server. Lab Manager starts ssh with the server's IP address (HostName), so
// that is what the key is kept under, also when a name is saved for the server.
export const forgetKeyCommand = address => (/^[\d.]+$|:/.test(address) ? `ssh-keygen -R ${address}` : `ssh-keygen -R "$(getent ahosts ${address} | awk '{ print $1; exit }')"`);
export const HOST_KEY_CHECK = "for f in /etc/ssh/ssh_host_*_key.pub; do ssh-keygen -lf \"$f\"; done";
