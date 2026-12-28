// node --test src/__tests__/users-confirm.test.js
// Admin, Users: ending sessions, a role change, Disable / Enable, Reset password and Remove ask in the app
// (ConfirmDialog), name the user, and re-read the user list before the answer counts. The words of the questions are
// pages/accountModel.js; the page (pages/AccountPages.jsx) is read as text.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { userChanged, userQuestion, userTarget } from "../pages/accountModel.js";

const source = readFileSync(new URL("../pages/AccountPages.jsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const code = text => text.replace(/^\s*\/\/.*$/gm, "");
function slice(start, end) {
  const from = source.indexOf(start);
  assert.ok(from >= 0, `AccountPages.jsx contains ${start}`);
  const to = source.indexOf(end, from + start.length);
  assert.ok(to > from, `AccountPages.jsx contains ${end} after ${start}`);
  return source.slice(from, to);
}
const usersView = slice("export function UsersView() {", "\n}\n");
const body = name => usersView.slice(usersView.indexOf(`async function ${name}(`), usersView.indexOf("\n  }", usersView.indexOf(`async function ${name}(`)));

test("a user changed or removed by someone else meanwhile is refused; the same user passes", () => {
  const shown = { id: "viewer", username: "viewer", role: "Viewer", enabled: true };
  assert.equal(userChanged(shown, [{ ...shown }, { id: "admin", username: "admin", role: "Admin", enabled: true }]), null);
  assert.equal(userChanged(shown, []), "viewer is no longer a user. Nothing was changed.");
  assert.equal(userChanged(shown, null), "viewer is no longer a user. Nothing was changed.");
  assert.match(userChanged(shown, [{ ...shown, role: "Operator" }]), /^viewer was changed by someone else meanwhile \(now Operator, active\)\. Nothing was changed/);
  assert.match(userChanged(shown, [{ ...shown, enabled: false }]), /\(now Viewer, disabled\)/);
});

test("all five account changes ask in the app with the old question and impact, and re-read the list", () => {
  assert.match(source, /import \{ useConfirm \} from "\.\.\/components\/ConfirmDialog\.jsx";/);
  assert.match(usersView, /const confirm = useConfirm\(\);\n  async function refresh\(\)/, "the hook runs before the Admin-only early return");
  assert.ok(usersView.indexOf("useConfirm()") < usersView.indexOf("if (!canAdmin) return"), "the hook runs before the Admin-only early return");
  assert.match(usersView, /const ask = \(u, change, role\) => confirm\(\{ \.\.\.userQuestion\(change, u, role\), targets: \[userTarget\(u\)\],/, "the question names the user as the page shows it");
  assert.match(usersView, /revalidate: async \(\) => \{ const list = await accountRequest\("\/users"\); setUsers\(list\); return userChanged\(u, list\); \}/);
  const dana = { name: "Dana Levi", username: "dlevi", role: "Viewer", enabled: true };
  assert.equal(userTarget(dana), "Dana Levi (dlevi), Viewer, Active");
  assert.equal(userTarget({ ...dana, enabled: false }), "Dana Levi (dlevi), Viewer, Disabled");
  const questions = [
    ["endSessions", "sessions", 'ask(u, "sessions")', "End every session of dlevi?", "They are signed out on every browser and device and can sign in again with their password.", '/end-sessions`, "POST"'],
    ["changeRole", "role", 'ask(u, "role", role)', "Change dlevi from Viewer to Operator?", "Their sessions will end.", '"PATCH", { role }'],
    ["toggleEnabled", "disable", 'ask(u, u.enabled ? "disable" : "enable")', "Disable dlevi?", "Their sessions will end and they cannot sign in until an administrator enables the account again.", '"PATCH", { enabled: !u.enabled }'],
    ["toggleEnabled", "enable", 'ask(u, u.enabled ? "disable" : "enable")', "Enable dlevi?", "They can sign in again with their current password.", '"PATCH", { enabled: !u.enabled }'],
    ["resetPassword", "password", 'ask(u, "password")', "Reset the password for dlevi?", "Their sessions will end.", '/reset-password`, "POST"'],
    ["removeUser", "remove", 'ask(u, "remove")', "Remove dlevi?", "The account is deleted and its sessions end; they can no longer sign in.", '"DELETE"'],
  ];
  for (const [name, change, asks, title, impact, request] of questions) {
    const question = userQuestion(change, dana, "Operator");
    assert.equal(question.title, title);
    assert.equal(question.impact, impact);
    const text = body(name);
    assert.ok(text.includes(`!(await ${asks})`), `${name} asks: ${asks}`);
    assert.ok(text.includes(request), `${name} sends ${request} only after the answer`);
    assert.ok(text.indexOf("await ask(u,") < text.indexOf("action("), `${name} asks before it acts`);
    assert.ok(text.indexOf("return;") < text.indexOf("action("), `${name} stops when the answer is no`);
  }
  assert.match(body("changeRole"), /if \(role === u\.role \|\| !\(await ask\(u,/, "the same role asks nothing");
  // Every request that changes an account stands in one of these functions, and each has its place in a menu.
  assert.equal((usersView.match(/accountRequest\(`\/users\/\$\{u\.id\}/g) || []).length, 5);
  for (const call of ["resetPassword(u)", "endSessions(u)", "toggleEnabled(u)", "removeUser(u)", "changeRole(u, role.id)"]) assert.ok(usersView.includes(`onSelect: () => ${call}`), call);
  for (const label of ["Reset password", "End sessions", "Remove"]) assert.ok(usersView.includes(`label: "${label}"`), label);
  assert.match(usersView, /label: u\.enabled \? "Disable" : "Enable"/);
  assert.doesNotMatch(code(usersView), /window\.confirm|\bconfirm\(`|\balert\(/);
});

test("the own account and a running change stay out of reach, and the menu says why", () => {
  assert.match(usersView, /const why = \(u, change\) => \{ const note = u\.id === user\.id \? OWN\[change\] : busy \? WAIT : undefined; return \{ disabled: !!note, note \}; \};/);
  for (const change of ["password", "sessions", "enabled", "remove"]) assert.match(usersView, new RegExp(`\\.\\.\\.why\\(u, "${change}"\\)`), change);
  assert.match(usersView, /const \{ disabled, note \} = why\(u, "role"\);\n    return \[note, \.\.\.ROLES\.map\(role => \(\{ id: role\.id, label: role\.id, checked: role\.id === u\.role, disabled,/);
  assert.match(usersView, /async function action\(change\) \{\n    if \(busy\) return;/, "one change at a time");
  assert.match(usersView, /\{u\.id !== user\.id && <Btn [^\n]*onClick=\{\(\) => \{ if \(!busy\) resetPassword\(u\); \}\}>Reset password<\/Btn>\}/, "the quick button asks too, and never for the own account");
  const own = slice("const OWN = {", "};");
  for (const change of ["password", "sessions", "role", "enabled", "remove"]) assert.match(own, new RegExp(`\\b${change}: "[^"]{20,}"`), change);
});
