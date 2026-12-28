// What the assistant's panel knows beside the conversation itself: the page a question is about, the things an answer
// names and what they are now, the drafts it offered, how full the question field is. Pure: no React, no DOM.
import { bidiSegments, cleanContext, draftFromRecommendation, knownRacks, safeId } from "../../api/assistant.js";
import { changeRows, movedPositions } from "../../api/assistantActions.js";
import { serverIdentity } from "../../api/locations.js";
import { isStorageRack } from "../racks/floors.js";
import { deviceTrouble, floorKey, isDefaultName } from "../../map/mapModel.js";
import { windowSearch } from "../../window/windowUrl.js";

const text = value => (value == null ? "" : String(value).trim());
const list = value => (Array.isArray(value) ? value : []);

// ── words ──
// The site's own texts (api/assistant*.js) join their parts with dashes and dots; in the panel a comma does it, and
// "PDU-05 · 13" in a list of outlets is an outlet; a prefix has a hyphen before a number or a Latin word, not before a
// Hebrew one ("ל־שקע אחד"); one PDU is one ("PDU אחד ... בהם"). Never used on what the server or the model wrote.
export const tidy = value => (value == null ? "" : String(value)).replace(/ · (?=\d+[,.])/g, " שקע ").replace(/\s+[—–·]\s+/g, ", ").replace(/!(?=\s|$)/g, ".").replace(/(^|\s)([בהוכלמש])[־-](?=[א-ת])/g, "$1$2")
  .replace(/(PDU אחד [^.]*) בהם /g, "$1 בו ");
// A button says what it does, without dots after it.
export const buttonText = value => tidy(value).replace(/\s*(?:…|\.\.\.)$/, "");
export const count = (n, one, more) => (n === 1 ? one : `${n} ${more}`);
// "PDU PDU-Rack-04" says it twice.
export const named = (word, name) => (!word || text(name).toLowerCase().startsWith(word.toLowerCase()) ? text(name) : `${word} ${text(name)}`);
export const placeText = (rack, floor) => (!rack ? "" : !floor ? rack : `${rack}, ${isStorageRack(rack) ? "מדף" : "קומה"} ${floor}`);

export const KIND_WORDS = { server: "שרת", pdu: "PDU", kvm: "KVM", rack: "ארון", item: "פריט", incident: "תקלה", maintenance: "תחזוקה", work_item: "משימה" };

// The equipment of a work item as plain words: "שרת Opt94, PDU-Rack-04".
export const gearText = refs => list(refs).map(r => named(KIND_WORDS[r?.kind], r?.label || r?.id)).filter(Boolean).join(", ");

// ── the page a question is about ──
// The Lab page shows what the old Racks page did, and the server knows it by that name.
const SERVER_TABS = { lab: "racks" };
const PAGE_WORDS = { inventory: "ציוד", power: "חשמל", consoles: "קונסולות", pxe: "התקנה מרחוק", scan: "סריקה", monitoring: "ניטור", twin: "תאום תלת־ממדי",
  admin: "ניהול", changelog: "מה חדש", account: "חשבון" };
export const pageContext = context => (context && typeof context === "object" && SERVER_TABS[context.tab] ? { ...context, tab: SERVER_TABS[context.tab] } : context || null);

// What the question field says the question is about: { kind, word, name } or null. The whole lab is the default, so
// the Lab page alone says nothing, and then nothing is sent either.
export function contextChip(context, { lab = null, devices = [] } = {}) {
  const c = cleanContext(context);
  if (!c) return null;
  const { kind, id } = c.detail || (c.rack ? { kind: "rack", id: c.rack } : {});
  if (kind) {
    const name = kind === "server" ? lab?.byKey?.get(id.toLowerCase())?.name
      : kind === "item" ? unitPlace(lab, id)?.name
      : kind === "rack" ? id : list(devices).find(d => String(d?.id) === id)?.name;
    return { kind, word: KIND_WORDS[kind], name: text(name) || id };
  }
  return PAGE_WORDS[c.tab] ? { kind: "page", word: "עמוד", name: PAGE_WORDS[c.tab] } : null;
}

