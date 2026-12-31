// The SSH settings' rules (ssh/settingsModel.js): what the page says about SSH, the changes that are not saved yet, the
// table, the networks, the commands and the log.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  accessOf, afterModeChange, blockersOf, changesOf, cleanEdits, filterLog, filterRows, forgetKeyCommand, hasEdits, headOf, hostKeyRows, installGroups, labNetworks,
  lastResults, leftOut, logRows, nameList, NO_EDITS, onPage, openSessions, partHref, partOf, partParams, PARTS, payloadOf, refusedLines, resultOf,
  revokeGroups, savedSettings, serverRows, skippedText, sourceEffect, troublesOf, viewOf, withEdit,
} from "../ssh/settingsModel.js";
import { USER_RULE } from "../api/ssh.js";
import { settingsLink } from "../ssh/terminalModel.js";

const row = (key, approval = "auto", more = {}) => ({ key, name: key.toUpperCase(), host: `10.0.0.${key.replace(/\D/g, "") || 1}`, approval,
  allowed: ["auto", "explicit"].includes(approval), not_allowed_reason: "", host_key: { fingerprint: "", confirmed: false, offered_fingerprint: "" }, ...more });
const status = (servers, more = {}) => ({ enabled: true, installed: true, available: true, transport_allowed: true, key_exists: true, default_user: "root", key_source: "system", auto_allow: true,
  system_ssh: { available: true, reason: "" }, config_revision: '"r1"', servers, ...more });
const config = (more = {}) => ({ default_user: "root", per_server_user: {}, targets: {}, denied: [], auto_allow: true, key_source: "system", vm_keys: [], ...more });
const setup = (servers, statusMore, configMore) => { const st = status(servers, statusMore), cf = config({ ...(statusMore?.key_source ? { key_source: statusMore.key_source } : {}), ...(statusMore?.auto_allow != null ? { auto_allow: statusMore.auto_allow } : {}), ...configMore }); return { st, cf, saved: savedSettings(st, cf) }; };
const rowsOf = (saved, st, edits = NO_EDITS, more = {}) => serverRows({ servers: st.servers, saved, view: viewOf(saved, edits, st.servers), ...more });
const T = min => new Date(Date.UTC(2026, 11, 28, 12, 0) - min * 60000).toISOString();
const NOW = Date.UTC(2026, 11, 28, 12, 30), UTC = { now: NOW, timeZone: "UTC" };

test("parts: each has its own address, the terminal page's links lead to them, an unknown one is Servers", () => {
  assert.deepEqual(PARTS.map(p => p.id), ["", "use", "keys", "networks", "host-keys", "log"]);
  for (const part of PARTS) assert.equal(partOf(partHref(part.id).slice(1)), part.id);
  assert.equal(partOf("?tab=admin&section=ssh&show=removed"), "");
  assert.deepEqual(partParams("networks", "opt9"), { section: "ssh", show: "networks", focus: "opt9" });
  assert.equal(partHref("host-keys", "opt9"), settingsLink({ kind: "host-key-changed", serverKey: "opt9" }));
  assert.equal(partHref("keys"), settingsLink({ kind: "no-key" }));
});

test("names and sentences: a short list says how many more, and the page does not send people to itself", () => {
  assert.equal(nameList(["a"]), "a");
  assert.equal(nameList(["a", "b"]), "a and b");
  assert.equal(nameList(["a", "b", "c", "d"]), "a, b, c and d", "one more name is shorter than \"and 1 more\"");
  assert.equal(nameList(["a", "b", "c", "d", "e"]), "a, b, c and 2 more");
  assert.equal(onPage("An Admin can choose another key source in the SSH settings."), "An Admin can choose another key source on this page.");
  assert.equal(onPage("install the Lab Manager key once (SSH settings) or start it again"), "install the Lab Manager key once (on this page) or start it again");
  assert.equal(onPage(null), "");
});

