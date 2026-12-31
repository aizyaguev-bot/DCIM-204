// node --test src/__tests__/ssh-link-confirm.test.js
// A link in the SSH terminal (lazy chunk) asks in the app (ConfirmDialog) before it opens; the tab opens inside the
// confirm click, http(s) only, without an opener. xterm's own confirm() fallback is never used: a linkHandler is set.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../pages/SshTerminal.jsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("terminal links ask in the app with the address, then open a new tab without an opener", () => {
  assert.match(source, /import \{ useConfirm \} from "\.\.\/components\/ConfirmDialog";/);
  assert.match(source, /function TerminalSession\(\{ serverKey, onExit, canAdmin, accountMode \}\) \{\n  const confirm = useConfirm\(\);/);
  const handler = source.slice(source.indexOf("linkHandler: {"), source.indexOf("const fit = new FitAddon();"));
  assert.match(handler, /allowNonHttpProtocols: false,/);
  assert.match(handler, /const url = safeLinkUrl\(text\);\n          if \(!url\) return;/);
  assert.match(handler, /confirm\(\{ title: "Open this link from the terminal in a new tab\?", action: "Open link", tone: "primary", targets: \[url\],/);
  assert.match(handler, /onAccept: \(\) => \{ window\.open\(url, "_blank", "noopener,noreferrer"\); \}/, "opened inside the confirm click");
  assert.doesNotMatch(handler.replace(/^\s*\/\/.*$/gm, ""), /window\.confirm|\bconfirm\(`/);
});