export const EXAMPLES = ["מה נפל במעבדה?", "מה לבדוק קודם?", "אילו רכיבים מושפעים מתקלה במתג?", "איפה אפשר להוסיף שרת חדש?"];
// Four questions for an empty conversation; with something selected the first one is about it.
export const suggestions = chip => (chip && chip.kind !== "page" ? [`מה המצב של ${named(chip.word, chip.name)}?`, ...EXAMPLES.slice(0, 3)] : EXAMPLES);

// ── the names the site can open ──
// Map of a lower-case name -> { kind, id, name }: the servers, PDUs, KVMs and racks that exist now, by their exact name.
// Nothing is guessed: a name the site does not know stays text.
export function knownThings({ lab = null, devices = [] } = {}) {
  const things = new Map();
  const add = (name, thing) => { const key = text(name).toLowerCase(); if (key.length > 2 && /[a-z]/.test(key) && !things.has(key)) things.set(key, thing); };
  for (const d of list(devices)) {
    if ((d?.kind !== "pdu" && d?.kind !== "kvm") || !safeId(d.id)) continue;
    const thing = { kind: d.kind, id: d.id, name: text(d.name) || String(d.id) };
    add(d.name, thing); add(d.id, thing);
  }
  for (const rack of new Set([...list(lab?.racks).map(r => r.name), ...list(lab?.storages).map(r => r.name), ...knownRacks(devices)])) add(rack, { kind: "rack", id: rack, name: rack });
  for (const s of list(lab?.servers)) { const thing = { kind: "server", id: s.key, name: s.name }; add(s.name, thing); add(s.key, thing); }
  return things;
}

const inWord = c => c != null && /[A-Za-z0-9_]/.test(c);
// find(text) -> [{ from, to, thing }]: whole names only. "Rack-01" is not found in "PDU-Rack-01", "opt20" not in "opt207",
// "Opt94" not in "opt94.lab.example".
export function nameFinder(things) {
  const names = [...(things?.keys() || [])].sort((a, b) => b.length - a.length).map(name => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!names.length) return () => [];
  const pattern = new RegExp(names.join("|"), "gi");
  return value => {
    const hits = [], line = String(value ?? "");
    pattern.lastIndex = 0;
    for (let m = pattern.exec(line); m; m = pattern.exec(line)) {
      const from = m.index, to = from + m[0].length;
      const joined = (before, beside) => inWord(before) || ((before === "-" || before === ".") && inWord(beside));
      if (joined(line[from - 1], line[from - 2]) || joined(line[to], line[to + 1])) { pattern.lastIndex = from + 1; continue; }
      hits.push({ from, to, thing: things.get(m[0].toLowerCase()) });
    }
    return hits;
  };
}

// The direction of what a person or the model wrote: Hebrew as soon as it has one Hebrew letter ("Opt94 לא עונה" too),
// and while there is nothing yet.
const HEBREW = /[\u0590-\u05FF]/, LATIN = /[A-Za-z]/;
export const textDir = value => (LATIN.test(value || "") && !HEBREW.test(value) ? "ltr" : "rtl");