test("what a tick means: every server with the VM's ssh command or \"allow every server\", else only the ticked ones", () => {
  const servers = [row("opt1"), row("opt2", "denied"), row("opt3", "outside")];
  const system = setup(servers, {}, { denied: ["opt2"], auto_allow: false }).saved;
  assert.equal(system.mode, "system", "the VM's ssh command allows every server whatever auto_allow says");
  assert.equal(system.base.servers.opt1.allowed, true);
  assert.equal(setup(servers, { key_source: "vm" }).saved.mode, "auto");
  assert.equal(setup(servers, { key_source: "site", auto_allow: false }).saved.mode, "manual");
  // An approval for an older address opens nothing while every server is allowed: no tick, and it is not sent back.
  const old = setup([row("opt1", "address_changed", { allowed: false })], { key_source: "vm" }, { targets: { opt1: "10.9.9.9" } });
  assert.equal(old.saved.base.servers.opt1.allowed, false);
  assert.deepEqual(payloadOf(old.saved, NO_EDITS, old.st.servers).payload.allowed, {});
});

test("changes are kept as differences: back to the saved value is no change, and another Admin's save is not undone", () => {
  const { st, saved } = setup([row("opt1"), row("opt2"), row("opt3", "denied")], {}, { denied: ["opt3"] });
  let edits = withEdit(saved, NO_EDITS, st.servers, "opt1", { allow: false });
  assert.deepEqual(edits.servers, { opt1: { allow: false } });
  assert.equal(hasEdits(withEdit(saved, edits, st.servers, "opt1", { allow: true })), false, "ticked again: nothing to save");
  edits = withEdit(saved, edits, st.servers, "opt2", { user: "lab" });
  edits = withEdit(saved, edits, st.servers, "", { default_user: "admin" });
  assert.deepEqual(changesOf(saved, edits, st.servers), ["default user admin", "OPT1 turned off", "OPT2 as lab"]);
  assert.equal(hasEdits(withEdit(saved, withEdit(saved, NO_EDITS, st.servers, "", { default_user: "x" }), st.servers, "", { default_user: "root " })), false);
  // Meanwhile another Admin allowed opt3 and gave opt1 a user: both stay in what this Admin sends.
  const later = setup([row("opt1"), row("opt2"), row("opt3")], {}, { denied: [], per_server_user: { opt1: "ops" } });
  const { ok, payload } = payloadOf(later.saved, cleanEdits(later.saved, edits, later.st.servers), later.st.servers);
  assert.equal(ok, true);
  assert.deepEqual(payload, { default_user: "admin", per_server_user: { opt1: "ops", opt2: "lab" }, allowed: {}, denied: ["opt1"] });
  // What the other Admin saved the same way is no change any more; a server that is gone is dropped.
  const same = setup([row("opt1", "denied"), row("opt3")], {}, { denied: ["opt1"], default_user: "admin" });
  assert.equal(hasEdits(cleanEdits(same.saved, edits, same.st.servers)), false);
});

test("a user name the server would refuse is said in plain words at its place, and nothing is sent", () => {
  const { st, saved } = setup([row("opt1"), row("opt2")]);
  const edits = withEdit(saved, withEdit(saved, NO_EDITS, st.servers, "opt1", { user: "Bad User" }), st.servers, "", { default_user: "9x" });
  const { ok, errors } = payloadOf(saved, edits, st.servers);
  assert.deepEqual([ok, errors], [false, { default_user: USER_RULE, opt1: USER_RULE }]);
});

