// node --test src/__tests__/account-model.test.js
// Users, roles, engineers and the settings a person makes (pages/accountModel.js), checked against the backend's rules.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  dayText, engineerRows, engineersNote, engineerStatus, filterEngineers, filterUsers, makePassword, NOT_YET, ownUnits, preferencesBody, REFRESH_SECONDS, ROLES, roleYou,
  sameName, signInText, START_PAGES, startPageOf, suggestUsername, userChanged, usernameError, userQuestion, usersNote, userTarget, whenText,
} from "../pages/accountModel.js";

const backend = readFileSync(new URL("../../../backend/app/accounts.py", import.meta.url), "utf8");
const literal = name => {
  const found = new RegExp(`${name}: Literal\\[([^\\]]+)\\]`).exec(backend);
  assert.ok(found, `accounts.py lists ${name}`);
  return found[1].split(",").map(part => part.trim().replace(/^"|"$/g, ""));
};
const users = [
  { id: "1", name: "Lab Admin", username: "admin", email: "", role: "Admin", enabled: true },
  { id: "2", name: "Dana Levi", username: "dlevi", email: "dana@example.com", role: "Operator", enabled: true },
  { id: "3", name: "Old TV", username: "tv", email: "", role: "Viewer", enabled: false },
];

test("the roles are the backend's, in its order, and each says what it may do", () => {
  const order = /ROLES = \{([^}]+)\}/.exec(backend)[1].split(",").map(part => part.split(":")[0].trim().replace(/"/g, ""));
  assert.deepEqual(ROLES.map(r => r.id), order);
  for (const role of ROLES) assert.ok(role.may.length > 20 && roleYou(role.id).length > 20, role.id);
  assert.equal(roleYou("Somebody"), "");
});

test("every start page offered is one the server takes, and a page it does not take yet is held back", () => {
  const taken = literal("start_page");
  for (const [id] of START_PAGES) assert.ok(taken.includes(id), `the server takes ${id}`);
  for (const id of NOT_YET) assert.ok(!taken.includes(id), `the server takes ${id} now: take it out of NOT_YET in accountModel.js`);
  assert.deepEqual(START_PAGES.map(([, label]) => label).filter(label => label !== "Scan & Track"), ["Lab", "Equipment", "Power", "Consoles", "Ping monitor"]);
  assert.deepEqual(REFRESH_SECONDS.map(String), literal("refresh_seconds"));
});

test("an old start page shows as what it opens today and stays stored until another one is chosen", () => {
  assert.equal(startPageOf("racks"), "dashboard");
  assert.equal(startPageOf("dashboard"), "dashboard");
  assert.equal(startPageOf("power"), "power");
  assert.equal(startPageOf(undefined), "dashboard");
  const stored = { start_page: "racks", refresh_seconds: 15, confirm_power: false, compact_racks: true };
  assert.deepEqual(preferencesBody(stored, { startPage: "dashboard", refresh: "30" }), { start_page: "racks", refresh_seconds: 30, confirm_power: false, compact_racks: true });
  assert.deepEqual(preferencesBody(stored, { startPage: "consoles", refresh: 15 }), { start_page: "consoles", refresh_seconds: 15, confirm_power: false, compact_racks: true });
  assert.deepEqual(preferencesBody({}, { startPage: "dashboard", refresh: 15 }), { start_page: "dashboard", refresh_seconds: 15, confirm_power: true, compact_racks: false });
});

test("a username is suggested from the name, is free, and is one the server takes", () => {
  assert.equal(suggestUsername("Limor Romano"), "lromano");
  assert.equal(suggestUsername("  Dana  Bar Levi "), "dlevi");
  assert.equal(suggestUsername("Zoé Ben-Ami"), "zbenami");
  assert.equal(suggestUsername("Limor Romano", ["LRomano", "lromano2"]), "lromano3");
  assert.equal(suggestUsername("Operator"), "operator");
  assert.equal(suggestUsername("לימור רומנו"), "");
  assert.equal(suggestUsername("Li"), "");
  assert.equal(suggestUsername(""), "");
  const long = suggestUsername(`Dana ${"x".repeat(80)}`, [`d${"x".repeat(27)}`]);
  for (const name of ["lromano", "a.b", "a-b_c", "0ab", long, "x".repeat(32)]) assert.equal(usernameError(name), "", name);
  for (const name of ["", "ab", ".abc", "-abc", "a b c", "דנה", "x".repeat(33)]) assert.match(usernameError(name), /^Use 3 to 32 letters/, name);
  assert.match(backend, /re\.fullmatch\(r"\[a-z0-9\]\[a-z0-9\._-\]\{2,31\}", value\)/, "the backend's own rule is the same");
});

test("a temporary password is long enough, easy to read out, and never repeats", () => {
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const password = makePassword();
    assert.match(password, /^[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}$/);
    seen.add(password);
  }
  assert.equal(seen.size, 200);
  // Bytes over the last whole turn are skipped, so no character is more likely than another.
  assert.equal(makePassword(size => new Uint8Array(size).map((_, i) => (i % 2 ? 0 : 255))), "aaaa-aaaa-aaaa");
});

