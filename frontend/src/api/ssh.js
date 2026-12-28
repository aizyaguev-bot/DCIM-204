// Browser SSH terminal API (/api/ssh) and pure helpers for SshTerminal, SshAdmin and the SSH buttons.
// Helpers stay free of DOM/React so node --test can import this module.
// The browser never receives the private key or any server password: only the public key, fingerprints,
// user names and the terminal stream. Server-supplied reasons are mapped to a fixed English vocabulary
// and are never written into the terminal.

// The server's own sentences still call the SSH settings "Admin → SSH" and join two sentences with a dash. They are put
// right here, where they come in, so that every page can show them as they are.
const serverText = said => said.replace(/\(Admin\s*(?:→|->)\s*SSH\)/g, "(SSH settings)").replace(/Admin\s*(?:→|->)\s*SSH/g, "the SSH settings")
  .replace(/ [-–—] (an Admin|install the|choose)\b/g, (_, next) => `. ${next[0].toUpperCase()}${next.slice(1)}`);

async function req(method, path, body, headers) {
  let res;
  try {
    res = await fetch(`/api/ssh${path}`, {
      method,
      cache: "no-store",
      headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    const err = new Error("Lab Manager did not answer");
    err.network = true;
    throw err;
  }
  if (!res.ok) {
    const text = await res.text();
    const err = new Error(`${res.status}: ${text}`);
    err.status = res.status;
    try {
      const detail = JSON.parse(text).detail;
      const said = typeof detail === "string" ? detail : Array.isArray(detail) ? detail.map(e => e?.msg).filter(Boolean).join("; ") : "";
      if (said) err.detail = serverText(said);
    } catch {}
    throw err;
  }
  if (res.status === 204) return null;
  return JSON.parse(await res.text(), (key, value) => (typeof value === "string" && /reason$/.test(key) ? serverText(value) : value));
}

const hostPath = (key, action) => `/hosts/${encodeURIComponent(key)}/${action}`;

export const sshApi = {
  status: () => req("GET", "/status"),
  // `server` (a status row key) limits the install/revoke commands to that server.
  key:    (server) => req("GET", server ? `/key?server=${encodeURIComponent(server)}` : "/key"),
  // Rotation is a compare-and-swap: the server replaces the key only if it is still `expectedFingerprint`.
  generateKey: (password, { rotate = false, expectedFingerprint = "", endSessions = false } = {}) =>
    req("POST", "/key", rotate
      ? { password, rotate: true, expected_fingerprint: expectedFingerprint, ...(endSessions ? { end_sessions: true } : {}) }
      : { password, rotate: false }),
  // Admin: the exact saved settings {default_user, per_server_user, targets, denied, auto_allow, key_source[, vm_keys]}.
  config: () => req("GET", "/config"),
  // payload from buildConfigPayload, or one setting alone ({auto_allow} / {key_source}): fields left out keep their
  // saved values. `revision` (status.config_revision) is sent as If-Match.
  saveConfig: (payload, revision) => req("PUT", "/config", payload, revision ? { "If-Match": revision } : undefined),
  // Trust `fingerprint` for this server (marks it confirmed) if the pin is still `expected` ("" = no pin).
  acceptHostKey: (key, password, fingerprint, expected) =>
    req("POST", hostPath(key, "accept"), { password, fingerprint, expected_fingerprint: expected || "" }),
  sessions: () => req("GET", "/sessions"),
  endSessions: (password) => req("POST", "/sessions/end", { password }),
};

// ─── Server identity (mirror of backend ping_monitor.server_identity) ──────────────────────────────
// "opt12 (PSU2)" and "OPT12" are the same server "opt12"; default outlet/port names are not servers.
export function serverKey(name) {
  const text = String(name ?? "").trim();
  if (!text || /^(?:outlet|port)\s*\d+$/i.test(text)) return null;
  const match = /^(optn?\d+)(?:\s*\([^)]*\))?$/i.exec(text);
  return (match ? match[1] : text).toLowerCase();
}

// Status rows carry the server's id (`key`, used in URLs) and its canonical name; a label matches either.
export function findServer(servers, name) {
  const key = serverKey(name);
  if (!key || !Array.isArray(servers)) return null;
  return servers.find(s => s && (s.key === key || serverKey(s.name) === key)) || null;
}

// Only the server id goes into the URL: no command, user, host or input parameters.
export function terminalPageUrl(key) {
  return `/?tab=ssh&server=${encodeURIComponent(key)}`;
}

export const ADMIN_SSH_URL = "/?tab=admin&section=ssh";

// ─── WebSocket protocol ───────────────────────────────────────────────────────────────────────────
// client → server: {"type":"auth","csrf_token":str} first, then {"type":"input","data":str} | {"type":"resize","cols":int,"rows":int} | {"type":"pause"} | {"type":"resume"}
// server → client: {"type":"output","data":str} | {"type":"status","state":"connecting|connected|closed","reason":str}
// The CSRF token travels only in that first message, never in the URL.

export function terminalUrl(key, loc) {
  if (!key || !loc?.host) return null;
  const scheme = loc.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${loc.host}/api/ssh/${encodeURIComponent(key)}/terminal`;
}

// Read at connect time: AccountsProvider keeps the current session's token on this transport object.
export function currentCsrf(win = globalThis.window) {
  const token = win?.__dcimAccountTransport?.csrf;
  return typeof token === "string" ? token : "";
}

export function authMessage(csrf) {
  return JSON.stringify({ type: "auth", csrf_token: typeof csrf === "string" ? csrf : "" });
}

// The server rejects messages over 64 KiB. 4096 code points stay below that even when every
// character is JSON-escaped (\u0000 = 6 bytes) or a 4-byte UTF-8 sequence; surrogate pairs are never split.
export const INPUT_CHUNK = 4096;
export function inputMessages(data, size = INPUT_CHUNK) {
  if (typeof data !== "string" || data === "") return [];
  const points = Array.from(data);
  const out = [];
  for (let i = 0; i < points.length; i += size) {
    out.push(JSON.stringify({ type: "input", data: points.slice(i, i + size).join("") }));
  }
  return out;
}

export const MAX_COLS = 500;
export const MAX_ROWS = 200;
export function resizeMessage(cols, rows) {
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1) return null;
  return JSON.stringify({ type: "resize", cols: Math.min(cols, MAX_COLS), rows: Math.min(rows, MAX_ROWS) });
}

const STATES = ["connecting", "connected", "closed"];
export function parseServerMessage(raw) {
  if (typeof raw !== "string") return null;
  let msg;
  try { msg = JSON.parse(raw); } catch { return null; }
  if (!msg || typeof msg !== "object") return null;
  if (msg.type === "output" && typeof msg.data === "string") return { type: "output", data: msg.data };
  if (msg.type === "status" && STATES.includes(msg.state)) {
    return { type: "status", state: msg.state, reason: typeof msg.reason === "string" ? msg.reason : "" };
  }
  return null;
}

export const OUTPUT_HIGH_WATER = 1024 * 1024;
export const OUTPUT_LOW_WATER = 256 * 1024;

// Each controller belongs to one socket/terminal pair. Count bytes until xterm
// has parsed them, rather than assuming write() consumes its input immediately.
export function createOutputFlow({ write, send, isActive = () => true,
  highWater = OUTPUT_HIGH_WATER, lowWater = OUTPUT_LOW_WATER }) {
  if (!Number.isSafeInteger(highWater) || !Number.isSafeInteger(lowWater)
      || lowWater < 0 || highWater <= lowWater) throw new RangeError("Invalid output watermarks");
  const encoder = new TextEncoder();
  let pendingBytes = 0, paused = false, disposed = false;
  const active = () => !disposed && isActive();
  const control = type => {
    if (!active()) return;
    // The socket may close between readyState inspection and send().
    try { send(JSON.stringify({ type })); } catch {}
  };
  return {
    write(data) {
      if (!active() || typeof data !== "string" || !data) return false;
      const bytes = encoder.encode(data).byteLength;
      pendingBytes += bytes;
      if (!paused && pendingBytes >= highWater) {
        paused = true;
        control("pause");
      }
      let completed = false;
      const consumed = () => {
        if (completed) return;
        completed = true;
        if (disposed) return;
        pendingBytes -= bytes;
        if (paused && pendingBytes <= lowWater) {
          paused = false;
          control("resume");
        }
      };
      try { write(data, consumed); }
      catch (error) { consumed(); throw error; }
      return true;
    },
    dispose() { disposed = true; pendingBytes = 0; paused = false; },
    get pendingBytes() { return pendingBytes; },
    get paused() { return paused; },
  };
}

// SHA256 fingerprints only (base64 body), so nothing else from a reason is ever shown.
export function pinnedFingerprint(reason) {
  const match = /new host key pinned\s+(SHA256:[A-Za-z0-9+/]{16,64}=?)(?=\s|$|[.,;])/i.exec(String(reason ?? ""));
  return match ? match[1] : "";
}

// For any text that would go into the terminal itself: no C0/C1 controls or ESC sequences.
export function stripControls(text) {
  return String(text ?? "").replace(/[\x00-\x1f\x7f-\x9f]/g, "");
}

// xterm link handler policy: only absolute http(s) URLs open, in a new tab without opener/referrer.
export function safeLinkUrl(text) {
  const value = String(text ?? "").trim();
  if (!/^https?:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch { return null; }
}

// ─── Errors: a fixed vocabulary ───────────────────────────────────────────────────────────────────
// The backend's fixed failure reasons (also written to the audit log), sent as the final status reason.
export const FAILURE_REASONS = {
  unreachable: "no-answer", refused: "port-closed", auth_failed: "auth-failed", host_key_changed: "host-key-changed", denied: "denied",
  connect_timeout: "timeout", connection_failed: "failed",
};

export function classifyReason(reason) {
  const text = String(reason ?? "");
  if (!text) return "";
  const token = text.trim().toLowerCase();
  if (Object.hasOwn(FAILURE_REASONS, token)) return FAILURE_REASONS[token];
  // Key source "system" chosen but the VM's own ssh command cannot run (close code 4503); before "not installed".
  if (/ssh command is not available/i.test(text)) return "system-unavailable";
  // The VM's ssh command's lab-network guard (close code 4403).
  if (/outside the lab networks/i.test(text)) return "outside-networks";
  // "No SSH key is available: ..." (key source "vm": no usable VM account key and no Lab Manager key).
  if (/^no ssh key is available/i.test(text.trim())) return "no-key";
  if (/host key changed|host key mismatch/i.test(text)) return "host-key-changed";
  if (/not installed/i.test(text)) return "not-installed";
  if (/requires user accounts|accounts are not enabled/i.test(text)) return "no-accounts";
  if (/insecure|unencrypted|plain http|requires https/i.test(text)) return "insecure";
  if (/prohibited address|could not be (checked|resolved) safely/i.test(text)) return "target";
  if (/connection rate limit/i.test(text)) return "connect-rate";
  if (/input rate limit/i.test(text)) return "input-rate";
  if (/maximum session length|lifetime/i.test(text)) return "lifetime";
  if (/disabled/i.test(text)) return "disabled";
  if (/csrf/i.test(text)) return "csrf";
  if (/invalid terminal/i.test(text)) return "protocol";
  if (/idle/i.test(text)) return "idle";
  if (/limit|too many|maximum/i.test(text)) return "limit";
  if (/sign.?in|signed.?out|session expired|access revoked|role does not allow/i.test(text)) return "auth";
  if (/not allowed|not approved|must approve|last checked the addresses/i.test(text)) return "not-allowed";
  if (/timed out|timeout/i.test(text)) return "timeout";
  if (/generate the ssh key|has not been generated|no ssh key/i.test(text)) return "no-key";
  if (/not found/i.test(text)) return "not-found";
  if (/session ended|browser disconnected|cancelled/i.test(text)) return "ended";
  if (/did not answer|unreachable|no route to host/i.test(text)) return "no-answer";
  if (/port 22\b.*\bclosed|connection refused/i.test(text)) return "port-closed";
  if (/did not accept|permission denied|authentication failed|auth_failed/i.test(text)) return "auth-failed";
  if (/storage is busy|reservation is unavailable/i.test(text)) return "busy";
  if (/^ssh action denied$/i.test(text.trim())) return "denied";
  if (/connection failed|could not connect|refused|authentication/i.test(text)) return "failed";
  return "other";
}

export const NOT_INSTALLED_TEXT = "SSH support is not installed on the Lab Manager server. An Admin must update the Lab Manager installation on the VM so it installs the backend requirements (asyncssh).";
export const DISABLED_TEXT = "The SSH terminal is turned off in the Lab Manager settings.";
export const NO_ACCOUNTS_TEXT = "SSH terminals need user accounts (sign-in) to be enabled on Lab Manager.";
export const INSECURE_TEXT = "SSH terminals stay off until the owner sets SSH_ALLOW_INSECURE_TRANSPORT=true on the VM: Lab Manager uses plain HTTP, so keystrokes would cross the network unencrypted.";
export const NO_KEY_TEXT = "Lab Manager has no SSH key yet. An Admin must generate one in the SSH settings.";
export const SYSTEM_SSH_UNAVAILABLE_TEXT = "Lab Manager cannot run this VM's ssh command (it needs Linux and the OpenSSH client). An Admin can choose another key source in the SSH settings.";
const NOT_NOW_TEXT = "Lab Manager cannot do this right now. Wait a few seconds and try again.";

const CLOSE_CODES = {
  4400: "The terminal sent a message the server did not accept. Reconnect to start again.",
  4401: "Your sign-in session ended. Sign in again, then reconnect.",
  4403: "The terminal could not be authorized. Reload the page and try again.",
  4404: "Lab Manager does not know this server.",
  4429: "Too many SSH terminals are open. Close another terminal and try again.",
};

// How Lab Manager signs in (the SSH settings): "system" (the default) = the VM's own OpenSSH ssh command, run as the VM
// account that runs Lab Manager exactly as typing ssh in its shell (its ~/.ssh/config, ssh-agent, Kerberos tickets and
// known_hosts; the Lab Manager key and host key pins are not used); "vm" = Lab Manager reads that account's key files
// (~/.ssh/id_ed25519, id_ecdsa, id_rsa and IdentityFile lines), then the Lab Manager key; "site" = only the Lab Manager key.
export const KEY_SOURCES = ["system", "vm", "site"];
export const DEFAULT_KEY_SOURCE = "system";
export const normalizeKeySource = value => KEY_SOURCES.includes(value) ? value : "";
// A missing or unknown key source is the default ("system").
const effectiveKeySource = value => normalizeKeySource(value) || DEFAULT_KEY_SOURCE;
// The option names in the SSH settings.
export const KEY_SOURCE_LABELS = {
  system: "This VM's ssh command (same as typing ssh on the VM)",
  vm: "VM account key files",
  site: "Only the Lab Manager key",
};
export const KEY_SOURCE_HELP = {
  system: "Lab Manager runs the VM's own ssh command as the account it runs as, exactly like typing ssh on the VM: it uses that account's ~/.ssh/config, ssh-agent, Kerberos tickets and ~/.ssh/known_hosts. It never asks for a password: a server that wants one refuses the session. The Lab Manager key is not used.",
  vm: "Lab Manager reads the key files in this VM account's ~/.ssh (id_ed25519, id_ecdsa, id_rsa and IdentityFile lines in ~/.ssh/config), then offers the Lab Manager key. It does not use ssh-agent or passwords.",
  site: "Lab Manager offers only its own key. Install it on each server with the commands below.",
};
// The terminal subtitle and the Admin page's current setting.
export const KEY_SOURCE_TEXT = {
  system: "Signs in with this VM's ssh command (same as typing ssh on the VM)",
  vm: "Keys used: this VM account's SSH keys, then the Lab Manager key",
  site: "Keys used: only the Lab Manager key",
};
// The Admin's exact settings win over the status copy; a status (or config) without a known key source means the
// default ("system"). "" only when neither was loaded.
export function keySourceOf(status, config) {
  const exact = normalizeKeySource(config?.key_source) || normalizeKeySource(status?.key_source);
  if (exact) return exact;
  return (status && typeof status === "object") || (config && typeof config === "object") ? DEFAULT_KEY_SOURCE : "";
}
// The VM's ssh command cannot be used (status.system_ssh, Operator+); absent on older backends = not known to fail.
export const systemSshUnavailable = status => status?.system_ssh?.available === false;
// The backend's fixed sentence for that, as plain text.
export const systemSshReason = status =>
  typeof status?.system_ssh?.reason === "string" ? stripControls(status.system_ssh.reason).trim().slice(0, 400) : "";
export const VM_NO_KEY_TEXT = "Lab Manager has no SSH key to sign in with: the VM account that runs it has no usable key in ~/.ssh and the Lab Manager key has not been generated. An Admin can generate the Lab Manager key in the SSH settings.";
// The keys a refused sign-in tried ("vm" / "site").
const triedKeys = keySource => normalizeKeySource(keySource) === "site" ? "the Lab Manager key" : "the VM's keys or the Lab Manager key";

// What to show after a terminal closes. `reason` is the server's final status reason (or the close
// frame's reason) and is only classified, never displayed; `server`/`user`/`keySource` come from /api/ssh/status.
export function describeClose({ code, reason, opened, server, user, keySource } = {}) {
  const kind = classifyReason(reason) || (code === 4409 ? "host-key-changed" : code === 4503 ? "busy" : "");
  const who = server || "this server";
  const account = user && isPosixUser(user) ? user : "the SSH user";
  const system = effectiveKeySource(keySource) === "system";
  const fixed = {
    "no-answer": ["error", `${who} did not answer. Check that it is powered on and connected to the network.`],
    "port-closed": ["error", `Port 22 on ${who} is closed. Check that the SSH service (sshd) is running on it.`],
    "auth-failed": ["error", system
      ? `${who} did not accept the sign-in of this VM's ssh command for ${account}. On the VM, check that ssh to ${who} as ${account} signs in without any prompt when run by the account that runs Lab Manager, or choose another key source in the SSH settings.`
      : `${who} did not accept ${triedKeys(keySource)} for ${account}. Install the Lab Manager key on ${who} with the command on this page, or check the SSH user in the SSH settings.`],
    "denied": ["error", `Lab Manager did not allow this SSH session to ${who}: its address is not allowed (for example it points to the Lab Manager VM or a local address) or SSH is turned off for it. An Admin can check the server in the SSH settings.`],
    "host-key-changed": ["error", system
      ? `The host key of ${who} changed. It no longer matches the key saved for it in ~/.ssh/known_hosts of the VM account that runs Lab Manager. If the server was reinstalled, that account must remove the old line on the VM (ssh-keygen -R with the server's address), then you can reconnect. If it was not reinstalled, do not connect: someone may be intercepting the connection.`
      : `The host key of ${who} changed. If the server was reinstalled, an Admin can compare and accept the new key in the SSH settings, then you can reconnect. If it was not reinstalled, do not connect: someone may be intercepting the connection.`],
    "system-unavailable": ["error", SYSTEM_SSH_UNAVAILABLE_TEXT],
    "outside-networks": ["error", outsideNetworksText(who)],
    "not-installed": ["error", NOT_INSTALLED_TEXT],
    "busy": ["error", "Lab Manager could not open the terminal right now. Wait a few seconds, then reconnect."],
    "no-accounts": ["error", NO_ACCOUNTS_TEXT],
    "insecure": ["error", INSECURE_TEXT],
    "disabled": ["error", DISABLED_TEXT],
    "csrf": ["error", CLOSE_CODES[4403]],
    "protocol": ["error", CLOSE_CODES[4400]],
    "idle": ["info", "Closed after a period without typing. Reconnect to continue."],
    "limit": ["error", "Too many SSH terminals are open (per-user or site-wide limit). Close another terminal and try again."],
    "connect-rate": ["error", "Too many connection attempts in the last minute. Wait a minute, then reconnect."],
    "input-rate": ["error", "Input arrived faster than the allowed rate, so the session was closed. Reconnect and paste smaller pieces."],
    "lifetime": ["info", "The session reached its maximum length. Reconnect to continue."],
    "target": ["error", `Lab Manager refused to connect: the address of ${who} is not allowed or could not be checked safely (for example it points to the Lab Manager VM or a local address). Check the server's address in the Ping monitor.`],
    "auth": ["error", "Your sign-in session ended or your access changed. Sign in again, then reconnect."],
    "not-allowed": ["error", `SSH is not allowed for ${who}. An Admin can allow it in the SSH settings.`],
    "timeout": ["error", `${who} did not answer in time. Check that it is powered on and reachable on port 22.`],
    "no-key": ["error", normalizeKeySource(keySource) === "site" ? NO_KEY_TEXT : VM_NO_KEY_TEXT],
    "not-found": ["error", CLOSE_CODES[4404]],
    "ended": ["info", "The SSH session ended."],
    "failed": ["error", system
      ? `Could not open an SSH session to ${who}. Check that the server is up, that ssh to ${who} as ${account} works on the VM for the account that runs Lab Manager, and that the SSH user in the SSH settings is right.`
      : `Could not open an SSH session to ${who}. Check that the server is up, that it accepts ${triedKeys(keySource)} for ${account}, and that the SSH user in the SSH settings is right.`],
    "other": ["error", "The terminal connection was refused or closed by Lab Manager."],
  }[kind];
  if (fixed) return { tone: fixed[0], kind, text: fixed[1] };
  if (CLOSE_CODES[code]) return { tone: "error", kind: `code-${code}`, text: CLOSE_CODES[code] };
  if (!opened) return { tone: "error", kind: "unreachable", text: "Lab Manager refused the terminal connection before it started. Reload the page and try again; if it keeps failing, check the SSH settings." };
  if (code === 1000) return { tone: "info", kind: "ended", text: "The SSH session ended." };
  return { tone: "error", kind: "lost", text: "The connection to Lab Manager was lost. Reconnect to start a new session." };
}

