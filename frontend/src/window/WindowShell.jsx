import { isValidElement, useEffect, useId, useRef, useState } from "react";
import { useConfirm } from "../components/ConfirmDialog.jsx";
import { cx, Icon, IconBtn, Mark, MenuBtn } from "../ui/kit.jsx";
import { useLabWindow } from "./labWindowContext.js";
import { pressBehind } from "./pressBehind.js";
import useWindowFocus from "./useWindowFocus.js";
import { draftText, WindowDraftContext } from "./windowDraft.js";

// The frame every lab window uses (server, PDU, KVM, rack, unit, cooling unit, 3D-only record): a sheet at the right of
// the page, a whole screen on a phone. CONTRACT.md lists the props. Escape, Close, Back and a click beside it close it;
// closing waits while `busyRef.current` is set (a save is running) and asks first while something typed is not saved
// (windowDraft.js). Where the page beside it is not dimmed, that click also does what it was aimed at (pressBehind.js).
//
// kind        "server" | "pdu" | "kvm" | "rack" | "unit" | "cooling" | "twin"   (data-window)
// name        the title (dir="auto")
// state       { word, tone }   tone: "ok" | "warn" | "bad" | "off" | "unknown": the mark before the name, the first fact
// mark        a mark of its own (ui/Icon.jsx: up | down | error | noaddr | off | none) instead of the tone's
// badges      [string | { text, tone, title } | an element with a key]   at most 2 are shown, in the order given
// tools       header tools (Native UI and the like), before Close
// facts       [node]   the line under the name, after the state's word
// bar         the main actions (shown to roles with can.operate; Viewers see readOnlyText)
// more        [MenuItem]  the More menu: { id, label, onSelect, icon?, tone?: "danger", separator?: true (a line before
//             it), disabled?, title? (why it is disabled), href?, anyone?: true (Viewers get it too) }
// deleteTarget / deleteRole   { kind, id } and "operator" | "admin": adds Delete (act.openDelete); a role that may not
//             sees it with the reason. In the bar when maybeGone, else last in More after a line, in red. A read-only
//             window (can.operate false, e.g. a removed server's) still shows it, after the read-only text, to a role
//             that may delete.
// banner      a notice under the header (removed, deleted, gone)
// can         { operate, admin }
// busyRef     closing is refused while busyRef.current is true
// readOnlyText  the bar's text for a role without can.operate
const MARKS = { ok: "up", warn: "error", bad: "down", off: "off" };
const TONES = { bad: "k-bad", warn: "k-warn" };
const plain = label => String(label).replace(/…$/, "");
export const READ_ONLY = "Read only. Changes need the Operator role.";