test("the sign-in details are complete and private", () => {
  assert.equal(signInText({ address: "http://lab/", username: "dlevi", password: "abcd-efgh-jkmn" }),
    "Lab Manager, Lab 204\nAddress: http://lab/\nUsername: dlevi\nTemporary password: abcd-efgh-jkmn\nYou choose your own password when you first sign in.");
});

test("the note counts the roles and the disabled accounts", () => {
  assert.equal(usersNote(users), "3 users: 1 Admin, 1 Operator and 1 Viewer. 1 is disabled.");
  assert.equal(usersNote([users[0]]), "1 user: 1 Admin.");
  assert.equal(usersNote([users[0], users[1], { ...users[1], id: "4" }]), "3 users: 1 Admin and 2 Operators.");
  assert.equal(usersNote([users[2], { ...users[2], id: "5" }]), "2 users: 2 Viewers. 2 are disabled.");
});

test("the search finds a user by any of its words", () => {
  const found = q => filterUsers(users, q).map(u => u.id).join("");
  assert.equal(found(""), "123");
  assert.equal(found("dana"), "2");
  assert.equal(found("viewer disabled"), "3");
  assert.equal(found("example.com levi"), "2");
  assert.equal(found("nobody"), "");
});

test("a user changed or removed by someone else meanwhile is refused; the same user passes", () => {
  const shown = { id: "viewer", username: "viewer", role: "Viewer", enabled: true };
  assert.equal(userChanged(shown, [{ ...shown }, { id: "admin", username: "admin", role: "Admin", enabled: true }]), null);
  assert.equal(userChanged(shown, []), "viewer is no longer a user. Nothing was changed.");
  assert.equal(userChanged(shown, null), "viewer is no longer a user. Nothing was changed.");
  assert.match(userChanged(shown, [{ ...shown, role: "Operator" }]), /^viewer was changed by someone else meanwhile \(now Operator, active\)\. Nothing was changed/);
  assert.match(userChanged(shown, [{ ...shown, enabled: false }]), /\(now Viewer, disabled\)/);
});

test("each change of an account has its own question; what takes something away is a danger", () => {
  const u = users[1];
  assert.deepEqual(userQuestion("sessions", u), { title: "End every session of dlevi?", action: "End sessions", impact: "They are signed out on every browser and device and can sign in again with their password." });
  assert.deepEqual(userQuestion("role", u, "Admin"), { title: "Change dlevi from Operator to Admin?", action: "Change role", tone: "primary", impact: "Their sessions will end." });
  assert.deepEqual(userQuestion("disable", u), { title: "Disable dlevi?", action: "Disable", impact: "Their sessions will end and they cannot sign in until an administrator enables the account again." });
  assert.deepEqual(userQuestion("enable", u), { title: "Enable dlevi?", action: "Enable", tone: "primary", impact: "They can sign in again with their current password." });
  assert.deepEqual(userQuestion("password", u), { title: "Reset the password for dlevi?", action: "Reset password", impact: "Their sessions will end." });
  assert.deepEqual(userQuestion("remove", u), { title: "Remove dlevi?", action: "Remove", impact: "The account is deleted and its sessions end; they can no longer sign in." });
  assert.throws(() => userQuestion("something", u));
  assert.equal(userTarget(u), "Dana Levi (dlevi), Operator, Active");
  assert.equal(userTarget(users[2]), "Old TV (tv), Viewer, Disabled");
});

