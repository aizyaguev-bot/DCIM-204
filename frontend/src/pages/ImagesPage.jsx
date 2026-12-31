// PXE images (?tab=images[&q=]): which image of the lab's PXE menu every server was installed from, the images of the menu
// and which of them can be burnt from here, and the burns. An Operator has the servers and the menu read again and burns an
// image on a server; an Admin says where the menu is and which servers may be burnt. The rows are pages/imagesModel.js,
// the words api/serverImages.js, the dialog of a burn server/BurnAction.jsx.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useAccounts } from "../accounts.jsx";
import { burnText, leftOutText, serverImagesApi } from "../api/serverImages.js";
import Dialog from "../devices/Dialog.jsx";
import { buildMap } from "../map/mapModel.js";
import { stamp } from "../monitor/time.js";
import BurnAction, { BurnBtn } from "../server/BurnAction.jsx";
import { usePageSearch, useSearch } from "../shell/searchContext.js";
import { Btn, cx, Icon, Page } from "../ui/kit.jsx";
import { useLabData } from "../window/labWindowContext.js";
import { burnRows, changedSettings, columnsFor, firstDown, imageRows, imagesSearch, mayBeBurnt, menuNote, menuRows, mergedServers, noteOf, toldBurn } from "./imagesModel.js";
import "./images.css";

const FRAME = { name: "images", title: "PXE images", className: "ip" };
const asked = () => new URLSearchParams(window.location.search).get("q") || "";
const here = () => new URLSearchParams(window.location.search).get("tab") === "images";

