// The scanning session of this tab (scan/scanSession.js) as React state. The chosen place, the automatic registration,
// the waiting units and the session's list survive a reload of the page (a phone drops background tabs); they are kept
// per user, in this tab only.
import { useEffect, useRef, useSyncExternalStore } from "react";
import { createScanSession, keptOf } from "./scanSession.js";

const read = key => { try { return JSON.parse(window.sessionStorage.getItem(key) || "null"); } catch { return null; } };

export function useScan({ operate, user, during }) {
  const key = `lab.scan.${user || "shared"}`;
  const ref = useRef(null);
  if (!ref.current) ref.current = createScanSession({ operate, kept: read(key) });
  const session = ref.current;
  const state = useSyncExternalStore(session.subscribe, session.get);
  useEffect(() => { session.connect({ during }); }, [session, during]);
  useEffect(() => { session.setRole(operate); }, [session, operate]);
  useEffect(() => { session.start(); return session.stop; }, [session]);
  const { place, auto, waiting, log } = state;
  useEffect(() => {
    try { window.sessionStorage.setItem(key, JSON.stringify(keptOf({ place, auto, waiting, log }))); } catch { /* full or blocked: only a reload loses it */ }
  }, [key, place, auto, waiting, log]);
  return { session, state };
}
