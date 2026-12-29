// What one visit to the console keeps, from the click that opened it to its end. App shows a new pane for every port, so
// the change from one server to the next would lose the focus, the place in the list and the search box; here they stay.
// It also holds what the pane needs of the page around it: the bar's search box finds servers of the list meanwhile,
// and the focus stays between the bar and the pane, never on the page behind them.
import { useEffect, useLayoutEffect, useRef } from "react";
import { useSearch } from "../shell/searchContext.js";

// opener, name: the button that had the focus and gets it back; page: whose search box it was; tab: the page it was opened
// over; top: how far the list was scrolled.
let visit = null;

const tabNow = () => new URLSearchParams(window.location.search).get("tab");
const usable = el => el instanceof HTMLElement && el !== document.body && el.isConnected;
const shown = el => el.getClientRects().length > 0;
const nameOf = el => (el.getAttribute("aria-label") || el.textContent || "").trim();
export const consoleStep = () => window.history.state?.kvmConsole === true;

function finish(v) {
  if (visit !== v) return;
  visit = null;
  focusBack(v, 12);
}
// The button that opened the console, or the one the page drew in its place meanwhile (once the step back has drawn it);
// never away from something else that has the focus by then.
function focusBack(v, tries) {
  if (visit || document.activeElement !== document.body) return;
  const same = usable(v.opener) ? [v.opener] : v.name ? [...document.querySelectorAll("[data-window-backdrop] :is(button, a[href])")].filter(el => shown(el) && nameOf(el) === v.name) : [];
  if (same.length === 1) same[0].focus({ preventScroll: true });
  else if (tries) setTimeout(focusBack, 50, v, tries - 1);
}

const openerNow = (el = document.activeElement) => (usable(el) ? { opener: el, name: nameOf(el) } : { opener: null, name: "" });

// The first thing the focus goes to in the pane: the open server in the list, else the first button that shows.
const wayIn = pane => [...pane.querySelectorAll('[role="option"][tabindex="0"], .cn-line button')].find(shown) || pane;
// The last thing Tab reaches in it.
const wayOut = pane => [...pane.querySelectorAll("a[href], button, input, iframe")].filter(el => el.tabIndex >= 0 && !el.disabled && shown(el)).pop();

// pane, list: refs. found: how many servers the search leaves, or null. onLeft(): the page under the console changed (the
// bar, a window that opened): the console is over.
export default function useConsoleVisit({ pane, list, found, onLeft }) {
  const { setQ, owner, claim } = useSearch();
  const way = useRef("");                        // where Tab is moving the focus just now: "on", "back", or no Tab

  useLayoutEffect(() => {
    const next = !!visit;
    if (next) clearTimeout(visit.ending);
    else visit = { ...openerNow(), tab: tabNow(), page: null, top: 0, claim, release: null, ending: 0 };
    const mine = visit;
    setQ("");
    // The console's step in the history is not the selection's: what clears the selection must not go back over it.
    const { labWindow, ...state } = window.history.state || {};
    if (labWindow && state.kvmConsole) window.history.replaceState(state, "");
    if (list.current) list.current.scrollTop = mine.top;
    const start = next ? wayIn(pane.current) : pane.current;
    start.focus({ preventScroll: true });
    if (start.getAttribute("role") === "option") start.scrollIntoView({ block: "nearest" });
    return () => {
      // The box goes back at once (the next pane takes it again): what the page claims after this, once its own search is
      // back with the step, must stay.
      if (mine.page && tabNow() === mine.tab) mine.claim(mine.page); else mine.release?.();
      mine.ending = setTimeout(() => finish(mine), 0);
    };
  }, []);                                        // eslint-disable-line react-hooks/exhaustive-deps

  // The bar's search box is the list's while the console is open. The page under it claims it again whenever it counts
  // what it found: its claim is kept, to be given back.
  useEffect(() => {
    if (!visit || !consoleStep()) return;
    if (owner && owner.id !== "console") visit.page = owner;
    visit.release = claim({ id: "console", placeholder: "Find a server, open its console", found });
  }, [owner, found, claim]);

  // Another page or a window: an address of its own, without the console's step.
  useEffect(() => { if (!consoleStep()) onLeft(); });
  // The page under the console, asked for in the bar: App takes no step to where it is already, so it is closed here.
  const leave = useRef(onLeft);
  leave.current = onLeft;
  useEffect(() => {
    const onClick = e => {
      const link = e.target.closest?.(".sh-bar a[href], .k-pop a[href]"), tab = tabNow();
      if (!link || !tab || link.target === "_blank" || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (new URL(link.href).searchParams.get("tab") === tab) setTimeout(() => leave.current(), 0);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  // (a layout effect: gone with the pane, before the focus goes back to the page)
  useLayoutEffect(() => {
    const onKey = e => { if (e.key === "Tab") { way.current = e.shiftKey ? "back" : "on"; setTimeout(() => { way.current = ""; }, 0); } };
    const onFocus = e => {
      const dialog = e.target.closest?.('[aria-modal="true"]');
      if (!pane.current || !e.target.closest?.("[data-window-backdrop], .lab-window-layer") || (dialog && !dialog.closest(".lab-window-layer"))) return;
      if (visit && !visit.opener) Object.assign(visit, openerNow(e.target));      // a question that closes gives the focus to its button
      // In the document the page comes before the pane and a window after it: Tab goes on to what is on the other side.
      const bar = [...document.querySelectorAll(".sh-bar :is(a, button, input)")].filter(shown);
      const after = (pane.current.compareDocumentPosition(e.target) & Node.DOCUMENT_POSITION_FOLLOWING) > 0;
      const next = way.current === "back" ? (after ? wayOut(pane.current) : bar.pop()) : way.current && after && bar[0];
      (next || wayIn(pane.current)).focus({ preventScroll: true });
    };
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("focusin", onFocus);
    return () => { window.removeEventListener("keydown", onKey, true); document.removeEventListener("focusin", onFocus); };
  }, [pane]);

  return { onScroll: e => { if (visit) visit.top = e.currentTarget.scrollTop; } };
}

// A menu, a question or the assistant's sheet lies over the pane: the keys are theirs.
export const covered = pane => !!document.querySelector(".k-pop")
  || [...document.querySelectorAll('[aria-modal="true"]')].some(el => el !== pane && !el.closest(".lab-window-layer") && shown(el));

// Closes the console, then goes on once the page under it is back: closing is a step back in the history.
export function leaveFor(close, step) {
  const go = () => { clearTimeout(timer); window.removeEventListener("popstate", go); setTimeout(step, 0); };
  const timer = setTimeout(go, 600);
  window.addEventListener("popstate", go);
  close();
}
