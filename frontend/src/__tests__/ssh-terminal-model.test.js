// node --test src/__tests__/ssh-terminal-model.test.js
// The SSH terminal page's words and small rules: where it says what happened, the copied text, the text size, the keys a
// phone does not have, and the way to the part of the SSH settings that helps.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as api from "../api/ssh.js";
import { DEFAULT_SIZE, PHONE_KEYS, PHONE_SIZE, STATE_WORDS, TEXT_SIZES, closedText, copiedWords, headline, keyData, labKey, newSessionMark, nextSize, pasteKeys, placeOf, screenText, sentence, settingsLink, stateWord } from "../ssh/terminalModel.js";

test("every phase of a connection has plain words, and the page knows where to say it", () => {
  assert.deepEqual(Object.keys(STATE_WORDS).sort(), ["idle", ...api.BUSY_PHASES, "connected", "closed"].sort(), "one for every phase of api/ssh.js");
  for (const phase of Object.keys(STATE_WORDS)) assert.match(stateWord(phase), /^[A-Z][A-Za-z ]+$/);
  assert.equal(stateWord("connected"), "Connected");
  for (const phase of ["idle", "opening", "authorizing", "connecting", "closed"]) assert.equal(placeOf(phase, false), "cover", "nothing is printed yet: in the middle");
  assert.equal(placeOf("connected", false), "line", "a session that runs is never covered, even before its first output");
  assert.equal(placeOf("connected", true), "line");
  assert.equal(placeOf("closed", true), "note", "text to read stays in sight");
  assert.equal(placeOf("idle", true), "note");
  for (const phase of api.BUSY_PHASES) assert.equal(placeOf(phase, true), "line");
});

// Plain words: no arrow, no long dash, no middle dot, no three dots, and the pages by the names they have.
const HARD = /[→—–·…]|->|Ping Monitor|Admin, SSH|POSIX/;
test("every sentence of api/ssh.js is in plain words and gives a heading that fits", () => {
  assert.equal(sentence("Broken"), "Broken.");
  assert.equal(sentence("Broken."), "Broken.");
  assert.equal(sentence(""), "");
  const reasons = [...Object.keys(api.FAILURE_REASONS), "idle timeout", "signed_out", "Maximum session length reached", "input rate limit", "connection rate limit", "too many", "not installed", "disabled", "insecure", "requires user accounts", "not allowed",
    "No SSH key is available: x", "csrf", "invalid terminal message", "The VM's ssh command is not available", "outside the lab networks", "prohibited address", "storage is busy", "not found", "session ended", "anything else"];
  const closed = api.KEY_SOURCES.flatMap(keySource => [...reasons.map(reason => ({ code: 1011, reason, opened: true })), ...[4400, 4401, 4403, 4404, 4409, 4429, 4503, 1000, 1006].map(code => ({ code, reason: "", opened: true })), { code: 1006, reason: "", opened: false }]
    .map(close => api.describeClose({ ...close, server: "opt94", user: "root", keySource })));
  for (const { kind, text } of closed) { assert.doesNotMatch(text, HARD, kind); assert.ok(headline(text, "It did not open").title.length <= 90, `${kind}: a heading that fits`); }

  const server = more => ({ key: "opt94", name: "opt94", host: "10.0.0.4", allowed: false, ...more }), why = (status, more = {}) => api.sshAvailability({ status, name: "opt94", accountMode: "accounts", protocol: "http:", ...more }).reason;
  const said = [why(null), why(null, { loading: false }), why(null, { error: { status: 503 } }), why({ servers: [] }), why({ servers: [] }, { accountMode: "legacy" }), why({ servers: [] }, { name: "Outlet 1" }), why({ enabled: false }), why({ installed: false }), why({ insecure_transport_allowed: false }),
    why({ key_source: "site", servers: [] }), why({ system_ssh: { available: false }, servers: [] }), why({ key_source: "vm", servers: [server({ allowed: true, host_key: { fingerprint: "a", offered_fingerprint: "b" } })] }), why({ servers: [server({ allowed: true, user: "root" })] }),
    ...["outside", "unresolved", "denied", "skipped", "address_changed", "none"].map(approval => why({ servers: [server({ approval })] })),
    ...[400, 401, 403, 404, 409, 412, 422, 428, 429, 500, 502, 503].map(status => api.httpErrorText({ status })), api.httpErrorText({ network: true }), api.USER_RULE,
    ...Object.values(api.buildConfigPayload({ default_user: "9", servers: { a: { allowed: true, approved_host: "x", user: "A B" }, b: { allowed: true } } }, [{ key: "a", host: "y" }, { key: "b" }], { optIn: true }).errors),
    ...[api.KEY_SOURCE_LABELS, api.KEY_SOURCE_HELP, api.KEY_SOURCE_TEXT, api.APPROVAL_LABELS, api.EVENT_LABELS, api.END_REASON_LABELS].flatMap(Object.values)];
  assert.equal(said.filter(text => typeof text !== "string").length, 0);
  for (const text of said) assert.doesNotMatch(text, HARD, text);
  const pinned = api.connectionReducer({ ...api.INITIAL_CONNECTION, attempt: 1, phase: "connecting" }, { type: "status", attempt: 1, state: "connected", reason: `new host key pinned SHA256:${"B".repeat(43)}` }).notice;
  assert.match(pinned, /An Admin can confirm it in the SSH settings/);
  assert.doesNotMatch(pinned, HARD);
});