// bidiSegments keeps Latin words that follow each other in one piece, also over a comma. Inside a Hebrew sentence that
// turns the order of two names around ("Rack-01, opt40") and gives a number to the wrong word ("2 PDU, 5 שקעים",
// "PDU-Rack-05 16 שקעים"), so there the piece is cut; a number of PDUs or KVMs is read in the Hebrew order like every
// other number of things. "9 W" keeps its number, and "2026-12-28 10:38" is one piece.
const NUMBER = /^[\d.,:/%]+$/, PLAIN_WORD = /^[a-z][a-z'-]*$/, ADDRESS = /^\d{1,3}(?:\.\d{1,3}){3}$/, COUNTED = /^(?:PDU|KVM)s?$/;
const WHEN = /(\d{4}-\d{2}-\d{2}(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?)/;
const isName = word => LATIN.test(word) && /\d/.test(word);
const apart = (before, sep, after) => (/[,;]/.test(sep) ? !(PLAIN_WORD.test(before) && PLAIN_WORD.test(after))
  : (NUMBER.test(before) && (isName(after) || COUNTED.test(after))) || (isName(before) && NUMBER.test(after)));
// An English sentence inside a Hebrew one (what a device answered) is one piece, with its colons and parentheses.
function englishIn(stretch) {
  if (stretch.split(/[^\w-]+/).filter(word => /^[a-z]{2,}$/.test(word)).length < 2) return null;
  const from = stretch.search(/[A-Za-z0-9]/);
  let to = stretch.length;
  while (!/[A-Za-z0-9%]/.test(stretch[to - 1])) to--;
  const inside = stretch.slice(from, to);
  return [from, stretch[to] === ")" && inside.split("(").length > inside.split(")").length ? to + 1 : to];
}
function cutRuns(value) {
  if (LATIN.test(value) && !HEBREW.test(value)) return [{ text: value, ltr: true }];
  const runs = [];
  const add = (piece, ltr) => {
    const last = runs[runs.length - 1];
    if (!piece) return;
    if (!ltr && last && !last.ltr) last.text += piece; else runs.push({ text: piece, ltr });
  };
  const addNames = part => part.split(WHEN).forEach((piece, i) => (i % 2 ? add(piece, true) : bidiSegments(piece).forEach(addRun)));
  const addRun = run => {
    if (!run.ltr) { add(run.text, false); return; }
    const words = run.text.split(/(\s*[,;]\s*|\s+)/);
    let piece = words[0];
    const end = () => add(piece, LATIN.test(piece) || ADDRESS.test(piece));
    for (let i = 1; i < words.length; i += 2) {
      if (!apart(words[i - 1], words[i], words[i + 1])) { piece += words[i] + words[i + 1]; continue; }
      end(); add(words[i], false); piece = words[i + 1];
    }
    end();
  };
  let at = 0;
  for (const { 0: stretch, index } of value.matchAll(/[^\u0590-\u05FF]+/g)) {
    const english = englishIn(stretch);
    if (!english) continue;
    addNames(value.slice(at, index + english[0]));
    add(stretch.slice(...english), true);
    at = index + english[1];
  }
  addNames(value.slice(at));
  return runs;
}
// Kept on one line: a name (not a very long one), a short amount ("26 W"), a date with its time.
const WHOLE = /^(?:\S{1,25}|.{1,8}|\d{4}-\d{2}-\d{2}[ T][\d:]{4,8})$/;
// A text as its runs: Hebrew as it is; every Latin piece (a name, an address, an English phrase) is read left to right,
// with the known names in it apart. -> [{ text, ltr, whole, parts: [{ text, thing }] }]
export function textRuns(value, find = null) {
  return cutRuns(value == null ? "" : String(value)).map(run => {
    const parts = [];
    let at = 0;
    for (const hit of run.ltr && find ? find(run.text) : []) {
      if (hit.from > at) parts.push({ text: run.text.slice(at, hit.from), thing: null });
      parts.push({ text: run.text.slice(hit.from, hit.to), thing: hit.thing });
      at = hit.to;
    }
    if (at < run.text.length) parts.push({ text: run.text.slice(at), thing: null });
    return { ...run, whole: run.ltr && WHOLE.test(run.text), parts };
  });
}
// Where a thing is on the Lab page, as an address: a name is a link, so it also opens in a tab of its own. The address
// is made here from what the site knows, never from what the model wrote.
export const thingHref = thing => windowSearch("?tab=lab", { kind: thing.kind === "pdu" || thing.kind === "kvm" ? "dev" : thing.kind, id: thing.id });

// ── what a thing is now ──
// The same status the map draws (mapModel.js serverStatus), in Hebrew.
const SERVER_WORDS = { up: "עונה", down: "לא עונה", error: "הבדיקה נכשלה", stale: "הבדיקה מתעכבת", paused: "הניטור מושהה", noaddr: "אין כתובת", off: "כבוי",
  unmonitored: "לא מנוטר", pending: "ממתין לבדיקה" };
const TROUBLE_WORDS = { Maintenance: "בתחזוקה", Disabled: "מושבת", Offline: "לא מחובר", "Sign-in failed": "הכניסה נכשלה", Error: "שגיאה", "No reading": "אין קריאה" };
export const serverState = server => ({ word: SERVER_WORDS[server.status.key] || "לא ידוע", tone: server.status.tone, mark: server.status.mark });
export function deviceState(device) {
  const trouble = deviceTrouble(device);
  if (!trouble) return { word: "מחובר", tone: "ok", mark: "up" };
  return { word: TROUBLE_WORDS[trouble.word] || "לא ידוע", tone: trouble.tone || "idle", mark: trouble.tone === "bad" ? "down" : trouble.tone === "warn" ? "error" : "none" };
}
export function unitPlace(lab, id) {
  for (const place of [...list(lab?.racks), ...list(lab?.storages)]) for (const floor of place.floors) {
    const entry = floor.slot.find(e => e.id === String(id));
    if (entry) return { name: entry.name, rack: place.name, floor: floor.n, key: floorKey(place.name, floor.n) };
  }
  return null;
}

// An incident and a maintenance have no page of their own: they are about a server or a device, by the key the server
// gives an incident ("network:opt133", "power:pdu-rack05:1") or by the name. -> a reference to that one, or null.
function aboutWhat(ref, { lab, devices }) {
  const [, source, key] = /^(network|device-api|power):([^:]+)/.exec(text(ref.id)) || [];
  const names = (key ? [key] : [text(ref.label).replace(/^אירוע ping /, ""), text(ref.id)]).map(name => name.toLowerCase()).filter(Boolean);
  const device = source !== "network" && list(devices).find(d => names.includes(text(d?.id).toLowerCase()) || names.includes(text(d?.name).toLowerCase()));
  if (device) return { kind: device.kind, id: device.id };
  const server = (!source || source === "network") && names.map(name => lab?.byKey?.get(serverIdentity(name))).find(Boolean);
  return server ? { kind: "server", id: server.key } : null;
}

// One line about a thing the answer names: { key, word, name, thing, place, state }. thing: what opens; null: only text.
function equipmentRow(ref, { lab, devices }) {
  const id = safeId(ref?.id), label = text(ref?.label) || text(ref?.id);
  const plain = { key: `${ref?.kind}:${text(ref?.id)}`, word: KIND_WORDS[ref?.kind] || text(ref?.kind), name: label, thing: null, place: "", state: null };
  const about = ref?.kind === "incident" || ref?.kind === "maintenance" ? aboutWhat(ref, { lab, devices }) : null;
  if (about) return equipmentRow(about, { lab, devices });
  if (!id) return plain;
  if (ref.kind === "server") {
    const server = lab?.byKey?.get(serverIdentity(id)) || lab?.byKey?.get(serverIdentity(label));
    return server ? { ...plain, key: `server:${server.key}`, name: server.name, thing: { kind: "server", id: server.key, name: server.name },
      place: placeText(server.rack, server.floor), state: serverState(server) } : plain;
  }
  if (ref.kind === "pdu" || ref.kind === "kvm") {
    const device = list(devices).find(d => d?.kind === ref.kind && String(d.id) === id);
    if (!device) return plain;
    const drawn = (ref.kind === "pdu" ? lab?.pduById : lab?.kvmById)?.get(device.id), name = text(device.name) || id;
    return { ...plain, name, thing: { kind: ref.kind, id: device.id, name }, place: drawn ? list(drawn.racks).join(", ") : text(device.rack), state: drawn ? deviceState(drawn) : null };
  }
  if (ref.kind === "rack") {
    const rack = lab?.racks?.find(r => r.name === id);
    if (!rack && !knownRacks(devices).includes(id) && !lab?.storages?.some(r => r.name === id)) return plain;
    return { ...plain, name: id, thing: { kind: "rack", id, name: id }, place: rack ? (rack.free ? count(rack.free, "קומה אחת פנויה", "קומות פנויות") : "אין קומה פנויה") : "" };
  }
  if (ref.kind === "item") {
    const place = unitPlace(lab, id);
    return place ? { ...plain, name: place.name, thing: { kind: "floor", id: place.key, name: place.name }, place: placeText(place.rack, place.floor) } : plain;
  }
  return plain;
}
export function equipmentRows(refs, { lab = null, devices = [] } = {}) {
  const rows = new Map();
  for (const ref of list(refs)) { const row = equipmentRow(ref, { lab, devices }); if (row.name && !rows.has(row.key)) rows.set(row.key, row); }
  return [...rows.values()];
}

// The first text of an answer and its facts, each said once. A fact that the first text already says word for word is not
// said again: its sources stand with that text. What an action covers ("היקף ההצעה: 1 שרתים, 1 PDU, ...", the server's
// count) is on the action's own card, by name, so with a card the count is left out.
// -> { summary, said: [source id], facts }
const SCOPE = /\s*היקף ההצעה: [^.]*\.(?=\s|$)/;
export function answerTexts(answer, withCard = false) {
  const whole = text(answer?.summary), summary = withCard ? whole.replace(SCOPE, "").trim() || whole : whole, said = new Set();
  const facts = list(answer?.facts).filter(f => {
    const line = text(f?.text);
    if (!line || !list(f.source_ids).length || !whole.includes(line)) return true;
    if (summary.includes(line)) f.source_ids.forEach(id => said.add(id));
    return false;
  });
  return { summary, said: [...said], facts };
}

// ── the drafts the assistant offered ──
export const recKey = (messageId, i) => `${messageId}:rec:${i}`;
export const draftKey = (messageId, i) => `${messageId}:draft:${i}`;
// The drafts of one answer that no recommendation carries already: [{ draft, i }].
export function looseDrafts(answer) {
  const titles = new Set(list(answer?.recommendations).map(r => text(r.title)).filter(Boolean));
  return list(answer?.work_item_drafts).map((draft, i) => ({ draft, i })).filter(({ draft }) => !titles.has(text(draft.title)));
}
// Every draft of this conversation, the newest answer first: [{ key, draft, question, saved }]. saved: it was saved here
// (savedKeys), or the list of saved items has one with its title from this conversation (after a reload).
export function offeredDrafts(messages, { savedKeys = {}, items = null, conversationId = null } = {}) {
  const kept = new Set(list(items).filter(item => conversationId && item.conversation_id === conversationId).map(item => text(item.title)));
  const groups = [];
  let question = "";
  for (const m of list(messages)) {
    if (m.role === "user") { question = text(m.text); continue; }
    const entry = (key, draft) => ({ key, draft, question, saved: !!savedKeys[key] || kept.has(text(draft.title)) });
    groups.unshift([...list(m.answer?.recommendations).map((rec, i) => entry(recKey(m.id, i), draftFromRecommendation(rec, m.answer.work_item_drafts))),
      ...looseDrafts(m.answer).map(({ draft, i }) => entry(draftKey(m.id, i), draft))]);
  }
  return groups.flat();
}

// ── the question field ──
// The count of characters shows when it starts to matter: from 80% of what is allowed.
export function questionSize(value, max) {
  const n = text(value).length;
  return { n, over: n > max, shown: n > max * 0.8 };
}

// ── a proposal ──
// The proposals of a stored answer, as ids: the server keeps no list of them with the conversation, but it names each one
// among the answer's sources. Whether the person may see one is the server's answer to the reading of it.
export const storedProposals = message => (Array.isArray(message?.action_proposals) ? message.action_proposals
  : list(message?.sources).map(source => /^action_proposal:(.+)$/.exec(text(source?.id))?.[1]).filter(Boolean));
// What it needs from the person.
export function needsText(proposal) {
  if (!proposal) return "";
  const role = proposal.required_role;
  if (proposal.sw === "none" || proposal.needs_password === false) return `נדרשת הרשאת ${role}, ללא סיסמה`;
  return proposal.phrase ? `נדרשים הרשאת ${role}, סיסמה וצירוף אישור` : `נדרשים הרשאת ${role} וסיסמה`;
}
// The outlets an action touches, by what hangs on them: the servers first, then what else has a name, each name once
// with its number of outlets when it has a few. bare: how many outlets nobody named ("Outlet 7" says nothing).
// -> { names: [{ name, note }], bare }
export function targetNames(targets) {
  const found = new Map();
  let bare = 0;
  for (const t of list(targets)) {
    const name = isDefaultName(t?.label) ? text(t?.server) : text(t.label), key = name.toLowerCase();
    if (!name) { bare += 1; continue; }
    const entry = found.get(key) || { name, server: false, n: 0 };
    found.set(key, { ...entry, server: entry.server || !!t.server, n: entry.n + 1 });
  }
  const all = [...found.values()].sort((a, b) => b.server - a.server);
  return { names: all.map(({ name, n }) => ({ name, note: n > 1 ? `${n} שקעים` : "" })), bare };
}
// What an action leaves as it is, PDU by PDU, so it can be checked against a list of outlets that must keep their power.
// most: how many are shown before the rest waits behind a line. A name nobody gave ("Outlet 7") is left out.
// -> { shown, rest: { whole: [pdu name], pdus: [{ name, outlets: [{ outlet, label }] }] }, more: how many are in rest }
export function keptByPdu(items, most = Infinity) {
  const order = (a, b) => a.name.localeCompare(b.name, "en", { numeric: true, sensitivity: "base" }) || a.outlet - b.outlet;
  const all = list(items).map(e => ({ name: text(e?.pdu_name) || text(e?.pdu_id), outlet: Number.isInteger(e?.outlet) ? e.outlet : 0, label: isDefaultName(e?.label) ? "" : text(e?.label) })).sort(order);
  const lines = part => {
    const whole = [], pdus = new Map();
    for (const { name, outlet, label } of part) {
      if (!outlet) { whole.push(name); continue; }
      if (!pdus.has(name)) pdus.set(name, []);
      pdus.get(name).push({ outlet, label });
    }
    return { whole, pdus: [...pdus].map(([name, outlets]) => ({ name, outlets })) };
  };
  const cut = all.length > most ? most - 1 : all.length;
  return { shown: lines(all.slice(0, cut)), rest: lines(all.slice(cut)), more: all.length - cut };
}
// The server's warnings as they are shown. "The state of outlet 1 on PDU-Rack-04 is not certain" is left out when the
// list of what stays as it is names that outlet: there it also says what that means (it may stay on).
const UNSURE = /^מצב שקע (\d+) ב[־-](.+) אינו ידוע בוודאות\.?$/;
export function shownWarnings(warnings, excluded) {
  const named = new Set(list(excluded).filter(e => e?.reason === "unknown_state").map(e => `${e.outlet}@${e.pdu_name}`));
  return list(warnings).filter(line => { const m = UNSURE.exec(text(line)); return !m || !named.has(`${Number(m[1])}@${m[2]}`); });
}
// Outlets that follow each other are said as a range: "2, 3, 4, 5, 7" -> "2 עד 5, 7". For the site's own texts.
export const rangesText = value => text(value).replace(/\d+(?:, \d+){2,}/g, all => {
  const runs = [];
  for (const n of all.split(", ").map(Number)) { const last = runs[runs.length - 1]; if (last && n === last[1] + 1) last[1] = n; else runs.push([n, n]); }
  return runs.map(([from, to]) => (to - from > 1 ? `${from} עד ${to}` : to > from ? `${from}, ${to}` : `${from}`)).join(", ");
});
// A text for a place that takes no elements (a toast, a tooltip): its Latin pieces between Unicode isolates.
export const isolated = value => textRuns(value).map(run => (run.ltr ? `\u2066${run.text}\u2069` : run.text)).join("");
// A change of names and places as one table: the ports first, then the servers that move to another floor.
// -> [{ key, name, what, before, after }]
const spotWords = spot => placeText(text(spot?.rack), Number.isInteger(spot?.slot) && spot.slot > 0 ? spot.slot : null) || (Number.isInteger(spot?.slot) && spot.slot > 0 ? `קומה ${spot.slot}` : "בלי מיקום");
const labelWords = label => (label === "(ריק)" ? "ריק" : label);
export const changeTable = (changes, positions) => [
  ...changeRows(changes).map(r => ({ key: r.key, name: r.device, what: `${r.word} ${r.port}`, before: labelWords(r.before), after: labelWords(r.after) })),
  ...movedPositions(positions).map((p, i) => ({ key: `place:${text(p.server)}:${i}`, name: text(p.server), what: "מיקום", before: spotWords(p.before), after: spotWords(p.after) })),
];

// What the bar's button shows while the panel is closed: work goes on ("busy"), something is ready to be read ("done").
export const closedMark = ({ open, pending, running, unread }) => (open ? null : pending || running ? "busy" : unread ? "done" : null);