// Terminal connection state. Every event carries the attempt number of its WebSocket, so events
// from a socket that was already replaced (Reconnect) are ignored.
// phase: idle → opening (handshake) → authorizing (CSRF sent) → connecting (SSH) → connected → closed
export const INITIAL_CONNECTION = { phase: "idle", attempt: 0, opened: false, finalReason: "", notice: "", closed: null };
export const BUSY_PHASES = ["opening", "authorizing", "connecting"];

const PINNED_NOTICE = fp => `First connection: the server's host key ${fp} is now pinned but not yet confirmed. An Admin can confirm it in the SSH settings after comparing it with the key on the server's own console.`;

export function connectionReducer(state, event) {
  if (event.type === "start") {
    return { ...INITIAL_CONNECTION, phase: "opening", attempt: event.attempt };
  }
  // Another server (or a remount) starts from scratch; the attempt counter keeps growing.
  if (event.type === "reset") return { ...INITIAL_CONNECTION, attempt: state.attempt };
  if (event.attempt !== state.attempt || state.phase === "closed") return state;
  switch (event.type) {
    case "open":
      return { ...state, opened: true, phase: state.phase === "opening" ? "authorizing" : state.phase };
    case "status":
      if (event.state === "connecting") return { ...state, phase: "connecting" };
      if (event.state === "connected") {
        const fp = pinnedFingerprint(event.reason);
        return { ...state, phase: "connected", notice: fp ? PINNED_NOTICE(fp) : state.notice };
      }
      return { ...state, finalReason: event.reason || state.finalReason };
    case "close":
      return { ...state, phase: "closed", closed: describeClose({
        code: event.code, reason: state.finalReason || event.reason, opened: state.opened, server: event.server, user: event.user,
        keySource: event.keySource }) };
    case "local-close":
      return { ...state, phase: "closed", closed: { tone: "info", kind: "local", text: "Disconnected." } };
    default:
      return state;
  }
}

