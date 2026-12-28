// Shared controls of the site (styles: ui/kit.css, class prefix k-). Every new screen is built from these, so a button,
// a menu or a field looks and behaves the same everywhere.
import { forwardRef, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon.jsx";

export { Icon, Mark, Logo } from "./Icon.jsx";
export const cx = (...parts) => parts.filter(Boolean).join(" ");

// <Btn icon="plus" kind="go" size="sm">Add server</Btn>; kind: go | danger | quiet; size: sm | xs. href makes it a link.
export const Btn = forwardRef(function Btn({ icon = null, kind = "", size = "", square = false, iconSize, className = "", href, children, ...rest }, ref) {
  const cls = cx("k-btn", kind, size, square && "sq", className);
  const inside = <>{icon && <Icon name={icon} size={iconSize || (square ? 18 : 16)}/>}{children}</>;
  return href ? <a ref={ref} href={href} className={cls} {...rest}>{inside}</a> : <button ref={ref} type="button" className={cls} {...rest}>{inside}</button>;
});

// An icon alone: label is its accessible name and its tooltip.
export const IconBtn = forwardRef(function IconBtn({ label, icon, title, ...rest }, ref) {
  return <Btn ref={ref} icon={icon} square aria-label={label} title={title ?? label} {...rest}/>;
});

// A name of a thing: cut with "…" when it does not fit, whole in the tooltip, in its own direction (Hebrew names).
export function Name({ children, className = "", as: Tag = "span", ...rest }) {
  const text = children == null ? "" : String(children);
  return <Tag className={cx("k-cut", className)} dir="auto" title={text} {...rest}>{text}</Tag>;
}

// One choice of a few: options [[value, label] | { value, label }]. disabled: the whole choice waits (a save is running).
export function Seg({ label, value, options, onChange, disabled = false, className = "" }) {
  return <div className={cx("k-seg", className)} role="group" aria-label={label}>
    {options.map(o => { const [v, text] = Array.isArray(o) ? o : [o.value, o.label]; return <button key={v} type="button" disabled={disabled} aria-pressed={value === v} onClick={() => onChange(v)}>{text}</button>; })}
  </div>;
}

// "Updated 14:05:12": when a PDU or a KVM last answered; amber once nothing arrived for more than two minutes.
export function Updated({ at, className = "" }) {
  const [, tick] = useState(0);
  useEffect(() => { const timer = setInterval(() => tick(n => n + 1), 15000); return () => clearInterval(timer); }, []);
  const old = !!at && Date.now() - at.getTime() > 120000;
  return <span className={cx("k-updated", old && "k-warn", className)} title="When a PDU or a KVM last answered">{at ? `Updated ${at.toLocaleTimeString("en-GB")}` : "Waiting for the devices"}</span>;
}

// A filter with its count. on: pressed.
export function Toggle({ on = false, tone = null, children, className = "", ...rest }) {
  return <button type="button" className={cx("k-tg", className)} aria-pressed={on} data-tone={tone || undefined} {...rest}>{children}{on && <Icon name="close" size={13}/>}</button>;
}

export function Field({ label, hint = null, children, className = "" }) {
  return <label className={cx("k-field", className)}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

// A page's frame: its heading, one sentence, its tools at the right, its content.
export function Page({ title, note = null, tools = null, name, className = "", children }) {
  return <main className={cx("k-page", className)} data-page={name}>
    <header className="k-page-head"><h1>{title}</h1>{note && <p>{note}</p>}{tools && <div className="k-page-tools">{tools}</div>}</header>
    {children}
  </main>;
}

// ── Menus ──
// items: [ "Heading" | "-" (a line) | { id?, label, icon?, hint?, note?, tone?: "danger", disabled?, checked?, href?, newTab?, onSelect } | false ]
// Opened by a click or Down; the arrows, Home, End and a letter move, Escape and Tab close it, focus returns to its button.
// A disabled item stays focusable and says why (note), so a missing action is never a riddle.
export function Menu({ anchor, items, label, onClose }) {
  const ref = useRef(null);
  const [at, setAt] = useState(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useLayoutEffect(() => {
    const place = () => {
      const a = anchor?.getBoundingClientRect?.(), b = ref.current?.getBoundingClientRect();
      if (!a || !b) return;
      const left = Math.max(8, Math.min(a.left, window.innerWidth - b.width - 8));
      const below = a.bottom + 6 + b.height <= window.innerHeight - 8;
      const top = below ? a.bottom + 6 : Math.max(8, a.top - b.height - 6);
      setAt(old => (old && old.left === left && old.top === top ? old : { left, top }));
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [anchor, items]);
  useEffect(() => {
    const list = () => [...(ref.current?.querySelectorAll('[role="menuitem"]') || [])];
    (list().find(el => el.getAttribute("aria-disabled") !== "true") || list()[0] || ref.current)?.focus({ preventScroll: true });
    // Window capture runs before the listeners of a window or a dialog under the menu, so Escape closes only the menu.
    const onKey = e => {
      const all = list(), i = all.indexOf(document.activeElement);
      const go = n => { e.preventDefault(); e.stopPropagation(); all[(n + all.length) % all.length]?.focus(); };
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeRef.current(true); }
      else if (e.key === "Tab") { anchor?.focus?.({ preventScroll: true }); closeRef.current(false); }      // the Tab goes on from its button
      else if (e.key === "ArrowDown") go(i + 1);
      else if (e.key === "ArrowUp") go(i < 0 ? all.length - 1 : i - 1);
      else if (e.key === "Home") go(0);
      else if (e.key === "End") go(all.length - 1);
      else if (e.key.length === 1 && /\S/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const next = [...all.slice(i + 1), ...all.slice(0, i + 1)].find(el => el.textContent.trim().toLowerCase().startsWith(e.key.toLowerCase()));
        e.preventDefault(); e.stopPropagation(); next?.focus();
      }
    };
    const onDown = e => { if (!ref.current?.contains(e.target) && !anchor?.contains?.(e.target)) closeRef.current(false); };
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown, true);
    return () => { window.removeEventListener("keydown", onKey, true); document.removeEventListener("pointerdown", onDown, true); };
  }, [anchor]);
  const shown = items.filter(Boolean);
  return createPortal(<div ref={ref} className="k-pop" role="menu" aria-label={label} tabIndex={-1} style={at ? { left: at.left, top: at.top } : { left: 0, top: 0, opacity: 0 }}>
    {shown.map((item, i) => {
      if (item === "-") return <hr key={i}/>;
      if (typeof item === "string") return <p key={i} dir="auto">{item}</p>;
      const inside = <>{(item.icon || item.checked != null) && <Icon name={item.checked ? "check" : item.icon || "blank"} size={16}/>}<span dir="auto">{item.label}{item.note && <small>{item.note}</small>}</span>{item.hint != null && <em>{item.hint}</em>}</>;
      const props = { role: "menuitem", tabIndex: -1, "data-tone": item.tone || undefined, "data-item": item.id || undefined, "aria-disabled": item.disabled ? "true" : undefined, "aria-current": item.checked ? (item.href ? "page" : "true") : undefined };
      const choose = e => {
        if (item.disabled) { e.preventDefault(); return; }
        // A link opened in a new tab (Ctrl, Shift or the middle button) is the browser's; a plain click is the app's.
        if (item.href && item.onSelect) { if (e.ctrlKey || e.metaKey || e.shiftKey) { closeRef.current(false); return; } e.preventDefault(); }
        closeRef.current(true); item.onSelect?.();
      };
      return item.href && !item.disabled
        ? <a key={item.id || i} {...props} href={item.href} {...(item.newTab ? { target: "_blank", rel: "noopener noreferrer" } : {})} onClick={choose}>{inside}</a>
        : <button key={item.id || i} type="button" {...props} onClick={choose}>{inside}</button>;
    })}
  </div>, document.body);
}

// A button that opens a menu. items may be a function (read when it opens).
export const MenuBtn = forwardRef(function MenuBtn({ items, menuLabel, label, children, icon, caret = true, square = false, onOpen, ...rest }, ref) {
  const [open, setOpen] = useState(false);
  const own = useRef(null);
  const set = el => { own.current = el; if (typeof ref === "function") ref(el); else if (ref) ref.current = el; };
  const close = back => { setOpen(false); if (back) own.current?.focus({ preventScroll: true }); };
  const list = open ? (typeof items === "function" ? items() : items) : [];
  return <>
    <Btn ref={set} icon={icon} square={square} aria-label={label} title={rest.title ?? (square ? label : undefined)} aria-haspopup="menu" aria-expanded={open} {...rest}
      onClick={() => { if (!open) onOpen?.(); setOpen(o => !o); }}
      onKeyDown={e => { if (e.key === "ArrowDown" && !open) { e.preventDefault(); onOpen?.(); setOpen(true); } }}>{children}{caret && !square && <Icon name="down" size={14}/>}</Btn>
    {open && <Menu anchor={own.current} items={list} label={menuLabel || label || (typeof children === "string" ? children : "Menu")} onClose={close}/>}
  </>;
});