test("one tick more: only the ticked servers, with the address the Admin saw", () => {
  const { st, saved } = setup([row("opt1", "explicit"), row("opt2", "none")], { key_source: "vm", auto_allow: false }, { targets: { opt1: "10.0.0.1" } });
  const edits = withEdit(saved, NO_EDITS, st.servers, "opt2", { allow: true, host: "10.0.0.2" });
  assert.deepEqual(payloadOf(saved, edits, st.servers).payload, { default_user: "root", per_server_user: {}, allowed: { opt1: "10.0.0.1", opt2: "10.0.0.2" }, denied: [] });
  // It moved before the save: the table asks again instead of approving an address nobody looked at.
  const moved = setup([st.servers[0], row("opt2", "none", { host: "10.7.7.7" })], { key_source: "vm", auto_allow: false }, { targets: { opt1: "10.0.0.1" } });
  assert.equal(rowsOf(moved.saved, moved.st, edits).find(r => r.key === "opt2").moved, true);
  const again = payloadOf(moved.saved, edits, moved.st.servers);
  assert.equal(again.ok, false);
  assert.match(again.errors["opt2:host"], /Approve the new address/);
  const approved = withEdit(moved.saved, edits, moved.st.servers, "opt2", { host: "10.7.7.7" });
  assert.equal(payloadOf(moved.saved, approved, moved.st.servers).payload.allowed.opt2, "10.7.7.7");
});

test("a moved address: said, approved with one press, and never in the way of a save when the server is removed", () => {
  const { st, saved } = setup([row("opt1", "address_changed", { host: "10.0.0.8" }), row("opt2", "explicit")], { key_source: "vm", auto_allow: false }, { targets: { opt1: "10.0.0.1", opt2: "10.0.0.2" } });
  const [first] = rowsOf(saved, st);
  assert.deepEqual([first.moved, first.address, first.host, first.access.word, first.look], [true, "10.0.0.1", "10.0.0.8", "Address changed", true]);
  const edits = withEdit(saved, NO_EDITS, st.servers, "opt1", { host: "10.0.0.8" });
  assert.deepEqual([rowsOf(saved, st, edits)[0].access.word, changesOf(saved, edits, st.servers)], ["Allowed, not saved", ["OPT1 at 10.0.0.8"]]);
  const user = withEdit(saved, NO_EDITS, st.servers, "opt2", { user: "lab" });
  assert.equal(payloadOf(saved, user, st.servers).ok, false, "a moved server on the page must be settled first");
  const removed = payloadOf(saved, user, st.servers, [st.servers[1]]);
  assert.deepEqual([removed.ok, removed.payload.allowed], [true, { opt2: "10.0.0.2" }]);
});

test("a new server under \"allow every server\": a tick allows it by itself, unticking it again turns it off", () => {
  const { st, saved } = setup([row("opt1", "address_changed", { allowed: false }), row("opt2")], { key_source: "vm" });
  assert.equal(rowsOf(saved, st)[0].access.word, "Needs address check");
  const on = withEdit(saved, NO_EDITS, st.servers, "opt1", { allow: true, host: "10.0.0.1" });
  assert.deepEqual(payloadOf(saved, on, st.servers).payload.allowed, { opt1: "10.0.0.1" });
  const off = withEdit(saved, on, st.servers, "opt1", { allow: false });
  assert.deepEqual(payloadOf(saved, off, st.servers).payload, { default_user: "root", per_server_user: {}, allowed: {}, denied: ["opt1"] });
  assert.equal(rowsOf(saved, st, off)[0].access.word, "Turned off, not saved");
});

test("the meaning of a tick changed elsewhere: ticks are dropped and said, SSH users stay", () => {
  const { st, saved } = setup([row("opt1"), row("opt2")]);
  const edits = withEdit(saved, withEdit(saved, NO_EDITS, st.servers, "opt1", { allow: false }), st.servers, "opt2", { user: "lab" });
  assert.equal(afterModeChange(saved, edits, st.servers), null);
  const vm = setup([row("opt1"), row("opt2")], { key_source: "vm" }).saved, change = afterModeChange(vm, edits, st.servers);
  assert.deepEqual(change.edits.servers, { opt2: { user: "lab" } });
  assert.match(change.said, /^The sign-in keys were changed in the meantime, .*still here, not saved\.$/);
  const vmEdits = withEdit(vm, NO_EDITS, st.servers, "opt1", { allow: false }), manual = setup([row("opt1", "none"), row("opt2", "none")], { key_source: "vm", auto_allow: false }).saved;
  const dropped = afterModeChange(manual, vmEdits, st.servers);
  assert.equal(hasEdits(dropped.edits), false);
  assert.match(dropped.said, /^“Allow every server with an address” was switched in the meantime, .*make them again\.$/);
  assert.equal(afterModeChange(manual, withEdit(vm, NO_EDITS, st.servers, "opt1", { user: "x" }), st.servers).said, "", "only users were typed: nothing is lost, nothing to say");
});

