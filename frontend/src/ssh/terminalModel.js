// The SSH terminal page's words and small rules (pure: no React, no DOM, no network). The connection itself, the close
// reasons and the messages are api/ssh.js.
import { serverKey } from "../api/ssh.js";

const text = value => (value == null ? "" : String(value)).trim();

// api/ssh.js and the server's own sentences name the settings by their old menu path (the page is called SSH settings) and
// join two sentences with a dash.
export const plainWords = value => text(value).replace(/\(Admin\s*(?:→|->)\s*SSH\)/g, "(SSH settings)").replace(/Admin\s*(?:→|->)\s*SSH(?:\s*(?:→|->)\s*Keys)?/g, "the SSH settings")
  .replace(/ [-–—] (an Admin|install the)\b/g, (_, next) => `. ${next[0].toUpperCase()}${next.slice(1)}`);
// Text of a server or a browser as a sentence, so that more can follow it.
export const sentence = value => { const said = plainWords(value); return !said || /[.!?]$/.test(said) ? said : `${said}.`; };

export const STATE_WORDS = { idle: "Not connected", opening: "Connecting", authorizing: "Connecting", connecting: "Opening the SSH session", connected: "Connected", closed: "Disconnected" };
export const stateWord = phase => STATE_WORDS[phase] || text(phase);

// Where the page says what happens and offers the next step: "line" (the line over the terminal: a session that runs, or a
// new one while the last one's text is still there), "note" (under the line: a session that ended and left text to read),
// "cover" (in the middle: nothing was printed yet, so there is no text to cover).
export function placeOf(phase, printed) {
  if (phase === "connected") return "line";
  if (!printed) return "cover";
  return phase === "closed" || phase === "idle" ? "note" : "line";
}

// A close reason or a refusal as a heading and what to do: its first sentence when that is short, else a fixed heading.
export function headline(value, fallback) {
  const all = plainWords(value), end = all.indexOf(". ");
  if (end > 0 && end <= 90) return { title: all.slice(0, end), rest: all.slice(end + 2) };
  return all.length <= 90 ? { title: all.replace(/\.$/, ""), rest: "" } : { title: fallback, rest: all };
}

// What to say about a session that ended. The person's own Disconnect and Cancel need no reason.
export const closedText = (closed, printed) => (closed?.kind === "local" ? (printed ? "You ended this session." : "The connection was cancelled.") : plainWords(closed?.text));

// Between two sessions on one terminal: leave a full screen program (only then: outside one, that code puts the cursor at
// the top, over the old text), forget its modes, go on below. Fixed text only, never server data.
export const newSessionMark = fullScreen => `${fullScreen ? "\x1b[?1049l" : ""}\x1b[!p\r\n\r\n\x1b[38;2;157;167;151m[New session]\x1b[0m\r\n`;

// The lab's own key of a server (srv= in the Lab page's address). The key in this page's address is another one for a name
// with spaces.
export const labKey = (server, fallback = "") => serverKey(server?.name) || serverKey(fallback) || text(fallback);

// ── the text on the terminal ──
export const TEXT_SIZES = [11, 12, 13, 14, 16, 18, 20, 24];
export const DEFAULT_SIZE = 14, PHONE_SIZE = 12;
export function nextSize(size, step) {
  const sizes = step > 0 ? TEXT_SIZES.filter(s => s > size) : TEXT_SIZES.filter(s => s < size).reverse();
  return sizes[0] ?? size;
}

// Everything on the terminal as text. rows: [{ text, wrapped }] from its buffer; a wrapped row goes on from the one above.
export function screenText(rows) {
  const lines = [];
  for (const row of rows || []) {
    if (row.wrapped && lines.length) lines[lines.length - 1] += row.text;
    else lines.push(row.text);
  }
  while (lines.length && !lines.at(-1).trim()) lines.pop();
  while (lines.length && !lines[0].trim()) lines.shift();
  return lines.map(line => line.trimEnd()).join("\n");
}
export function copiedWords(copied, { picked = false } = {}) {
  if (!copied) return "Nothing to copy yet";
  const n = copied.split("\n").length;
  return picked ? "Copied the selected text" : `Copied everything, ${n} ${n === 1 ? "line" : "lines"}`;
}

export const pasteKeys = platform => (/mac|iphone|ipad/i.test(text(platform)) ? "Cmd+V" : "Ctrl+Shift+V");
export const LOG_TEXT = "Sessions are logged (who, when, how much data), never what you type or see.";

// The keys a phone's keyboard does not have. app: the program on the terminal asked for application cursor keys.
export const PHONE_KEYS = [["Ctrl+C", "ctrl-c"], ["Esc", "esc"], ["Tab", "tab"], ["Up", "up"], ["Down", "down"], ["Ctrl+D", "ctrl-d"]];
export function keyData(id, app = false) {
  const arrow = letter => (app ? `\x1bO${letter}` : `\x1b[${letter}`);
  return { "ctrl-c": "\x03", "ctrl-d": "\x04", esc: "\x1b", tab: "\t", up: arrow("A"), down: arrow("B") }[id] || "";
}

// The part of the SSH settings where this can be put right, for an Admin: "" when nothing there helps.
const PART = { "host-key-changed": "host-keys", "code-4409": "host-keys", "no-key": "keys", "system-unavailable": "keys", "outside-networks": "networks" };
const BY_ADDRESS = ["skipped", "outside", "unresolved"], BY_ADMIN = ["denied", "none", "address_changed"];
export function settingsLink({ kind = "", approval = "", text: said = "", serverKey: key = "" } = {}) {
  if (!PART[kind] && ![...BY_ADDRESS, ...BY_ADMIN].includes(approval) && !["not-allowed", "denied"].includes(kind) && !/SSH settings|turned off in the Lab Manager settings|not installed|SSH_ALLOW_INSECURE/.test(plainWords(said))) return "";
  const part = PART[kind] || (BY_ADDRESS.includes(approval) ? "networks" : kind || BY_ADMIN.includes(approval) ? "" : /key source|SSH key|ssh command/i.test(said) ? "keys" : /host key/i.test(said) ? "host-keys" : "");
  const params = new URLSearchParams({ tab: "admin", section: "ssh" });
  if (part) params.set("show", part);
  if (key && part !== "keys") params.set("focus", key);
  return `/?${params}`;
}
