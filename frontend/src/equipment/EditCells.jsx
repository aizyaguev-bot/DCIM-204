// The two values of a server that are changed right in the list (Operator): its owner, chosen from a menu, and the address
// the ping monitor checks, typed in a small form at the cell. Both save the way the Lab page and the server's window do.
import { useEffect, useRef, useState } from "react";
import { defaultMonitorHost } from "../server/serverHistory.js";
import { saveMonitorAddress } from "../server/monitorAddress.js";
import { perKeyWords } from "../server/serverText.js";
import { useOwnerSave } from "../server/useOwnerSave.js";
import { Btn, cx, Icon, Menu } from "../ui/kit.jsx";
import { pastOwner } from "./equipmentModel.js";

// The first of some values and how many more there are; the number is never cut.
export const First = ({ list }) => <span className="eq-first"><span className="k-cut" dir="auto">{list[0]}</span>{list.length > 1 && <span className="k-dim">{` +${list.length - 1}`}</span>}</span>;

// ── owner ──
const UNREAD = "The owners are not read yet";
export const mayOwn = data => data.owners != null && data.engineers != null;
function ownerItems(data, { owner, units }, choose) {
  const people = (data.engineers || []).filter(e => e.active), past = pastOwner(data.engineers, owner);
  return [units.length > 0 && `The ${units.length > 1 ? "units" : "unit"} on its floor ${units.length > 1 ? "get" : "gets"} the same owner`,
    past && { id: "now", ...past, checked: true, disabled: true }, ...people.map(e => ({ id: e.id, label: e.name, icon: "user", checked: e.name === owner, onSelect: () => choose(e.id) })),
    "-", { id: "none", label: "No owner", icon: "close", disabled: !owner, onSelect: () => choose(null) }];
}
const refused = (server, act, error) => act.toast(`The owner of ${server.name} was not saved: ${String(error?.message || error).replace(/^Not saved:\s*/i, "")}`, { tone: "error" });

// The menu alone, for a row that has no owner cell (a phone): anchor is the button it opens under.
export function OwnerMenu({ server, act, data, anchor, onClose }) {
  const save = useOwnerSave(server.record, act);
  return <Menu anchor={anchor} label={`Owner of ${server.name}`} onClose={onClose} items={ownerItems(data, server, id => save(id).catch(e => refused(server, act, e)))}/>;
}

// What two feeds of one server were saved with, when they differ: "OPT53 (PSU1): Dana Levi, OPT53 (PSU2): Roy Cohen".
export const perFeed = (record, found, show) => (found?.disagree ? perKeyWords(record, found.perKey, show) : "");

// owners: all of its owners, the shown one first. open, onOpen(bool): kept by the page, which leaves every row where it is
// while an editor is open.
export function OwnerCell({ server, owners = [], act, data, can, open, onOpen }) {
  const save = useOwnerSave(server.record, act);
  const [busy, setBusy] = useState(false);
  const button = useRef(null);
  const feeds = perFeed(server.record, server.record.owner), split = feeds && `Its feeds have different owners. ${feeds}`;
  const shown = server.owner ? <First list={[server.owner, ...owners.slice(1)]}/> : <span className="k-dim">{server.noOwner ? "No owner" : "–"}</span>;
  const says = busy ? "Saving" : server.owner ? `${server.owner}${owners.length > 1 ? ` +${owners.length - 1}` : ""}` : server.noOwner ? "No owner" : UNREAD;
  if (!can.operate) return <span title={split || server.owner || (server.noOwner ? undefined : UNREAD)}>{shown}</span>;
  async function choose(id) {
    setBusy(true);
    try { await save(id); } catch (e) { refused(server, act, e); } finally { setBusy(false); }
  }
  return <>
    <button ref={button} type="button" className="eq-ed" data-own="" data-action="owner" aria-haspopup="menu" aria-expanded={open} aria-busy={busy || undefined} disabled={!mayOwn(data)} aria-label={`${says}. Change the owner of ${server.name}`}
      title={split || (mayOwn(data) ? `${server.owner || "No owner"}. Click to change it` : UNREAD)} onClick={() => { if (!busy) onOpen(!open); }}
      onKeyDown={e => { if (e.key === "ArrowDown" && !open && !busy) { e.preventDefault(); e.stopPropagation(); onOpen(true); } }}>{busy ? <span className="k-dim">Saving</span> : shown}<Icon name="down" size={13}/></button>
    {open && <Menu anchor={button.current} label={`Owner of ${server.name}`} items={ownerItems(data, server, choose)} onClose={back => { onOpen(false); if (back) button.current?.focus({ preventScroll: true }); }}/>}
  </>;
}

