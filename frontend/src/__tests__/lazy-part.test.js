// node --test src/__tests__/lazy-part.test.js
// Parts of Lab Manager whose code loads when first shown (components/LazyPart.jsx): the loader model runs here; the JSX
// is checked as source (no JSX loader in the node tests).
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { PartLoadError, partLoader, sentence } from "../components/lazyPartModel.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const code = source => source.replace(/^\s*\/\/.*$/gm, "");

// The source files a module pulls in through import declarations (import() calls are not followed), relative to src/.
function staticClosure(entry) {
  const seen = new Set();
  const visit = file => {
    if (seen.has(file)) return;
    seen.add(file);
    if (!/\.jsx?$/.test(file)) return;
    for (const [, spec] of read(`../${file}`).matchAll(/^\s*import\s+(?:[^'";]*?\s+from\s+)?"([^"]+)"/gm)) {
      if (!spec.startsWith(".")) continue;
      const base = new URL(spec, new URL(`../${file}`, import.meta.url));
      const found = [base, new URL(`${base.href}.js`), new URL(`${base.href}.jsx`)].find(url => existsSync(url) && /\.\w+$/.test(url.pathname));
      assert.ok(found, `${file} imports ${spec}`);
      visit(decodeURIComponent(found.pathname).split("/src/").pop());
    }
  };
  visit(entry);
  return [...seen].sort();
}

test("a loaded part resolves to its export for React.lazy and is never loaded again by Try again", async () => {
  let calls = 0;
  const Page = () => null;
  const loader = partLoader(async () => { calls += 1; return { default: Page, Other: () => null }; });
  assert.deepEqual(await loader.attempt(), { default: Page });
  assert.equal(loader.retry(), false, "nothing failed: the same lazy stays, so a mounted part keeps its state");
  assert.equal(calls, 1);
  const Named = () => null;
  assert.deepEqual(await partLoader(async () => ({ default: Page, UsersView: Named }), { name: "UsersView" }).attempt(), { default: Named });
});

test("a failed load becomes a PartLoadError with its cause; Try again fetches the code once more", async () => {
  const missing = new TypeError("Failed to fetch dynamically imported module: /assets/DcimView-x.js");
  let calls = 0;
  const loader = partLoader(async () => { calls += 1; if (calls === 1) throw missing; return { default: "Page" }; });
  const error = await loader.attempt().catch(e => e);
  assert.ok(error instanceof PartLoadError);
  assert.equal(error.cause, missing);
  assert.match(error.message, /could not load part of the page: Failed to fetch dynamically imported module/);
  assert.equal(loader.retry(), true, "the last attempt failed: a new lazy is made");
  assert.equal(loader.retry(), false, "only once");
  assert.deepEqual(await loader.attempt(), { default: "Page" });
  assert.equal(calls, 2);
  for (const load of [() => { throw new Error("sync"); }, async () => ({}), async () => null]) {
    assert.ok((await partLoader(load).attempt().catch(e => e)) instanceof PartLoadError);
  }
  assert.equal(sentence("the lab display"), "The lab display");
  assert.equal(sentence(""), "");
});

test("LazyPart: a labelled status while loading, a recoverable error in the part's place, other errors to the parent", () => {
  const source = read("../components/LazyPart.jsx");
  assert.match(source, /<Suspense fallback=\{<PartLoading what=\{what\} look=\{look\} onClose=\{props\.onClose\}\/>\}><Loaded \{\.\.\.props\}\/><\/Suspense>/);
  assert.match(source, /<p role="status" className=\{[^}]+\}>Loading \{what\}…<\/p>/);
  assert.match(source, /<PartBoundary key=\{attempt\}/, "Try again starts the part afresh");
  assert.match(source, /if \(loader\.retry\(\)\) Loaded = lazy\(loader\.attempt\);/);
  assert.match(source, /if \(!\(error instanceof PartLoadError\)\) throw error;/, "only a failed load is shown here");
  assert.match(source, /const title = `\$\{sentence\(what\)\} could not load\.`;/);
  assert.match(source, /Nothing was sent\./);
  for (const look of ["screen", "dialog", "quiet"]) assert.ok(source.includes(`look === "${look}"`), look);
  assert.equal(source.match(/onClick=\{onRetry\}>Try again</g).length, 3, "Try again on the screen, dialog and page / quiet looks");
  assert.equal(source.match(/onClick=\{reload\}>Reload page</g).length, 3);
  assert.match(source, /\{onClose && <button type="button" className="racks-btn" onClick=\{onClose\}>Close<\/button>\}/);
  assert.match(source, /<section role="alertdialog" aria-modal="true" aria-label=\{title\}/);
  // Nothing happens by itself: no automatic reload or retry, and Vite's preload error is not turned into a reload.
  const body = code(source);
  assert.equal(body.match(/location\.reload\(\)/g).length, 1);
  assert.match(body, /const reload = \(\) => window\.location\.reload\(\);/);
  assert.doesNotMatch(body, /setTimeout|setInterval|vite:preloadError/);
  // It listens to one thing only: Escape, which closes the dialog that is not there yet.
  assert.deepEqual(body.match(/addEventListener\("[^"]+"/g), ['addEventListener("keydown"']);
  assert.equal(body.match(/useEscape\(look === "dialog" \? onClose : null\);/g).length, 2, "while it loads and when it could not load");
});

test("before sign-in only the session machinery, the sign-in form and the confirmation load", () => {
  assert.deepEqual(staticClosure("main.jsx"), [
    "accounts.jsx", "assets/nvidia-logo.svg", "components/ConfirmDialog.jsx", "components/LazyPart.jsx", "components/confirmModel.js",
    "components/lazyPartModel.js", "components/racks/useDialogFocus.js", "index.css", "lab/deleteDialog.css",
    "main.jsx", "pages/account.css", "server/place.css", "server/server-ops.css", "shell/shell.css", "ui/kit.css", "units/units.css", "window/window.css",
  ]);
  const main = read("../main.jsx");
  assert.match(main, /const AuthenticatedApp = lazyPart\(\(\) => import\("\.\/AuthenticatedApp\.jsx"\), \{ label: "Lab Manager", look: "screen" \}\);/);
  // One stylesheet: the kit's and the shared windows' styles first, index.css (Tailwind) last, so its utilities win.
  assert.deepEqual([...main.matchAll(/^import "\.\/([^"]+\.css)";/gm)].map(m => m[1]),
    ["ui/kit.css", "shell/shell.css", "pages/account.css", "units/units.css", "server/server-ops.css", "server/place.css", "lab/deleteDialog.css", "window/window.css", "index.css"]);
  const accounts = read("../accounts.jsx");
  assert.match(accounts, /export const AccountSettings = lazyPart\(\(\) => import\("\.\/pages\/AccountPages\.jsx"\),/);
  assert.match(accounts, /export const UsersView = lazyPart\(\(\) => import\("\.\/pages\/AccountPages\.jsx"\), \{ label: "Users", name: "UsersView" \}\);/);
  assert.match(accounts, /if \(user\?\.must_change_password\) return <AccountContext\.Provider value=\{value\}><AccountSettings forcePassword \/><\/AccountContext\.Provider>;/);
  // The session machinery stays in the entry: the fetch wrapper (CSRF, 401 / 403), the session channel and SignIn.
  assert.match(accounts, /^window\.fetch = async function\(input, init\) \{/m);
  assert.match(accounts, /new BroadcastChannel\("dcim-session"\)/);
  assert.match(accounts, /^function SignIn\(\{ ended = null \}\) \{/m);
  assert.doesNotMatch(accounts, /^export function (AccountSettings|UsersView)\b/m);
});

// Every page and pane of the signed-in app (App.jsx): its component, the module it loads from and what the loading status calls it.
const LAZY_PAGES = [
  ["LabPage", "./map/LabPage", "the lab"], ["EquipmentPage", "./equipment/EquipmentPage", "Equipment"], ["PowerPage", "./pages/PowerPage", "Power"],
  ["ConsolesPage", "./pages/ConsolesPage", "Consoles"], ["ImagesPage", "./pages/ImagesPage", "the PXE images"], ["ScanView", "./pages/ScanView", "Scan & Track"], ["MonitoringView", "./pages/MonitoringView", "Ping monitor"],
  ["RemoteInstallView", "./pages/RemoteInstallView", "Remote install"], ["AssistantKeyView", "./pages/AssistantKeyView", "the AI assistant settings"],
  ["SshAdmin", "./pages/SshAdmin", "the SSH settings"], ["HelpPage", "./pages/HelpPage", "Help & About"], ["ChangelogPage", "./pages/ChangelogPage", "What’s new"],
  ["ConsolePane", "./console/ConsolePane", "the console"], ["AssistantPanel", "./components/assistant/AssistantPanel", "the lab assistant"],
  ["SshTerminal", "./pages/SshTerminal", "the terminal"], ["LabDisplay", "./pages/LabDisplay", "the lab display"],
];

test("the signed-in app keeps the bar and the windows; each page loads when first shown", () => {
  const app = read("../App.jsx");
  const shell = staticClosure("AuthenticatedApp.jsx");
  for (const [name, path, label] of LAZY_PAGES) {
    assert.ok(app.includes(`const ${name} = lazyPart(() => import("${path}"), { label: "${label}"`), `${name} is a lazy part`);
    assert.ok(!app.includes(`import ${name} from`), `${name} is not imported statically`);
    const file = `${path.slice(2)}.jsx`;
    assert.ok(existsSync(new URL(`../${file}`, import.meta.url)), file);
    assert.ok(!shell.includes(file), `${file} is not imported by the signed-in app's import declarations`);
  }
  assert.equal(app.match(/= lazyPart\(/g).length, LAZY_PAGES.length, "no lazy part is missing from the list above");
  assert.deepEqual(["labDisplay.js", "pages/AccountPages.jsx", "pages/EngineersView.jsx"].filter(file => shell.includes(file)), []);
  for (const kept of ["App.jsx", "shell/TopBar.jsx", "shell/SearchResults.jsx", "window/LabWindowProvider.jsx", "server/ServerWindow.jsx",
    "devices/PduWindow.jsx", "devices/KvmWindow.jsx", "units/UnitWindow.jsx", "components/MaintenanceDialog.jsx", "components/WhatsNew.jsx"]) {
    assert.ok(shell.includes(kept), `${kept} stays with the signed-in app`);
  }
  assert.match(app, /const LabDisplay = lazyPart\(\(\) => import\("\.\/pages\/LabDisplay"\), \{ label: "the lab display", look: "screen" \}\);/);
  assert.match(app, /return display \? <LabDisplay \/> : <LabManagerApp \/>;/, "the display alone for ?tab=display, as before");
  assert.match(app, /const AssistantPanel = [^\n]+look: "quiet" \}\);/, "the floating assistant shows no loading text");
  assert.match(app, /const ConsolePane = [^\n]+look: "dialog" \}\);/, "the console opens over the page: so does its loading status");
  assert.match(app, /import \{ useAccounts, AccountSettings, beforeSignOut, UsersView \} from "\.\/accounts";/);
  assert.match(read("../engineers.jsx"), /export const EngineersView = lazyPart\(\(\) => import\("\.\/pages\/EngineersView\.jsx"\), \{\s*label: "Engineers", name: "EngineersView"\s*\}\);/);
  assert.match(app, /import \{ EngineersView \} from "\.\/engineers";/);
});

test("Add server: one lazy part for the whole site; opening the Lab page does not fetch the dialog", () => {
  assert.match(read("../server/lazyAddServerDialog.js"),
    /export default lazyPart\(\(\) => import\("\.\/AddServerDialog\.jsx"\), \{ label: "Add server", look: "dialog" \}\);/);
  const provider = read("../window/LabWindowProvider.jsx");
  assert.match(provider, /^import AddServerDialog from "\.\.\/server\/lazyAddServerDialog\.js";$/m);
  assert.doesNotMatch(provider, /import\.meta\.glob|\blazy\(|<Suspense/);
  for (const from of ["map/LabPage.jsx", "equipment/EquipmentPage.jsx", "AuthenticatedApp.jsx"]) {
    assert.ok(!staticClosure(from).includes("server/AddServerDialog.jsx"), `${from} does not import the dialog itself`);
  }
});

test("App: the terminal page is a lazy part with its own boundary; no bare lazy import is left", () => {
  const app = read("../App.jsx");
  assert.match(app, /const SshTerminal = lazyPart\(\(\) => import\("\.\/pages\/SshTerminal"\), \{ label: "the terminal" \}\);/);
  assert.match(app, /\{page\("ssh"\) && <SshTerminal serverKey=\{new URLSearchParams\(location\.search\)\.get\("server"\) \|\| ""\} onExit=\{\(\) => goTo\("lab"\)\} \/>\}/);
  assert.doesNotMatch(app, /\blazy\(|<Suspense/);
});