test("the Allowed cell says why, and a tick that would change nothing cannot be made", () => {
  const servers = [row("opt1", "outside"), row("opt2", "unresolved", { not_allowed_reason: "Fix it in the SSH settings" }), row("opt3", "denied"), row("opt4", "denied", { host: "10.0.0.3" }), row("opt5", "none", { not_allowed_reason: "Invalid SSH host" }), row("opt6", "skipped"), row("opt7")];
  const { st, saved } = setup(servers, {}, { denied: ["opt3"] });
  const said = Object.fromEntries(rowsOf(saved, st).map(r => [r.key, [r.access.word, r.access.can, r.access.part, r.off]]));
  assert.deepEqual(said.opt1, ["Outside the lab networks", false, "networks", false]);
  assert.deepEqual(said.opt2, ["Address not found", false, "networks", false]);
  assert.deepEqual(said.opt3, ["Turned off", true, "", true]);
  assert.deepEqual(said.opt4, ["Off, same address as OPT3", false, "", true]);
  assert.deepEqual(said.opt5, ["Address not valid", false, "networks", false]);
  // Allowed networks lists every server that is left out because of its address, whatever auto_allow says, with the reason.
  const out = leftOut(rowsOf(saved, st));
  assert.deepEqual(out.map(r => [r.key, r.word]), [["opt1", "Outside the lab networks"], ["opt2", "Address not found"], ["opt5", "Address not valid"], ["opt6", "No usable address"]]);
  assert.equal(out[1].why, "Fix it on this page.");
  // Lab Manager's own pins count only when it checks the host keys itself.
  const changed = row("opt9", "auto", { host_key: { fingerprint: "SHA256:a", confirmed: true, offered_fingerprint: "SHA256:b" } });
  const vm = setup([changed], { key_source: "vm" }), system = setup([changed]);
  assert.deepEqual([rowsOf(vm.saved, vm.st)[0].access.word, rowsOf(vm.saved, vm.st)[0].access.part], ["Host key changed", "host-keys"]);
  assert.equal(rowsOf(system.saved, system.st)[0].access.word, "Allowed");
  assert.equal(accessOf({ key: "a", name: "a" }, {}, {}, { optIn: false }).word, "Allowed", "an older server without the list opens every server");
});

test("the last session of a server: what worked, what failed and why, what is open now", () => {
  const at = (server_key, min, end_reason, more = {}) => ({ event: "terminal", server_key, user: "lab", started_at: T(min), ended_at: T(min - 1), end_reason, bytes_out: 0, ...more });
  assert.equal(resultOf(at("a", 5, "", { ended_at: null })).state, "open");
  assert.deepEqual(resultOf(at("a", 5, "auth_failed")), { state: "failed", word: "Keys not accepted" });
  assert.deepEqual(resultOf(at("a", 5, "", { event: "connect_failed" })), { state: "failed", word: "Could not connect" });
  assert.equal(resultOf(at("a", 5, "connection_failed", { bytes_out: 900 })).state, "worked", "it broke later: the sign-in worked");
  assert.equal(resultOf(at("a", 5, "browser_disconnected")).state, "none");
  assert.equal(resultOf(at("a", 5, "browser_disconnected", { bytes_out: 10 })).state, "worked");
  const results = lastResults([at("opt1", 90, "remote_closed"), at("opt1", 30, "unreachable"), at("opt2", 20, "idle_timeout", { bytes_out: 5 }), at("", 1, "admin_action", { event: "config_updated" }), at("opt2", 2, "admin_action", { event: "host_key_accepted" })], UTC);
  assert.deepEqual([...results.values()].map(r => [r.key, r.state, r.word, r.when, r.by]), [["opt1", "failed", "No answer", "11:30", "lab"], ["opt2", "worked", "Worked", "11:40", "lab"]]);
});

