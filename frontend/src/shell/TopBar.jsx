// The one bar of the site: the logo and the lab, the pages (Lab, Equipment, Power, Admin), the search, and at the right
// the TV display, the assistant and the account. On a phone: the logo, the search and one menu with everything.
import { useEffect, useId, useRef, useState } from "react";
import { useAccounts } from "../accounts";
import { TWIN_ENABLED } from "../twinLinks.js";
import { useLabWindow } from "../window/labWindowContext.js";
import { otherModalOpen } from "../window/useWindowFocus.js";
import { Btn, cx, Icon, IconBtn, Logo, MenuBtn } from "../ui/kit.jsx";
import { adminPages, barEntry, DELETED, LISTS, toolPages } from "./nav.js";
import { useSearch } from "./searchContext.js";
import SearchResults from "./SearchResults.jsx";

const TV = "/?tab=display";
const TV_TITLE = "The read-only page for the TV at the lab entrance, in a new tab. On the TV, sign in as Viewer, not with an Operator or Admin account.";
const typing = el => !!el?.closest?.("input, textarea, select, [contenteditable=true]");

// page: the current page; go(tab, { params, target }) and goAdmin(section): App's; assistant: { open, toggle } or null.
export default function TopBar({ page, section, go, goAdmin, remoteInstall = false, version = "", assistant = null }) {
  const { mode, user, canOperate, canAdmin, logout } = useAccounts();
  const { act } = useLabWindow();
  const entry = barEntry(page);
  const accounts = mode === "accounts";
  const now = new URLSearchParams(window.location.search);
  const list = (item) => ({ id: item.id, label: item.label, icon: item.icon, href: `/?${new URLSearchParams({ tab: "inventory", ...item.search })}`,
    checked: page === "inventory" && Object.entries(item.search).every(([k, v]) => now.get(k) === v) || undefined, onSelect: () => go("inventory", { params: item.search }) });
  const tool = item => ({ id: item.id, label: item.label, icon: item.icon, href: `/?tab=${item.id}`, checked: page === item.id || undefined, onSelect: () => go(item.id) });
  const equipment = () => [...LISTS.map(list), "-", ...toolPages({ canOperate, remoteInstall, accounts }).map(tool), ...(canOperate ? ["-", list(DELETED)] : [])];
  const admin = () => [...adminPages({ canOperate, canAdmin, accounts }).map(item => ({ ...item, href: item.id === "assistant" ? "/?tab=assistant" : `/?tab=admin&section=${item.id}`,
    checked: page === "admin" && section === item.id || undefined, onSelect: () => goAdmin(item.id) })),
    { id: "changelog", label: "What’s new", icon: "history", hint: version || undefined, href: "/?tab=changelog", checked: page === "changelog" || undefined, onSelect: () => go("changelog") }];
  const account = () => [`${user.name}, ${user.role}`, { id: "account", label: "Account settings", icon: "user", href: "/?tab=account", onSelect: () => go("account") },
    canAdmin && { id: "manage-users", label: "Manage users", icon: "users", href: "/?tab=admin&section=users", onSelect: () => goAdmin("users") }, "-",
    { id: "sign-out", label: "Sign out", icon: "signout", onSelect: () => logout().catch(e => act.toast?.(`Not signed out: ${e.message}`, { tone: "error" })) }];
  const everything = () => ["Lab 204", { id: "lab", label: "Lab", icon: "map", href: "/?tab=lab", checked: entry === "lab" || undefined, onSelect: () => go("lab") }, tool({ id: "power", label: "Power", icon: "bolt" }),
    TWIN_ENABLED && tool({ id: "twin", label: "3D twin", icon: "box" }),
    canOperate && { id: "add-server", label: "Add server", icon: "plus", onSelect: () => act.openAddServer({}) },
    assistant && { id: "assistant-panel", label: "Lab assistant", icon: "chat", onSelect: assistant.toggle }, "-", "Equipment", ...equipment(), "-", "Admin", ...admin(), "-",
    { id: "display", label: "Lab display (TV)", icon: "tv", href: TV, newTab: true }, ...(accounts && user ? ["-", ...account()] : [])];

  const link = (id, label) => <a href={`/?tab=${id}`} className="sh-nav" aria-current={entry === id ? "page" : undefined}
    onClick={e => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); go(id); }}>{label}</a>;
  const [finding, setFinding] = useState(false);     // a phone: the search covers the bar
  return <header className={cx("sh-bar", finding && "is-finding")}>
    <div className="sh-left">
      <a className="sh-brand" href="/?tab=lab" title="Lab 204, Yokneam" onClick={e => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); go("lab"); }}><Logo/><b>Lab 204</b></a>
      <nav aria-label="Main">
        {link("lab", "Lab")}
        <MenuBtn kind="quiet" className="sh-nav" items={equipment} aria-current={entry === "equipment" ? "page" : undefined}>Equipment</MenuBtn>
        {link("power", "Power")}
        {TWIN_ENABLED && link("twin", "3D twin")}
        <MenuBtn kind="quiet" className="sh-nav" items={admin} aria-current={entry === "admin" ? "page" : undefined}>Admin</MenuBtn>
      </nav>
    </div>
    <SearchBox go={go} onDone={() => setFinding(false)}/>
    <div className="sh-right">
      <Btn kind="quiet" icon="tv" className="sh-wide" href={TV} target="_blank" rel="noopener" title={TV_TITLE}>Lab display</Btn>
      {assistant && <Btn kind="quiet" icon="chat" className="sh-wide" aria-expanded={assistant.open} aria-controls="assistant-panel" data-assistant-button="" onClick={assistant.toggle}>Assistant</Btn>}
      {accounts && user && <MenuBtn kind="quiet" icon="user" className="sh-wide sh-me" items={account} menuLabel="Account" caret={false} aria-label={`Account: ${user.name}, ${user.role}`} title={`${user.name}, ${user.role}`}><span className="k-cut" dir="auto">{user.name}</span></MenuBtn>}
      <IconBtn kind="quiet" icon="search" label="Search" className="sh-phone" onClick={() => setFinding(true)}/>
      <MenuBtn kind="quiet" icon="menu" square label="Menu" className="sh-phone" items={everything}/>
    </div>
  </header>;
}

