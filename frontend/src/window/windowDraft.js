// What was typed in a window and not saved yet. WindowShell provides the list and asks before it closes over it; a field
// says so with useWindowDraft("the address", true) while its text differs from the saved one. Reloading the page or
// closing the browser's tab meanwhile makes the browser ask.
import { createContext, useContext, useEffect, useId } from "react";

export const WindowDraftContext = createContext(null);   // Map: a field's id -> what it is

export function useWindowDraft(what, typed) {
  const drafts = useContext(WindowDraftContext), id = useId();
  useEffect(() => {
    if (!drafts || !typed) return undefined;
    drafts.set(id, what);
    return () => { drafts.delete(id); };
  }, [drafts, id, what, typed]);
  useEffect(() => {
    if (!typed) return undefined;
    const ask = e => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [typed]);
}

// "the address", "the address and the switch port", "the address, the owner and the switch port"; each one once.
export function draftText(drafts) {
  const list = [...new Set(drafts?.values?.() || [])];
  return list.length < 2 ? list[0] || "" : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}
