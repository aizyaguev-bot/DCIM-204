// Burn (Operator): an image of the lab's PXE menu onto one server, on the servers an Admin named for it. The dialog says
// what is on the server now and who has it, and asks for the image, the server's name and the password. Just that computer
// with just that system is erased, and nobody's who is not named here: the server looks again (image.seen, heldBy). The site
// does the rest by itself (backend/app/server_images.py): nobody presses F12 or edits the menu. Until the server restarts a
// burn can be cancelled, and nothing on it was changed.
import { useEffect, useId, useRef, useState } from "react";
import { assignedOf } from "../api/assignments.js";
import { BURN_MINUTES, burnBlock, entryName, factsOf, heldBy, imageOf, imagesFor, menuGroups, refusedAsUsed, serverImagesApi } from "../api/serverImages.js";
import { useOf } from "../api/serverUse.js";
import { passwordLabel } from "../components/MaintenanceDialog.jsx";
import { ActBtn } from "../map/dockParts.jsx";
import { many } from "../map/mapModel.js";
import { Btn } from "../ui/kit.jsx";
import { useLabWindow } from "../window/labWindowContext.js";
import DialogFrame from "./DialogFrame.jsx";
import "./image.css";

// The button beside an image: Burn, or Cancel while a burn can still be cancelled. server: of the lab's model.
export function BurnBtn({ server, onOpen, ...rest }) {
  const { data, can, act } = useLabWindow(), [busy, setBusy] = useState(false), { image, name } = server;
  if (!can.operate || !image) return null;
  async function cancel() {
    setBusy(true);
    try { await act.during(() => serverImagesApi.cancel(image.key)); act.toast(`Nothing is burnt on ${name}. What was copied to it is taken back.`); }
    catch (e) { act.toast(`Not cancelled: ${e.message || e}`, { tone: "error" }); }
    await act.reload(["use"]);
    setBusy(false);
  }
  if (image.burn) return image.burn.can_cancel ? <Btn {...rest} data-action="cancel-burn" aria-disabled={busy || undefined} aria-label={`Cancel the burn on ${name}`} onClick={() => { if (!busy) cancel(); }}>{busy ? "Cancelling" : "Cancel"}</Btn> : null;
  return <ActBtn {...rest} data-action="burn" why={burnBlock(image, data.images, can)} aria-label={`Burn a PXE image on ${name}`} title="Install an image of the PXE menu on it" onClick={onOpen}>Burn</ActBtn>;
}

function BurnDialog({ record, act, close }) {
  const { data, can } = useLabWindow(), image = imageOf(data.images, record.name);
  // An Admin decides which servers may be burnt: on another one that is asked first.
  return image && !image.burnable && can.admin && !image.burn ? <Allow image={image} record={record} act={act} close={close}/> : <Burn image={image} record={record} act={act} close={close}/>;
}

function Allow({ image, record, act, close }) {
  const [state, setState] = useState({ busy: false, error: "" }), busyRef = useRef(false), stay = useRef(null);
  async function allow() {
    if (busyRef.current) return;
    busyRef.current = true; setState({ busy: true, error: "" });
    try {
      await act.during(async () => { const now = await serverImagesApi.settings(); await serverImagesApi.saveSettings({ burn_servers: { ...now.burn_servers, [image.key]: now.addresses[image.key] ?? "" } }); });
      busyRef.current = false;
      await act.reload(["use"]);                      // the same dialog goes on with the image
    } catch (e) { busyRef.current = false; setState({ busy: false, error: e.message || String(e) }); }
  }
  return <DialogFrame data-dialog="burn-allow" title={<>May <bdi>{record.name}</bdi> be burnt?</>} sub="Images are burnt only on servers that an Admin named. This one is not among them." busyRef={busyRef} initialRef={stay} onClose={close} error={state.error || null}
    actions={<><Btn ref={stay} disabled={state.busy} onClick={close}>Cancel</Btn><Btn kind="go" data-action="allow-burn" disabled={state.busy} onClick={allow}>{state.busy ? "Saving" : "Allow burning on it"}</Btn></>}>
    <p>Then every Operator can burn an image on it, with the server’s name and their own password. The page PXE images has the list.</p>
  </DialogFrame>;
}

