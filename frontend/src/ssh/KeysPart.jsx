// Sign-in keys: how Lab Manager signs in to a server, its own key, and the commands that put this key on the servers or
// take it off again. Private keys never leave the VM; only the public key, key file names and fingerprints are shown.
import { useEffect, useRef } from "react";
import {
  DISABLED_TEXT, httpErrorText, KEY_SOURCE_HELP, KEY_SOURCE_LABELS, KEY_SOURCE_TEXT, KEY_SOURCES, NOT_INSTALLED_TEXT, SYSTEM_SSH_UNAVAILABLE_TEXT,
  systemSshReason, systemSshUnavailable, vmKeyRows,
} from "../api/ssh";
import { Btn, Icon } from "../ui/kit.jsx";
import { Code, CopyBtn } from "./parts.jsx";
import { installGroups, KEY_SOURCE_SAVED, onPage, revokeGroups, sourceEffect } from "./settingsModel.js";
import { sentence } from "./terminalModel.js";
import { PartLink, Said } from "./settingsParts.jsx";

export default function KeysPart({ s, admin, go, choice, setChoice, onGenerate }) {
  const unused = s.source === "system";
  return <section className="ss-part" aria-labelledby="ss-h-keys" data-part="keys">
    <header className="ss-h"><h2 id="ss-h-keys">Sign-in keys</h2></header>
    {!s.status ? !s.error && <p role="status" className="ss-none">Reading the settings</p> : <>
      <div className="ss-two">
        <KeySource s={s} admin={admin} go={go} choice={choice} setChoice={setChoice} onSave={value => s.saveSetting("key_source", { key_source: value }, KEY_SOURCE_SAVED[value])}/>
        <OwnKey s={s} admin={admin} unused={unused} onGenerate={onGenerate}/>
      </div>
      {s.status.key_exists && (!admin ? !unused && <p className="ss-foot">An Admin sees the commands that install the Lab Manager key here. When a server refuses the sign-in, its terminal shows the command for that server.</p>
        : unused ? <details className="ss-more-of"><summary><Icon name="chevron" size={14}/>Commands to install or remove the Lab Manager key, not used now</summary><Commands s={s} go={go}/></details>
        : <Commands s={s} go={go}/>)}
    </>}
  </section>;
}