test("the first line never says more than it knows", () => {
  const { st, saved } = setup([row("opt1"), row("opt2", "denied")], {}, { denied: ["opt2"] });
  const head = (more = {}) => headOf({ status: st, saved, blockers: [], servers: st.servers, ...more });
  assert.equal(headOf({ status: null }), null);
  assert.deepEqual([head().word, head().text], ["SSH is on", "1 of 2 servers can be opened. Lab Manager signs in with this VM's ssh command."]);
  const said = (end_reason, more) => head({ results: lastResults([{ event: "terminal", server_key: "opt1", started_at: T(30), ended_at: T(1), end_reason, bytes_out: 4, ...more }], UTC) });
  assert.deepEqual([said("remote_closed").state, said("remote_closed").word], ["up", "SSH works"]);
  assert.match(said("remote_closed").text, / Last session: OPT1, 11:30\.$/);
  assert.match(said("", { ended_at: null }).text, / 1 terminal open now\.$/);
  assert.deepEqual([said("auth_failed").state, said("auth_failed").word], ["none", "SSH is on"]);
  assert.match(said("auth_failed").text, / The last session, OPT1 at 11:30, failed: keys not accepted\.$/);
  assert.deepEqual(head({ blockers: [{ id: "off" }] }), { state: "down", word: "SSH does not work", text: "" });
  // Nobody can open anything: a session that worked before does not make it "SSH works".
  const none = setup([row("opt1", "none"), row("opt2", "denied")], { key_source: "vm", auto_allow: false }, { denied: ["opt2"] });
  const worked = lastResults([{ event: "terminal", server_key: "opt1", started_at: T(30), ended_at: T(1), end_reason: "remote_closed", bytes_out: 4 }], UTC);
  assert.deepEqual(headOf({ status: none.st, saved: none.saved, blockers: [], servers: none.st.servers, results: worked }), { state: "error", word: "SSH is on, but no server can be opened", text: "Lab Manager signs in with the VM account's keys, then with its own key." });
  assert.match(headOf({ status: status([]), saved: savedSettings(status([]), null), blockers: [], servers: [] }).text, /^No server is known yet\./);
});

test("other sign-in keys can open or close servers: said before the save", () => {
  const servers = [row("opt1"), row("opt2"), row("opt3")], effect = (from, to, more = {}) => sourceEffect(from, to, { servers, config: config({ auto_allow: false, ...more }) });
  assert.match(effect("system", "vm"), /no server can be opened until you allow it under Servers/);
  assert.match(effect("system", "site", { targets: { opt1: "10.0.0.1", opt2: "10.9.9.9", opt3: "10.0.0.3" }, denied: ["opt3"] }), /only 1 server can be opened/, "a moved and a turned-off server stay closed");
  assert.match(effect("vm", "system"), /every lab server can be opened, except the ones that are turned off/);
  assert.deepEqual([effect("vm", "site"), effect("system", "vm", { auto_allow: true }), effect("system", "system"), sourceEffect("system", "vm", { config: null, servers })], ["", "", "", ""]);
});

