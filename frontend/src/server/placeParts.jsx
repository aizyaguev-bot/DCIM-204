// What the dialogs about a server's place share: the floors of a rack to choose from, the "Now / After" table of a dry
// run, and what stands beside them. Words and rows: moveText.js. Styles: place.css (prefix pl-).
import { useId, useMemo, useRef } from "react";
import { Btn, cx } from "../ui/kit.jsx";
import { changeGroups, floorSays, floorWord, uncheckedWords } from "./moveText.js";
import "./place.css";

// One place of a list, as a radio button: its number or its name, and what stands there.
//   rows [{ value, lead, says, dim, disabled }]
export function PlaceChoice({ label, rows, value, disabled = false, columns = 1, onPick, className = "", ...rest }) {
  const name = useId();
  return <fieldset className={cx("pl-choice", className)} disabled={disabled} {...rest}>
    <legend>{label}</legend>
    <div style={columns > 1 ? { gridTemplateRows: `repeat(${Math.ceil(rows.length / columns)}, auto)`, gridAutoFlow: "column", gridAutoColumns: "minmax(0, 1fr)" } : undefined}>
      {rows.map(row => <label key={row.value} className="pl-place" data-on={value === row.value || undefined} data-off={row.disabled || undefined}>
        <input type="radio" name={name} value={row.value} checked={value === row.value} disabled={row.disabled} onChange={() => onPick(row.value)}/>
        {row.lead != null && <span>{row.lead}</span>}<b className={cx("k-cut", row.dim && "is-dim")} dir="auto" title={row.says}>{row.says}</b>
      </label>)}
    </div>
  </fieldset>;
}

// The floors of a rack (moveText.js floorRows): floor 1 is at the top, as in the rack. Storage shelves stand in two columns.
export function FloorChoice({ rack, rows, value, disabled, onPick }) {
  return <PlaceChoice label={floorWord(rack)} columns={rows.length > 8 ? 2 : 1} value={value} disabled={disabled} onPick={onPick} data-floor-choice=""
    rows={rows.map(r => ({ value: r.u, lead: r.u, says: floorSays(r), dim: r.own || !r.names.length, disabled: r.own }))}/>;
}

// A table of what is now and what is after. A value that stays is said quietly, so what changes stands out.
//   groups [{ key, name, unplaced, rows: [{ what, now: [text], after: [text], same }] }]; other: lines under the table
//   only    the key of the server the dialog is about: alone in the table, its name is not repeated
//   busy    a newer preview is being read, so this one is shown as old
export function NowAfter({ groups, other = [], only = null, busy = false, wide = false }) {
  const cell = list => (list.length ? list.map(line => <span key={line} dir="auto">{line}</span>) : <span>None</span>);
  return <div className="pl-changes" data-changes="" aria-busy={busy || undefined} data-old={busy || undefined}>
    <table className={cx("pl-table", wide && "is-wide")}>
      <thead><tr><th><span className="k-sr">What</span></th><th>Now</th><th>After</th></tr></thead>
      {groups.map(g => <tbody key={g.key} data-server={g.key} data-unplaced={g.unplaced || undefined}>
        {(groups.length > 1 || g.key !== only) && <tr className="pl-name"><th colSpan={3} scope="rowgroup" dir="auto">{g.name}</th></tr>}
        {g.rows.map(r => <tr key={r.what} data-what={r.what.toLowerCase()}>
          <th scope="row">{r.what}</th><td>{cell(r.now)}</td>{r.same ? <td className="k-dim">Stays</td> : <td data-new="">{cell(r.after)}</td>}
        </tr>)}
      </tbody>)}
    </table>
    {other.length > 0 && <ul className="pl-other" data-other="">{other.map(line => <li key={line} dir="auto">{line}</li>)}</ul>}
  </div>;
}

// The table of a move's, a clear's or a port change's dry run: every server it involves.
export function ChangeTable({ plan, servers, notDrawn = false, ...rest }) {
  const table = useMemo(() => changeGroups(plan, servers, { notDrawn }), [plan, servers, notDrawn]);
  return <NowAfter {...table} {...rest}/>;
}

// Ports as numbers: a click chooses one. ports: [{ value, port, words, watts }]; watts: something without a name draws
// that much on it, so it gets a ring and says so.
export function PortChips({ label, ports, isOn, onPick, disabled = false }) {
  return <><div className="pl-chips" role="group" aria-label={label}>{ports.map(p => {
    const draws = p.watts ? `draws ${p.watts} W now` : "";
    return <button key={p.value} type="button" aria-pressed={isOn(p)} disabled={disabled} data-load={draws ? "" : undefined} title={draws ? `Something without a name ${draws}` : undefined}
      aria-label={draws ? `${p.words}, ${draws}` : p.words} onClick={() => onPick(p)}>{p.port}</button>;
  })}</div>
  {ports.some(p => p.watts) && <p className="k-dim pl-hint">A ring: something without a name draws power there.</p>}</>;
}

// The last preview that was shown, so the table stays in its place (as old) while the next one is read.
export function useLastPlan(plan) {
  const last = useRef(null);
  if (plan) last.current = plan;
  return plan || last.current;
}

// Why what changes could not be read, with a button that asks again. The button goes with these words, so the dialog itself
// takes the focus.
export function ReadAgain({ children, onAgain }) {
  return <>{children}<p><Btn size="sm" data-action="read-again" onClick={e => { e.currentTarget.closest("[data-dialog]")?.focus(); onAgain(); }}>Try again</Btn></p></>;
}

// Ports nobody could read, so a name may stay on them. reading: they are being asked now.
export function Unchecked({ list, reading = false }) {
  if (!list?.length) return null;
  return reading ? <p className="k-dim pl-line" role="status" data-unchecked="reading">Reading the port names of {list.map(d => d.device_name || d.device_id).join(", ")}</p>
    : <p className="dlg-note" data-tone="warn" role="alert" dir="auto" data-unchecked="">{uncheckedWords(list)}</p>;
}
