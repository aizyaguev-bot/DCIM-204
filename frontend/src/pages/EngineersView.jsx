// Admin, Engineers: the names behind every Owner field, what each one owns, and the owners that are not in the list.
// engineers.jsx loads it when first shown. The rows and their words: accountModel.js.
import { useMemo, useRef, useState } from "react";
import { accountRequest, useAccounts } from "../accounts.jsx";
import { useEngineers } from "../engineers.jsx";
import { buildMap } from "../map/mapModel.js";
import { usePageSearch, useSearch } from "../shell/searchContext.js";
import { Btn, Icon, MenuBtn, Page } from "../ui/kit.jsx";
import { useLabData } from "../window/labWindowContext.js";
import { engineerRows, engineersNote, engineerStatus, filterEngineers, ownUnits, sameName } from "./accountModel.js";

const SHOWN = 10;                                                 // the things one owner has: this many, the rest on Equipment

export function EngineersView() {
  const { canAdmin } = useAccounts();
  const { engineers, error: loadError, refresh } = useEngineers();
  const { data, act, errors } = useLabData("all");
  const { q } = useSearch();
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState(null);                 // the id of the row whose name is a field now
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const nameRef = useRef(null), tableRef = useRef(null);
  const map = useMemo(() => buildMap(data), [data]);
  const fresh = useMemo(() => engineerRows({ engineers: engineers || [], servers: map.servers, units: ownUnits(map, data.owners), owners: map.ready ? data.owners : null }), [engineers, map, data.owners]);
  // A new name comes back in two answers, the list and the owners: the rows change once, when both are in.
  const rowsRef = useRef(fresh);
  if (!busy) rowsRef.current = fresh;
  const shown = filterEngineers(rowsRef.current, q);
  usePageSearch({ id: "engineers", placeholder: "Find an engineer or a server", found: engineers && q.trim() ? shown.length : null });
  if (!canAdmin) return <Page title="Engineers" name="engineers"><p role="alert" className="k-note">Only an Admin can change the list of engineers.</p></Page>;

  // One change at a time; the list is read again and the result is said. The answer: "" when it was saved, or why not.
  async function save(change) {
    if (busy) return "Another change is being saved.";
    setBusy(true); setError("");
    try {
      const done = await act.during(change);
      await refresh().catch(() => {});                            // the change is saved; a list that did not load says so itself
      act.toast(done.text, { undo: done.undo || null });
      return "";
    } catch (e) { return e.message; }
    finally { setBusy(false); }
  }
  const saveOrSay = async change => { const why = await save(change); setError(why); return !why; };
  async function add(e) {
    e.preventDefault();
    const typed = name.trim(), known = engineers.find(p => sameName(p.name, typed));
    if (!typed) { nameRef.current?.focus(); return; }
    if (known) { setError(known.active ? `${known.name} is already in the list.` : `${known.name} is in the list and inactive. Activate that entry.`); nameRef.current?.select(); return; }
    if (await saveOrSay(async () => { const made = await accountRequest("/engineers", "POST", { name: typed }); return { text: `${made.name} can be chosen as an owner now.` }; })) setName("");
    nameRef.current?.focus();
  }
  // Only the name is sent, so a new name never activates an engineer again. Its field shows why it was not saved.
  const rename = (p, to) => save(async () => { const made = await accountRequest(`/engineers/${p.id}`, "PUT", { name: to }); await act.reload(["owners"]); return { text: `${p.name} is now ${made.name} everywhere.` }; });
  // At once, with an Undo: nothing is lost, the engineer keeps what they own and leaves the choices of the Owner fields.
  const setActive = (p, active, undone = false) => saveOrSay(async () => {
    await accountRequest(`/engineers/${p.id}`, "PUT", { name: p.name, active });
    return { text: active ? `${p.name} can be chosen as an owner again.` : `${p.name} is inactive: not offered as an owner any more.`, undo: undone ? null : () => setActiveRef.current({ ...p, active }, !active, true) };
  });
  const setActiveRef = useRef(null);
  setActiveRef.current = setActive;
  // An owner that was typed before the list existed: the name joins the list, and what it owns points to the entry, so
  // a later rename reaches it. A name that is there with other capitals is that entry.
  const adopt = row => saveOrSay(async () => {
    const made = engineers.find(p => sameName(p.name, row.name)) || await accountRequest("/engineers", "POST", { name: row.name });
    for (const key of row.assets) await accountRequest(`/opt-owners/${encodeURIComponent(key)}`, "PUT", { engineer_id: made.id });
    return { text: `${made.name} is in the list now and can be chosen as an owner.` };
  });
  // The name's own button takes the focus back when its field closes.
  const stopRenaming = id => { setRenaming(null); requestAnimationFrame(() => tableRef.current?.querySelector(`[data-name="${CSS.escape(id)}"]`)?.focus()); };
  const menu = p => [
    { id: "rename", label: "Rename", icon: "edit", onSelect: () => setRenaming(p.id) },
    p.active ? { id: "active", label: "Deactivate", icon: "pause", note: "Keeps what they own and leaves the Owner fields", disabled: busy, onSelect: () => setActive(p, false) }
      : { id: "active", label: "Activate", icon: "play", note: "Can be chosen as an owner again", disabled: busy, onSelect: () => setActive(p, true) },
  ];

  return <Page title="Engineers" name="engineers" note={engineers && engineersNote(engineers)} tools={<form className="ac-add" onSubmit={add}>
    <input ref={nameRef} className="k-in" dir="auto" aria-label="Name of the new engineer" placeholder="New engineer's name" autoComplete="off" maxLength={120} disabled={!engineers} value={name}
      onChange={e => { setName(e.target.value); setError(""); }}/>
    <Btn type="submit" icon="plus" kind="go" disabled={!engineers || busy}>Add engineer</Btn></form>}>
    {(error || loadError) && <div role="alert" className="k-note ac-failed" data-tone="bad"><p dir="auto">{error || `The list could not be read. ${loadError}`}</p>
      {!error && <Btn size="sm" onClick={() => refresh().catch(() => {})}>Try again</Btn>}</div>}
    {engineers ? <div className="k-table-wrap" ref={tableRef}><table className="k-table ac-table">
      <thead><tr><th scope="col">Name</th><th scope="col">Owns</th><th scope="col">Status</th><th scope="col"><span className="k-sr">Actions</span></th></tr></thead>
      <tbody>{shown.map(p => <tr key={p.id} data-off={p.listed && !p.active ? "" : undefined}>
        <td className="ac-who">{!p.listed ? <b dir="auto">{p.name}</b>
          : renaming === p.id ? <RenameForm engineer={p} others={engineers} onSave={to => rename(p, to)} onClose={() => stopRenaming(p.id)}/>
          : <button type="button" className="ac-name" data-name={p.id} title="Rename" onClick={() => setRenaming(p.id)}><b dir="auto">{p.name}</b><Icon name="edit" size={14}/><span className="k-sr">, rename</span></button>}</td>
        <td className="ac-owns">{map.ready && data.owners ? <Owns row={p} act={act}/> : errors?.owners || errors?.locations ? <span className="k-dim">Could not be read</span> : <span className="k-dim">Reading</span>}</td>
        <td data-usual={p.listed && p.active ? "" : undefined}>{engineerStatus(p)}</td>
        <td className="ac-do"><div>{p.listed ? <>
          <Btn size="sm" kind="quiet" className="is-quick" aria-label={`${p.active ? "Deactivate" : "Activate"} ${p.name}`} aria-disabled={busy || undefined} onClick={() => { if (!busy) setActive(p, !p.active); }}>{p.active ? "Deactivate" : "Activate"}</Btn>
          <MenuBtn icon="more" kind="quiet" size="sm" square label={`Actions for ${p.name}`} items={() => menu(p)}/></>
          : <Btn size="sm" aria-label={`Add to the list: ${p.name}`} aria-disabled={busy || undefined} onClick={() => { if (!busy) adopt(p); }}>Add to the list</Btn>}</div></td>
      </tr>)}</tbody></table>
      {!shown.length && <p className="ac-wait">{q.trim() ? `Nobody and nothing they own matches “${q.trim()}”.` : "The list is empty. Add the first engineer above."}</p>}</div>
      : !loadError && <p role="status" className="ac-wait">Reading the engineers…</p>}
  </Page>;
}

