// One search box for the whole site: the top bar's. A page that shows its own results (the Lab page, Equipment) claims
// it while it is mounted (usePageSearch): the box then filters that page, and its arrow keys and Enter go there. On
// every other page the box lists what it finds itself (shell/SearchResults.jsx).
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

const noop = () => {};
export const SearchContext = createContext({ q: "", setQ: noop, owner: null, claim: () => noop, keyRef: { current: null }, holdRef: { current: null }, inputRef: { current: null }, focus: noop });
export const useSearch = () => useContext(SearchContext);

const fromAddress = () => (new URLSearchParams(window.location.search).get("q") || "").slice(0, 200);

// App's one copy of it.
export function useSearchState() {
  const [q, setQ] = useState(fromAddress);
  const [owner, setOwner] = useState(null);        // { id, placeholder, found } of the page that claimed the box
  const keyRef = useRef(null);                     // that page's key handler: (event) => true when it used the key
  const inputRef = useRef(null);
  const holdRef = useRef(null);                    // that page's { current: true } while a Back of its own must keep the text
  const claim = useCallback(value => {
    setOwner(old => (old && old.id === value.id && old.placeholder === value.placeholder && old.found === value.found ? old : value));
    return () => setOwner(old => (old?.id === value.id ? null : old));
  }, []);
  const focus = useCallback(() => { inputRef.current?.focus(); inputRef.current?.select(); }, []);
  useEffect(() => {
    const onPop = () => { if (!holdRef.current?.current) setQ(fromAddress()); };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  return useMemo(() => ({ q, setQ, owner, claim, keyRef, holdRef, inputRef, focus }), [q, owner, claim, focus]);
}

// A page filters itself by the box: const { q, setQ } = usePageSearch({ id, placeholder, found, onKey }).
//   found   how many it shows for the text (a number, or null to show nothing)
//   onKey   (event) => true when the page used the key (Enter, the arrows, Escape)
//   hold    a ref: while its current is true, a Back the page itself makes does not re-read the text from the address
export function usePageSearch({ id, placeholder = "", found = null, onKey = null, hold = null }) {
  const search = useSearch();
  const { claim, keyRef, holdRef } = search;
  useEffect(() => claim({ id, placeholder, found }), [claim, id, placeholder, found]);
  useEffect(() => { if (!holdRef) return undefined; holdRef.current = hold; return () => { if (holdRef.current === hold) holdRef.current = null; }; }, [holdRef, hold]);
  useEffect(() => { keyRef.current = onKey; return () => { if (keyRef.current === onKey) keyRef.current = null; }; });
  return search;
}