// ── address ──
export const mayAddress = (can, data) => can.operate && data.monitoring != null;

// Enter saves, Escape cancels. A refused save keeps what was typed, says why and goes back to the field.
export function AddressForm({ server, act, onClose }) {
  const [host, setHost] = useState(() => server.address || defaultMonitorHost(server.record));
  const [state, setState] = useState({ busy: false, error: "" });
  const from = useRef(server.monitor || null);      // the monitor the form opened with: an address saved since then is told, not replaced
  const input = useRef(null);
  useEffect(() => { input.current?.focus({ preventScroll: true }); input.current?.select(); }, []);
  async function save(e) {
    e.preventDefault();
    const next = host.trim();
    if (state.busy) return;
    if (next && next === server.address) { onClose(); return; }
    setState({ busy: true, error: "" });
    try {
      await act.during(() => saveMonitorAddress({ key: server.key, name: server.name, rack: server.rack || "", host: next, from: from.current }));
      await act.reload(["monitoring"]);
      act.toast(`${server.name} is checked at ${next} now.`);
      onClose();
    } catch (err) {
      if (err.now) { from.current = err.now; act.reload(["monitoring"]); }
      setState({ busy: false, error: err.message || String(err) });
      input.current?.focus({ preventScroll: true });
    }
  }
  return <div className="eq-pop" data-own="" onKeyDown={e => { if (e.key === "Escape" && !state.busy) { e.preventDefault(); e.stopPropagation(); onClose(); } else if (e.key !== "Tab") e.stopPropagation(); }}>
    <form noValidate onSubmit={save}>
      <input ref={input} className="k-in" dir="auto" aria-label={`Address of ${server.name} to ping`} placeholder="IP address or DNS name" maxLength={253} autoComplete="off" spellCheck={false} readOnly={state.busy}
        aria-invalid={state.error ? true : undefined} value={host} onChange={e => setHost(e.target.value)}/>
      <Btn type="submit" kind="go" disabled={state.busy}>{state.busy ? "Saving" : "Save"}</Btn><Btn disabled={state.busy} onClick={onClose}>Cancel</Btn>
    </form>
    {state.error ? <p role="alert" className="k-bad" dir="auto">{state.error}</p> : <p>The ping monitor checks {server.name} at this address.</p>}
  </div>;
}

// An address that only repeats the server's name is dim, so the one that differs stands out.
export function AddressCell({ server, note, act, data, can, editing, onEdit }) {
  const button = useRef(null);
  const same = server.address.toLowerCase() === server.name.toLowerCase();
  const about = [server.address || "No address to ping", note].filter(Boolean).join(". ");
  const shown = server.address ? <span className={cx("k-cut k-mono", same && "eq-same")}>{server.address}</span> : <span className={server.status.key === "noaddr" ? "k-warn" : "k-dim"}>No address</span>;
  if (!mayAddress(can, data)) return <span title={about}>{shown}</span>;
  return <>
    <button ref={button} type="button" className="eq-ed" data-own="" data-action="address" aria-label={`${server.address || "No address"}. Change the address of ${server.name}`} title={`${about}. Click to change it`} onClick={() => onEdit(true)}>{shown}<Icon name="edit" size={13}/></button>
    {editing && <AddressForm server={server} act={act} onClose={() => { onEdit(false); button.current?.focus({ preventScroll: true }); }}/>}
  </>;
}
