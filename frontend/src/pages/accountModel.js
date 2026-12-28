// Users, roles, engineers and what a person sets for themselves. Pure: no React, no DOM, no requests. Used by
// pages/AccountPages.jsx, EngineersView.jsx and HelpPage.jsx; tests: __tests__/account-model.test.js.

const text = value => (value == null ? "" : String(value).trim());
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

// ── roles ── (backend/app/accounts.py required_role). Each role may also do what the one before it may.
export const ROLES = [
  { id: "Viewer", may: "Sees everything, changes nothing.", you: "You see everything and change nothing." },
  { id: "Operator", may: "Also switches outlets, opens consoles, adds and moves servers, and edits units, names and owners.",
    you: "You can switch outlets, open consoles, add and move servers, and edit units, names and owners." },
  { id: "Admin", may: "Also manages PDUs, KVMs and racks, deletes servers, and manages users, engineers, SSH and the assistant.",
    you: "You can do everything on this site." },
];
export const roleYou = role => ROLES.find(r => r.id === role)?.you || "";

// ── what a person sets for themselves ──
// The pages one can start with, in the words of the bar. The ids are the server's (accounts.py Preferences.start_page):
// "dashboard" and "racks" are from before the Lab page, and both open it now.
const PAGES = [["dashboard", "Lab"], ["inventory", "Equipment"], ["power", "Power"], ["consoles", "Consoles"], ["scan", "Scan & Track"], ["monitoring", "Ping monitor"]];
// Pages the server does not take as a start page yet; take a name out here when accounts.py lists it.
export const NOT_YET = ["scan"];
export const START_PAGES = PAGES.filter(([id]) => !NOT_YET.includes(id));
// What a stored value opens today, as one of the choices.
export const startPageOf = stored => (START_PAGES.some(([id]) => id === stored) ? stored : "dashboard");

export const REFRESH_SECONDS = [5, 15, 30, 60];

// What PUT /api/me/preferences takes, from the stored preferences and what was chosen here. A stored start page that
// opens the chosen one stays as it is; the two settings of the old pages go back as they were stored.
export function preferencesBody(stored, { startPage, refresh }) {
  return {
    start_page: startPageOf(stored?.start_page) === startPage && stored?.start_page ? stored.start_page : startPage,
    refresh_seconds: Number(refresh),
    confirm_power: stored?.confirm_power !== false,
    compact_racks: stored?.compact_racks === true,
  };
}

// ── a new user ──
const USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/;                 // accounts.py AccountFields.username_valid
export const usernameError = value => (USERNAME.test(text(value).toLowerCase()) ? ""
  : "Use 3 to 32 letters, digits, dots, dashes or underscores. The first one is a letter or a digit.");

// "Limor Romano" -> "lromano", and "lromano2" when that one is taken; "" when the name gives none (a Hebrew name).
export function suggestUsername(name, taken = []) {
  const words = text(name).normalize("NFKD").toLowerCase().split(/\s+/).map(word => word.replace(/[^a-z0-9]/g, "")).filter(Boolean);
  const base = (words.length > 1 ? words[0][0] + words[words.length - 1] : words[0] || "").slice(0, 28);
  if (base.length < 3) return "";
  const used = new Set(taken.map(name => text(name).toLowerCase()));
  for (let n = 1; ; n++) if (!used.has(n === 1 ? base : `${base}${n}`)) return n === 1 ? base : `${base}${n}`;
}

// A temporary password that can be read out: three groups of four, without the letters and digits that look alike.
const CHARS = "abcdefghjkmnpqrstuvwxyz23456789";
export function makePassword(random = size => crypto.getRandomValues(new Uint8Array(size))) {
  const fair = 256 - 256 % CHARS.length;
  let out = "";
  while (out.length < 12) for (const byte of random(24)) if (byte < fair && out.length < 12) out += CHARS[byte % CHARS.length];
  return out.match(/.{4}/g).join("-");
}

// What the new colleague needs, as text to send privately.
export const signInText = ({ address, username, password }) => ["Lab Manager, Lab 204", `Address: ${address}`, `Username: ${username}`,
  `Temporary password: ${password}`, "You choose your own password when you first sign in."].join("\n");

// ── the list of users ──
export function usersNote(users) {
  const count = role => users.filter(u => u.role === role).length, off = users.filter(u => !u.enabled).length;
  const roles = ["Admin", "Operator", "Viewer"].filter(count).map(role => many(count(role), role));
  const list = roles.length > 1 ? `${roles.slice(0, -1).join(", ")} and ${roles[roles.length - 1]}` : roles.join("");
  return `${many(users.length, "user")}: ${list}.${off ? ` ${off} ${off === 1 ? "is" : "are"} disabled.` : ""}`;
}
export const userStatus = user => (user.enabled ? "Active" : "Disabled");
// Every word must be found in the name, the username, the e-mail address, the role or the status.
export function filterUsers(users, q) {
  const words = text(q).toLowerCase().split(/\s+/).filter(Boolean);
  return users.filter(u => { const own = [u.name, u.username, u.email, u.role, userStatus(u)].join(" ").toLowerCase(); return words.every(word => own.includes(word)); });
}