test("a reason is a short heading and what to do", () => {
  assert.deepEqual(headline("opt94 did not answer. Check that it is powered on.", "x"), { title: "opt94 did not answer", rest: "Check that it is powered on." });
  assert.deepEqual(headline("Disconnected.", "x"), { title: "Disconnected", rest: "" });
  const long = `Lab Manager did not allow this session, ${"because ".repeat(20)}. Ask an Admin.`;
  assert.deepEqual(headline(long, "The session did not open"), { title: "The session did not open", rest: long }, "nothing of a long reason is lost");
  assert.deepEqual(headline("lab.server.local did not answer. Check it.", "x").title, "lab.server.local did not answer", "a dot inside a name does not end the sentence");
});

test("a session the person ended needs no reason; every other one keeps the sentence of api/ssh.js", () => {
  const local = api.connectionReducer({ ...api.INITIAL_CONNECTION, attempt: 1, phase: "connected" }, { type: "local-close", attempt: 1 }).closed;
  assert.equal(closedText(local, true), "You ended this session.");
  assert.equal(closedText(local, false), "The connection was cancelled.");
  const idle = api.describeClose({ code: 1000, reason: "Idle timeout", opened: true });
  assert.equal(closedText(idle, true), idle.text);
});

test("a new session goes on below the old text and leaves a full screen program first", () => {
  assert.doesNotMatch(newSessionMark(false), /1049/, "outside a full screen program that code would move the cursor to the top, over the old text");
  assert.ok(newSessionMark(true).startsWith("\x1b[?1049l"));
  for (const mark of [newSessionMark(true), newSessionMark(false)]) assert.match(mark, /\x1b\[!p\r\n[^]*\[New session\]\x1b\[0m\r\n$/);
});

test("Back to the server uses the lab's key, not the one of this page's address", () => {
  assert.equal(labKey({ key: "s-0a1b2c", name: "Optn29 Zlil" }, "s-0a1b2c"), "optn29 zlil");
  assert.equal(labKey({ key: "opt94", name: "Opt94 (PSU2)" }), "opt94");
  assert.equal(labKey(null, "opt94"), "opt94", "the status is not loaded yet");
});

test("the text size goes through its steps and stops at the ends", () => {
  assert.ok(TEXT_SIZES.includes(DEFAULT_SIZE) && TEXT_SIZES.includes(PHONE_SIZE) && TEXT_SIZES[0] >= 11);
  assert.equal(nextSize(14, 1), 16);
  assert.equal(nextSize(14, -1), 13);
  assert.equal(nextSize(TEXT_SIZES.at(-1), 1), TEXT_SIZES.at(-1));
  assert.equal(nextSize(TEXT_SIZES[0], -1), TEXT_SIZES[0]);
});

test("what is copied without a selection: every line, wrapped ones joined, no empty lines around them", () => {
  const rows = [{ text: "", wrapped: false }, { text: "root@opt94:~# ls  ", wrapped: false }, { text: "a very long ", wrapped: false }, { text: "line", wrapped: true }, { text: "", wrapped: false }, { text: "end", wrapped: false }, { text: "  ", wrapped: false }];
  assert.equal(screenText(rows), "root@opt94:~# ls\na very long line\n\nend");
  assert.equal(screenText([]), "");
  assert.equal(screenText(null), "");
  assert.equal(copiedWords("one"), "Copied everything, 1 line");
  assert.equal(copiedWords("one\ntwo"), "Copied everything, 2 lines");
  assert.equal(copiedWords("one", { picked: true }), "Copied the selected text");
  assert.equal(copiedWords(""), "Nothing to copy yet");
});

test("the keys a phone does not have send what a keyboard sends", () => {
  for (const [, id] of PHONE_KEYS) assert.ok(keyData(id), id);
  assert.equal(keyData("ctrl-c"), "\x03");
  assert.equal(keyData("up"), "\x1b[A");
  assert.equal(keyData("up", true), "\x1bOA", "a program that asked for application cursor keys");
  assert.equal(keyData("nothing"), "");
  assert.equal(pasteKeys("MacIntel"), "Cmd+V");
  assert.equal(pasteKeys("Win32"), "Ctrl+Shift+V");
});

test("an Admin gets a link to the part of the settings that helps, and only when one does", () => {
  const part = args => { const link = settingsLink(args); if (!link) return null; const p = new URLSearchParams(link.slice(2)); assert.equal(p.get("tab"), "admin"); assert.equal(p.get("section"), "ssh"); return [p.get("show") || "servers", p.get("focus")]; };
  assert.deepEqual(part({ kind: "host-key-changed", serverKey: "opt94" }), ["host-keys", "opt94"]);
  assert.deepEqual(part({ kind: api.describeClose({ code: 4409, opened: true }).kind, serverKey: "opt94" }), ["host-keys", "opt94"], "the close code alone");
  assert.deepEqual(part({ kind: "no-key", serverKey: "opt94" }), ["keys", null]);
  assert.deepEqual(part({ kind: "system-unavailable" }), ["keys", null]);
  assert.deepEqual(part({ kind: "outside-networks", serverKey: "opt94" }), ["networks", "opt94"]);
  assert.deepEqual(part({ kind: "not-allowed", serverKey: "opt128" }), ["servers", "opt128"]);
  assert.deepEqual(part({ kind: "denied", serverKey: "opt128" }), ["servers", "opt128"]);
  assert.deepEqual(part({ approval: "outside", serverKey: "optn116" }), ["networks", "optn116"]);
  assert.deepEqual(part({ approval: "denied", text: "An Admin turned SSH off for opt128. An Admin can allow it again in the SSH settings.", serverKey: "opt128" }), ["servers", "opt128"]);
  assert.deepEqual(part({ approval: "denied", text: "SSH is not allowed for this server: an Admin turned it off", serverKey: "opt128" }), ["servers", "opt128"], "the server's own sentence does not name the settings");
  assert.deepEqual(part({ kind: "denied", approval: "outside", serverKey: "optn116" }), ["networks", "optn116"]);
  assert.deepEqual(part({ text: api.SYSTEM_SSH_UNAVAILABLE_TEXT }), ["keys", null]);
  assert.deepEqual(part({ text: api.NO_KEY_TEXT }), ["keys", null]);
  assert.deepEqual(part({ text: "The host key of opt94 changed. An Admin must check and accept the new key in the SSH settings.", serverKey: "opt94" }), ["host-keys", "opt94"]);
  assert.equal(settingsLink({ kind: "no-answer", approval: "auto", text: "opt94 did not answer." }), "", "the server is off: nothing in the settings helps");
  for (const text of [api.DISABLED_TEXT, api.NOT_INSTALLED_TEXT, api.INSECURE_TEXT]) assert.deepEqual(part({ text }), ["servers", null], "the settings page says at its top what is missing");
  assert.equal(settingsLink({ kind: "local", text: "Disconnected." }), "");
  assert.equal(settingsLink({}), "");
});

test("the terminal's own files keep the page's safety rules", () => {
  for (const file of ["terminalModel.js", "KeyInstallPanel.jsx", "parts.jsx"]) {
    const source = readFileSync(new URL(`../ssh/${file}`, import.meta.url), "utf8");
    assert.ok(!/innerHTML|dangerouslySetInnerHTML/.test(source), `${file}: no HTML injection`);
    assert.ok(!/console\.(log|info|debug|warn|error)/.test(source), `${file}: nothing is logged`);
    assert.ok(!/localStorage|sessionStorage|indexedDB/.test(source), `${file}: nothing is stored`);
    assert.ok(!/type="password"/.test(source), `${file}: no password`);
  }
});