export default function WindowShell({ kind, name, state = null, mark = null, badges = [], tools = null, facts = [], bar = null, more = [],
  deleteTarget = null, deleteRole = "admin", maybeGone = false, banner = null, can = { operate: false, admin: false },
  busyRef = null, readOnlyText = READ_ONLY, onClose, children }) {
  const { act } = useLabWindow();
  const confirm = useConfirm();
  const panelRef = useRef(null);
  const closeRef = useRef(null);
  const inside = useRef(null);            // what had the focus last in this window
  const drafts = useRef(null);
  if (!drafts.current) drafts.current = new Map();
  const titleId = useId();
  async function tryClose() {
    if (busyRef?.current) return;
    const typed = draftText(drafts.current);
    if (typed && !(await confirm({ title: "Close without saving?", action: "Close without saving", tone: "primary", impact: `You changed ${typed} of ${name} and did not save it.` }))) {
      // Back to the field: a click beside the window had taken the focus out of it before the question came.
      requestAnimationFrame(() => { if (!panelRef.current?.contains(document.activeElement)) inside.current?.focus?.({ preventScroll: true }); });
      return;
    }
    onClose?.();
  }
  useWindowFocus(panelRef, { initialRef: closeRef, busyRef, onEscape: tryClose });
  // A click beside the window: on the dimmed layer, or on the page itself, which is inert while a window is open, so its
  // clicks arrive at the element around it. One that began inside the window (selecting text) is none, and neither is
  // the second press of a double click on the row that opened it.
  const layerRef = useRef(null), pressed = useRef(null);
  pressed.current = (spot, e) => {
    const aim = spot === "page" && !busyRef?.current && !draftText(drafts.current) ? { x: e.clientX, y: e.clientY } : null;
    tryClose();
    if (aim) pressBehind(aim);
  };
  useEffect(() => {
    let from = null;
    const spot = e => (e.target === layerRef.current ? "layer" : e.target.contains?.(document.querySelector("[data-window-backdrop]")) ? "page" : null);
    const down = e => { from = e.button === 0 && e.detail < 2 ? spot(e) : null; };
    const click = e => { if (from && spot(e) === from) pressed.current(from, e); from = null; };
    document.addEventListener("mousedown", down, true);
    document.addEventListener("click", click, true);
    return () => { document.removeEventListener("mousedown", down, true); document.removeEventListener("click", click, true); };
  }, []);
  // Announce the window (the assistant panel closes itself on a phone).
  useEffect(() => { window.dispatchEvent(new CustomEvent("dcim-server-window", { detail: { open: true, kind } })); }, [kind]);

  const mayDelete = !!deleteTarget && (deleteRole === "operator" ? can.operate : can.admin);
  const openDelete = () => act.openDelete?.([deleteTarget]);
  const items = (more || []).filter(item => item && (can.operate || item.anyone));
  const icons = items.some(item => item.icon);
  const menu = () => [
    ...items.flatMap(({ separator, title, label, icon, anyone, ...item }, i) => [separator && i > 0 && "-",
      { ...item, label: plain(label), icon: icon || (icons ? "blank" : null), note: item.note || (item.disabled ? title : undefined) }]),
    ...(deleteTarget && can.operate && !maybeGone ? [items.length > 0 && "-", { id: "delete", label: "Delete", icon: icons ? "trash" : null, tone: "danger", onSelect: openDelete,
      disabled: !mayDelete, note: mayDelete ? undefined : "Needs the Admin role" }] : []),
  ];
  const shownBadges = (badges || []).filter(Boolean).slice(0, 2).map(b => (typeof b === "string" ? { text: b } : b));      // an element stays as it is
  const shownFacts = (facts || []).filter(f => f != null && f !== false && f !== "");
  const hasMenu = items.length > 0 || (!!deleteTarget && can.operate && !maybeGone);

  return <div ref={layerRef} className="lab-window-layer z-[55]">
    <section ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} className="lab-window" onFocus={e => { inside.current = e.target; }}
      data-window={kind}>
      <div className="lab-window-head">
        <div className="lab-window-top">
          <Mark kind={mark || MARKS[state?.tone] || "none"} size={18}/>
          <h2 id={titleId} dir="auto" className="lab-window-name">{name}</h2>
          {shownBadges.map(b => isValidElement(b) ? b : <span key={b.text} className="lab-window-badge" data-tone={b.tone || undefined} title={b.title || undefined}>{b.text}</span>)}
          <div className="lab-window-tools">
            {tools}
            <IconBtn ref={closeRef} icon="close" label="Close" kind="quiet" className="lab-window-close" onClick={tryClose}/>
          </div>
        </div>
        {(state?.word || shownFacts.length > 0) && <p className="lab-window-facts" data-facts="">
          {state?.word && <span className={cx("lab-window-state", TONES[state.tone])} data-tone={state.tone || "unknown"}>{state.word}</span>}
          {shownFacts.map((fact, i) => <span key={i} dir="auto">{fact}</span>)}
        </p>}
        <div className="lab-window-bar" role="group" aria-label="Actions">
          {can.operate ? <>
            {bar}
            {mayDelete && maybeGone && <button type="button" className="lab-window-btn" data-tone="danger" onClick={openDelete}>Delete</button>}
          </> : <>
            <span className="lab-window-readonly">{readOnlyText}</span>
            {mayDelete && <button type="button" className="lab-window-btn" data-tone="danger" onClick={openDelete}>Delete</button>}
          </>}
          {hasMenu && <MenuBtn icon="more" caret={false} className="lab-window-more" aria-label={`More for ${name}`} menuLabel={`More for ${name}`} items={menu}><span>More</span></MenuBtn>}
        </div>
      </div>
      <WindowDraftContext.Provider value={drafts.current}>
        <div className="lab-window-body" data-window-body="">
          {banner}
          {children}
        </div>
      </WindowDraftContext.Provider>
    </section>
  </div>;
}

// A titled block of a window body: its title at the left, its facts beside it. stacked: the title above (tables, forms).
// collapsible: a <details> that renders its children only while open (what loads when it is asked for).
export function WindowSection({ title, id, collapsible = false, defaultOpen = true, stacked = false, children }) {
  const [open, setOpen] = useState(defaultOpen);
  if (!collapsible) return <section className="lab-window-section" data-section={id} data-stacked={stacked ? "" : undefined}><h3>{title}</h3><div className="lab-window-section-body">{children}</div></section>;
  return <details className="lab-window-section" data-section={id} data-stacked="" open={open} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary><Icon name="chevron" size={14}/>{title}</summary>
    {open && <div className="lab-window-section-body">{children}</div>}
  </details>;
}