// The VM's own ssh command (the default, exactly like typing ssh on the VM), the VM account's key files and then the Lab
// Manager key, or only the Lab Manager key. A native radio group: arrow keys only pick an option, and nothing is saved
// until the Admin presses Save (one PUT with key_source alone, If-Match = the shown revision).
function KeySource({ s, admin, go, choice, setChoice, onSave }) {
  const { status, config, source, setting } = s;
  const groupRef = useRef(null), refocus = useRef(false);
  // The Save button is disabled while saving, which drops keyboard focus: put it back on the chosen option.
  useEffect(() => {
    if (setting.busy || !refocus.current) return;
    refocus.current = false;
    const active = document.activeElement;
    if (!active || active === document.body) groupRef.current?.querySelector("input:checked")?.focus();
  }, [setting.busy]);
  const selected = KEY_SOURCES.includes(choice) ? choice : source;
  const down = systemSshUnavailable(status) ? onPage(systemSshReason(status) || SYSTEM_SSH_UNAVAILABLE_TEXT) : "";
  const locked = !!setting.busy || s.busy || !status.config_revision || !s.ready, different = selected !== source;
  const vmKeys = vmKeyRows(config), effect = different ? sourceEffect(source, selected, { config, servers: s.servers }) : "";
  return <div className="ss-source">
    {!admin && <p role="status"><b>{KEY_SOURCE_TEXT[source]}.</b></p>}
    <p>Private keys never leave the VM and no password is ever asked for. Lab Manager connects only to the servers that are allowed under <PartLink part="" go={go}>Servers</PartLink>.</p>
    {admin ? <>
      <fieldset ref={groupRef} disabled={locked} className="ss-radio">
        <legend>Sign in with</legend>
        {KEY_SOURCES.map(value => <label key={value}>
          <input type="radio" name="ssh-key-source" value={value} checked={selected === value} aria-label={KEY_SOURCE_LABELS[value]} aria-describedby={`ssh-key-source-${value}-help`} onChange={() => setChoice(value)}/>
          <span><b>{KEY_SOURCE_LABELS[value]}</b>{value === source && <em>In use</em>}
            <small id={`ssh-key-source-${value}-help`}>{KEY_SOURCE_HELP[value]}{value === "system" && down && <span className="k-warn"> {sentence(down)}</span>}</small></span>
        </label>)}
      </fieldset>
      <div className="ss-save">
        <Btn kind="go" disabled={!different || locked || s.dirty} onClick={() => { refocus.current = true; onSave(choice); }}>{setting.busy === "key_source" ? "Saving" : "Save sign-in keys"}</Btn>
        {different && setting.busy !== "key_source" && <span className="k-warn">Not saved yet: {KEY_SOURCE_LABELS[selected]}</span>}
        {different && !setting.busy && <Btn kind="quiet" onClick={() => setChoice("")}>Cancel</Btn>}
      </div>
      {effect && <p>{effect}</p>}
      {different && s.dirty && <p className="k-warn">Save or discard the changes to the servers before switching this.</p>}
    </> : <>
      <p>{KEY_SOURCE_HELP[source]}</p>
      <p className="k-dim">Only an Admin can change which keys are used.</p>
    </>}
    <Said setting={setting} kind="key_source"/>
    {admin && selected === "vm" && vmKeys.length > 0 && <div className="ss-vm"><h3 className="k-h3">Keys of this VM account</h3>
      <ul>{vmKeys.map(key => <li key={key.name}><span className="k-mono">{key.name}</span>{key.type && <span className="k-mono k-dim">{key.type}</span>}
        {key.usable === true ? <span className="k-ok">Used</span> : key.usable === false ? <span className="k-warn">Not used{key.reason ? `: ${onPage(key.reason)}` : ""}</span> : <span className="k-dim">Found</span>}</li>)}</ul></div>}
    {admin && selected === "vm" && Array.isArray(config?.vm_keys) && vmKeys.every(key => key.usable === false)
      && <p className="k-warn">This VM account has no usable default SSH key (~/.ssh/id_ed25519, id_ecdsa or id_rsa without a passphrase), so only the Lab Manager key is offered.</p>}
  </div>;
}

function OwnKey({ s, admin, unused, onGenerate }) {
  const { status, key } = s, exists = !!status.key_exists, publicKey = key.data?.public_key?.trim();
  const refused = status.installed === false ? NOT_INSTALLED_TEXT : status.enabled === false ? DISABLED_TEXT : "";
  return <aside className="ss-own" aria-labelledby="ss-h-own">
    <h3 id="ss-h-own" className="k-h2">Lab Manager key</h3>
    <p>One ed25519 key for all servers. Only its public half is shown here.{unused && " Not used while Lab Manager signs in with this VM's ssh command."}</p>
    {!exists ? <p>{admin ? "No key yet. Generate one, then install its public key on the allowed servers." : "No key yet. An Admin must generate one."}</p> : <>
      <div><h4 className="k-h3">Fingerprint</h4><p className="k-mono ss-print">{status.public_key_fingerprint || key.data?.fingerprint || "Unknown"}</p></div>
      {key.loading && !key.data && <p role="status" className="k-dim">Reading the public key</p>}
      {key.error && <div role="alert" className="k-note" data-tone="bad"><p>The public key could not load: {httpErrorText(key.error)}</p><Btn size="sm" onClick={s.readKey}>Try again</Btn></div>}
      {publicKey && <div><h4 className="k-h3">Public key</h4><Code text={publicKey} label="Public key"/></div>}
    </>}
    {admin && <div className="ss-save">{publicKey && <CopyBtn text={publicKey}>Copy the public key</CopyBtn>}
      <Btn size="sm" kind={exists || unused ? "" : "go"} data-action="key" disabled={!!refused} title={refused || undefined} onClick={onGenerate}>{exists ? "Replace key" : "Generate key"}</Btn></div>}
    {admin && refused && <p className="k-warn">{refused}</p>}
  </aside>;
}