function SearchBox({ go, onDone }) {
  const { q, setQ, owner, keyRef, inputRef, focus } = useSearch();
  const { open } = useLabWindow();
  const [active, setActive] = useState(false);
  const [at, setAt] = useState(0);
  const rows = useRef([]);
  const boxRef = useRef(null);
  const listId = useId().replace(/:/g, "");
  const listing = !owner && active && !!q.trim();
  // "/" goes to the search from anywhere, except while typing or while a dialog or a window is open.
  useEffect(() => {
    const onKey = e => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || typing(e.target) || otherModalOpen(null)) return;
      e.preventDefault(); focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focus]);
  // On a phone the box shows only while it is used: focus it as soon as the bar shows it.
  const seen = useRef(false);
  useEffect(() => {
    const shown = !!boxRef.current?.closest(".is-finding");
    if (shown && !seen.current) focus();
    seen.current = shown;
  });
  // … and is gone again once it is empty and nobody is in it, also when the page itself emptied it.
  useEffect(() => { if (!q && !active) onDone(); }, [q, active]);   // eslint-disable-line react-hooks/exhaustive-deps
  function choose(row) {
    if (!row) return;
    setQ(""); setActive(false); inputRef.current?.blur(); onDone();
    if (["unit", "cooling"].includes(row.target.kind)) open(row.target); else go("lab", { target: row.target });
  }
  function onKeyDown(e) {
    if (e.nativeEvent.isComposing) return;
    if (owner && keyRef.current?.(e)) { if (e.key === "Enter" || e.key === "Escape") onDone(); return; }
    if (e.key === "Escape") { e.preventDefault(); if (q) setQ(""); else { inputRef.current?.blur(); onDone(); } return; }
    if (!listing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); const n = rows.current.length; if (n) setAt(i => (i + (e.key === "ArrowDown" ? 1 : n - 1)) % n); }
    else if (e.key === "Enter") { e.preventDefault(); choose(rows.current[at]); }
  }
  return <div ref={boxRef} className="sh-find" role="search">
    <Icon name="search" size={16}/>
    <input ref={inputRef} type="text" value={q} autoComplete="off" spellCheck="false" aria-label="Search the lab" placeholder={owner?.placeholder || "Find server, owner, P/N, S/N"}
      role="combobox" aria-expanded={listing} aria-controls={listing ? listId : undefined} aria-autocomplete="list" aria-activedescendant={listing && rows.current.length ? `${listId}-${at}` : undefined}
      onChange={e => { setAt(0); setQ(e.target.value); }} onFocus={() => setActive(true)} onBlur={() => setActive(false)} onKeyDown={onKeyDown}/>
    {q.trim() ? <>{owner?.found != null && <output aria-live="polite">{owner.found} found</output>}<IconBtn kind="quiet" size="sm" icon="close" label="Clear the search" onPointerDown={e => e.preventDefault()} onClick={() => { setQ(""); focus(); }}/></>
      : <kbd className="k-kbd" aria-hidden="true">/</kbd>}
    <IconBtn kind="quiet" icon="close" label="Close the search" className="sh-phone" onClick={() => { setQ(""); onDone(); }}/>
    {listing && <SearchResults q={q} at={at} listId={listId} onRows={list => { rows.current = list; }} onChoose={choose}/>}
  </div>;
}