// The terminal page connects by itself once, when the status says SSH is available for this server.
// A failed or missing status never auto-connects (the Connect button stays available).
export function shouldAutoConnect({ status, availability, phase, alreadyStarted }) {
  return !!status && !!availability?.enabled && phase === "idle" && !alreadyStarted;
}

// The install row of GET /api/ssh/key for one server (matched by id, then by name).
export function installRowFor(keyData, server) {
  const rows = Array.isArray(keyData?.install) ? keyData.install : [];
  const valid = rows.filter(row => row && typeof row.command === "string" && row.command);
  if (!server) return null;
  return valid.find(row => server.key && row.key === server.key)
    || valid.find(row => !row.key && server.name && row.server === server.name) || null;
}

// navigator.clipboard where the page may use it (HTTPS/localhost); on plain HTTP a temporary selection
// with execCommand("copy"). Returns true when the text was copied.
export async function copyText(text, { nav = globalThis.navigator, win = globalThis.window, doc = globalThis.document } = {}) {
  try {
    if (nav?.clipboard?.writeText && win?.isSecureContext) { await nav.clipboard.writeText(text); return true; }
  } catch {}
  if (!doc?.createElement || !doc.body) return false;
  const area = doc.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.setAttribute("aria-hidden", "true");
  area.style.position = "fixed"; area.style.top = "0"; area.style.left = "0"; area.style.opacity = "0";
  const previous = doc.activeElement;
  doc.body.appendChild(area);
  area.select();
  let ok = false;
  try { ok = !!doc.execCommand("copy"); } catch {}
  area.remove();
  try { if (previous && typeof previous.focus === "function") previous.focus(); } catch {}
  return ok;
}

