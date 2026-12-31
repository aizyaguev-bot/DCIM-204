// How the assistant's panel lives with the page: beside it, or over all of it on a phone (the sheet). The focus on the way
// in and on the way out, Escape and Tab, the phone's Back, what a link in the panel does, and a console opened from it.
// App.jsx holds the open state (its button is in the bar); this hook writes it down for the next visit.
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

const OPEN_KEY = "dcim-assistant-open";                  // App.jsx reads it at the start
const SHEET = "(max-width: 640px), (max-width: 1000px) and (max-height: 500px)";     // assistant.css uses the same two
const COVERS = "(max-width: 1023px)";                    // the panel hides most of the page a link opens
const LAYER_BELOW = ".lab-window-layer, [data-console-pane]";

const media = query => { try { return window.matchMedia(query); } catch { return null; } };
export const isSheet = () => media(SHEET)?.matches === true;
export const isLow = () => media("(max-height: 500px)")?.matches === true;
const watchSheet = notify => {
  const query = media(SHEET);
  query?.addEventListener("change", notify);
  return () => query?.removeEventListener("change", notify);
};
const shown = el => !!el && (el.checkVisibility ? el.checkVisibility() : el.getClientRects().length > 0);
const FOCUSABLE = "a[href], button, input, textarea, select, summary, [tabindex]";
export const tabStops = panel => [...panel.querySelectorAll(FOCUSABLE)].filter(el => !el.disabled && el.tabIndex >= 0 && shown(el));
// The bar's Assistant button; on a phone it is an entry of the bar's menu.
const barButton = () => [...document.querySelectorAll('[data-assistant-button], .sh-bar .sh-phone[aria-haspopup="menu"]')].find(shown) || null;
// A question or a menu that lies over the panel has the keys. A lab window and the console stand beside it.
const covered = panel => shown(document.querySelector(".k-pop"))
  || [...document.querySelectorAll('[aria-modal="true"]')].some(el => el !== panel && !el.closest(LAYER_BELOW) && shown(el));

// A question asked inside the panel ("Delete?") is closed by Escape before the panel is.
export const EscapeContext = createContext(null);
export function useEscape(active, onEscape) {
  const stack = useContext(EscapeContext);
  const latest = useRef(onEscape);
  latest.current = onEscape;
  useEffect(() => {
    if (!active || !stack) return undefined;
    const run = () => latest.current();
    stack.push(run);
    return () => { stack.splice(stack.indexOf(run), 1); };
  }, [active, stack]);
}

