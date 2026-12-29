// SSH use: who uses the server over SSH, what was left running on it, or that it is free. The window's block, and the same
// facts for the Lab page's band (map/DockServer.jsx), so that both always say the same (api/serverUse.js factsOf). An
// Operator has the server read again here, and gives an address a name.
// server: of the lab's model (map/mapModel.js). server.use is null while the option is off: then the window says nothing,
// and the band tells an Admin where it is turned on (UseOff).
import { useEffect, useId, useRef, useState } from "react";
import { checkedText, factsOf, howKnown, PUT_RIGHT, serverUseApi } from "../../api/serverUse.js";
import { Lk } from "../../map/dockParts.jsx";
import { Btn } from "../../ui/kit.jsx";
import { useLabWindow } from "../../window/labWindowContext.js";
import { useWindowDraft } from "../../window/windowDraft.js";
import { Section } from "./parts.jsx";
import "../../map/use.css";

const SAID_MS = 8000;                               // so long the answer of a check stands in the place of the time
const settingsOf = (show, focus) => ({ params: { section: "ssh", ...(show && { show }), ...(focus && { focus }) } });

export function UseBlock({ server }) {
  const { data } = useLabWindow(), use = server?.use;
  return use ? <Section title="SSH use" id="use" data-use-block=""><UseFacts server={server} full/>
    {use.state !== "unknown" && !use.why && <p className="k-dim" data-use-how="">{howKnown(data.use?.interval_minutes)}</p>}</Section> : null;
}

export function UseOff() {
  const { data, can, act } = useLabWindow();
  if (!can.admin || data.use?.enabled !== false || !data.use.can_check) return null;
  return <p className="k-dim" data-use-off="">SSH use is not checked. <Lk onClick={() => act.goTo("admin", settingsOf("use"))}>Turn it on</Lk></p>;
}

// full: with everything a tooltip holds elsewhere. most, onMore: so many lines under the first one, and what shows the rest.
export function UseFacts({ server, full = false, most = Infinity, onMore = null }) {
  const { data, can, act } = useLabWindow();
  const [check, setCheck] = useState({ busy: false, said: "", error: "" });
  const [naming, setNaming] = useState("");         // the address that is given a name now
  const root = useRef(null), held = useRef(false), last = useRef(""), { use } = server;
  useEffect(() => {
    if (!check.said) return undefined;
    const timer = setTimeout(() => setCheck(old => ({ ...old, said: "" })), SAID_MS);
    return () => clearTimeout(timer);
  }, [check]);
  // What had the focus here (held) may be gone: the form, whose link gets it back, or the link of an address that somebody
  // named meanwhile: then "Check now" gets it.
  useEffect(() => {
    if (!held.current || document.activeElement !== document.body) return;
    const at = selector => root.current.querySelector(selector), next = at(`[data-address="${CSS.escape(last.current)}"]`) || at('[data-action="check-use"]');
    held.current = false; last.current = "";
    next?.focus({ preventScroll: true });
  });
  const time = { timeZone: data.monitoring?.timezone }, facts = factsOf(use, time);
  const rows = [...facts.people, ...facts.jobs], room = most - facts.notes.length, fit = rows.length > room ? rows.slice(0, Math.max(0, room - 1)) : rows, left = rows.length - fit.length;
  const alone = !!naming && most < Infinity, shown = alone ? rows.filter(row => [row.unnamed, row.address].includes(naming)) : fit;      // the form takes the room of the others
  const putRight = can.admin && use.state === "unknown" ? (use.why ? "use" : PUT_RIGHT[use.reason]) : undefined;      // why: this VM checks no server now

  async function readNow() {
    if (check.busy) return;
    if (use.why) { act.toast(`${use.why}.`, { tone: "info", timeout: 6000 }); return; }
    setCheck({ busy: true, said: "", error: "" });
    try {
      const answer = await serverUseApi.check(use.key);
      await act.reload(["use"]);
      setCheck({ busy: false, said: checkedText(answer, time), error: "" });
    } catch (e) {
      setCheck({ busy: false, said: "", error: e.message });
      if (e.status) act.reload(["use"]);             // the option was turned off, or the server is gone
    }
  }

  return <div ref={root} className="use" data-use={use.state} onFocus={() => { held.current = true; }} onBlur={() => { held.current = false; }}>
    <p className="use-head"><b className="use-word" data-use={use.state}>{facts.head}</b>
      {!check.said && facts.read && <span>{facts.read}</span>}<span role="status">{check.said}</span>
      {can.operate && use.reason !== "no_address" && <Lk data-action="check-use" aria-disabled={check.busy || use.why ? "true" : undefined} title={use.why || `Lab Manager signs in to ${server.name} and reads it again`} onClick={readNow}>{check.busy ? "Checking" : "Check now"}</Lk>}</p>
    {check.error && <p role="alert" className="k-bad" dir="auto">Not checked: {check.error}</p>}
    {shown.length > 0 && <ul>{shown.map(row => <li key={row.id} title={full ? undefined : [row.name, row.address, row.text, row.more].filter(Boolean).join(", ")}>
      <span className="use-who"><b dir="auto">{row.name}</b>{row.address && (full || row.unnamed) && <span className="k-mono">{row.address}</span>}</span><span dir="auto">{row.text}</span>
      {can.operate && row.unnamed && naming !== row.unnamed && <Lk data-action="name-address" data-address={row.unnamed} aria-label={`Name it, ${row.unnamed}`} onClick={() => setNaming(row.unnamed)}>Name it</Lk>}
      {full && row.more && <small dir="auto">{row.more}</small>}
    </li>)}</ul>}
    {left > 0 && !alone && <p>and <Lk onClick={onMore}>{left} more</Lk></p>}
    {naming && <NameForm key={naming} address={naming} onClose={() => { last.current = naming; setNaming(""); }}/>}
    {!alone && facts.notes.map((note, i) => <p key={note} className={!i && putRight != null ? "use-why" : undefined} dir="auto">{note}{!i && putRight != null && <>. <Lk onClick={() => act.goTo("admin", settingsOf(putRight, use.key))}>SSH settings</Lk></>}</p>)}
  </div>;
}

