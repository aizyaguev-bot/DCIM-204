// The outlets of a PDU and the ports of a KVM in their windows (pages/PduDetail.jsx, pages/KvmDetail.jsx): one row each,
// in one or two columns, with the name edited in its place (usePortNames.js). Styles: devices.css.
import { useEffect, useRef } from "react";
import { useWindowDraft } from "../window/windowDraft.js";
import { Btn, cx, IconBtn, Mark } from "../ui/kit.jsx";
import { many } from "../map/mapModel.js";
import "./devices.css";

const upper = word => word[0].toUpperCase() + word.slice(1);

// rows down each column in their order (one column on a phone). children(row) gives the row.
export function PortColumns({ rows, columns = 2, label, children }) {
  const each = Math.ceil(rows.length / columns), lists = Array.from({ length: columns }, (_, i) => rows.slice(i * each, (i + 1) * each)).filter(list => list.length);
  return <div className="dv-cols" data-cols={lists.length} role="group" aria-label={label}>
    {lists.map(list => <ol key={list[0].n} className="dv-col" start={list[0].n}>{list.map(children)}</ol>)}
  </div>;
}

// One row. at: the outlet or port the address names; it is brought into view once.
export function PortRow({ n, at = false, names, className, children, ...rest }) {
  const row = useRef(null), open = names.isOpen(n);
  useEffect(() => { if (at) row.current?.scrollIntoView({ block: "center" }); }, [at]);
  return <li ref={row} className={cx("dv-row", className)} data-n={n} data-at={at ? "" : undefined} data-open={open ? "" : undefined} {...rest}>
    <i>{n}</i>{children}
  </li>;
}

// The name in a row: the way to its server, else the way to its editor, else plain text. empty: what a row without a
// name says; mark: what is marked at its server (rackModel.js serverMark). The pencil shows on hover and focus; the row's
// menu has the same action for a touch screen.
export function PortName({ n, name, empty, names, device, can, server = null, onServer, mark = null }) {
  const word = names.word, edit = () => names.start(n), says = `${name ? "Rename" : "Name"} ${word} ${n}`;
  const text = <span className="k-cut">{name || empty}</span>;
  return <span className="dv-name" data-empty={name ? undefined : ""}>
    {server ? <button type="button" className="dv-nm" dir="auto" title={mark?.word ? `${name}: ${mark.word.toLowerCase()}. Show the server` : `${name}: show the server`} data-action="open-server" onClick={() => onServer(server)}>{mark && <Mark kind={mark.kind} size={11}/>}{text}</button>
      : can.operate ? <button type="button" className="dv-nm" dir="auto" title={`${name ? `${name}: ` : ""}${says.toLowerCase()}`} data-action="name-port" onClick={edit}>{text}</button>
        : <span className="dv-nm" dir="auto" title={name || undefined}>{text}</span>}
    {can.operate && <IconBtn icon="edit" size="xs" kind="quiet" iconSize={14} className="dv-pen" label={says} aria-label={`${says} on ${device.name}`} data-action="rename-port" onClick={edit}/>}
  </span>;
}

// The name while it is typed. Alone in its editor it has its own Save and Cancel; with others NamesBar has them.
export function PortField({ n, names, device }) {
  const input = useRef(null), alone = names.open === 1, id = `dv-name-${n}`;
  const hint = names.hint(n), value = names.text(n), word = names.word;
  useEffect(() => { if (!names.all) { input.current?.focus({ preventScroll: true }); input.current?.select(); } }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  function onKeyDown(e) {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (!names.all) { names.save(); return; }
    // All names are open: Enter goes on to the next one; the last one saves.
    const fields = [...input.current.closest(".dv-cols").querySelectorAll("input")], next = fields[fields.indexOf(input.current) + (e.shiftKey ? -1 : 1)];
    if (next) { next.focus(); next.select(); } else if (!e.shiftKey) names.save();
  }
  return <>
    <input ref={input} id={id} className="k-in dv-in" dir="auto" aria-label={`Name of ${word} ${n} on ${device.name}`} aria-describedby={hint ? `${id}-hint` : undefined} placeholder={`${upper(word)} ${n}`}
      maxLength={200} autoComplete="off" autoCorrect="off" spellCheck={false} readOnly={names.saving} data-changed={names.isChanged(n) ? "" : undefined} value={value} onChange={e => names.type(n, e.target.value)} onKeyDown={onKeyDown}/>
    {alone && <><Btn size="sm" kind="go" data-action="save-name" disabled={names.saving} onClick={names.save}>{names.saving ? "Saving" : "Save"}</Btn><Btn size="sm" disabled={names.saving} onClick={() => names.cancel(n)}>Cancel</Btn></>}
    {names.open > 1 && <IconBtn icon="close" size="sm" kind="quiet" label={`Leave ${word} ${n} as it is`} disabled={names.saving} onClick={() => names.cancel(n)}/>}
    {hint && <p id={`${id}-hint`} className="dv-hint k-warn" dir="auto">{hint.name} is on {hint.where.join(", ")} already. Saving changes only this {word}; to move a server, use Move on the server.</p>}
    {alone && <NamesNote names={names}/>}
  </>;
}

// What went wrong, and what somebody else saved meanwhile (the typed text is kept).
function NamesNote({ names }) {
  return <>
    {names.error && <p role="alert" className="dv-hint k-bad" dir="auto">{names.error}</p>}
    {names.note && <p role="status" className="dv-hint k-warn" dir="auto" data-names-note="">{names.note}</p>}
  </>;
}

// Save and Cancel for several names, in sight while the rows scroll.
export function NamesBar({ names }) {
  const n = names.changed.length;
  useWindowDraft(n === 1 ? `the name of ${names.word} ${names.changed[0]}` : `${n} ${names.word} names`, n > 0);
  if (!names.all && names.open < 2) return null;
  return <div className="dv-save" role="group" aria-label="Names">
    <NamesNote names={names}/>
    <p className="k-dim">{n ? `${many(n, "name")} changed` : names.all ? "Enter goes to the next name" : ""}</p>
    <Btn data-action="cancel-names" disabled={names.saving} onClick={names.cancelAll}>Cancel</Btn>
    <Btn kind="go" data-action="save-names" disabled={names.saving} onClick={names.save}>{names.saving ? "Saving" : "Save"}</Btn>
  </div>;
}

// The first name gets the focus when all of them open.
export function useFirstField(names, rootRef) {
  useEffect(() => { if (names.all) rootRef.current?.querySelector(".dv-cols input")?.focus({ preventScroll: true }); }, [names.all]);   // eslint-disable-line react-hooks/exhaustive-deps
}