// REST errors from sshApi, in plain English for the Admin page and dialogs.
export function httpErrorText(err, { accountMode } = {}) {
  if (!err) return "";
  if (err.network) return "Lab Manager did not answer. Check the connection and try again.";
  const detail = err.detail || "";
  const kind = classifyReason(detail);
  if (kind === "no-accounts") return NO_ACCOUNTS_TEXT;
  if (kind === "insecure") return INSECURE_TEXT;
  // What Lab Manager itself lacks, or its own words; a proxy in front of it sends none.
  if (err.status >= 500) return { disabled: DISABLED_TEXT, "not-installed": NOT_INSTALLED_TEXT, "system-unavailable": SYSTEM_SSH_UNAVAILABLE_TEXT, busy: NOT_NOW_TEXT }[kind] || detail || NOT_NOW_TEXT;
  switch (err.status) {
    case 401: return accountMode === "legacy" ? NO_ACCOUNTS_TEXT : "Your session has expired. Sign in again.";
    case 403: return detail || "Your role does not allow this action.";
    case 404: return detail && detail !== "Not Found" ? detail : "SSH is not available on this Lab Manager version.";
    case 409: case 412: return "These SSH settings changed in another window. The page reloaded them; review and try again.";
    case 428: return "Lab Manager needs the current values to confirm this change. Reload the page and try again.";
    case 429: return detail || "Too many attempts. Wait a few minutes and try again.";
    case 400: case 422: return detail || "The request was rejected.";
    default: return detail || err.message || "The request failed.";
  }
}

