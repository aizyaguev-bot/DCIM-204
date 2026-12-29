// Assign (Operator): who a server was given to, since when, until when, and a note (api/assignments.js). The button beside
// Move takes an engineer from its menu, and the dialog takes any name, the days and a note. From then on the violet mark
// beside the server's name is the button: "Returned" ends it. Every change says what it did, with an Undo that never
// overwrites what somebody else did meanwhile.
import { useCallback, useId, useRef, useState } from "react";
import { assignedOf, assignmentsApi, backOf, dayOf, entryOf } from "../api/assignments.js";
import { Btn, cx, MenuBtn } from "../ui/kit.jsx";
import { useLabWindow } from "../window/labWindowContext.js";
import DialogFrame from "./DialogFrame.jsx";
import "../map/use.css";

// save(entry), save(null): it came back. Throws what the server said against it.
function useAssign({ key, name, assigned }, act) {
  const { engineers } = useLabWindow().data;
  return useCallback(async entry => {
    const write = (next, rev) => (next ? assignmentsApi.set(key, { ...next, rev }) : assignmentsApi.end(key, rev));
    const now = assignedOf(await act.during(() => write(entry, entry ? entry.rev : assigned.rev)), key);
    await act.reload(["owners"]);
    const undo = async () => {
      try {
        await act.during(() => write(assigned && backOf(assigned, engineers), now?.rev || ""));
        act.toast(assigned ? `${name} is assigned to ${assigned.name} again.` : `${name} is not assigned.`);
      } catch (e) { act.toast(`Not undone: ${e.message || e}`, { tone: "error" }); }
      act.reload(["owners"]);
    };
    act.toast(now ? `${name} is assigned to ${now.name}.` : `${name} is back from ${assigned.name}.`, { undo });
    // The button that was pressed is gone now: the one in its place has the focus.
    requestAnimationFrame(() => { if (document.activeElement === document.body) document.querySelector('[data-action="assign"]')?.focus({ preventScroll: true }); });
  }, [key, name, assigned, engineers, act]);
}

function useAssignMenu(server, act) {
  const { data } = useLabWindow(), save = useAssign(server, act), [busy, setBusy] = useState(false), has = server.assigned;
  async function run(entry) {
    setBusy(true);
    try { await save(entry); } catch (e) { act.toast(`Not saved: ${e.message || e}`, { tone: "error" }); act.reload(["owners"]); }
    setBusy(false);
  }
  const form = () => act.openDialog("assign", { key: server.key }), dialog = label => ({ id: "assign-dialog", label, icon: "edit", onSelect: form });
  return { disabled: busy || data.assigned == null, "data-action": "assign", items: () => [
    ...(has ? [{ id: "returned", label: "Returned", icon: "check", onSelect: () => run(null) }, dialog("Change the days or the note"), "-"] : []),
    ...(data.engineers || []).filter(e => e.active).map(e => ({ id: e.id, label: e.name, icon: "user", checked: has?.engineer_id === e.id || undefined,
      onSelect: has?.engineer_id === e.id ? form : () => run(entryOf(null, { engineer_id: e.id, rev: has?.rev || "" })) })),      // who has it already: nothing is wiped
    ...(has ? [] : ["-", dialog("Somebody else, a day or a note")]),
  ] };
}

// In the row of actions, while nobody has the server.
export function AssignBtn({ server, act }) {
  const menu = useAssignMenu(server, act);
  return server.assigned ? null : <MenuBtn icon="user" caret={false} className="use-assign" title="Mark that you gave this server to somebody" menuLabel={`Assign ${server.name}`} {...menu}>Assign</MenuBtn>;
}

