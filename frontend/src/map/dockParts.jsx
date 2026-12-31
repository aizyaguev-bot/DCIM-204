// Small parts of the details band shared by its views (map/Dock.jsx).
import { useEffect, useRef } from "react";
import { floorName } from "../components/racks/floors.js";
import { useEngineers } from "../engineers.jsx";
import { useLabWindow } from "../window/labWindowContext.js";
import { copyText } from "../ui/copyText.js";
import { Btn, cx } from "../ui/kit.jsx";
import { targetOf } from "./selection.js";

// One column: its title, its facts, its buttons. onSubmit makes it a form (its buttons then are Save and Cancel; Escape
// anywhere in it is onCancel, and stays in it).
export function Column({ title, className = "", rail = null, onSubmit = null, onCancel = null, children }) {
  const inside = <>
    <h3>{title}</h3>
    <div className="d-b">{children}</div>
    <div className="d-rail">{rail}</div>
  </>;
  return onSubmit
    ? <form className={cx("d-c", className)} noValidate onSubmit={e => { e.preventDefault(); onSubmit(); }} onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onCancel?.(); } }}>{inside}</form>
    : <section className={cx("d-c", className)}>{inside}</section>;
}

// The first column: what is selected, how it is, and what can be done with it.
export function Who({ mark = null, name, flag = null, rail = null, children }) {
  return <section className="d-c d-who">
    <h2><span className="d-title">{mark}<span className="k-cut" dir="auto" title={name}>{name}</span></span>{flag}</h2>
    <div className="d-b">{children}</div>
    <div className="d-rail">{rail}</div>
  </section>;
}

// A button whose action may be refused: it stays focusable, and its tooltip and a click say why.
export function ActBtn({ why = "", onClick, title, children, ...rest }) {
  const { act } = useLabWindow();
  return <Btn {...rest} aria-disabled={why ? "true" : undefined} title={why || title}
    onClick={e => { if (why) act.toast(why, { tone: "info", timeout: 6000 }); else onClick(e); }}>{children}</Btn>;
}

// What was pressed is disabled while it saves, and what is disabled loses the focus: hold() remembers it, and after the
// save it has the focus again.
export function useFocusHold(busy) {
  const held = useRef(null);
  useEffect(() => {
    if (busy) return;
    if (document.activeElement === document.body) held.current?.focus({ preventScroll: true });
    held.current = null;
  }, [busy]);
  return () => { held.current = document.activeElement; };
}

export const Lk = ({ children, ...rest }) => <button type="button" className="k-lk" {...rest}>{children}</button>;

// Beside a choice of an owner that has nobody to offer: why, and the way to read the list again.
export function NoEngineers() {
  const { error, refresh } = useEngineers() || {};
  return error ? <p role="alert" className="k-warn">The engineer list did not load. <Lk onClick={() => refresh?.().catch(() => {})}>Try again</Lk></p> : null;
}

// The ping monitor of every server that was shown here, by the server's key. A server that is renamed keeps its monitor, so
// the band can say which one it is now when its old name is asked for (DockPlace.jsx DockMissing).
export const seenMonitors = new Map();

// A list of links in a sentence: "OPT11, OPT12 and 3 more".
export function Links({ items, onPick, most = 4, onMore = null }) {
  const shown = items.slice(0, most), left = items.length - shown.length;
  return <>{shown.map((item, i) => <span key={item.id}>{i > 0 && ", "}<Lk dir="auto" onClick={() => onPick(item)}>{item.name}</Lk></span>)}
    {left > 0 && <> and {onMore ? <Lk onClick={onMore}>{left} more</Lk> : `${left} more`}</>}</>;
}

// The unit that was chosen left this floor (mapModel unitAway): where it is now.
export const UnitAway = ({ away, unit, word, onSelect }) => <p role="status" className="k-warn">{away.floor
  ? <>The unit you chose is on <Lk onClick={() => onSelect({ ...targetOf(away.floor), unit })}>{floorName(away.floor.rack, away.floor.n)}</Lk> now</> : `The unit you chose is not on this ${word} any more`}</p>;

// The address of one thing, to send to somebody: it opens the Lab page with it selected.
export const linkTo = query => `${window.location.origin}/?tab=lab&${query}`;
export function useCopyLink() {
  const { act } = useLabWindow();
  return async (query, name) => {
    const link = linkTo(query);
    act.toast(await copyText(link) ? `Copied the link to ${name}.` : `The browser did not allow copying. The link: ${link}`, { timeout: 8000 });
  };
}

// The time of an event, short: "14:05" today, else "21 Dec".
export function shortTime(ms, now = Date.now()) {
  if (ms == null) return "";
  const at = new Date(ms), today = new Date(now);
  return at.toDateString() === today.toDateString() ? at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
    : at.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}