// The servers, then the units with an owner of their own, each a link to its place.
function Owns({ row, act }) {
  const things = [...row.servers.map(s => ({ key: s.key, name: s.name, href: `/?tab=lab&srv=${encodeURIComponent(s.key)}`, open: () => act.goTo("lab", { target: { kind: "server", id: s.key } }) })),
    ...row.units.map(u => ({ key: `unit:${u.id}`, name: u.name, href: `/?tab=lab&open=unit:${encodeURIComponent(u.id)}`, open: () => act.goTo("lab", { target: { kind: "unit", id: u.id } }) }))];
  if (!things.length) return <span className="k-dim">Nothing</span>;
  const link = (key, text, href, open) => <a key={key} className="k-lk" dir="auto" href={href} onClick={e => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); open(); }}>{text}</a>;
  const params = { type: "server", q: row.name };
  return <>{things.slice(0, SHOWN).map(t => link(t.key, t.name, t.href, t.open))}
    {things.length > SHOWN && link("more", `${things.length - SHOWN} more`, `/?${new URLSearchParams({ tab: "inventory", ...params })}`, () => act.goTo("inventory", { params }))}</>;
}

// The name as a field, in its row: Enter saves, Escape leaves it as it was.
function RenameForm({ engineer, others, onSave, onClose }) {
  const [name, setName] = useState(engineer.name);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const ref = useRef(null);
  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    const typed = name.trim();
    if (typed === engineer.name) return onClose();
    const taken = others.find(p => p.id !== engineer.id && sameName(p.name, typed));
    if (!typed || taken) { setError(taken ? `${taken.name} is already in the list.` : "Type a name."); ref.current?.focus(); return; }
    setBusy(true);
    const why = await onSave(typed);
    if (!why) return onClose();
    setBusy(false); setError(why); ref.current?.focus();
  }
  return <form className="ac-edit" onSubmit={submit} onKeyDown={e => { if (e.key === "Escape" && !busy) { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
    <input ref={ref} className="k-in" dir="auto" aria-label={`New name for ${engineer.name}`} autoFocus onFocus={e => e.target.select()} autoComplete="off" maxLength={120} value={name} aria-invalid={error ? "true" : undefined}
      onChange={e => { setName(e.target.value); setError(""); }}/>
    <Btn type="submit" size="sm" kind="go" disabled={busy}>Save</Btn><Btn size="sm" disabled={busy} onClick={onClose}>Cancel</Btn>
    {error && <p role="alert" className="k-bad">{error}</p>}
  </form>;
}