// Beside the server's name, in the band and in its window: "Assigned to Eden Levi until 5 Jan".
export function Given({ server, act, can, className = "" }) {
  const of = server.assigned, menu = useAssignMenu(server, act);
  const look = { className: cx("use-given", className), title: [of.text, of.note, of.by && `Marked by ${of.by}`].filter(Boolean).join("\n") }, words = <span className="k-cut" dir="auto">{of.brief}</span>;
  return can.operate ? <MenuBtn {...look} {...menu} menuLabel={`${server.name}, assigned to ${of.name}`}>{words}</MenuBtn> : <span {...look}>{words}</span>;
}

function AssignDialog({ record, act, close }) {
  const { data } = useLabWindow(), was = useRef(assignedOf(data.assigned, record.key)).current;      // what the form started from
  const save = useAssign({ key: record.key, name: record.name, assigned: was }, act);
  const [form, setForm] = useState({ name: was?.name || "", since: was?.since || dayOf(), until: was?.until || "", note: was?.note || "" });
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), busyRef = useRef(false), first = useRef(null), days = useRef(null), id = useId();
  const put = field => e => { setForm(old => ({ ...old, [field]: e.target.value })); setError(""); };
  async function run(entry) {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError("");
    try { await save(entry); busyRef.current = false; close(); }
    catch (e) { busyRef.current = false; setBusy(false); setError(e.message || String(e)); act.reload(["owners"]); }
  }
  function submit() {
    if (!form.name.trim()) { setError("Type who gets the server."); first.current?.focus(); return; }
    // A day without its month or year reads as empty: it would be dropped without a word.
    const half = [...days.current.querySelectorAll("input")].find(el => el.validity.badInput);
    if (half) { setError("Finish the day, or clear it."); half.focus(); return; }
    if (form.until && form.until < form.since) { setError("The day it comes back is before the day it was given."); return; }
    // Who has it already stays that engineer, also when they are not in the list any more.
    run({ ...(was?.engineer_id && form.name.trim() === was.name ? { engineer_id: was.engineer_id } : { name: form.name.trim() }), since: form.since || null, until: form.until || null, note: form.note.trim(), rev: was?.rev || "" });
  }
  return <DialogFrame data-dialog="assign" title={<>Assign <bdi>{record.name}</bdi></>} sub="It stands out on the map with this name until it is returned, and it is not counted as free." busyRef={busyRef} initialRef={first} onClose={close} onSubmit={submit} error={error || null}
    actions={<><Btn disabled={busy} onClick={close}>Cancel</Btn>{was && <Btn disabled={busy} data-action="returned" onClick={() => run(null)}>Returned</Btn>}<Btn type="submit" kind="go" data-action="save-assign" disabled={busy}>{busy ? "Saving" : "Save"}</Btn></>}>
    <div className="k-field"><label htmlFor={`${id}n`}>Assigned to</label><input id={`${id}n`} ref={first} className="k-in" dir="auto" list={`${id}l`} value={form.name} maxLength={120} autoComplete="off" disabled={busy} onChange={put("name")}/>
      <datalist id={`${id}l`}>{(data.engineers || []).filter(e => e.active).map(e => <option key={e.id} value={e.name}/>)}</datalist></div>
    <div ref={days} className="use-days"><div className="k-field"><label htmlFor={`${id}s`}>Since</label><input id={`${id}s`} type="date" className="k-in" value={form.since} disabled={busy} onChange={put("since")}/></div>
      <div className="k-field"><label htmlFor={`${id}u`}>Until (if known)</label><input id={`${id}u`} type="date" className="k-in" value={form.until} min={form.since || undefined} disabled={busy} onChange={put("until")}/></div></div>
    <div className="k-field"><label htmlFor={`${id}t`}>Note</label><input id={`${id}t`} className="k-in" dir="auto" value={form.note} maxLength={300} autoComplete="off" disabled={busy} onChange={put("note")}/></div>
  </DialogFrame>;
}

export default {
  dialogTypes: ["assign"],
  Dialogs: AssignDialog,
  more: ({ record, can, act }) => (can.operate ? [{ id: "assign", label: "Assign to an engineer", onSelect: () => act.openDialog("assign", { key: record.key }) }] : []),
};
