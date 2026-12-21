// node --test src/__tests__/lazy-part.test.js
// Parts of Lab Manager whose code loads when first shown (components/LazyPart.jsx): the loader model runs here; the JSX
// is checked as source (no JSX loader in the node tests).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PartLoadError, partLoader, sentence } from "../components/lazyPartModel.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const code = source => source.replace(/^\s*\/\/.*$/gm, "");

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
  assert.doesNotMatch(body, /setTimeout|setInterval|vite:preloadError|addEventListener/);
});

test("App: the terminal page is a lazy part with its own boundary; no bare lazy import is left", () => {
  const app = read("../App.jsx");
  assert.match(app, /const SshTerminal = lazyPart\(\(\) => import\("\.\/pages\/SshTerminal"\), \{ label: "the terminal" \}\);/);
  assert.match(app, /\{sshPage && <SshTerminal serverKey=\{new URLSearchParams\(location\.search\)\.get\("server"\) \|\| ""\} onExit=\{\(\) => goTo\("inventory"\)\} \/>\}/);
  assert.doesNotMatch(app, /\blazy\(|<Suspense/);
});