test("what stops every terminal, in words that say who can change it", () => {
  const ids = (st, cf = null) => blockersOf({ status: st, config: cf, protocol: "http:" }).map(b => b.id);
  assert.deepEqual(ids(null), []);
  assert.deepEqual(ids(status([])), []);
  assert.deepEqual(ids(status([], { enabled: false })), ["off"]);
  assert.match(blockersOf({ status: status([], { enabled: false }) })[0].text, /SSH_TERMINAL_ENABLED=true/);
  assert.deepEqual(ids(status([], { installed: false, available: false, transport_allowed: false })), ["not-installed", "insecure"]);
  const [down] = blockersOf({ status: status([], { system_ssh: { available: false, reason: "This VM has no ssh command" } }) });
  assert.deepEqual([down.id, down.part], ["system", "keys"]);
  assert.match(down.text, /on this page\. Lab Manager reports: This VM has no ssh command\.$/);
  assert.deepEqual(ids(status([], { system_ssh: { available: false }, key_source: "vm" })), [], "another key source does not need the VM's ssh command");
  assert.deepEqual(ids(status([], { key_exists: false, key_source: "site" })), ["no-key"]);
  assert.deepEqual(ids(status([], { key_exists: false })), [], "the VM's ssh command does not need the Lab Manager key");
  const vm = status([], { key_exists: false, key_source: "vm" });
  assert.deepEqual(ids(vm), [], "unknown without the Admin's settings: not claimed");
  assert.deepEqual(ids(vm, config({ key_source: "vm", vm_keys: [{ name: "id_rsa", usable: false }] })), ["no-key"]);
  assert.deepEqual(ids(vm, config({ key_source: "vm", vm_keys: [{ name: "id_rsa", usable: true }] })), []);
  // An Admin is not told that "an Admin must": the sentence is a link to the place where it is done.
  const [own] = blockersOf({ status: status([], { key_exists: false, key_source: "site" }), admin: true });
  assert.deepEqual(own, { id: "no-key", text: "Lab Manager has no SSH key yet.", part: "keys", link: "Generate one" });
  const [ssh] = blockersOf({ status: status([], { system_ssh: { available: false, reason: "This VM has no ssh command" } }), admin: true });
  assert.deepEqual([ssh.text, ssh.link], ["Lab Manager cannot run this VM's ssh command (it needs Linux and the OpenSSH client). Lab Manager reports: This VM has no ssh command.", "Choose other sign-in keys"]);
  assert.match(blockersOf({ status: status([], { installed: false }), admin: true })[0].text, /An Admin must update the Lab Manager installation/, "what cannot be done on this page keeps its sentence");
});

test("what is missing: the most urgent first, each with the place where it is put right", () => {
  const key = (fingerprint, offered = "", confirmed = false) => ({ host_key: { fingerprint, offered_fingerprint: offered, confirmed } });
  const { st, saved } = setup([row("opt1", "auto", key("SHA256:a", "SHA256:b")), row("opt2", "address_changed", { allowed: false }), row("opt3", "skipped"), row("opt4", "auto", key("SHA256:c")), row("opt5"), row("opt6", "denied")], { key_source: "vm" }, { denied: ["opt6"] });
  const results = lastResults([{ server_key: "opt5", started_at: T(9), ended_at: T(8), end_reason: "unreachable" }, { server_key: "opt6", started_at: T(9), ended_at: T(8), end_reason: "unreachable" }], UTC);
  const found = troublesOf({ rows: rowsOf(saved, st, NO_EDITS, { results }), saved, admin: true });
  assert.deepEqual(found.map(t => [t.id, t.link?.part ?? "", !!t.check]), [["host-key", "host-keys", false], ["check", "", true], ["address", "networks", false], ["failed", "log", false], ["unconfirmed", "host-keys", false]]);
  assert.equal(found[3].text, "The last session failed on OPT5 (no answer).", "a server that is turned off is not missing");
  assert.equal(found[1].text, "OPT2 is new or moved since the addresses were checked, so SSH to it is off.");
  assert.equal(troublesOf({ rows: rowsOf(saved, st), saved }).find(t => t.id === "check").check, false, "only an Admin gets the button");
  const none = setup([row("opt1", "none")], { key_source: "site", auto_allow: false });
  assert.match(troublesOf({ rows: rowsOf(none.saved, none.st), saved: none.saved, admin: true })[0].text, /^No server is allowed yet\. Tick the servers/);
  const calm = setup([row("opt1")]);
  assert.deepEqual(troublesOf({ rows: rowsOf(calm.saved, calm.st), saved: calm.saved, admin: true }), []);
});

