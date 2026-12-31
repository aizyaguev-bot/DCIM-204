// What Admin, AI assistant says about the connection, the key, the model and the actions. Pure: no React, no DOM, no
// requests. Used by pages/AssistantKeyView.jsx; tests: __tests__/assistant-settings.test.js.
import { removedText } from "../api/assistantKey.js";
import { whenText } from "./accountModel.js";

// Connected or not, why, and where people see the assistant.
//   key: api/assistantKey.js normalizeKeyStatus; shown: the bar has the Assistant button (useAssistantUseful.js);
//   code: GET /api/assistant/status demo_reason_code
//   → { mark, title, lines }; mark: ui/Icon.jsx Mark ("error" only when there is a key and it is not in use)
export function connection(key, shown, code = "") {
  if (key.mode === "llm") return { mark: "up", title: "Connected", lines: ["The language model answers the questions. Everyone who is signed in has the Assistant button in the bar."] };
  const off = code === "assistant_disabled" || code === "llm_disabled", hasKey = key.source !== "none" || key.storedKeyUnreadable;
  return { mark: hasKey && !off ? "error" : "off", title: off ? "Turned off" : code === "daily_limit" ? "Connected, but today's questions are used up" : "Not connected", lines: [key.reason || "The language model is not available.",
    shown ? "The Assistant button is in the bar all the same. It answers simple questions without the language model (demo mode)."
      : code === "daily_limit" ? "The Assistant button is hidden until the limit resets, at most 24 hours after the first question." : "The Assistant button is hidden until a key works or actions are turned on."] };
}

// The key in use, in one line.
export function keyLine(key, now = Date.now()) {
  if (key.source === "none") return "None";
  const hint = key.hint ? `Ends with ${key.hint.replace(/^…/, "")}` : "Set";
  if (key.source === "env") return `${hint}, from the VM's .env file`;
  const at = Date.parse(key.setAt);
  return `${hint}, saved on this page${key.setBy ? ` by ${key.setBy}` : ""}${Number.isNaN(at) ? "" : `, ${whenText(at / 1000, now).replace(/^(Today|Yesterday)/, day => day.toLowerCase())}`}`;
}

// What a removal of the site key changed. Without any key the connection beside it says what that means for the button.
export const removedLine = key => (key?.source === "none" ? "The site key was removed. No key is set now." : removedText(key));

// The model and what one person may ask, from GET /api/assistant/status: [[label, value]].
export function modelFacts(status) {
  const { per_minute: minute, per_hour: hour, max_chars: chars } = status?.limits || {};
  return [["Model", status?.model || "Not known"],
    minute && hour && ["Each person", `${minute} questions a minute, ${hour} an hour`],
    chars && ["One question", `Up to ${chars.toLocaleString("en-US")} characters`]].filter(Boolean);
}

// What the assistant may do besides answering, from GET /api/assistant/actions/config.
export function actionsText(config) {
  if (!config.enabled) return { on: false, title: "Off", lines: ["The assistant only answers. It cannot switch, move or change anything."] };
  if (config.password_mode && config.password_mode !== "account") return { on: false, title: "On, but not usable", lines: ["Actions need user accounts, and this site has none."] };
  return { on: true, title: "On", lines: [
    "It can prepare a change: switch an outlet or a server, shut down a PDU, a rack or the lab for maintenance and restore it, and swap, move or clear a server.",
    "Nothing happens before the person who asked has read the list of changes and confirmed it. Everything that switches power also needs their password.",
    "Operators and Admins can use it. Shutting down a rack or the lab is for Admins.",
    config.protected_configured ? "The protected outlets always stay on." : "Until POWER_PROTECTED_OUTLETS is set on the VM, it cannot shut down a PDU, a rack or the lab.",
  ] };
}
