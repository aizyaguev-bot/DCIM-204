// node --test src/__tests__/users-confirm.test.js
// Admin → Users: ending sessions, a role change, Disable / Enable, Reset password and Remove ask in the app
// (ConfirmDialog), name the user, and re-read the user list before the answer counts.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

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

test("a user changed or removed by someone else meanwhile is refused; the same user passes", () => {
  const userChanged = new Function(`${slice("function userChanged(", "export function UsersView")}\nreturn userChanged;`)();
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
  assert.match(usersView, /revalidate: async\(\)=>\{const list=await accountRequest\("\/users"\);setUsers\(list\);return userChanged\(u,list\);\}/);
  assert.match(usersView, /targets:\[`\$\{u\.name\} \(\$\{u\.username\}\) · \$\{u\.role\} · \$\{u\.enabled\?"Active":"Disabled"\}`\]/);
  const questions = [
    ["endSessions", "End every session of ${u.username}?", "They are signed out on every browser and device and can sign in again with their password.", "/end-sessions`,\"POST\""],
    ["changeRole", "Change ${u.username} from ${u.role} to ${role}?", "Their sessions will end.", "\"PATCH\",{role}"],
    ["toggleEnabled", "Disable ${u.username}?", "Their sessions will end and they cannot sign in until an administrator enables the account again.", "\"PATCH\",{enabled:!u.enabled}"],
    ["toggleEnabled", "Enable ${u.username}?", "They can sign in again with their current password.", "\"PATCH\",{enabled:!u.enabled}"],
    ["resetPassword", "Reset the password for ${u.username}?", "Their sessions will end.", "/reset-password`,\"POST\""],
    ["removeUser", "Remove ${u.username}?", "The account is deleted and its sessions end; they can no longer sign in.", "\"DELETE\""],
  ];
  for (const [name, title, impact, request] of questions) {
    const body = usersView.slice(usersView.indexOf(`async function ${name}(`), usersView.indexOf("\n  }", usersView.indexOf(`async function ${name}(`)));
    assert.ok(body.includes(`title:\`${title}\``), `${name}: ${title}`);
    assert.ok(body.includes(`impact:"${impact}"`), `${name}: ${impact}`);
    assert.ok(body.includes(request), `${name} sends ${request} only after the answer`);
    assert.ok(body.indexOf("await ask(u,") < body.indexOf("action("), `${name} asks before it acts`);
  }
  assert.match(usersView, /if\(role===u\.role \|\| !\(await ask\(u,/, "the same role asks nothing; the controlled select keeps the saved role");
  assert.match(usersView, /onClick=\{\(\)=>resetPassword\(u\)\}>Reset password<\/button>/);
  assert.match(usersView, /onClick=\{\(\)=>removeUser\(u\)\}>Remove<\/button>/);
  assert.match(usersView, /disabled=\{busy\|\|u\.id===user\.id\}/, "the own account and a running change stay disabled");
  assert.doesNotMatch(code(usersView), /window\.confirm|\bconfirm\(`|\balert\(/);
});
