// node --test src/__tests__/confirm-dialog.test.js
// The in-app confirmation (components/ConfirmDialog.jsx) and the inline notice (components/Notice.jsx): the decision
// model runs here; the JSX is checked as source (no JSX loader in the node tests).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ARM_MS, CHANGED, CHECK_FAILED, countText, createDecisions, phraseMatches, recheck, refusalText } from "../components/confirmModel.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const code = source => source.replace(/^\s*\/\/.*$/gm, "");

test("a typed phrase matches only the identifier shown: NFC, surrounding spaces ignored, case-sensitive", () => {
  assert.equal(phraseMatches("PDU 01", "PDU 01"), true);
  assert.equal(phraseMatches("  PDU 01 ", "PDU 01"), true);
  assert.equal(phraseMatches("pdu 01", "PDU 01"), false);
  assert.equal(phraseMatches("PDU 1", "PDU 01"), false);
  assert.equal(phraseMatches("", "PDU 01"), false);
  assert.equal(phraseMatches(undefined, "PDU 01"), false);
  assert.equal(phraseMatches("Cafe\u0301", "Caf\u00e9"), true, "composed and decomposed forms are the same text");
  assert.equal(phraseMatches("", ""), true, "no phrase: nothing to type");
  assert.equal(phraseMatches("anything", undefined), true);
});

test("the count line and the refusal texts", () => {
  assert.equal(countText(1, "outlet"), "1 outlet");
  assert.equal(countText(3, "outlet"), "3 outlets");
  assert.equal(countText(2, "port", "ports marked IN USE"), "2 ports marked IN USE");
  for (const ok of [null, undefined, "", true]) assert.equal(refusalText(ok), "");
  assert.equal(refusalText("OPT13 is Off now."), "OPT13 is Off now.");
  assert.equal(refusalText(false), CHANGED);
  assert.equal(ARM_MS, 400, "the same arming delay as the Racks power confirmation");
});

test("revalidate: a synchronous check answers synchronously; a failed or thrown check refuses", async () => {
  assert.equal(recheck(undefined), "");
  assert.equal(recheck(() => null), "", "synchronous and still valid: a string, so a popup can open inside the click");
  assert.equal(recheck(() => "The ports changed."), "The ports changed.");
  assert.match(recheck(() => { throw new Error("boom"); }), new RegExp(`^${CHECK_FAILED.replace(/[.()]/g, "\\$&")}`));
  const pending = recheck(async () => null);
  assert.equal(typeof pending.then, "function");
  assert.equal(await pending, "");
  assert.equal(await recheck(async () => "Now 3 outlets are off."), "Now 3 outlets are off.");
  const failed = await recheck(() => Promise.reject(Object.assign(new Error("HTTP 502"), { status: 502 })));
  assert.match(failed, /could not be read again, so nothing was done\. \(HTTP 502\)$/);
});

test("one decision at a time: each request is answered once; a second request while one is open is refused", async () => {
  const shown = [];
  const decisions = createDecisions(request => shown.push(request));
  const first = decisions.ask({ title: "Power off OPT13?" });
  const request = decisions.current;
  assert.equal(request.options.title, "Power off OPT13?");
  assert.equal(await decisions.ask({ title: "Another" }), false, "never queued behind the open one");
  assert.equal(decisions.current, request);
  assert.equal(decisions.decide(request, true), true);
  assert.equal(decisions.decide(request, false), false, "a second answer (double click, Enter twice) changes nothing");
  assert.equal(await first, true);
  assert.deepEqual(shown, [request, null]);

  const second = decisions.ask({ title: "Remove alice?" });
  decisions.decide(decisions.current, "yes");
  assert.equal(await second, false, "only true accepts");

  const third = decisions.ask({ title: "Reset the password?" });
  decisions.close();
  assert.equal(await third, false, "a page that goes away answers Cancel");
  assert.equal(decisions.current, null);
  decisions.close();
});

test("ConfirmDialog: an alertdialog with Cancel first and focused, focus kept inside, Escape and the backdrop cancel", () => {
  const source = read("../components/ConfirmDialog.jsx");
  assert.match(source, /role="alertdialog" aria-modal="true" aria-labelledby=\{titleId\} aria-describedby=\{bodyId\}/);
  assert.match(source, /<h2 id=\{titleId\}/);
  assert.match(source, /<div id=\{bodyId\}>/);
  assert.match(source, /useDialogFocus\(panelRef, \{ initialRef: cancelRef, busyRef, onEscape: cancel \}\)/);
  assert.match(source, /import useDialogFocus from "\.\/racks\/useDialogFocus\.js"/);
  assert.match(source, /className="fixed inset-0 z-\[60\] flex items-center justify-center bg-black\/70 p-4"/);
  assert.match(source, /onMouseDown=\{e => \{ if \(e\.target === e\.currentTarget && e\.detail < 2\) cancel\(\); \}\}/, "the dark area cancels, but not the second press of a double click on the button that asked");
  assert.match(source, /function cancel\(\) \{\n    if \(busyRef\.current \|\| decided\.current\) return;/, "Cancel waits while a re-check runs");
  const actions = source.slice(source.indexOf('<div className="racks-dialog-actions">'));
  assert.ok(actions.indexOf('ref={cancelRef}') < actions.indexOf('data-action="confirm"'), "Cancel comes first");
  assert.match(actions, /<button ref=\{cancelRef\} type="button"/, "Enter on the focused Cancel is a click on Cancel");
  assert.match(source, /data-action="confirm" disabled=\{busy \|\| !phraseOk\}/);
  assert.match(source, /if \(decided\.current \|\| busyRef\.current \|\| refusal \|\| !phraseOk \|\| !armed\(e\)\) return;/);
  assert.match(source, /if \(e\.detail > 1\) return false;/);
  assert.match(source, /try \{ onAccept\?\.\(\); \} finally \{ onDecide\(true\); \}/, "onAccept runs inside the click, before the answer");
  assert.match(source, /\{refusal && <p role="alert"/);
  assert.match(source, /className="racks-dialog" data-dialog="confirm"/);
  assert.doesNotMatch(code(source), /window\.confirm|window\.alert|\bconfirm\(|\balert\(/);
});

test("ConfirmProvider is mounted once in the always-loaded shell, around App", () => {
  const main = read("../main.jsx");
  assert.match(main, /import \{ ConfirmProvider \} from "\.\/components\/ConfirmDialog\.jsx";/);
  // The entry mounts it around the signed-in app, which loads later and puts App inside its providers.
  assert.match(main, /<AccountsProvider><ConfirmProvider><AuthenticatedApp \/><\/ConfirmProvider><\/AccountsProvider>/);
  assert.match(read("../AuthenticatedApp.jsx"), /<EngineersProvider><RemovedServersProvider><App \/><\/RemovedServersProvider><\/EngineersProvider>/);
  const source = read("../components/ConfirmDialog.jsx");
  assert.match(source, /useEffect\(\(\) => \(\) => decisions\.current\.close\(\), \[\]\)/, "unmounting answers Cancel");
  assert.match(source, /<ConfirmContext\.Provider value=\{decisions\.current\.ask\}>/, "one stable ask function");
});

test("Notice: errors are role=alert, results role=status (polite); no message renders nothing", () => {
  const source = read("../components/Notice.jsx");
  assert.match(source, /if \(children == null \|\| children === false \|\| children === ""\) return null;/);
  assert.match(source, /role=\{error \? "alert" : "status"\} aria-live=\{error \? "assertive" : "polite"\}/);
  assert.doesNotMatch(code(source), /window\.alert|\balert\(/);
});