// Whose the address is, by its name. The engineers are offered, and who used this site from the same address first.
function NameForm({ address, onClose }) {
  const { data, act } = useLabWindow();
  const [name, setName] = useState(""), [offered, setOffered] = useState(""), [state, setState] = useState({ busy: false, error: "" });
  const form = useRef(null), field = useRef(null), list = useId(), close = useRef(onClose), saving = useRef(false);
  close.current = onClose;
  useWindowDraft(`the name for ${address}`, name.trim() !== "");
  const known = async () => (await serverUseApi.addresses()).addresses.find(a => a.address === address);
  useEffect(() => {
    field.current.focus();
    known().then(entry => setOffered(entry?.suggested || ""), () => {});
  }, []);                                           // eslint-disable-line react-hooks/exhaustive-deps
  // Escape belongs to the form while the focus is in it, before the window's or the page's own listener.
  useEffect(() => {
    const onKey = e => {
      if (e.key !== "Escape" || !form.current?.contains(document.activeElement)) return;
      e.preventDefault(); e.stopPropagation();
      if (!saving.current) close.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  useEffect(() => { if (state.error) form.current.scrollIntoView({ block: "nearest" }); }, [state.error]);      // in a low band
  const refuse = error => { setState({ busy: false, error }); field.current?.focus({ preventScroll: true }); };
  async function save(e) {
    e.preventDefault();
    const next = name.trim();
    if (saving.current) return;
    if (!next) { refuse("Type a name first."); return; }
    saving.current = true; setState({ busy: true, error: "" });
    try {
      await act.during(async () => {
        const now = (await known())?.name;            // somebody may have named it a moment ago: that is told, not replaced
        if (now && now !== next) throw new Error(`${address} is ${now} by now.`);
        await serverUseApi.saveAddress({ address, name: next });
      });
      await act.reload(["use"]);
      act.toast(`${address} is ${next} now.`);
      close.current();
    } catch (error) { refuse(error.message); act.reload(["use"]); }
    finally { saving.current = false; }
  }
  const people = (data.engineers || []).filter(p => p.active).map(p => p.name);
  return <form ref={form} className="use-form" noValidate onSubmit={save}>
    <input ref={field} className="k-in" dir="auto" aria-label={`Name for ${address}`} placeholder={`Name for ${address}`} list={list} maxLength={60} autoComplete="off" spellCheck={false} readOnly={state.busy}
      aria-invalid={state.error ? true : undefined} value={name} onChange={e => { setName(e.target.value); if (state.error) setState({ busy: false, error: "" }); }}/>
    <datalist id={list}>{[...new Set([offered, ...people].filter(Boolean))].map(p => <option key={p} value={p}/>)}</datalist>
    <Btn type="submit" size="sm" kind="go" aria-disabled={state.busy || undefined}>{state.busy ? "Saving" : "Save"}</Btn><Btn size="sm" aria-disabled={state.busy || undefined} onClick={() => { if (!state.busy) onClose(); }}>Cancel</Btn>
    {state.error && <p role="alert" className="k-bad" dir="auto">{state.error}</p>}
  </form>;
}