export default function ImagesPage() {
  const { mode } = useAccounts();
  const { data, can, act, errors, reload, current, dialog, closeDialog } = useLabData("all");
  const map = useMemo(() => buildMap(data, { operate: can.operate }), [data, can]), { images } = data;
  const [sort, setSort] = useState({ by: "name", down: false }), [settings, setSettings] = useState(false), [all, setAll] = useState(false), [sent, setSent] = useState({ all: false, menu: false });
  const options = { timeZone: data.monitoring?.timezone };
  const read = map.ready && !!images, { q, setQ } = useSearch();
  const rows = useMemo(() => (read ? imageRows(map, { q, sort: sort.by, down: sort.down, options }) : []), [read, map, q, sort, options.timeZone]);      // eslint-disable-line react-hooks/exhaustive-deps
  usePageSearch({ id: "images", placeholder: "Filter by server, image, system, switch", found: read && q.trim() ? rows.length : null, onKey: e => {
    if (e.key === "Escape") { e.preventDefault(); if (q) setQ(""); else e.currentTarget.blur(); return true; }
    if (e.key === "Enter" && q.trim() && rows[0]) { e.preventDefault(); act.openServer(rows[0].key); return true; }
    return false;
  } });
  useEffect(() => {
    if (!here() || q.trim() === asked()) return;
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${imagesSearch(window.location.search, q.trim())}${window.location.hash}`);
  }, [q]);

  if (mode === "legacy") return <Page {...FRAME}><p className="k-empty">This page needs user accounts, which are not switched on here.</p></Page>;
  if (!read) {
    const error = errors.images || errors.locations;
    return <Page {...FRAME}>{error ? <div className="k-note ip-note" data-tone="bad" role="alert"><p>The PXE images could not be read: {error}</p><Btn size="sm" onClick={() => reload()}>Try again</Btn></div>
      : <p className="k-empty" role="status">Reading the PXE images</p>}</Page>;
  }
  // The server only takes the wish and goes on by itself; the change feed tells when it is done.
  async function ask(what, send) {
    setSent(old => ({ ...old, [what]: true }));
    try { await send(); } catch (e) { act.toast(e.message || String(e), { tone: "error" }); }
    await act.reload(["use"]);
    setSent(old => ({ ...old, [what]: false }));
  }
  const menu = menuRows(map, images, q), note = menuNote(images.menu, options), leftOut = leftOutText(images.menu.others), burns = burnRows(images, all ? 30 : 4), free = mayBeBurnt(images);
  const waits = images.reading || sent.all, menuWaits = images.menu.reading || sent.menu, open = key => act.openDialog("burn", { key });
  const asking = !current && dialog && BurnAction.dialogTypes.includes(dialog.type) ? map.byKey.get(dialog.key) : null;
  return <Page {...FRAME} note={noteOf(map, images, options)} tools={<>
    {can.operate && <Btn icon="cycle" data-action="read-images" aria-disabled={waits || images.can_read === false || undefined} title={images.can_read === false ? images.why_not : "Lab Manager signs in to every server and looks what is installed on it"}
      onClick={() => { if (!waits && images.can_read !== false) ask("all", serverImagesApi.readAll); }}>{waits ? "Reading the servers" : "Read all servers"}</Btn>}
    {can.admin && <Btn icon="settings" data-action="image-settings" onClick={() => setSettings(true)}>Settings</Btn>}
  </>}>
    {errors.images && <div className="k-note ip-note" data-tone="warn" role="alert"><p>The PXE images could not be read again: {errors.images} What you see is from before.</p><Btn size="sm" onClick={() => reload()}>Try again</Btn></div>}
    {images.can_read === false && <div className="k-note ip-note" data-tone="warn"><p>No server can be read or burnt now: {images.why_not}</p>{can.operate && <Btn size="sm" onClick={() => act.goTo("admin", { params: { section: "ssh" } })}>SSH settings</Btn>}</div>}
    {can.operate && images.can_read !== false && !free && <div className="k-note ip-note"><p>No server may be burnt yet. {can.admin ? "Choose the servers it is allowed on." : "An Admin chooses the servers it is allowed on."}</p>{can.admin && <Btn size="sm" onClick={() => setSettings(true)}>Choose servers</Btn>}</div>}
    {burns.rows.length > 0 && <Burns burns={burns} map={map} act={act} options={options} onAll={() => setAll(true)}/>}
    <div className="ip-cols">
      <Servers rows={rows} columns={columnsFor(can.operate)} q={q} sort={sort} setSort={setSort} setQ={setQ} total={map.servers.length} can={can} act={act} onBurn={open}/>
      <section className="k-card ip-menu" aria-labelledby="ip-h-menu">
        <header><h2 id="ip-h-menu">PXE menu</h2>{can.operate && !images.menu.pasted && <Btn size="sm" data-action="read-menu" aria-disabled={menuWaits || undefined} onClick={() => { if (!menuWaits) ask("menu", serverImagesApi.readMenu); }}>{menuWaits ? "Reading" : "Read again"}</Btn>}</header>
        {note.text && <p className="k-dim">{note.text}</p>}
        {note.error && <p role="status" className="k-warn">{note.error}</p>}
        {q.trim() && images.menu.images.length > 0 && !menu.n && <p className="k-dim">No image of the menu matches</p>}
        {menu.groups.map(({ group, images: list }) => <div key={group}>{group && <h3 dir="auto">{group}</h3>}
          <ul>{list.map(entry => <li key={entry.id} data-why={entry.why ? "" : undefined}><span dir="auto" title={entry.from || undefined}>{entry.name}</span>{entry.n > 0 && <em>on {entry.n}<span className="k-sr"> {entry.n === 1 ? "server" : "servers"}</span></em>}{(entry.why || entry.only) && <small>{entry.why || entry.only}</small>}</li>)}</ul></div>)}
        {leftOut && !q.trim() && <p className="k-dim ip-left" dir="auto">{leftOut}</p>}
      </section>
    </div>
    <p className="k-dim ip-foot">{data.use?.enabled ? "The servers are read once a day, and when an Operator asks for it." : "The servers are read when an Operator asks for it, and once a day while SSH use is checked."} An image that a server does not tell of is not known, never guessed.</p>
    {asking && <BurnAction.Dialogs key={asking.key} dialog={dialog} record={asking.record} act={act} close={closeDialog}/>}
    {settings && <Settings map={map} act={act} onClose={() => setSettings(false)}/>}
  </Page>;
}

const ServerLink = ({ id, name, act }) => <a className="ip-server" data-walk="" href={`/?tab=lab&srv=${encodeURIComponent(id)}`} dir="auto" onClick={e => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); act.openServer(id); }}>{name}</a>;

function Servers({ rows, columns, q, sort, setSort, setQ, total, can, act, onBurn }) {
  const by = column => setSort(old => (old.by === column ? { by: column, down: !old.down } : { by: column, down: firstDown(column) }));
  // The arrows go from server to server.
  function walk(e) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step || !e.target.matches?.("[data-walk]")) return;
    const list = [...e.currentTarget.querySelectorAll("[data-walk]")], next = list[list.indexOf(e.target) + step];
    if (next) { e.preventDefault(); next.focus(); }
  }
  if (!rows.length) return <div className="k-empty"><p>{total ? <>No server matches <bdi>{q.trim()}</bdi></> : "No server yet"}</p>{total > 0 && <Btn onClick={() => setQ("")}>Clear the search</Btn>}</div>;
  return <div className="k-table-wrap"><table className="k-table ip-t" aria-label="Servers and their PXE images">
    <colgroup>{columns.map(([key]) => <col key={key} data-c={key}/>)}{can.operate && <col data-c="do"/>}</colgroup>
    <thead><tr>{columns.map(([key, label]) => <th key={key} scope="col" aria-sort={sort.by === key ? (sort.down ? "descending" : "ascending") : undefined}><button type="button" onClick={() => by(key)}>{label}{sort.by === key && <Icon name={sort.down ? "down" : "up"} size={14}/>}</button></th>)}
      {can.operate && <th scope="col"><span className="k-sr">Burn</span></th>}</tr></thead>
    <tbody onKeyDown={walk}>{rows.map(row => <tr key={row.key} data-key={row.key}>
      <th scope="row"><ServerLink id={row.key} name={row.name} act={act}/></th>
      <td className={{ dim: "k-dim", warn: "k-warn", burn: "ip-burn" }[row.cell.tone]} dir="auto" title={row.cell.text}>{row.cell.text}{row.cell.note && <small className="k-warn">{row.cell.note}</small>}</td>
      <td className="k-num">{row.installed}</td><td dir="auto" title={row.os || undefined}>{row.system}</td>{columns.length > 4 && <td dir="auto" title={row.port || undefined}>{row.port}</td>}
      {can.operate && <td className="ip-do"><BurnBtn server={row.server} size="xs" onOpen={() => onBurn(row.key)}/></td>}
    </tr>)}</tbody>
  </table></div>;
}

function Burns({ burns, map, act, options, onAll }) {
  return <section className="k-card ip-burns" aria-labelledby="ip-h-burns"><h2 id="ip-h-burns">Burns</h2>
    <ul>{burns.rows.map(burn => {
      const server = map.servers.find(s => s.image?.key === burn.server);
      return <li key={burn.id} data-state={burn.state}>
        <span>{server ? <ServerLink id={server.key} name={server.name} act={act}/> : <bdi>{burn.name}</bdi>}</span><b dir="auto">{burn.image}</b>
        <p role={burn.busy ? "status" : undefined} className={cx(["failed", "unknown"].includes(burn.state) && "k-warn", burn.busy && "ip-burn")} dir="auto">{burnText(toldBurn(burn, server), options)}</p>
        <small>{stamp(burn.started_at, options)}{burn.by && <>, <bdi>{burn.by}</bdi></>}</small>
        <span className="ip-do">{burn.busy && server && <BurnBtn server={server} size="xs"/>}</span></li>;
    })}</ul>
    {burns.more > 0 && <Btn size="sm" kind="quiet" onClick={onAll}>Show {burns.more} more</Btn>}
  </section>;
}

// Where the menu is and which servers may be burnt (Admin). Only what was changed is sent. The menu is read after that, and
// nobody waits for it here.
function Settings({ map, act, onClose }) {
  const id = useId(), [saved, setSaved] = useState(null), [form, setForm] = useState(null), [state, setState] = useState({ busy: false, error: "" }), busyRef = useRef(false), first = useRef(null);
  const fill = values => { setSaved(values); setForm({ pxe_server: values.pxe_server, menu_path: values.menu_path, menu_text: values.menu_text, burn_servers: new Set(Object.keys(values.burn_servers)) }); };
  useEffect(() => { let gone = false; serverImagesApi.settings().then(values => { if (!gone) fill(values); }, e => { if (!gone) setState({ busy: false, error: `The settings could not be read: ${e.message}` }); }); return () => { gone = true; }; }, []);
  useEffect(() => { if (saved) first.current?.focus(); }, [!saved]);      // eslint-disable-line react-hooks/exhaustive-deps
  const put = next => { setForm(old => ({ ...old, ...next })); setState({ busy: false, error: "" }); };
  const servers = map.servers.filter(server => server.image && server.image.reason !== "no_address").map(server => ({ key: server.image.key, name: server.name })).sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
  const changed = form ? changedSettings(saved, form) : {}, dirty = Object.keys(changed).length > 0;
  async function save() {
    if (busyRef.current || !form) return;
    if (!dirty) { onClose(); return; }
    busyRef.current = true; setState({ busy: true, error: "" });
    try {
      const servers = changed.burn_servers && { burn_servers: mergedServers(await serverImagesApi.settings(), saved, form.burn_servers) };
      await serverImagesApi.saveSettings({ ...changed, ...servers });
      busyRef.current = false;
      act.toast(Object.keys(changed).some(field => field !== "burn_servers") ? "The settings are saved. The PXE menu is being read." : "The settings are saved.");
      onClose();
      act.reload(["use"]);
    } catch (e) {
      busyRef.current = false; setState({ busy: false, error: e.message || String(e) });
      // A server has another address by now, and the message says which. Whoever saves again means the new one.
      if (e.status === 409) serverImagesApi.settings().then(values => setSaved(old => ({ ...old, addresses: values.addresses })), () => {});
    }
  }
  const tick = key => { const next = new Set(form.burn_servers); if (!next.delete(key)) next.add(key); put({ burn_servers: next }); };
  return <Dialog name="image-settings" wide title="PXE image settings" busyRef={busyRef} onClose={onClose} onSubmit={save} typed={dirty ? "The settings of the PXE images are not saved." : ""}
    foot={<><Btn disabled={state.busy} onClick={onClose}>{dirty ? "Cancel" : "Close"}</Btn><Btn type="submit" kind="go" data-action="save-images" disabled={state.busy || !form || !dirty}>{state.busy ? "Saving" : "Save"}</Btn></>}>
    {!form ? !state.error && <p role="status">Reading the settings</p> : <>
      <fieldset className="ip-allow"><legend>Servers that may be burnt</legend>
        <p className="k-dim">Burning erases a server. On the servers you tick, every Operator can do it with the server’s name and their own password.</p>
        <div className="ip-ticks">{servers.map(server => <label key={server.key} className="k-check"><input type="checkbox" checked={form.burn_servers.has(server.key)} disabled={state.busy} onChange={() => tick(server.key)}/><span className="k-cut" dir="auto" title={[server.name, saved.addresses[server.key]].filter(Boolean).join(", ")}>{server.name}</span></label>)}</div>
        <p><b>{form.burn_servers.size}</b> of {servers.length} <Btn size="xs" disabled={state.busy} onClick={() => put({ burn_servers: new Set(servers.map(s => s.key)) })}>Tick all</Btn> <Btn size="xs" disabled={state.busy} onClick={() => put({ burn_servers: new Set() })}>Tick none</Btn></p>
      </fieldset>
      <div className="ip-two">
        <div className="k-field"><label htmlFor={`${id}s`}>PXE server</label><input id={`${id}s`} ref={first} className="k-in k-mono" value={form.pxe_server} placeholder={saved.default_server} maxLength={253} spellCheck={false} autoComplete="off" disabled={state.busy} onChange={e => put({ pxe_server: e.target.value })}/><small>Empty: {saved.default_server}</small></div>
        <div className="k-field"><label htmlFor={`${id}p`}>Place of its menu</label><input id={`${id}p`} className="k-in k-mono" value={form.menu_path} placeholder="grub/grub.cfg" maxLength={300} spellCheck={false} autoComplete="off" disabled={state.busy} onChange={e => put({ menu_path: e.target.value })}/><small>Empty: the usual places are tried</small></div>
      </div>
      <div className="k-field"><label htmlFor={`${id}t`}>Or paste its grub.cfg</label><textarea id={`${id}t`} className="k-in k-mono" rows={4} value={form.menu_text} maxLength={300000} spellCheck={false} disabled={state.busy} onChange={e => put({ menu_text: e.target.value })}/><small>While something stands here, the PXE server is not asked for its menu.</small></div>
      <p className="k-dim ip-hosts">In the address of an image, {saved.old_host} is replaced by {saved.new_host}, as in the lab’s own guide.</p>
    </>}
    {state.error && <p role="alert" className="dlg-note" data-tone="bad" data-dialog-error="" dir="auto">{state.error}</p>}
  </Dialog>;
}
