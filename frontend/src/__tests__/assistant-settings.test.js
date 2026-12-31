import test from "node:test";
import assert from "node:assert/strict";
import { actionsText, connection, keyLine, modelFacts, removedLine } from "../pages/assistantSettings.js";
import { normalizeKeyStatus } from "../api/assistantKey.js";

const NOW = new Date(2026, 9, 21, 15, 0).getTime();
const at = (day, hour) => new Date(2026, 9, day, hour, 5).toISOString();
const site = { source: "site", hint: "…AbC9", set_by: "admin", set_at: at(21, 11), master_key_configured: true, mode: "llm" };

test("connected, not connected, and a key that is not in use look different", () => {
  assert.deepEqual([connection(normalizeKeyStatus(site), true).mark, connection(normalizeKeyStatus(site), true).title], ["up", "Connected"]);
  const none = connection(normalizeKeyStatus({ source: "none", mode: "demo", reason: "No API key is set on the site or in the VM .env file." }), false);
  assert.deepEqual([none.mark, none.title, none.lines[0]], ["off", "Not connected", "No API key is set on the site or in the VM .env file."]);
  assert.match(none.lines[1], /hidden until a key works or actions are turned on/);
  const rejected = connection(normalizeKeyStatus({ ...site, mode: "demo", reason_code: "llm_auth_failed" }), true);
  assert.deepEqual([rejected.mark, rejected.title, rejected.lines[0]], ["error", "Not connected", "The API key was rejected by Anthropic."]);
  assert.match(rejected.lines[1], /demo mode/);
  assert.equal(connection(normalizeKeyStatus({ source: "none", mode: "demo", stored_key_unreadable: true }), false).mark, "error");
  assert.equal(connection(normalizeKeyStatus(null), false).lines[0], "The language model is not available.");
  const off = connection(normalizeKeyStatus({ ...site, mode: "demo", reason_code: "llm_disabled" }), false, "llm_disabled");
  assert.deepEqual([off.mark, off.title], ["off", "Turned off"], "switched off on purpose is not a fault");
  assert.equal(connection(normalizeKeyStatus({ ...site, mode: "demo", reason_code: "daily_limit" }), false, "daily_limit").title, "Connected, but today's questions are used up");
});

test("the key in one line: where it came from, who saved it and when", () => {
  assert.equal(keyLine(normalizeKeyStatus(site), NOW), "Ends with AbC9, saved on this page by admin, today 11:05");
  assert.equal(keyLine(normalizeKeyStatus({ ...site, set_at: at(3, 9), set_by: "" }), NOW), "Ends with AbC9, saved on this page, 3 Oct 09:05");
  assert.equal(keyLine(normalizeKeyStatus({ ...site, set_at: null, hint: null }), NOW), "Set, saved on this page by admin");
  assert.equal(keyLine(normalizeKeyStatus({ ...site, set_at: "not a date" }), NOW), "Ends with AbC9, saved on this page by admin", "a time that cannot be read is no time");
  assert.equal(keyLine(normalizeKeyStatus({ source: "env", hint: "…wxyz" }), NOW), "Ends with wxyz, from the VM's .env file");
  assert.equal(keyLine(normalizeKeyStatus(null), NOW), "None");
});

test("a removed site key: what is used now, and never that the hidden assistant answers", () => {
  assert.equal(removedLine(normalizeKeyStatus({ source: "none" })), "The site key was removed. No key is set now.");
  assert.match(removedLine(normalizeKeyStatus({ source: "env", hint: "…wxyz" })), /now uses the key from the VM \.env file/);
  assert.equal(removedLine(null), "The site key was removed.");
});

test("the model and the limits, as far as the server says them", () => {
  assert.deepEqual(modelFacts({ model: "claude-opus-5-5", limits: { per_minute: 6, per_hour: 60, max_chars: 2000 } }),
    [["Model", "claude-opus-5-5"], ["Each person", "6 questions a minute, 60 an hour"], ["One question", "Up to 2,000 characters"]]);
  assert.deepEqual(modelFacts({}), [["Model", "Not known"]]);
});

test("actions: off, without accounts, on, and without protected outlets", () => {
  assert.deepEqual([actionsText({ enabled: false }).on, actionsText({ enabled: false }).title], [false, "Off"]);
  assert.deepEqual([actionsText({ enabled: true, password_mode: "shared" }).on, actionsText({ enabled: true, password_mode: "shared" }).title], [false, "On, but not usable"]);
  const on = actionsText({ enabled: true, password_mode: "account", protected_configured: true });
  assert.equal(on.on, true);
  assert.equal(on.lines.at(-1), "The protected outlets always stay on.");
  assert.match(actionsText({ enabled: true, password_mode: "account", protected_configured: false }).lines.at(-1), /POWER_PROTECTED_OUTLETS/);
});
