// Console and network, and the owner (one-place spec v1 §1.3, WP-2). Each value opens its editor when it is clicked:
//   console port   the Choose ports dialog (the outlet and the KVM port together, previewed first)
//   address        what the ping monitor checks (monitorAddress.js: a monitor is made when there is none). It is saved against
//                  the monitor that is shown: an address somebody saved in the last moment is told, not replaced
//   switch port    PUT /api/switch-assignments with If-Match, written under every DCIM id (useSwitchSave.js)
//   owner          a menu of the active engineers, saved at once under every key, with a guarded Undo (useOwnerSave.js)
// Viewers read the same values. Props: { record, server, map, can, act, busyRef }.
import { useRef, useState } from "react";
import { useEngineers } from "../../engineers.jsx";
import { Links, Lk } from "../../map/dockParts.jsx";
import { IconBtn, MenuBtn } from "../../ui/kit.jsx";
import { useLabWindow } from "../../window/labWindowContext.js";
import { saveMonitorAddress } from "../monitorAddress.js";
import { defaultMonitorHost } from "../serverHistory.js";
import { sameSwitch, switchValue } from "../serverIdentity.js";
import { perKeyWords, switchWords } from "../serverText.js";
import { useOwnerSave } from "../useOwnerSave.js";
import { useSwitchSave } from "../useSwitchSave.js";
import { InlineEdit, Section, Value } from "./parts.jsx";

// One fact of the group: its name in the label column, its value beside it.
const Row = ({ title, children, ...rest }) => <><h3>{title}</h3><div className="sv-cell" {...rest}>{children}</div></>;

export function NetworkBlock({ record, map, can, act, busyRef }) {
  const { data, errors } = useLabWindow();
  const [edit, setEdit] = useState("");           // "address" | "switch"
  const opener = useRef(null);
  const saveSwitch = useSwitchSave(record, act);
  const start = what => e => { opener.current = `[data-edit="${what}"]`; e?.currentTarget?.blur?.(); setEdit(what); };
  // The focus goes back to the value once its editor is gone.
  const stop = () => { setEdit(""); requestAnimationFrame(() => document.querySelector(`.lab-window ${opener.current}`)?.focus({ preventScroll: true })); };

  const monitor = record.monitor, address = String(monitor?.host || "").trim();
  const sw = record.switch?.value, socket = switchWords(sw);
  const refused = useRef(null);                   // the monitor a refused save found: newer than the one shown, for a moment
  async function saveAddress({ host }) {
    const next = host.trim();
    if (next && next === address) return;
    const from = refused.current?.revision > (monitor?.revision ?? -1) ? refused.current : monitor;
    try { await act.during(() => saveMonitorAddress({ key: record.key, name: record.name, rack: record.drawn?.rack || record.rack || "", host: next, from: from ? { id: from.id, revision: from.revision } : null })); }
    catch (e) { if (e.now) { refused.current = e.now; act.reload(["monitoring"]); } throw e; }
    await act.reload(["monitoring"]);
    act.toast(`${record.name} is checked at ${next} now.`);
  }
  async function saveSocket(draft) {
    const next = switchValue(draft);
    if (!sameSwitch(next, sw) || record.switch?.disagree) await saveSwitch(next);
  }

  return <section className="lab-window-section sv-sec sv-net" data-section="network" aria-label="Console and network">
    <Row title="Console" data-place-kvm="">
      {!record.kvm.length ? <Value text="No console port" action="Choose its ports" className="k-dim" data-action="choose-ports" onEdit={can.operate ? () => act.openPorts() : null}/>
        : record.kvm.map((p, i) => {
          // A KVM that was not read yet says nothing; one that does not answer hides whether somebody works on the port.
          const kvm = map.kvmById.get(p.device_id), silent = !!kvm?.status && kvm.reach !== "online";
          return <div key={`${p.device_id}:${p.port}`} className="sv-line">
            <span className="sv-value"><Lk dir="auto" title={`Open ${p.device_name}`} onClick={() => act.open({ kind: "dev", id: p.device_id, port: Number(p.port) })}>{p.device_name}</Lk> port {p.port}</span>
            {can.operate && i === 0 && <IconBtn icon="edit" size="sm" kind="quiet" iconSize={14} className="sv-pen" label="Choose its ports" data-action="choose-ports" onClick={() => act.openPorts()}/>}
            <span className="sv-facts">
              {p.inUse && <span className="sv-flag" title="Someone may be working on it">In use</span>}
              {p.label && p.label !== record.name && <span className="k-dim" dir="auto">{p.label}</span>}
              {silent && <span className="k-warn">The KVM gives no reading, so nobody can tell whether it is in use</span>}
            </span>
          </div>;
        })}
    </Row>
    <Row title="Address" data-address="">
      {edit === "address" ? <InlineEdit what="the address" saved={address} can={can.operate} busyRef={busyRef} onSave={saveAddress} onClose={stop} data-edit-form="address"
        hint={address ? null : "The ping monitor checks this address from now on."}
        fields={[{ name: "host", label: "IP address or DNS name", value: address || defaultMonitorHost(record), maxLength: 253, mono: true }]}/>
        : data.monitoring == null ? <p className="k-dim">{errors?.monitoring ? `The addresses could not load: ${errors.monitoring}` : "Reading"}</p>
        : <Value text={address || (monitor ? "No address" : "Not set")} action={address ? "Change its address" : "Set its address"} data-edit="address"
          className={address ? "k-mono" : monitor ? "k-warn" : "k-dim"} onEdit={can.operate ? start("address") : null}/>}
    </Row>
    <Row title="Switch port" data-switch-block="">
      {edit === "switch" ? <InlineEdit what="the switch port" saved={socket} can={can.operate} busyRef={busyRef} onSave={saveSocket} onClose={stop} data-edit-form="switch"
        hint="Both empty: no switch port."
        fields={[{ name: "switch", label: "Switch", value: sw?.switch || "", maxLength: 120 }, { name: "port", label: "Port", value: sw?.port || "", maxLength: 40, narrow: true }]}/>
        : data.switches == null ? <p className="k-dim">{errors?.switches ? `The switch ports could not load: ${errors.switches}` : "Reading"}</p>
        : <Value text={socket || "None"} action="Change its switch port" data-edit="switch" data-switch-value="" className={socket ? "" : "k-dim"} onEdit={can.operate ? start("switch") : null}/>}
      {record.switch?.disagree && <p className="k-warn" dir="auto" data-switch-disagree="">Its feeds have different switch ports: {perKeyWords(record, record.switch.perKey, v => switchWords(v) || "none")}{can.operate && edit !== "switch" && ". Saving one sets them all"}.</p>}
    </Row>
  </section>;
}

