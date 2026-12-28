// The scan field always has the focus, because a hand scanner types into whatever has it: when a request ends, after a
// tap on the map, and when somebody starts typing while nothing is being edited. It never takes the focus from another
// field, an open menu, a dialog or a window. On a touch screen it takes the focus without opening the keyboard on the
// screen; a tap on the field itself opens it.
import { useCallback, useEffect, useState } from "react";
import { otherModalOpen } from "../window/useWindowFocus.js";

const EDITS = "input, textarea, select, [contenteditable=true]";
const layerOpen = () => otherModalOpen(null) || !!document.querySelector(".k-pop");

export function useScanField(ref, wake) {
  const [touch] = useState(() => typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches);
  const [typing, setTyping] = useState(false);           // the field was tapped: the keyboard on the screen may open
  const focus = useCallback(() => {
    const active = document.activeElement;
    if (layerOpen() || (active && active !== ref.current && active.matches?.(EDITS))) return;
    ref.current?.focus({ preventScroll: true });
  }, [ref]);
  useEffect(() => { focus(); }, [focus, wake]);
  useEffect(() => {
    const onKey = e => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1 || e.key === " " || e.key === "/") return;
      if (e.target.closest?.(EDITS) || layerOpen()) return;
      ref.current?.focus({ preventScroll: true });       // the character itself then lands in the field
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ref]);
  const props = touch ? { inputMode: typing ? "text" : "none", onPointerDown: () => setTyping(true), onBlur: () => setTyping(false) } : {};
  return { focus, props };
}