// ─── Host keys (M1: pins are confirmed by an Admin; a changed key needs "accept") ─────────────────
// Returns { state: "none" | "unconfirmed" | "confirmed" | "changed", pinned, offered }.
export function hostKeyState(server) {
  const hk = server?.host_key;
  if (hk && typeof hk === "object") {
    const pinned = typeof hk.fingerprint === "string" ? hk.fingerprint : "";
    const offered = typeof hk.offered_fingerprint === "string" ? hk.offered_fingerprint : "";
    if (offered && offered !== pinned) return { state: "changed", pinned, offered };
    if (pinned) return { state: hk.confirmed ? "confirmed" : "unconfirmed", pinned, offered: "" };
    return { state: "none", pinned: "", offered: "" };
  }
  // Older status: only "a key is pinned"; it was never confirmed by an Admin.
  if (server?.host_key_known === true) return { state: "unconfirmed", pinned: "", offered: "" };
  return { state: "none", pinned: "", offered: "" };
}

// ─── SSH button availability ──────────────────────────────────────────────────────────────────────
// The backend reports `available` (enabled and transport allowed) with a `blocked_reason`; older
// builds only report insecure_transport_allowed, which matters on a plain-HTTP page.
export function transportBlocked(status, protocol) {
  if (!status) return false;
  if (typeof status.available === "boolean") {
    return !status.available && status.enabled !== false && (status.transport_allowed === false || classifyReason(status.blocked_reason) === "insecure");
  }
  return protocol !== "https:" && status.insecure_transport_allowed === false;
}

