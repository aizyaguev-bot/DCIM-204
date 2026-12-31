// What the parts of the SSH settings share: links from one part to another, the switch of a setting and what it said after
// it was saved, and the bar's search as the filter of a part's list.
import { useEffect } from "react";
import { usePageSearch, useSearch } from "../shell/searchContext.js";
import { cx } from "../ui/kit.jsx";
import { partHref } from "./settingsModel.js";

// A click that stays in this tab: with a key held down the browser opens the link itself.
export const plain = e => !(e.ctrlKey || e.metaKey || e.shiftKey || e.altKey);
// go(part, server): the app's own navigation, so Back returns here.
export function PartLink({ part, focus = "", go, className = "", children, ...rest }) {
  return <a className={cx("ss-link", className)} href={partHref(part, focus)} onClick={e => { if (plain(e)) { e.preventDefault(); go(part, focus); } }} {...rest}>{children}</a>;
}

export function Said({ setting, kind }) {
  if (setting.kind !== kind) return null;
  if (setting.error) return <p role="alert" className="k-note" data-tone="bad">{setting.error}</p>;
  return setting.message ? <p role="status" className="k-ok">{setting.message}</p> : null;
}

// An on/off setting that saves when it is pressed, so arrow keys never change it. busy: it is being saved.
export function Switch({ checked, label, disabled, busy, describedBy, onChange }) {
  return <button type="button" role="switch" aria-checked={checked} aria-describedby={describedBy} disabled={disabled} aria-disabled={busy || undefined} className="ss-switch" onClick={() => { if (!busy) onChange(!checked); }}>
    <i aria-hidden="true"/><span>{label}</span><em aria-hidden="true">{busy ? "Saving" : checked ? "On" : "Off"}</em></button>;
}

// Up and Down go from line to line, from the search box on.
export function step(e) {
  if (!["ArrowDown", "ArrowUp"].includes(e.key) || !e.target.matches?.("[data-focus]")) return;
  const all = [...e.currentTarget.children], next = all[all.findIndex(line => line.contains(e.target)) + (e.key === "ArrowDown" ? 1 : -1)]?.querySelector("[data-focus]");
  if (next) { e.preventDefault(); next.focus(); }
}

const first = () => document.querySelector(".ss-part [data-focus]");
// found: how many lines the text leaves.
export function useListSearch(placeholder, found) {
  const { q, setQ } = useSearch();
  usePageSearch({ id: "ssh", placeholder, found: q.trim() ? found : null, onKey: e => {
    if (e.key === "Escape") { e.preventDefault(); if (q) setQ(""); else e.currentTarget.blur(); return true; }
    if (e.key === "ArrowDown" || e.key === "Enter") { e.preventDefault(); first()?.focus(); return true; }
    return false;
  } });
}

// The server a link pointed at (focus= in the address) comes into view once its line is there.
export function useShown(focus, ready) {
  useEffect(() => {
    if (focus && ready) document.querySelector(`.ss-part [data-key="${CSS.escape(focus)}"]`)?.scrollIntoView({ block: "center" });
  }, [focus, !!ready]);                                   // eslint-disable-line react-hooks/exhaustive-deps
}