test("dates are short, English and in 24 hours", () => {
  const now = new Date(2026, 11, 28, 9, 30).getTime(), at = (...parts) => new Date(...parts).getTime() / 1000;
  assert.equal(whenText(null, now), "Never");
  assert.equal(whenText(at(2026, 11, 28, 0, 5), now), "Today 00:05");
  assert.equal(whenText(at(2026, 11, 27, 23, 59), now), "Yesterday 23:59");
  assert.equal(whenText(at(2026, 11, 3, 14, 10), now), "3 Dec 14:10");
  assert.equal(whenText(at(2025, 8, 30, 7, 0), now), "30 Sep 2025 07:00");
  assert.equal(dayText(at(2026, 8, 3, 14, 10)), "3 Sep 2026");
  assert.equal(dayText(null), "");
});

test("engineers come with what they own, then the owners that are not in the list", () => {
  const engineers = [{ id: "a", name: "Adam Cohen", active: true }, { id: "b", name: "Eden Levi", active: false }];
  const servers = [{ key: "opt1", name: "OPT1", owner: "Adam Cohen" }, { key: "opt168", name: "OPT168", owner: "DIEN NA" }, { key: "opt2", name: "OPT2", owner: "" }];
  const units = [{ id: "u1", name: "ConnectX", owner: "Eden Levi" }];
  const owners = { opt1: "Adam Cohen", opt168: "DIEN NA", "item:u1": "Eden Levi", "item:gone": "Somebody Gone" };
  const rows = engineerRows({ engineers, servers, units, owners });
  assert.deepEqual(rows.map(r => [r.name, engineerStatus(r), r.servers.map(s => s.key).join(), r.units.length]),
    [["Adam Cohen", "Active", "opt1", 0], ["Eden Levi", "Inactive", "", 1], ["DIEN NA", "Not in the list", "opt168", 0]], "an owner of nothing that is shown is no row");
  assert.deepEqual(rows[2].assets, ["opt168"], "the keys to give to the new engineer");
  assert.deepEqual(filterEngineers(rows, "opt168").map(r => r.name), ["DIEN NA"]);
  assert.deepEqual(filterEngineers(rows, "eden inactive").map(r => r.name), ["Eden Levi"]);
  assert.deepEqual(filterEngineers(rows, "connectx").map(r => r.name), ["Eden Levi"]);
  assert.equal(engineerRows({ engineers }).length, 2, "without the lab's data the list still shows");
  assert.equal(engineersNote(engineers), "1 engineer can be chosen as an owner, 1 is inactive. An engineer does not need an account on this site.");
  assert.ok(sameName("Adam  Cohen", "adam cohen") && !sameName("Adam Cohen", "Adam Kohen"));
});

test("a unit has an owner of its own only where no server stands", () => {
  const unit = (id, name) => ({ kind: "unit", id, name });
  const map = { racks: [{ floors: [{ server: { key: "opt1" }, slot: [unit("u1", "Beside a server")] }, { server: null, slot: [unit("u2", "Alone on a floor"), { kind: "cooling", id: "c1", name: "Chiller-1" }] }], other: [unit("u3", "On the rack")] }],
    storages: [{ floors: [{ server: null, slot: [unit("u4", "Nobody's")] }], other: [] }] };
  const owners = { opt1: "Adam Cohen", "item:u1": "Eden Levi", "item:u2": "Eden Levi", "item:u3": " Adam Cohen ", "item:c1": "Eden Levi" };
  assert.deepEqual(ownUnits(map, owners), [{ id: "u2", name: "Alone on a floor", owner: "Eden Levi" }, { id: "u3", name: "On the rack", owner: "Adam Cohen" }]);
  assert.deepEqual(ownUnits(map, null), []);
});
