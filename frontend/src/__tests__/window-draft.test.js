import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pressBehind } from "../window/pressBehind.js";
import { draftText } from "../window/windowDraft.js";

// What was typed in a window and not saved: the window names it before it closes over it.

test("the question names each typed field once", () => {
  assert.equal(draftText(new Map()), "");
  assert.equal(draftText(null), "");
  assert.equal(draftText(new Map([["a", "the address"]])), "the address");
  assert.equal(draftText(new Map([["a", "the address"], ["b", "the switch port"]])), "the address and the switch port");
  assert.equal(draftText(new Map([["a", "the address"], ["b", "the owner"], ["c", "the switch port"], ["d", "the address"]])), "the address, the owner and the switch port");
});

test("every way out of a window goes through that question, and none while a save runs", () => {
  const shell = readFileSync(new URL("../window/WindowShell.jsx", import.meta.url), "utf8");
  assert.match(shell, /async function tryClose\(\) \{\n    if \(busyRef\?\.current\) return;\n    const typed = draftText\(drafts\.current\);\n    if \(typed && !\(await confirm\(/);
  assert.match(shell, /useWindowFocus\(panelRef, \{ initialRef: closeRef, busyRef, onEscape: tryClose \}\)/);
  assert.match(shell, /const click = e => \{ if \(from && spot\(e\) === from\) pressed\.current\(from, e\); from = null; \};/, "a click beside it, not a drag that began inside it");
  assert.match(shell, /const aim = spot === "page" && !busyRef\?\.current && !draftText\(drafts\.current\) \? \{ x: e\.clientX, y: e\.clientY \} : null;\n    tryClose\(\);\n    if \(aim\) pressBehind\(aim\);/,
    "the page is pressed only when nothing had to be asked and nothing is being saved");
  assert.match(shell, /label="Close" kind="quiet" className="lab-window-close" onClick=\{tryClose\}/);
  assert.equal(shell.match(/onClose\?\.\(\)/g).length, 1, "nothing closes it past the question");
  assert.match(readFileSync(new URL("../server/sections/parts.jsx", import.meta.url), "utf8"), /useWindowDraft\(/, "the fields of the server window report what is typed");
  const draft = readFileSync(new URL("../window/windowDraft.js", import.meta.url), "utf8");
  assert.match(draft, /if \(!typed\) return undefined;\n    const ask = e => \{ e\.preventDefault\(\); e\.returnValue = ""; \};\n    window\.addEventListener\("beforeunload", ask\);/, "a reload asks as well, and only while something is typed");
});

test("a click beside a window presses what it was aimed at, once the window is gone", () => {
  const page = open => {
    const log = [], later = [];
    const button = { focus: () => log.push("focus"), dispatchEvent: e => log.push(`${e.type} ${e.x},${e.y}`), closest: () => button };
    const doc = { left: open, querySelector: () => (doc.left > 0 ? {} : null), elementFromPoint: (x, y) => { log.push(`at ${x},${y}`); return button; },
      defaultView: { MouseEvent: class { constructor(type, o) { this.type = type; this.x = o.clientX; this.y = o.clientY; } } } };
    return { log, later, doc, options: { doc, later: again => later.push(again) } };
  };
  const now = page(0);
  pressBehind({ x: 5, y: 7 }, now.options);
  assert.deepEqual(now.log, ["at 5,7", "focus", "click 5,7"]);
  const soon = page(1);
  pressBehind({ x: 5, y: 7 }, soon.options);
  assert.deepEqual(soon.log, [], "the window is still there");
  soon.doc.left = 0; soon.later.shift()();
  assert.deepEqual(soon.log, ["at 5,7", "focus", "click 5,7"]);
  const stays = page(1);
  pressBehind({ x: 5, y: 7 }, { ...stays.options, tries: 2 });
  while (stays.later.length) stays.later.shift()();
  assert.deepEqual(stays.log, [], "another window came into view: nothing is pressed behind it");
});