const Extra = ({ summary, text, label }) => <details className="ss-extra"><summary><Icon name="chevron" size={13}/>{summary}</summary><Code text={text} label={label}/><CopyBtn text={text} what={label.charAt(0).toLowerCase() + label.slice(1)}/></details>;

function Commands({ s, go }) {
  const { key, status } = s, install = installGroups(key.data?.install), current = key.data?.fingerprint || status.public_key_fingerprint || "", revoke = revokeGroups(key.data?.revoke, current);
  if (!key.data) return <p role="status" className="ss-foot">{key.error ? "The commands are not available until the public key loads." : "Reading the commands"}</p>;
  return <div className="ss-commands">
    <section aria-labelledby="ss-h-install"><h3 id="ss-h-install" className="k-h2">Install the key on servers</h3>
      <p>You run these commands; Lab Manager never runs them. Passwords are typed there, never in the browser. Install only on approved remote servers, never on the Lab Manager VM itself. Operators share the remote account; the Lab Manager audit identifies each person.</p>
      {!install.length && <p>No allowed servers yet. Allow SSH for a server under <PartLink part="" go={go}>Servers</PartLink> to get its install command.</p>}
      {install.map(group => {
        const names = group.servers.map(server => server.name), one = names.length === 1, what = one ? names[0] : `${names.length} servers`, fromVm = group.servers.filter(server => server.fromVm);
        return <div key={group.id} className="ss-cmd">
          <p>Run once on {one ? <b dir="auto">{names[0]}</b> : <>each of these {names.length} servers</>} as its SSH user. It adds one restricted line to ~/.ssh/authorized_keys.</p>
          {!one && <p className="ss-names" dir="auto">{names.join(", ")}</p>}
          {group.moved && <p className="k-note" data-tone="warn">{group.reason || "The address of these servers must be checked by an Admin before Lab Manager can connect."}</p>}
          {group.noAddress && <p className="k-note" data-tone="warn">Lab Manager could not work out its own address here. Replace &lt;VM IP&gt; with the Lab Manager VM's address before you run the command.</p>}
          <Code text={group.command} label={`Install command for ${what}`}/>
          <CopyBtn text={group.command} what={`for ${what}`}>Copy the command</CopyBtn>
          {fromVm.length > 0 && <details className="ss-extra"><summary><Icon name="chevron" size={13}/>Or run it from the Lab Manager VM (asks for the server user's password once)</summary>
            <ul>{fromVm.map(server => <li key={server.key || server.name}><b dir="auto">{server.name}</b><Code text={server.fromVm} label={`VM install command for ${server.name}`}/><CopyBtn text={server.fromVm} what={`VM install command for ${server.name}`}/></li>)}</ul></details>}
          {group.other && <Extra summary="Alternative command" text={group.other} label={`Alternative command for ${what}`}/>}
          {group.line && <Extra summary="authorized_keys line only" text={group.line} label={`authorized_keys line for ${what}`}/>}
        </div>;
      })}</section>
    {revoke.length > 0 && <section aria-labelledby="ss-h-revoke"><details className="ss-more-of"><summary id="ss-h-revoke"><Icon name="chevron" size={14}/>Remove a key from servers (revoke)</summary>
      <p>A replaced key still opens every server where it was installed until you remove it there. Use these after a key replacement, or to cut off access to a server.</p>
      {revoke.map(group => <div key={group.fingerprint || "unknown"} className="ss-cmd"><h4>{group.current ? "Current key" : "Previous key"} <span className="k-mono ss-print">{group.fingerprint}</span></h4>
        {group.commands.map(({ command, servers }) => { const what = servers.length === 1 ? servers[0] : `${servers.length} servers`; return <div key={command}>
          <p className="ss-names" dir="auto">{servers.join(", ")}</p>
          <Code text={command} label={`Revoke command for ${what} (${group.current ? "current" : "previous"} key)`}/>
          <CopyBtn text={command} what={`that removes the ${group.current ? "current" : "previous"} key from ${what}`}>Copy the command</CopyBtn></div>; })}</div>)}
    </details></section>}
  </div>;
}
