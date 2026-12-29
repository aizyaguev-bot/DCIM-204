// CHANGELOG.md (GET /api/changelog) as the What's new page and the note after an update show it: one row per version,
// its points, and what a search finds in them. Pure: no React, no DOM, no requests. Used by pages/ChangelogPage.jsx and
// components/WhatsNew.jsx; tests: __tests__/changelog-page.test.js.
import { sectionHeading, splitSections, versionOf } from "../api/changelog.js";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const bare = text => text.replace(/\*\*|`/g, "");
export const wordsOf = q => String(q ?? "").toLowerCase().split(/\s+/).filter(Boolean);

// The body of one version → [{ kind: "group", text } | { kind: "text", text } | { kind: "point", text, more: [text] }].
// A line that starts with spaces goes on with the point (or the point under it) before it.
export function notesOf(body) {
  const notes = [];
  let last = null;                                                 // the point that an indented line belongs to
  for (const line of String(body || "").split(/\r?\n/)) {
    const point = /^(\s*)[-*] (.*)$/.exec(line);
    if (!line.trim()) continue;
    if (point && point[1].length >= 2 && last) last.more.push(point[2].trim());
    else if (point) notes.push(last = { kind: "point", text: point[2].trim(), more: [] });
    else if (/^\s{2,}\S/.test(line) && last) { if (last.more.length) last.more[last.more.length - 1] += ` ${line.trim()}`; else last.text += ` ${line.trim()}`; }
    else {
      const group = /^###\s+(.*)$/.exec(line);
      last = null;
      notes.push(group ? { kind: "group", text: group[1].trim() } : { kind: "text", text: line.trim() });
    }
  }
  return notes;
}

// A section of the changelog as a row: { id, version, label, title, date, body }. "2026-12-21 — Title" is "21 Dec 2026"
// and "Title".
export function rowOf(section, i) {
  const { label, detail } = sectionHeading(section.title);
  const day = /^(\d{4})-(\d{2})-(\d{2})\b[\s—–-]*/.exec(detail);
  const title = bare(day ? detail.slice(day[0].length) : detail).replace(/^\((.+)\)$/, "$1");
  return { id: `${i}:${label}`, version: versionOf(section.title), label: bare(label), title: title && title[0].toUpperCase() + title.slice(1),
    date: day ? `${Number(day[3])} ${MONTHS[Number(day[2]) - 1]} ${day[1]}` : "", body: section.body };
}
export const versionRows = text => splitSections(text).map(rowOf);

// The version of this site as the list names it. An automatic installation is named by its commit ("1a2b3c4"): it runs
// the newest version of the list that came with it.
export const siteVersion = (rows, version) => (/^[0-9a-f]{7,40}$/.test(version) && rows.find(row => row.version)?.version) || version;

// The rows that are new to a browser that last saw `seen`: everything above that version, or the newest version (with
// unreleased notes over it, and the others of its day) when it saw none, or one that the list does not have: a site that
// installs itself is named by its commit.
export function newRows(rows, seen) {
  const at = seen ? rows.findIndex(row => row.version === seen) : -1, newest = rows.findIndex(row => row.version);
  let end = at >= 0 ? at : newest + 1;
  while (at < 0 && rows[end]?.date && rows[end].date === rows[newest]?.date) end += 1;
  return rows.slice(0, end);
}
// What is open at first: what is new when that is not much, otherwise the newest version alone.
export function openAtFirst(rows, seen) {
  const fresh = newRows(rows, seen), list = fresh.length && fresh.length <= 3 ? fresh : newRows(rows, null);
  return list.map(row => row.id);
}

const textOf = note => bare([note.text, ...(note.more || [])].join(" ")).toLowerCase();
// The versions that hold every word of a search, each with the points that hold them: [{ row, notes, rest }]; rest: how
// many more points that version has. Words that stand apart find every point with one of them.
export function searchVersions(rows, q) {
  const words = wordsOf(q);
  return rows.flatMap(row => {
    const head = `${row.label} ${row.title} ${row.date}`.toLowerCase(), all = notesOf(row.body);
    if (!words.every(word => head.includes(word) || all.some(note => textOf(note).includes(word)))) return [];
    const points = all.filter(note => note.kind !== "group"), open = words.filter(word => !head.includes(word));
    const exact = points.filter(note => words.every(word => textOf(note).includes(word)));
    const notes = exact.length ? exact : open.length ? points.filter(note => open.some(word => textOf(note).includes(word))) : [];
    return [{ row, notes, rest: points.length - notes.length }];
  });
}

// A line of the notes in pieces: [{ text, bold?, code?, hit? }]. hit: one of the words that were searched.
export function pieces(text, words = []) {
  const found = words.length ? new RegExp(`(${words.map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi") : null;
  return String(text || "").split(/(\*\*.+?\*\*|`[^`]+`)/).filter(Boolean).flatMap(part => {
    const bold = /^\*\*.+\*\*$/.test(part), code = !bold && /^`.+`$/.test(part), own = { ...(bold && { bold }), ...(code && { code }) };
    const plain = bare(part);
    if (!found) return plain ? [{ text: plain, ...own }] : [];
    return plain.split(found).map((bit, i) => ({ text: bit, ...own, ...(i % 2 ? { hit: true } : {}) })).filter(bit => bit.text);
  });
}
