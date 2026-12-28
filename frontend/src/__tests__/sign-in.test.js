// node --test src/__tests__/sign-in.test.js
// The sign-in (accounts.jsx, read as text): what it promises, the sentences other suites look for (tests/browser,
// tests/upgrade), and that a page whose session ended keeps what was typed in it.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const accounts = read("../accounts.jsx");
const between = (text, start, end) => {
  const from = text.indexOf(start), to = text.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `accounts.jsx has ${start} … ${end}`);
  return text.slice(from, to);
};
const provider = between(accounts, "export function AccountsProvider(", "\n}\n");
const site = between(accounts, "function SiteForm(", "\n}\n"), tv = between(accounts, "function TvForm(", "\n}\n");

test("nothing under the sign-in of an ended session hears a key", () => {
  // Only while the sign-in lies over the page: anything looser would leave a visible page without its keyboard.
  assert.match(provider, /over\.current = !!ended && auth\?\.mode === "accounts" && !auth\.user;/);
  assert.match(provider, /const covered = accounts && !user;/);
  const effect = between(provider, "useEffect(() => {\n    refresh(\"load\");", "\n  }, []);");
  assert.match(effect, /const keys = event => \{ if \(over\.current\) event\.stopImmediatePropagation\(\); \};/);
  assert.match(effect, /window\.addEventListener\("keydown", keys, true\);/, "on the window, in the capture phase: before every dialog and window");
  assert.match(effect, /window\.removeEventListener\("keydown", keys, true\);/);
  assert.doesNotMatch(effect.slice(effect.indexOf("const keys"), effect.indexOf("window.addEventListener")), /preventDefault/, "typing, Tab and Enter work in the form");
  // The page is not drawn before the first answer about the session, so this listener is always the first one.
  assert.ok(provider.indexOf("if (!auth) return <BareScreen>") < provider.indexOf("{children}</div>"));
});

test("the help under Keep me signed in promises no more than the server keeps", () => {
  const help = text => { const found = /id="remember-help"[^>]*>\{form\.remember \? "([^"]+)"\s*: "([^"]+)"\}/.exec(text); assert.ok(found); return { ticked: found[1], plain: found[2] }; };
  for (const { ticked, plain } of [help(site), help(tv)]) {
    assert.match(ticked, /renews while .*in use.*administrator can end it/i);
    for (const text of [ticked, plain]) assert.doesNotMatch(text, /until you sign out|a year/i);
  }
  assert.match(help(site).plain, /unticked on a shared computer/i);
  assert.match(help(tv).plain, /tick this box to keep the wall display signed in/i);
  assert.match(accounts, /remember:false\}\)\);\n/, "every sign-in starts unticked");
});

test("the sentences the other suites look for", () => {
  assert.ok(tv.includes("Lab display signed out — sign in with the lab's Viewer account"));
  assert.ok(site.includes('"Sign in to Lab Manager again"') && site.includes('"Sign in to Lab Manager"'), "the dialog's name has Lab Manager in it");
  assert.ok(accounts.includes("Your session ended: it expired or an administrator changed your account. Sign in again to continue."));
  assert.ok(accounts.includes("You signed out in another tab. Sign in again to continue."));
  assert.ok(site.includes("Unsaved input on this page is kept if you sign in as the same user."));
});

test("a renamed engineer changes in the table once, together with what they own", () => {
  const view = read("../pages/EngineersView.jsx");
  assert.match(view, /const rename = \(p, to\) => save\(async \(\) => \{[^\n]*await act\.reload\(\["owners"\]\);/);
  assert.match(view, /if \(!busy\) rowsRef\.current = fresh;/);
});
