// node --test src/__tests__/unit-discard-confirm.test.js
// The unit window's "Open <server>" with unsaved unit edits asks in the app (ConfirmDialog) before the edits are lost.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../units/UnitWindow.jsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const block = source.slice(source.indexOf("function OwnerBlock("), source.indexOf("// The search of a window whose unit is gone"));

test("Open <server> asks only with unsaved edits, names both, re-checks the floor's server, then opens it", () => {
  assert.match(block, /const confirm = useConfirm\(\);\n  const serverRef = useRef\(server\);/, "hooks before the early returns");
  assert.match(block, /if \(dirtyRef\?\.current && !\(await confirm\(\{ title: `Discard your unsaved changes to \$\{name\} and open \$\{server\.name\}\?`/);
  assert.match(block, /impact: `Your unsaved changes to \$\{name\} are lost\.`/);
  assert.match(block, /revalidate: \(\) => \(serverRef\.current\?\.key === server\.key \? null/);
  assert.ok(block.indexOf("await confirm(") < block.indexOf("act.openServer(server.key)"), "asks before it opens");
  assert.doesNotMatch(block.replace(/^\s*\/\/.*$/gm, ""), /window\.confirm|\balert\(/);
});
