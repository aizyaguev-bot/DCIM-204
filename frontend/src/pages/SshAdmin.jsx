// SSH settings (?tab=admin&section=ssh[&show=use|keys|networks|host-keys|log][&focus=<server>]; under show=use the focus can
// also be an address). The first line says whether SSH works; under it stands one part: the servers with what is missing, who
// uses the servers, the sign-in keys, the allowed networks, the host keys or the audit log (Admin). An Operator reads what an
// Admin changes. Private keys never leave the VM; only the public key, key file names and fingerprints are shown. Data and
// saves: ssh/useSshSettings.js, of SSH use ssh/useServerUse.js; rules and words: ssh/settingsModel.js, ssh/serverUseModel.js.
import { useEffect, useState } from "react";
import { useAccounts } from "../accounts";
import { httpErrorText } from "../api/ssh";
import { useMediaQuery } from "../components/racks/hooks.js";
import HostKeysPart from "../ssh/HostKeysPart.jsx";
import KeysPart from "../ssh/KeysPart.jsx";
import LogPart from "../ssh/LogPart.jsx";
import NetworksPart from "../ssh/NetworksPart.jsx";
import PasswordDialog from "../ssh/PasswordDialog.jsx";
import ServersPart from "../ssh/ServersPart.jsx";
import UsePart from "../ssh/UsePart.jsx";
import { changedKeys, railOf } from "../ssh/serverUseModel.js";
import { PartLink } from "../ssh/settingsParts.jsx";
import { count, focusOf, headOf, hostKeyRows, leftOut, openSessions, partHref, partOf, partParams, PARTS } from "../ssh/settingsModel.js";
import { useServerUse } from "../ssh/useServerUse.js";
import { useSshSettings } from "../ssh/useSshSettings.js";
import { Btn, cx, Icon, Mark, MenuBtn, Page } from "../ui/kit.jsx";
import { useLabData } from "../window/labWindowContext.js";
import "../ssh/settings.css";

export default function SshAdmin() {
  const { canOperate, canAdmin, mode, user } = useAccounts();
  const refused = !canOperate ? "SSH settings require the Operator or Admin role." : mode === "legacy" ? httpErrorText({ status: 401 }, { accountMode: mode }) : "";
  if (refused) return <Page title="SSH settings" name="ssh-settings"><p role="alert" className="k-note">{refused}</p></Page>;
  return <Settings admin={canAdmin} accountMode={mode} who={String(user?.id ?? "")}/>;
}