function Burn({ image, record, act, close }) {
  const { data, can } = useLabWindow(), time = { timeZone: data.monitoring?.timezone }, menu = imagesFor(data.images?.menu, image), id = useId(), seen = image?.seen || "";
  const [form, setForm] = useState({ image: "", name: "", agreed: "", also: "" }), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [refused, setRefused] = useState(false);      // the server says that somebody uses it, whom this page may not know of
  const busyRef = useRef(false), pick = useRef(null), typed = useRef(null), tick = useRef(null), secret = useRef(null), before = useRef(seen);
  useEffect(() => { const field = secret.current; return () => { if (field) field.value = ""; }; }, []);      // the password is never kept in React's state
  const put = next => { setForm(old => ({ ...old, ...next })); setError(""); };
  // Its name was typed for what was shown then.
  useEffect(() => {
    const was = before.current;
    if (was === seen) return;
    before.current = seen;
    setForm(old => ({ ...old, name: "" }));
    if (was && seen) setError("Another computer or another system was read there just now. Look at what is on it, then type its name again.");
  }, [seen]);
  const name = image?.name || record.name, facts = image && factsOf(image, time), chosen = menu.find(entry => entry.id === form.image);
  const assigned = assignedOf(data.assigned, record.key), held = heldBy({ image, assigned, use: useOf(data.use, record.name, true, !!assigned), refused }, time);
  // Two ticks: that what must be said is said, and that nobody needs to look who is on it. What was said to these lines counts
  // for no others: when somebody else comes, it is asked again.
  const must = held.filter(one => one.must), rest = held.filter(one => !one.must), offered = rest.filter(one => one.tell);
  const linesOf = list => list.map(one => `${one.tell} ${one.who}`).join("\n"), agreed = must.length > 0 && form.agreed === linesOf(must), also = offered.length > 0 && form.also === linesOf(offered);
  const blocked = busy ? "" : burnBlock(image, data.images, can);      // also when that came up while the dialog is open
  const refuse = (why, ref) => { setError(why); ref.current?.focus(); };
  async function submit() {
    if (busyRef.current || blocked) return;
    const password = secret.current?.value || "";
    if (!chosen) return refuse("Choose an image.", pick);
    if (form.name.trim().toLowerCase() !== name.toLowerCase()) return refuse(`Type the name of the server: ${name}.`, typed);
    if (must.length && !agreed) return refuse("Somebody has this server. Say that it may be erased all the same.", tick);
    if (!password) return refuse("Type your password.", secret);
    secret.current.value = "";
    busyRef.current = true; setBusy(true); setError("");
    try {
      await act.during(() => serverImagesApi.burn(image.key, { image: chosen.id, name: form.name.trim(), seen, although: [...(agreed ? must : []), ...(also ? offered : [])].map(one => one.tell), password }));
      await act.reload(["use"]);
      busyRef.current = false;
      act.toast(`${chosen.name} is being burnt on ${name}.`);
      close();
    } catch (e) {
      busyRef.current = false; setBusy(false); setError(e.message || String(e));
      if (e.status === 400 || e.status === 409) { if (refusedAsUsed(e.message)) setRefused(true); act.reload(["use", "owners"]); }     // this page is behind: also its name of the server
      requestAnimationFrame(() => secret.current?.focus());
    }
  }
  return <DialogFrame data-dialog="burn" title={<>Burn a PXE image on <bdi>{name}</bdi></>} sub={`Its disk is erased and the image is installed on it. That takes about ${BURN_MINUTES} minutes.`} busyRef={busyRef} initialRef={pick} onClose={close} onSubmit={submit} error={error || blocked || null}
    actions={<><Btn disabled={busy} onClick={close}>Cancel</Btn><Btn type="submit" kind="danger" data-action="start-burn" disabled={busy || !!blocked}>{busy ? "Starting" : "Burn"}</Btn></>}>
    {facts && <dl className="k-dl im-now"><dt>On it now</dt><dd dir="auto">{[facts.title, ...facts.lines].join(". ")}{facts.trouble && <p className="k-warn">{facts.trouble}</p>}</dd>
      {(image.host || image.model) && <><dt>Computer</dt><dd dir="auto">{[image.host, image.model, image.serial && `S/N ${image.serial}`].filter(Boolean).join(", ")}</dd></>}
      {record.owner?.value && <><dt>Owner</dt><dd dir="auto">{record.owner.value}</dd></>}</dl>}
    {must.length > 0 && <div className="dlg-note" data-tone="warn">{must.map(one => <p key={one.text} dir="auto">{one.text}</p>)}
      <label className="dlg-check im-all"><input ref={tick} type="checkbox" checked={agreed} disabled={busy} onChange={e => put({ agreed: e.target.checked ? linesOf(must) : "" })}/><span>Burn it all the same</span></label></div>}
    {rest.length > 0 && <div className="dlg-note">{rest.map(one => <p key={one.text} dir="auto">{one.text}</p>)}
      {offered.length > 0 && <label className="dlg-check im-all"><input type="checkbox" checked={also} disabled={busy} onChange={e => put({ also: e.target.checked ? linesOf(offered) : "" })}/><span>Burn it also when somebody is on it</span></label>}</div>}
    {image?.boot === "bios" && <p className="dlg-note">Lab Manager cannot see what this computer starts from first (BIOS). If that is the network, somebody must choose its own disk at the screen after the restart.</p>}
    <div className="k-field"><label htmlFor={`${id}i`}>Image</label>
      <select id={`${id}i`} ref={pick} className="k-in" value={form.image} disabled={busy} onChange={e => put({ image: e.target.value })}>
        <option value="" disabled>Choose an image</option>
        {menuGroups(menu).map(({ group, images }) => { const options = images.map(entry => <option key={entry.id} value={entry.id} disabled={!!entry.why}>{entryName(entry)}{entry.why ? " (not from here)" : ""}</option>); return group ? <optgroup key={group} label={group}>{options}</optgroup> : options; })}
      </select>
      {chosen && <div className="im-from">{chosen.repo && <p>From <span className="k-mono">{chosen.repo}</span>, with <span className="k-mono">{chosen.kickstart}</span></p>}
        {chosen.left?.length > 0 && <p className="k-warn">The old address stays in <span className="k-mono">{chosen.left.join(", ")}</span>: only the repository and the kickstart file get the new one.</p>}
        {chosen.args?.length > 0 && <details><summary>Its installer starts with {many(chosen.args.length, "argument")}</summary><ul className="k-mono">{chosen.args.map((word, i) => <li key={i}>{word}</li>)}</ul>
          {chosen.files?.length > 1 && <p>Its files are <span className="k-mono">{chosen.files.join(", ")}</span> of the PXE server, or those of the repository when the PXE server does not hand them out over HTTP.</p>}</details>}</div>}</div>
    <div className="k-field"><label htmlFor={`${id}n`}>Type {name} to confirm</label><input id={`${id}n`} ref={typed} className="k-in" dir="auto" value={form.name} maxLength={120} autoComplete="off" spellCheck={false} disabled={busy} onChange={e => put({ name: e.target.value })}/></div>
    <div className="k-field"><label htmlFor={`${id}p`}>{passwordLabel("account")}</label><input id={`${id}p`} ref={secret} className="k-in" type="password" autoComplete="current-password" maxLength={256} disabled={busy} onChange={() => { if (error) setError(""); }}/></div>
  </DialogFrame>;
}

export default { dialogTypes: ["burn"], Dialogs: BurnDialog };