// tab: the page now (for the step the sheet adds to the history). Returns
//   shown    the panel is there (open, or kept under the console that was opened from the sheet)
//   sheet    it covers the whole screen; under: the console opened from it lies over it
//   focusIn, rest   the question field; where the focus rests when nothing asks for it (on a phone never the field: it
//            would open the keyboard over what is to be read)
//   leaveTo  leaveTo(go): on a narrow screen the panel closes first, then go() opens the page
//   coverBy  coverBy(outcome): what onOpenConsole returned; "inline" on a phone puts the console over the sheet
export default function useAssistantFrame({ open, onOpenChange, tab, panelRef, inputRef }) {
  const sheet = useSyncExternalStore(watchSheet, isSheet);
  const [under, setUnder] = useState(false);
  const isShown = open || under;
  const escapes = useRef([]);
  const now = useRef(null);
  now.current = { sheet, under, open, tab, onOpenChange };

  useEffect(() => { try { localStorage.setItem(OPEN_KEY, open ? "1" : "0"); } catch { /* private mode: not remembered */ } }, [open]);
  // The bar's menu was asked for the panel while the console lies over it: it comes back to the front.
  useEffect(() => { if (under && !open) { setUnder(false); onOpenChange(true); } }, [under, open, onOpenChange]);

  // ── the focus ── during the commit, so a key pressed right after the click is already the panel's
  const focusIn = () => { const field = inputRef.current; (field && !field.disabled ? field : panelRef.current)?.focus({ preventScroll: true }); };
  const rest = () => { const field = now.current.sheet ? null : inputRef.current; (field && !field.disabled ? field : panelRef.current?.querySelector('[role="tab"][aria-selected="true"]'))?.focus({ preventScroll: true }); };
  const was = useRef(null);
  useLayoutEffect(() => {
    const before = was.current;
    was.current = isShown;
    // Open from the start: a panel remembered from the last visit leaves the focus to the page; one whose code loaded
    // after the click takes it.
    if (isShown && (before === false || (before === null && document.activeElement && document.activeElement === barButton()))) focusIn();
    if (!isShown && before && (!document.activeElement || document.activeElement === document.body)) barButton()?.focus({ preventScroll: true });
  }, [isShown]);                                 // eslint-disable-line react-hooks/exhaustive-deps

  // A button that went away with what it was about ("try again", a question of the empty conversation) or was switched off
  // ("send", once the question is sent) leaves the focus to the panel and not to the page behind it, unless somebody else
  // took it.
  useEffect(() => {
    const panel = panelRef.current;
    if (!isShown || !panel) return undefined;
    let at = panel.contains(document.activeElement) ? document.activeElement : null, frame = 0;
    const onFocus = e => { at = panel.contains(e.target) ? e.target : null; };
    const onPress = e => { if (!panel.contains(e.target)) at = null; };
    // The browser takes the focus from a button that was switched off only when it draws the page again.
    const isGone = () => at && (!at.isConnected || at.disabled);
    const isLost = () => isGone() && (!document.activeElement || document.activeElement === document.body);
    const watch = new MutationObserver(() => { if (!frame && isGone()) frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => { frame = 0; if (isLost()) rest(); }); }); });
    watch.observe(panel, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] });
    document.addEventListener("focusin", onFocus);
    document.addEventListener("pointerdown", onPress, true);
    return () => { cancelAnimationFrame(frame); watch.disconnect(); document.removeEventListener("focusin", onFocus); document.removeEventListener("pointerdown", onPress, true); };
  }, [isShown, panelRef]);                       // eslint-disable-line react-hooks/exhaustive-deps

  // ── the keys ── window capture runs before a lab window beside the panel, which would close itself or take the focus
  useEffect(() => {
    if (!isShown) return undefined;
    const onKey = e => {
      const panel = panelRef.current, { sheet: full, under: below } = now.current;
      if (!panel || below || e.defaultPrevented || e.isComposing || (e.key !== "Escape" && e.key !== "Tab") || covered(panel)) return;
      if (!full && !panel.contains(document.activeElement)) return;
      if (e.key === "Escape") {
        e.preventDefault(); e.stopPropagation();
        const question = escapes.current[escapes.current.length - 1];
        if (question) question(); else now.current.onOpenChange(false);
        return;
      }
      e.stopPropagation();
      if (!full) return;
      const list = tabStops(panel), first = list[0], last = list[list.length - 1], at = document.activeElement;
      if (!list.length) { e.preventDefault(); panel.focus(); } else if (!panel.contains(at) || at === panel || at === (e.shiftKey ? first : last)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [isShown, panelRef]);

  // ── the phone's sheet ── a step of its own in the history: Back closes it, and the page under it does not scroll
  useEffect(() => {
    if (!isShown || !sheet) return undefined;
    const step = `${Date.now()}`, root = document.documentElement, overflow = root.style.overflow;
    const here = () => window.history.state?.assistantSheet === step;
    // App reads the page of a step from its state; the first load has none yet.
    if (!window.history.state?.tab) window.history.replaceState({ ...window.history.state, tab: now.current.tab || "lab" }, "");
    window.history.pushState({ ...window.history.state, assistantSheet: step }, "");
    root.style.overflow = "hidden";
    const onPop = () => {
      if (!here()) { setUnder(false); now.current.onOpenChange(false); } else if (!window.history.state.kvmConsole) setUnder(false);
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      root.style.overflow = overflow;
      if (here()) window.history.back();
    };
  }, [isShown, sheet]);
  useEffect(() => { if (!sheet) setUnder(false); }, [sheet]);
  // Back in front, after the console over it was closed: the focus goes to the button that opened it.
  const wasUnder = useRef(false), opener = useRef(null);
  useEffect(() => {
    if (wasUnder.current && !under && isShown && !panelRef.current?.contains(document.activeElement)) (opener.current?.isConnected ? opener.current : panelRef.current)?.focus({ preventScroll: true });
    wasUnder.current = under;
  }, [under, isShown, panelRef]);

  function leaveTo(go) {
    if (media(COVERS)?.matches !== true) { go(); return; }
    if (!sheet) { onOpenChange(false); go(); return; }
    // The sheet's own step is left first, so Back from the page that opens now does not land on an empty step.
    const next = () => { clearTimeout(timer); window.removeEventListener("popstate", next); setTimeout(go, 0); };
    const timer = setTimeout(next, 600);
    window.addEventListener("popstate", next);
    onOpenChange(false);
  }
  const coverBy = outcome => {
    if (outcome === "inline" && now.current.sheet && now.current.open) { opener.current = panelRef.current?.contains(document.activeElement) ? document.activeElement : null; setUnder(true); }
    return outcome;
  };

  return { shown: isShown, sheet, under, escapes: escapes.current, focusIn, rest, leaveTo, coverBy };
}