test("the search finds a server by name, address, user, state and last result", () => {
  const { st, saved } = setup([row("opt1"), row("opt2", "denied"), row("opt10", "outside")], {}, { denied: ["opt2"], per_server_user: { opt1: "lab" } });
  const rows = rowsOf(saved, st);
  assert.deepEqual(rows.map(r => r.name), ["OPT1", "OPT2", "OPT10"], "10 after 2");
  const find = q => filterRows(rows, q).map(r => r.key).join(" ");
  assert.deepEqual([find("lab net"), find("turned off"), find("10.0.0.2"), find(" "), find("lab opt1")], ["opt10", "opt2", "opt2", "opt1 opt2 opt10", "opt1 opt10"]);
});

test("the lab networks are the ones around the PDU and KVM addresses", () => {
  const device = (kind, name, ip) => ({ kind, name, ip });
  assert.deepEqual(labNetworks([device("pdu", "PDU 10", "192.0.2.7"), device("kvm", "KVM", "192.0.2.200"), device("pdu", "PDU 2", "192.0.2.9"), device("pdu", "far", "10.4.1.1"), device("rack", "Rack", "203.0.113.1"),
    device("pdu", "by name", "pdu.lab"), device("pdu", "bad", "300.1.1.1"), device("kvm", "six", "fd00:1::5"), device("kvm", "mapped", "::ffff:10.4.1.9"), device("pdu", "none", null)]),
  [{ network: "10.4.1.0/24", names: ["far", "mapped"] }, { network: "192.0.2.0/24", names: ["KVM", "PDU 2", "PDU 10"] }, { network: "fd00:1::/64", names: ["six"] }]);
  assert.deepEqual(labNetworks(null), []);
});

test("one block per command: servers share it, a server whose address must be checked does not", () => {
  const install = (server, more = {}) => ({ server, key: server.toLowerCase(), command: "add key", manual: "add key", authorized_keys: "line", source_ip: "192.0.2.50", copy_command: `ssh ${server}`, ...more });
  const groups = installGroups([install("OPT10"), install("OPT2"), install("OPT3", { command: "add <VM IP>", manual: "other", source_ip: "<VM IP>", address_changed: true, reason: 'press "Check addresses again" in the SSH settings' }), { server: "bad" }]);
  assert.deepEqual(groups.map(g => [g.servers.map(s => s.name).join(" "), g.moved, g.noAddress, g.other]), [["OPT2 OPT10", false, false, ""], ["OPT3", true, true, "other"]]);
  assert.equal(groups[1].reason, 'press "Check addresses again" on this page.');
  assert.equal(groups[0].servers[1].fromVm, "ssh OPT10");
  const revoke = revokeGroups([{ server: "OPT1", fingerprint: "now", command: "a" }, { server: "OPT2", fingerprint: "now", command: "a" }, { server: "OPT1", fingerprint: "old", command: "b" }], "now");
  assert.deepEqual(revoke, [{ fingerprint: "old", current: false, commands: [{ command: "b", servers: ["OPT1"] }] }, { fingerprint: "now", current: true, commands: [{ command: "a", servers: ["OPT1", "OPT2"] }] }]);
});