function Settings({ admin, accountMode, who }) {
  const { act, data } = useLabData("all");
  const phone = useMediaQuery("(max-width: 1000px)");
  // The address says which part is shown (App draws the page again on every step and on Back).
  const part = partOf(window.location.search), focus = focusOf(window.location.search), timeZone = data.monitoring?.timezone;
  const s = useSshSettings({ admin, accountMode, who, withKey: part === "keys", withLog: part === "log", timeZone, act }), use = useServerUse({ open: part === "use" });
  const [choice, setChoice] = useState("");              // the sign-in keys that are picked but not saved; "": the saved ones
  const [dialog, setDialog] = useState(null);
  useEffect(() => { setChoice(""); }, [s.source]);
  useEffect(() => { s.clearSetting(); }, [part]);        // eslint-disable-line react-hooks/exhaustive-deps
  // What to do next is seen even when the page was scrolled down when its dialog opened.
  useEffect(() => { if (s.notice) document.querySelector(".ss-body > .k-note[data-tone='ok']")?.scrollIntoView({ block: "nearest" }); }, [s.notice]);
  const go = (show, server) => act.goTo("admin", { params: partParams(show, server) });
  const pins = s.source === "system" ? null : hostKeyRows(s.servers), out = leftOut(s.rows).length, running = openSessions(s.log.data);
  const counts = { "": s.status ? { n: s.rows.length } : null, use: railOf(use.use.data), networks: out ? { n: out, tone: "error" } : null, log: running ? { n: `${running} open` } : null,
    "host-keys": pins && (pins.changed.length || pins.unconfirmed.length) ? { n: pins.changed.length + pins.unconfirmed.length, tone: pins.changed.length ? "down" : "error" } : null };
  const parts = PARTS.filter(p => !p.admin || admin).map(p => ({ ...p, ...counts[p.id] }));
  const head = headOf({ status: s.status, saved: s.saved, blockers: s.blockers, servers: s.servers, results: s.results });
  const label = PARTS.find(p => p.id === part).label;

  async function save() {
    if (await s.save()) return;
    if (part) go("");
    requestAnimationFrame(() => requestAnimationFrame(() => { const at = document.querySelector(".ss-part [data-error]"); at?.scrollIntoView({ block: "center" }); at?.parentElement?.querySelector("button, input")?.focus({ preventScroll: true }); }));
  }
  async function done(said, answer) {
    s.setNotice(said);
    if (answer?.public_key) s.gotKey(answer);
    await s.refresh();
  }

  return <Page title="SSH settings" name="ssh-settings" className="ss"
    note={head ? <span className="ss-state" role="status" data-state={head.state}>{head.state !== "none" && <Mark kind={head.state} size={13}/>}<b>{head.word}.</b> {head.text}</span> : s.error ? null : "Reading the SSH status"}
    tools={<Btn kind={phone ? "quiet" : ""} disabled={s.loading} onClick={() => { s.clearSetting(); s.refresh(); use.refresh(); }}>{s.loading ? "Refreshing" : "Refresh"}</Btn>}>
    {!phone && <nav className="ss-rail" aria-label="SSH settings"><ul>{parts.map(p => <li key={p.id}><PartEntry entry={p} here={p.id === part} go={go}/></li>)}</ul></nav>}
    <div className="ss-body">
      {s.error && <div role="alert" className="k-note" data-tone="bad"><p>SSH status could not load: {s.error}{s.status ? " What you see is from before." : ""}</p><Btn size="sm" onClick={s.refresh}>Try again</Btn></div>}
      {s.blockers.length > 0 && <div role="alert" className="k-note" data-tone="bad"><ul>{s.blockers.map(b => <li key={b.id}>{b.text}{b.part && b.part !== part && <> <PartLink part={b.part} go={go}>{b.link || PARTS.find(p => p.id === b.part).label}</PartLink></>}</li>)}</ul></div>}
      {s.notice && <div role="status" className="k-note" data-tone="ok"><p>{s.notice}</p><Btn size="sm" onClick={() => s.setNotice("")}>Close</Btn></div>}
      {phone && <MenuBtn kind="quiet" className="ss-lists" caret={false} menuLabel="Parts of the SSH settings" aria-label={`${label}${part === "" && s.status ? ` ${s.rows.length}` : ""}, choose another part`} items={() => parts.map(p => ({ id: p.id || "servers", label: p.label, hint: p.n, checked: p.id === part, href: partHref(p.id), onSelect: () => go(p.id) }))}>
        {label}{part === "" && s.status && <> <span className="ss-n">{s.rows.length}</span></>}<Icon name="down" size={18}/></MenuBtn>}
      {part === "keys" ? <KeysPart s={s} admin={admin} go={go} choice={choice} setChoice={setChoice} onGenerate={() => setDialog({ kind: s.status.key_exists ? "rotate" : "generate", fingerprint: s.status.public_key_fingerprint || s.key.data?.fingerprint || "" })}/>
        : part === "use" ? <UsePart u={use} admin={admin} go={go} focus={focus} phone={phone} timeZone={timeZone} act={act}/>
        : part === "networks" ? <NetworksPart s={s} focus={focus} devices={data.devices} act={act}/>
        : part === "host-keys" ? <HostKeysPart s={s} refused={[...changedKeys(use.use.data), ...changedKeys(data.images)]} admin={admin} focus={focus} act={act} onAccept={(server, pinned, fingerprint) => setDialog({ kind: "accept", server, pinned, fingerprint })}/>
        : part === "log" ? (admin ? <LogPart s={s} accountMode={accountMode} timeZone={timeZone} phone={phone} onEndAll={() => setDialog({ kind: "end-sessions" })}/> : <p role="alert" className="ss-none">The audit log needs the Admin role.</p>)
        : <ServersPart s={s} admin={admin} accountMode={accountMode} go={go} focus={focus} phone={phone} act={act}/>}
      <SaveBar s={s} part={part} go={go} onSave={save}/>
    </div>
    {dialog && <PasswordDialog key={`${dialog.kind}-${dialog.server?.key || ""}`} dialog={dialog} accountMode={accountMode} onDone={done} onClose={() => setDialog(null)}/>}
  </Page>;
}

function PartEntry({ entry, here, go }) {
  return <a href={partHref(entry.id)} aria-current={here ? "page" : undefined} onClick={e => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); go(entry.id); }}>{entry.label}
    {entry.n != null && <em className={cx(entry.tone === "down" && "k-bad", entry.tone === "error" && "k-warn")}>{entry.tone && <Mark kind={entry.tone}/>}{entry.n}</em>}</a>;
}

// At the bottom of the window in every part, while something is not saved or the last save has something to say.
function SaveBar({ s, part, go, onSave }) {
  const { error, refused } = s.result;
  if (!s.dirty && !error && !refused?.length) return null;
  return <div className="ss-bar" role="region" aria-label="Changes to the servers">
    {error && <p role="alert" className="k-bad">{error}</p>}
    {refused?.length > 0 && <><p role="alert" className="k-warn">Not approved ({refused.length}): these servers have no address the VM can reach.</p><ul className="ss-lines">{refused.map(line => <li key={line}>{line}</li>)}</ul></>}
    <div>{s.dirty ? <>
      <p><b>{count(s.changes.length, "change")} not saved</b><span className="k-cut" title={s.changes.join(", ")}>{s.changes.join(", ")}</span></p>
      {part !== "" && <Btn kind="quiet" onClick={() => go("")}>Show the servers</Btn>}
      <Btn disabled={s.busy} onClick={s.discard}>Discard changes</Btn>
      <Btn kind="go" disabled={s.busy || !!s.setting.busy || !s.ready} onClick={onSave}>{s.busy ? "Saving" : "Save changes"}</Btn>
    </> : <><p/><Btn onClick={s.discard}>Close</Btn></>}</div>
  </div>;
}
