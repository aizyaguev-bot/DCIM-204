// The note after an update: one line at the bottom edge, once per version and browser, that covers nothing and takes no
// focus; and how the changelog's text is drawn (the What's new page uses it too). The words: pages/changelogModel.js.
import { useEffect, useState } from "react";
import { releaseNotesSince, SEEN_VERSION_KEY } from "../api/changelog";
import { notesOf, pieces, rowOf, siteVersion, wordsOf } from "../pages/changelogModel.js";
import { Btn } from "../ui/kit.jsx";

const SEEN_EVENT = "dcim-version-seen";
let before;                                                        // the version this browser had seen when the page loaded; undefined: not asked yet

function readSeen() {
  try { return localStorage.getItem(SEEN_VERSION_KEY); } catch { return null; }
}

function markSeen(version) {
  if (before === undefined) before = readSeen();
  try { localStorage.setItem(SEEN_VERSION_KEY, version); } catch { /* private mode: shown again next time */ }
  window.dispatchEvent(new Event(SEEN_EVENT));
}

// The What's new page is on the screen: its version counts as seen. Returns the version that was seen before it.
export function seeVersion(version) {
  if (before === undefined) before = readSeen();
  if (version && version !== "unknown" && readSeen() !== version) markSeen(version);
  return before;
}

export function plain(text) {
  return text.replace(/\*\*/g, "").replace(/`/g, "");
}

export function SectionBody({ body, q = "" }) {
  return <Notes notes={notesOf(body)} words={wordsOf(q)}/>;
}

// notes: changelogModel.js notesOf; words: what was searched, marked in the text.
export function Notes({ notes, words = [] }) {
  const say = text => pieces(text, words).map((bit, i) => {
    const inside = bit.hit ? <mark key={i}>{bit.text}</mark> : bit.text;
    return bit.bold ? <b key={i}>{inside}</b> : bit.code ? <code key={i} className="k-mono">{inside}</code> : inside;
  });
  const blocks = [];                                               // the points that follow each other are one list
  for (const note of notes) {
    const last = blocks[blocks.length - 1];
    if (note.kind !== "point") blocks.push(note);
    else if (last?.points) last.points.push(note);
    else blocks.push({ points: [note] });
  }
  return <div className="ac-body" dir="auto">{blocks.map((block, i) => block.points
    ? <ul key={i}>{block.points.map((point, n) => <li key={n}>{say(point.text)}{point.more.length > 0 && <ul>{point.more.map((text, m) => <li key={m}>{say(text)}</li>)}</ul>}</li>)}</ul>
    : block.kind === "group" ? <h3 key={i}>{plain(block.text)}</h3> : <p key={i}>{say(block.text)}</p>)}</div>;
}

export default function WhatsNew({ version, onOpenChangelog }) {
  const [rows, setRows] = useState([]);                            // the versions since the last visit
  useEffect(() => {
    if (!version || version === "unknown") return undefined;
    const seen = readSeen();
    if (seen === version) return undefined;
    let cancelled = false;
    const onSeen = () => { cancelled = true; setRows([]); };
    window.addEventListener(SEEN_EVENT, onSeen);
    fetch("/api/changelog", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(data => {
      if (cancelled || !data) return;
      const found = releaseNotesSince(data.changelog, seen, version);
      if (found.length) setRows(found.map(rowOf)); else markSeen(version);
    }).catch(() => {});
    return () => { cancelled = true; window.removeEventListener(SEEN_EVENT, onSeen); };
  }, [version]);

  if (!rows.length) return null;
  const released = rows.filter(row => row.version), newest = released[0] || rows[0];
  return <aside className="ac-news" aria-label="Update">
    <p role="status"><b>Updated to {siteVersion(rows, version)}</b> <span>{newest.title}{released.length > 1 && ", and more since your last visit"}</span></p>
    <Btn size="sm" onClick={() => { markSeen(version); onOpenChangelog?.(); }}>See what’s new</Btn>
    <Btn size="sm" kind="quiet" onClick={() => markSeen(version)}>Got it</Btn>
  </aside>;
}