// Returns { enabled, reason, server }; `reason` is the tooltip and accessible description.
export function sshAvailability({ status, error, loading, name, accountMode, protocol }) {
  if (accountMode === "legacy") return { enabled: false, reason: NO_ACCOUNTS_TEXT };
  if (!serverKey(name)) return { enabled: false, reason: "Not a server name." };
  if (!status) {
    if (error) return { enabled: false, reason: `SSH status could not load: ${httpErrorText(error, { accountMode })}` };
    return { enabled: false, reason: loading === false ? "SSH status is not loaded." : "Checking whether SSH is available." };
  }
  if (status.enabled === false) return { enabled: false, reason: DISABLED_TEXT };
  if (status.installed === false) return { enabled: false, reason: NOT_INSTALLED_TEXT };
  if (transportBlocked(status, protocol)) return { enabled: false, reason: INSECURE_TEXT };
  // Only "site" needs the Lab Manager key: "system" (the default, also for a status without key_source) runs the VM's
  // ssh command and "vm" can sign in with the VM account's key files before the Lab Manager key exists.
  const keySource = keySourceOf(status);
  if (keySource === "system" && systemSshUnavailable(status)) return { enabled: false, reason: SYSTEM_SSH_UNAVAILABLE_TEXT };
  if (!status.key_exists && keySource === "site") return { enabled: false, reason: NO_KEY_TEXT };
  const server = findServer(status.servers, name);
  if (!server) return { enabled: false, reason: `Lab Manager does not know an address for ${name} yet.` };
  const label = server.name || name;
  if (server.allowed === false) return { enabled: false, server, reason: notAllowedText(server, label) };
  // With "system" the VM account's known_hosts checks host keys; Lab Manager's pins are not used.
  if (keySource !== "system" && hostKeyState(server).state === "changed") return { enabled: false, server, reason: `The host key of ${label} changed. An Admin must check and accept the new key in the SSH settings.` };
  const target = server.user && (server.approved_host || server.host) ? ` as ${server.user}@${server.approved_host || server.host}` : "";
  return { enabled: true, server, reason: `Open an SSH terminal to ${label}${target} (new tab)` };
}

// ─── Admin settings ───────────────────────────────────────────────────────────────────────────────
// Same rule as the backend: lowercase POSIX user names, at most 32 characters.
export const USER_RULE = "Use small letters, digits, _ or -, starting with a letter, at most 32 characters.";
export function isPosixUser(name) {
  return typeof name === "string" && name === name.trim() && /^[a-z_][a-z0-9_-]{0,31}$/.test(name);
}

// The backend has the opt-in list (H4) when its status rows report `allowed`.
export function hasOptIn(status) {
  return (status?.servers || []).some(s => s && typeof s.allowed === "boolean");
}

// Per-server user overrides. Prefers the explicit map; otherwise derives it from each row's
// effective user (an override equal to the default cannot be told apart and is not kept).
export function overridesFromStatus(status) {
  if (!status) return {};
  const explicit = status.per_server_user;
  if (explicit && typeof explicit === "object" && !Array.isArray(explicit)) {
    return Object.fromEntries(Object.entries(explicit).filter(([, v]) => typeof v === "string" && v));
  }
  const def = status.default_user || "";
  return Object.fromEntries((status.servers || [])
    .filter(s => s?.key && typeof s.user === "string" && s.user && s.user !== def)
    .map(s => [s.key, s.user]));
}

// ─── "Allow every server with an address" (auto_allow) ───────────────────────────────────────────
// status.servers[].approval: "explicit" (an Admin allowed it), "auto" (allowed by "allow every server"),
// "denied" (an Admin turned it off; wins over everything), "skipped" (its saved address could not be used),
// "address_changed" (allowed for an older address) or "none". With the VM's ssh command ("system") every server is
// allowed automatically ("auto") unless an Admin turned it off, its address is outside the lab networks ("outside")
// or the VM cannot find its address ("unresolved").
export const APPROVAL_LABELS = {
  explicit: "Allowed", auto: "Allowed (every server)", denied: "Turned off", skipped: "No usable address",
  address_changed: "Needs address check", none: "Not allowed",
  outside: "Outside the lab networks", unresolved: "Address not found",
};
// Not allowed because of the server's address (listed under Allowed networks; a tick cannot allow them).
export const ADDRESS_SKIP_STATES = ["skipped", "outside", "unresolved"];
export const outsideNetworksText = label => `${label} is outside the lab networks, so Lab Manager does not open SSH to it. The owner can add its network to SSH_ALLOWED_NETWORKS on the VM.`;

