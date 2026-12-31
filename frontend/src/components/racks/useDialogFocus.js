import { useEffect, useRef } from "react";

// Modal focus handling, the same behaviour as PxeConfirmDialog: focus starts on initialRef (else the first focusable
// element), Tab stays inside the panel, Escape calls onEscape unless busyRef.current is set, and on close focus goes
// back to the element that opened the dialog (or to fallback() when that element is gone).
// Dialogs can stack (a power confirmation over the server details): only the newest one handles keys, and it stops
// the key there so the dialog underneath (and its window Escape listener) does not react as well.
const stack = [];

const FOCUSABLE = "button, input, textarea, select, summary, [href], [tabindex]";
export function focusableIn(panel) {
  if (!panel) return [];
  return [...panel.querySelectorAll(FOCUSABLE)].filter(el => !el.disabled && el.tabIndex >= 0 && el.offsetParent !== null && !el.closest("[hidden]"));
}

// Tab stays inside a dialog or window; the buttons of a message (what was just done, with its Undo: .lab-toasts), which
// stands outside them all, come after its last one.
export function keepTab(e, panel) {
  const inside = focusableIn(panel), notes = focusableIn(document.querySelector(".lab-toasts")), at = document.activeElement, back = e.shiftKey;
  const go = el => { e.preventDefault(); (el || panel).focus?.(); };
  const here = notes.includes(at) ? notes : panel.contains(at) ? inside : null, rest = here === notes ? inside : notes;
  if (!here?.length) return go(back ? notes[notes.length - 1] || inside[inside.length - 1] : inside[0] || notes[0]);
  const end = back ? here[0] : here[here.length - 1];
  if (at !== end && !(end.compareDocumentPosition(at) & (back ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING))) return;
  const next = rest.length ? rest : here;
  go(back ? next[next.length - 1] : next[0]);
}

export default function useDialogFocus(panelRef, { initialRef, onEscape, busyRef, fallback } = {}) {
  const escape = useRef(onEscape);
  escape.current = onEscape;
  const fallbackRef = useRef(fallback);
  fallbackRef.current = fallback;
  useEffect(() => {
    const opener = document.activeElement;
    const entry = { panelRef };
    stack.push(entry);
    const start = initialRef?.current || focusableIn(panelRef.current)[0] || panelRef.current;
    start?.focus?.();
    const onKey = e => {
      const panel = panelRef.current;
      if (!panel || panel.closest("[inert]") || stack[stack.length - 1] !== entry) return;
      if (e.key === "Escape") {
        e.preventDefault(); e.stopPropagation();
        if (!busyRef?.current) escape.current?.();
        return;
      }
      if (e.key === "Tab") keepTab(e, panel);
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      const at = stack.indexOf(entry);
      if (at >= 0) stack.splice(at, 1);
      if (opener instanceof HTMLElement && opener !== document.body && document.contains(opener)) opener.focus();
      else fallbackRef.current?.()?.focus?.();
    };
  }, []);
}
