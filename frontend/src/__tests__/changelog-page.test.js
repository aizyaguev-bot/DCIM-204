import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { newRows, notesOf, openAtFirst, pieces, searchVersions, siteVersion, versionRows, wordsOf } from "../pages/changelogModel.js";

const TEXT = `# Lab Manager — Changelog

---

## Unreleased — Small things

### Added
- A **tab icon**.

---

## v2.48.0 — 2026-12-21 — Confirmations in the app

### Changed
- **Sign-in:** "Keep me signed in" starts
  unticked. See \`docs/user-accounts.md\`.
- **Every page:**
  - **Server:** Swap with… and
    Move to…
  - Units

## v2.47.2 — 2026-12-23 — Needs attention

### Fixed
- Ping Monitor counts servers.

## v2.0.0 — 2026-10-01

## v1.0.0 — (original release)

All notable changes are here.
`;
const rows = versionRows(TEXT);

test("one row per version: its number, title and day; no title and no day are empty", () => {
  assert.deepEqual(rows.map(r => [r.version, r.label, r.title, r.date]), [
    [null, "Unreleased", "Small things", ""], ["v2.48.0", "v2.48.0", "Confirmations in the app", "21 Dec 2026"], ["v2.47.2", "v2.47.2", "Needs attention", "23 Dec 2026"],
    ["v2.0.0", "v2.0.0", "", "1 Oct 2026"], ["v1.0.0", "v1.0.0", "Original release", ""]]);
  assert.equal(new Set(rows.map(r => r.id)).size, rows.length);
});

test("the notes: groups, points with the lines that go on, points under a point, and plain text", () => {
  assert.deepEqual(notesOf(rows[1].body), [
    { kind: "group", text: "Changed" },
    { kind: "point", text: "**Sign-in:** \"Keep me signed in\" starts unticked. See `docs/user-accounts.md`.", more: [] },
    { kind: "point", text: "**Every page:**", more: ["**Server:** Swap with… and Move to…", "Units"] }]);
  assert.deepEqual(notesOf(rows[4].body), [{ kind: "text", text: "All notable changes are here." }]);
  assert.deepEqual(notesOf(""), []);
});

test("what is new since the last visit, and what is open at first", () => {
  const labels = list => list.map(r => r.label);
  assert.deepEqual(labels(newRows(rows, "v2.47.2")), ["Unreleased", "v2.48.0"]);
  assert.deepEqual(labels(newRows(rows, "v2.48.0")), ["Unreleased"]);
  assert.deepEqual(labels(newRows(rows, null)), ["Unreleased", "v2.48.0"], "a first visit: the newest version only");
  assert.deepEqual(labels(newRows(rows, "v9.9.9")), ["Unreleased", "v2.48.0"], "an unknown version counts as a first visit");
  const day = versionRows("## v4.1.0 — 2026-12-29 — Assign\n- a\n\n---\n\n## v4.0.0 — 2026-12-29 — A new layout\n- b\n\n---\n\n## v2.48.0 — 2026-12-21 — Older\n- c\n");
  assert.deepEqual([labels(newRows(day, "f279ca4")), labels(newRows(day, "v4.0.0"))], [["v4.1.0", "v4.0.0"], ["v4.1.0"]], "two versions of one day are both new to whoever saw neither");
  assert.deepEqual(openAtFirst(rows, "v2.0.0"), [rows[0].id, rows[1].id, rows[2].id]);
  assert.deepEqual(openAtFirst(rows, "v1.0.0"), [rows[0].id, rows[1].id], "after a long time only the newest is open");
});

test("a site that is named by its commit runs the newest version of its list", () => {
  assert.deepEqual(["1a2b3c4", "f279ca4", "v2.47.2", "LOCAL COPY", "unknown", ""].map(version => siteVersion(rows, version)), ["v2.48.0", "v2.48.0", "v2.47.2", "LOCAL COPY", "unknown", ""]);
  assert.equal(siteVersion([], "1a2b3c4"), "1a2b3c4", "a list that could not be read");
});

test("a search finds versions by number, title, day and text, with the points that say it", () => {
  const find = q => searchVersions(rows, q).map(({ row, notes, rest }) => [row.label, notes.length, rest]);
  assert.deepEqual(find("unticked"), [["v2.48.0", 1, 1]]);
  assert.deepEqual(find("SWAP move"), [["v2.48.0", 1, 1]], "a point under a point counts for its point");
  assert.deepEqual(find("v2.47"), [["v2.47.2", 0, 1]], "found by its number: no point needs to say it");
  assert.deepEqual(find("confirmations icon"), []);
  assert.deepEqual(find("keep units"), [["v2.48.0", 2, 0]], "words in two points: both points");
  assert.deepEqual(find("dec 2026"), [["v2.48.0", 0, 2], ["v2.47.2", 0, 1]]);
  assert.deepEqual(wordsOf("  Two  Words "), ["two", "words"]);
});

test("a line in pieces: bold, code and the words that were searched, never the marks themselves", () => {
  assert.deepEqual(pieces("**Sign-in:** see `docs/x.md` now"), [{ text: "Sign-in:", bold: true }, { text: " see " }, { text: "docs/x.md", code: true }, { text: " now" }]);
  assert.deepEqual(pieces("**Sign-in:** a sign", ["sign"]), [{ text: "Sign", bold: true, hit: true }, { text: "-in:", bold: true }, { text: " a " }, { text: "sign", hit: true }]);
  assert.deepEqual(pieces("a.b (c)", ["(c)"]), [{ text: "a.b " }, { text: "(c)", hit: true }], "typed marks are letters, not a pattern");
});

test("the real changelog: every version has a row, and nothing of it is lost", () => {
  const real = readFileSync(new URL("../../../CHANGELOG.md", import.meta.url), "utf8"), list = versionRows(real);
  assert.ok(list.length >= 90);
  assert.equal(list.filter(r => r.version).length, new Set(list.filter(r => r.version).map(r => r.version)).size, "no version twice");
  const letters = text => text.replace(/[^\p{L}\p{N}]/gu, "");
  for (const row of list) {
    const shown = notesOf(row.body).map(note => [note.text, ...(note.more || [])].join(" ")).join(" ");
    assert.equal(letters(shown), letters(row.body.replace(/^###\s+/gm, "")), row.label);
  }
});