// Why the terminal cannot open for a server the status reports as not allowed (fixed sentences only).
export function notAllowedText(server, label = server?.name || "this server") {
  // The lab-network guard of the VM's ssh command: fixed sentences.
  if (server?.approval === "outside") return outsideNetworksText(label);
  if (server?.approval === "unresolved") return `Lab Manager cannot find an IP address for ${label}. Give ${label} its IP address in the Ping monitor (or fix its DNS name).`;
  // The backend's own sentence (Operator+) is exact, e.g. an alias of a turned-off host or a server the Admin's
  // "Check addresses again" pass has not seen yet; shown as plain text, never as markup.
  const own = typeof server?.not_allowed_reason === "string" ? stripControls(server.not_allowed_reason).trim().slice(0, 400) : "";
  if (own) return own;
  switch (server?.approval) {
    case "denied": return `An Admin turned SSH off for ${label}. An Admin can allow it again in the SSH settings.`;
    case "skipped": return `Lab Manager cannot use the saved address of ${label}: the VM cannot resolve it, or it points to a local or VM address. Give ${label} its IP address in the Ping monitor (or fix its DNS name).`;
    case "address_changed": return `The address of ${label} changed. An Admin must allow it again in the SSH settings.`;
    default: return `SSH is not allowed for ${label}. An Admin can allow it in the SSH settings.`;
  }
}

// The backend supports "allow every server" when its status or config reports the flag.
export const supportsAutoAllow = (status, config) =>
  typeof config?.auto_allow === "boolean" || typeof status?.auto_allow === "boolean";

// Editable copy of the saved settings:
// { default_user, auto_allow, servers: { key: { allowed, approved_host, user, explicit, denied } } }.
// `explicit`: the server is in the Admin's own list (targets); `denied`: an Admin turned it off.
// `config` (Admin: GET /api/ssh/config) gives the exact per-server users, approvals and turned-off servers.
export function formFromStatus(status, config) {
  const exact = !!(config && typeof config === "object" && config.per_server_user && typeof config.per_server_user === "object");
  const overrides = exact ? overridesFromStatus({ per_server_user: config.per_server_user }) : overridesFromStatus(status);
  const targets = exact && config.targets && typeof config.targets === "object" ? config.targets : null;
  const deniedList = exact && Array.isArray(config.denied) ? config.denied : null;
  const autoAllow = exact && typeof config.auto_allow === "boolean" ? config.auto_allow : status?.auto_allow === true;
  const servers = {};
  for (const s of status?.servers || []) {
    if (!s?.key) continue;
    const denied = deniedList ? deniedList.includes(s.key) : s.approval === "denied";
    const explicit = !denied && (targets ? typeof targets[s.key] === "string" && !!targets[s.key]
      : s.approval ? s.approval === "explicit" || s.approval === "address_changed" : s.allowed === true);
    // Auto-allowed servers follow the backend's verdict (it alone checks the address).
    const allowed = !denied && (explicit || (autoAllow && s.allowed === true));
    const approved = explicit ? (targets ? targets[s.key] : s.approved_host || "") : "";
    servers[s.key] = { allowed, approved_host: approved, user: overrides[s.key] || "", explicit, denied };
  }
  return { default_user: (exact && config.default_user) || status?.default_user || "", auto_allow: autoAllow, servers };
}

// The form change for ticking/unticking "Allow SSH" on one server. With "allow every server" on, unticking
// turns SSH off for that server (an explicit "not allowed") and ticking removes that; without it, ticking adds
// the server (to its saved host) to the Admin's list and unticking removes it.
export function allowChange(entry, on, { autoAllow = false, host = "" } = {}) {
  const current = { allowed: false, approved_host: "", user: "", explicit: false, denied: false, ...entry };
  if (autoAllow) {
    return on ? { ...current, allowed: true, denied: false }
      : { ...current, allowed: false, denied: true, explicit: false, approved_host: "" };
  }
  return on ? { ...current, allowed: true, explicit: true, denied: false, approved_host: current.approved_host || host }
    : { ...current, allowed: false, explicit: false, approved_host: "" };
}

// Approved hosts are compared like the backend does after normalisation (case-insensitive).
export const sameHost = (a, b) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();

// Validates the form for PUT /api/ssh/config. Blank users mean "use the default" and are dropped;
// servers that disappeared are dropped; a server in the Admin's list keeps its approved host (or approves
// the currently discovered one when it is newly added). Hosts never come from free text.
// `autoAllow` (a boolean, when the backend supports "allow every server") is the saved mode the form was edited in;
// the turned-off servers are then sent as `denied`. With it on, an Admin approval whose host moved is dropped: the
// server is covered by its saved host. auto_allow and key_source are saved only by their own switches, never here,
// so a form opened before one of them changed cannot switch it back.
export function buildConfigPayload(form, servers, { optIn = false, autoAllow } = {}) {
  const errors = {};
  const def = String(form?.default_user ?? "").trim();
  if (!isPosixUser(def)) errors.default_user = USER_RULE;
  const auto = typeof autoAllow === "boolean";
  const per = {};
  const allowed = {};
  const denied = [];
  for (const s of servers || []) {
    if (!s?.key) continue;
    const entry = form?.servers?.[s.key] || {};
    const user = String(entry.user ?? "").trim();
    if (user) {
      if (isPosixUser(user)) per[s.key] = user;
      else errors[s.key] = USER_RULE;
    }
    if (auto && entry.denied) { denied.push(s.key); continue; }
    // Older forms have no `explicit` flag: every allowed server is in the Admin's list.
    const listed = entry.allowed && (entry.explicit ?? true);
    if (optIn && listed) {
      const host = entry.approved_host || s.host || "";
      const moved = !!(s.host && !sameHost(host, s.host));
      if (!host) errors[`${s.key}:host`] = "Lab Manager has no address for this server.";
      else if (moved && autoAllow === true) continue;
      else if (moved) errors[`${s.key}:host`] = "The address of this server changed. Approve the new address, or turn SSH off for this server.";
      else allowed[s.key] = host;
    }
  }
  const payload = { default_user: def, per_server_user: per, ...(optIn ? { allowed } : {}), ...(optIn && auto ? { denied } : {}) };
  return { ok: Object.keys(errors).length === 0, errors, payload };
}