// The user a question showed against the list read again when it is answered: a refusal text, or null when unchanged.
export function userChanged(shown, list) {
  const now = (Array.isArray(list) ? list : []).find(u => u.id === shown.id);
  if (!now) return `${shown.username} is no longer a user. Nothing was changed.`;
  if (now.username !== shown.username || now.role !== shown.role || now.enabled !== shown.enabled)
    return `${shown.username} was changed by someone else meanwhile (now ${now.role}, ${now.enabled ? "active" : "disabled"}). Nothing was changed; close this and try again.`;
  return null;
}

// The question before each change of an account. u: the user as the page shows it; role: the new role.
export function userQuestion(change, u, role = "") {
  switch (change) {
    case "sessions": return { title: `End every session of ${u.username}?`, action: "End sessions", impact: "They are signed out on every browser and device and can sign in again with their password." };
    case "role": return { title: `Change ${u.username} from ${u.role} to ${role}?`, action: "Change role", tone: "primary", impact: "Their sessions will end." };
    case "disable": return { title: `Disable ${u.username}?`, action: "Disable", impact: "Their sessions will end and they cannot sign in until an administrator enables the account again." };
    case "enable": return { title: `Enable ${u.username}?`, action: "Enable", tone: "primary", impact: "They can sign in again with their current password." };
    case "password": return { title: `Reset the password for ${u.username}?`, action: "Reset password", impact: "Their sessions will end." };
    case "remove": return { title: `Remove ${u.username}?`, action: "Remove", impact: "The account is deleted and its sessions end; they can no longer sign in." };
    default: throw new Error(`No question for ${change}`);
  }
}
// The account a question is about, as the page shows it.
export const userTarget = u => `${u.name} (${u.username}), ${u.role}, ${userStatus(u)}`;

// ── dates ── (seconds, as the accounts API sends them; English and 24 hours whatever the browser's language is)
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = n => String(n).padStart(2, "0");
export function dayText(seconds) {
  if (!seconds) return "";
  const at = new Date(seconds * 1000);
  return `${at.getDate()} ${MONTHS[at.getMonth()]} ${at.getFullYear()}`;
}
export function whenText(seconds, now = Date.now()) {
  if (!seconds) return "Never";
  const at = new Date(seconds * 1000), today = new Date(now), time = `${two(at.getHours())}:${two(at.getMinutes())}`;
  const midnight = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(today) - midnight(at)) / 86400000);
  if (days === 0) return `Today ${time}`;
  if (days === 1) return `Yesterday ${time}`;
  return `${at.getDate()} ${MONTHS[at.getMonth()]}${at.getFullYear() === today.getFullYear() ? "" : ` ${at.getFullYear()}`} ${time}`;
}

// ── engineers ──
// The rows of the Engineers page: every engineer of the list with what they own, then the owners that servers and units
// have and the list does not (a name typed before the list existed), with their keys in the owner map.
//   servers: [{ key, name, owner }]; units: [{ id, name, owner }]; owners: { asset key: name } (GET /api/opt-owners)
export function engineerRows({ engineers, servers = [], units = [], owners = null }) {
  const row = (name, more) => ({ name, servers: servers.filter(s => s.owner === name), units: units.filter(u => u.owner === name), ...more });
  const listed = new Set(engineers.map(e => e.name));
  const others = [...new Set(Object.values(owners || {}).map(text).filter(name => name && !listed.has(name)))].sort((a, b) => a.localeCompare(b));
  return [
    ...engineers.map(e => row(e.name, { id: e.id, active: e.active !== false, listed: true })),
    ...others.map(name => row(name, { id: `owner:${name}`, active: true, listed: false, assets: Object.keys(owners).filter(key => text(owners[key]) === name) }))
      .filter(r => r.servers.length || r.units.length),
  ];
}
// The units with an owner of their own: on a floor or shelf without a server, or on the rack level. A unit beside a
// server belongs to that server's owner (unitOwner.js), so the server says it. map: map/mapModel.js buildMap.
export function ownUnits(map, owners) {
  const alone = [...map.racks, ...map.storages].flatMap(place => [...place.floors.filter(floor => !floor.server).flatMap(floor => floor.slot), ...place.other]);
  return alone.filter(entry => entry.kind === "unit").map(entry => ({ id: entry.id, name: entry.name, owner: text(owners?.[`item:${entry.id}`]) })).filter(unit => unit.owner);
}
export function filterEngineers(rows, q) {
  const words = text(q).toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter(r => { const own = [r.name, engineerStatus(r), ...r.servers.map(s => s.name), ...r.units.map(u => u.name)].join(" ").toLowerCase(); return words.every(word => own.includes(word)); });
}
export const engineerStatus = row => (!row.listed ? "Not in the list" : row.active ? "Active" : "Inactive");
export function engineersNote(engineers) {
  const active = engineers.filter(e => e.active !== false).length, off = engineers.length - active;
  return `${many(active, "engineer")} can be chosen as an owner${off ? `, ${off} ${off === 1 ? "is" : "are"} inactive` : ""}. An engineer does not need an account on this site.`;
}
// Two names that differ only in spaces or capitals are one engineer (backend/app/engineers.py name_key).
export const sameName = (a, b) => text(a).replace(/\s+/g, " ").toLowerCase() === text(b).replace(/\s+/g, " ").toLowerCase();