test("host keys by what has to be done with them", () => {
  const key = (fingerprint, offered_fingerprint, confirmed) => ({ host_key: { fingerprint, offered_fingerprint, confirmed } });
  const found = hostKeyRows([row("opt4"), row("opt3", "auto", key("a", "", true)), row("opt2", "auto", key("a", "", false)), row("opt1", "auto", key("a", "b", true)), { key: "old", name: "old", host_key_known: true }]);
  assert.deepEqual(Object.fromEntries(Object.entries(found).map(([state, list]) => [state, list.map(r => r.key).join(" ")])), { changed: "opt1", unconfirmed: "old opt2", confirmed: "opt3", none: "opt4" });
  assert.deepEqual([found.changed[0].pinned, found.changed[0].offered, found.unconfirmed[0].pinned], ["a", "b", ""]);
  // ssh is started with the address of the server (backend system_argv), and that is what its key is kept under.
  assert.match(readFileSync(new URL("../../../backend/app/routers/ssh.py", import.meta.url), "utf8"), /pinned = \["-o", f"HostName=\{ipaddress/);
  assert.deepEqual(["10.0.0.5", "2001:db8::5", "opt12.lab.example"].map(forgetKeyCommand),
    ["ssh-keygen -R 10.0.0.5", "ssh-keygen -R 2001:db8::5", `ssh-keygen -R "$(getent ahosts opt12.lab.example | awk '{ print $1; exit }')"`]);
});

test("the log: every column, no invented zero, and a refused start is not a session that ran", () => {
  const rows = logRows([
    { id: 1, event: "terminal", user: "lab", user_name: "Lab Person", server_key: "opt1", host: "10.0.0.1", started_at: T(60), ended_at: T(28), end_reason: "remote_closed", bytes_in: 0, bytes_out: 2048, key_source: "vm", key_type: "ssh-ed25519", key_name: "id_ed25519" },
    { id: 2, event: "terminal", user: "lab", server_key: "opt1", started_at: T(5), ended_at: null, bytes_in: null, bytes_out: null, key_source: "system" },
    { id: 3, event: "key_rotated", user: "admin", started_at: T(3000), ended_at: T(3000), end_reason: "admin_action", bytes_in: 0, bytes_out: 0 },
    { id: 4, event: "connect_failed", user: "lab", server_key: "gone", started_at: T(9), ended_at: T(9), end_reason: "unreachable", bytes_in: 0, bytes_out: 0, key_source: "system" },
  ], { ...UTC, names: new Map([["opt1", "OPT1"]]) });
  assert.deepEqual([rows[0].started, rows[0].full, rows[0].event, rows[0].person, rows[0].server, rows[0].signedIn, rows[0].duration, rows[0].ended, rows[0].sent, rows[0].received],
    ["11:00", "28 Dec 2026, 11:00:00", "Terminal", "Lab Person", "OPT1", "id_ed25519, ssh-ed25519", "32 min", "Session ended", "0 B", "2.0 KB"]);
  assert.deepEqual([rows[1].running, rows[1].duration, rows[1].ended, rows[1].sent, rows[1].signedIn], [true, "", "", "", "VM ssh command"]);
  assert.deepEqual([rows[2].event, rows[2].started, rows[2].ended, rows[2].sent, rows[2].session], ["Key replaced", "26 Dec 10:00", "", "", false]);
  assert.deepEqual([rows[3].event, rows[3].server, rows[3].ended, rows[3].failed], ["Could not connect", "gone", "No answer", true]);
  assert.deepEqual(filterLog(rows, "opt1 lab").map(r => r.id), [1, 2]);
  assert.deepEqual(filterLog(rows, "open").map(r => r.id), [2]);
  assert.equal(openSessions([{ ended_at: null }, { event: "config_updated", ended_at: null }, { ended_at: T(1) }]), 1);
});

test("what a save could not do is said by name", () => {
  assert.equal(skippedText([]), "");
  assert.equal(skippedText([{}]), " 1 server has no usable address (listed under Allowed networks).");
  assert.equal(skippedText([{}, {}]), " 2 servers have no usable address (listed under Allowed networks).");
  assert.deepEqual(refusedLines([{ key: "opt1", name: "OPT1", reason: "no address" }]), ["OPT1: no address"]);
  assert.deepEqual(refusedLines(null), []);
});