export const EVENT_LABELS = {
  terminal: "Terminal", key_generated: "Key generated", key_rotated: "Key replaced", config_updated: "Settings saved",
  host_key_accepted: "Host key accepted", sessions_revoked: "Sessions ended", denied: "Denied",
  auto_allow_on: "Every server allowed", auto_allow_off: "Allow every server turned off", key_source_changed: "Key source changed",
  connect_failed: "Could not connect",
};
export const END_REASON_LABELS = {
  remote_closed: "Session ended", browser_disconnected: "Browser closed", idle_timeout: "Idle timeout", session_expired: "Signed out or ended by an Admin",
  lifetime_limit: "Maximum length", disabled: "SSH turned off", host_key_changed: "Host key changed", connect_timeout: "Connection timed out",
  connection_failed: "Connection failed", invalid_message: "Invalid message", input_rate_limit: "Input rate limit", cancelled: "Cancelled",
  denied: "Denied", service_interrupted: "Service restarted", admin_action: "",
  unreachable: "No answer", refused: "Port 22 closed", auth_failed: "Keys not accepted",
};
export const eventLabel = event => EVENT_LABELS[event] || (event ? String(event) : "Terminal");
// "" when there is nothing to say.
export const endReasonLabel = reason => (reason ? END_REASON_LABELS[reason] ?? String(reason) : "");

// Which key signed a terminal in (audit: key type and key file name only, never key material or a path). Rows of the
// "system" key source have no key name or type: Lab Manager does not know which key the VM's ssh command used.
// Key file names, incl. "config:<name>" for IdentityFile keys from the VM account's SSH config (never paths).
const KEY_TEXT = /^[A-Za-z0-9@._+:-]{1,72}$/;
export function sessionKeyLabel(row) {
  const name = typeof row?.key_name === "string" && KEY_TEXT.test(row.key_name) ? row.key_name : "";
  const type = typeof row?.key_type === "string" && KEY_TEXT.test(row.key_type) ? row.key_type : "";
  if (name || type) return [name, type].filter(Boolean).join(", ");
  const source = normalizeKeySource(row?.key_source);
  return source === "system" ? "VM ssh command" : source === "vm" ? "VM account keys" : source === "site" ? "Lab Manager key" : "";
}

// The VM account's default keys as the SSH settings list them (GET /api/ssh/config `vm_keys`): the key files that exist,
// by file name, with the key type, whether Lab Manager can use it and why not when known. A bare file name
// (string) is accepted too; `usable` is then unknown (null). Anything else is dropped.
export function vmKeyRows(config) {
  const rows = Array.isArray(config?.vm_keys) ? config.vm_keys : [];
  return rows.map(row => typeof row === "string" ? { name: row } : row)
    .filter(row => row && typeof row.name === "string" && KEY_TEXT.test(row.name)).slice(0, 24).map(row => ({
      name: row.name,
      type: typeof row.type === "string" && KEY_TEXT.test(row.type) ? row.type : "",
      usable: typeof row.usable === "boolean" ? row.usable : null,
      reason: typeof row.reason === "string" ? row.reason.slice(0, 200) : "",
    }));
}

export function normalizeSessions(data) {
  const list = Array.isArray(data) ? data : Array.isArray(data?.sessions) ? data.sessions : [];
  return list.filter(s => s && typeof s === "object");
}

// Seconds, milliseconds or ISO text → milliseconds (null when unknown).
export function toMillis(value) {
  if (value == null || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) return value < 1e12 ? value * 1000 : value;
  const parsed = Date.parse(String(value).replace(" ", "T"));
  return Number.isNaN(parsed) ? null : parsed;
}

// "" when the size is not known.
export function formatBytes(n) {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

// ─── Shared status store (one request for every SSH button on the page) ───────────────────────────
export const STATUS_MAX_AGE = 60_000;

export function createStatusStore(load = sshApi.status, now = () => Date.now()) {
  let snapshot = { data: null, error: null, loading: false, at: 0 };
  const listeners = new Set();
  let seq = 0;
  let inflight = null;
  const emit = next => { snapshot = next; for (const listener of [...listeners]) listener(); };
  function refresh({ force = false } = {}) {
    if (inflight && !force) return inflight;
    const id = ++seq;
    emit({ ...snapshot, loading: true });
    const run = Promise.resolve().then(load).then(
      data => { if (id === seq) emit({ data, error: null, loading: false, at: now() }); },
      error => { if (id === seq) emit({ data: snapshot.data, error, loading: false, at: now() }); },
    ).finally(() => { if (inflight === run) inflight = null; });
    inflight = run;
    return run;
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      if (!inflight && now() - snapshot.at > STATUS_MAX_AGE) refresh();
      return () => listeners.delete(listener);
    },
    refresh,
  };
}

export const sshStatusStore = createStatusStore();