export function OwnerBlock({ record, map, can, act, busyRef }) {
  const { data, errors } = useLabWindow();
  const { engineers, error: listError, refresh } = useEngineers() || {};
  const save = useOwnerSave(record, act);
  const [state, setState] = useState({ busy: false, error: "" });
  const owner = record.owner.value || "";
  const also = owner ? map.servers.filter(s => s.owner === owner && s.key !== record.key) : [];
  async function choose(id) {
    busyRef.current = true; setState({ busy: true, error: "" });
    try { await save(id); setState({ busy: false, error: "" }); }
    catch (e) { setState({ busy: false, error: e.message || String(e) }); }
    finally { busyRef.current = false; }
  }
  // While it saves, the button keeps the keyboard's place and opens nothing.
  const wait = e => { if (state.busy && !["Tab", "Escape"].includes(e.key)) { e.preventDefault(); e.stopPropagation(); } };
  const people = (engineers || data.engineers || []).filter(e => e.active);
  const items = () => [record.units.length > 0 && "The units on its floor get the same owner",
    ...people.map(e => ({ id: e.id, label: e.name, icon: "user", checked: e.name === owner || undefined, onSelect: () => choose(e.id) })),
    "-", { id: "none", label: "No owner", icon: "close", disabled: !owner, note: owner ? undefined : "It has none now", onSelect: () => choose(null) }];
  const text = data.owners == null ? (errors?.owners ? "The owners could not load" : "Reading") : owner || "No owner";
  return <Section title="Owner" id="owner" data-owner-block="">
    <div className="sv-line">
      {can.operate && data.owners != null && !listError
        ? <MenuBtn kind="quiet" className={owner ? "sv-own" : "sv-own k-dim"} data-action="owner" data-owner-value="" items={items} disabled={!people.length} aria-disabled={state.busy || undefined} onClickCapture={wait} onKeyDownCapture={wait} menuLabel={`Owner of ${record.name}`}
          aria-label={`${text}. Change the owner of ${record.name}`}><span dir="auto">{state.busy ? "Saving" : text}</span></MenuBtn>
        : <span className={owner ? "sv-value" : "sv-value k-dim"} dir="auto" data-owner-value="">{text}</span>}
    </div>
    {can.operate && listError && <p role="alert" className="k-warn">The engineer list did not load. <Lk onClick={() => refresh?.().catch(() => {})}>Try again</Lk></p>}
    {state.error && <p role="alert" className="k-bad" dir="auto" data-owner-error="">{state.error}</p>}
    {record.owner.disagree && <p className="k-warn" dir="auto" data-owner-disagree="">Its feeds disagree: {perKeyWords(record, record.owner.perKey)}{can.operate && ". Choosing an owner sets them all"}.</p>}
    {also.length > 0 && <p>Also owns <Links items={also.map(s => ({ id: s.key, name: s.name }))} onPick={s => act.openServer(s.id)}
      onMore={() => act.goTo("inventory", { params: { type: "server", q: owner } })}/></p>}
  </Section>;
}
