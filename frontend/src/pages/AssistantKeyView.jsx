import { useEffect, useRef, useState } from "react";
import { useAccounts } from "../accounts.jsx";
import { getStatus } from "../api/assistant.js";
import { getConfig } from "../api/assistantActions.js";
import {
  FORMAT_ERROR, HELP_SITE, KEY_MAX_LENGTH, getKey, keyErrorText, looksLikeKey, normalizeKeyStatus, removeKey, saveKey, saveResultText,
} from "../api/assistantKey.js";
import { assistantUseful, CHANGED_EVENT } from "../components/assistant/useAssistantUseful.js";
import { Btn, Mark, Page } from "../ui/kit.jsx";
import { actionsText, connection, keyLine, modelFacts, removedLine } from "./assistantSettings.js";

// Admin, AI assistant: is it connected, the Anthropic API key, the model with its limits, and what it may do. The key
// goes to the server once and is never read back; the page shows only its last 4 characters. Key and password leave
// component state right after a submit. The words: assistantSettings.js.

const Facts = ({ facts }) => <dl className="k-dl">{facts.flatMap(([label, value]) => [<dt key={label}>{label}</dt>, <dd key={`${label}:`}>{value}</dd>])}</dl>;

// The bar asks again whether the assistant can be used, and shows or hides its button.
const tellBar = () => window.dispatchEvent(new Event(CHANGED_EVENT));

export default function AssistantKeyView() {
  const { canAdmin, mode: accountMode } = useAccounts();
  const [status, setStatus] = useState(null);         // last key status the server sent; kept when a reload fails
  const [about, setAbout] = useState(null);           // { status, actions }: the model and what it may do; null in one that did not load
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [denied, setDenied] = useState("");
  const [key, setKey] = useState("");
  const [password, setPassword] = useState("");
  const [testFirst, setTestFirst] = useState(true);
  const [removing, setRemoving] = useState(false);    // the question before the site key is removed is open
  const [removePassword, setRemovePassword] = useState("");
  const [busy, setBusy] = useState("");               // "save" | "remove" while a request runs
  const [said, setSaid] = useState("");               // what the last save or removal did, under the connection
  const [saveError, setSaveError] = useState("");
  const [removeError, setRemoveError] = useState("");
  const seq = useRef(0);
  const keyInput = useRef(null);
  const removeInput = useRef(null);
  const removeButton = useRef(null);
  const statusHeading = useRef(null);
  const focusNext = useRef(null);                     // focused once the request ends and the form is enabled again

  useEffect(() => {
    if (busy || !focusNext.current) return;
    focusNext.current.current?.focus();
    focusNext.current = null;
  }, [busy, status, removing]);

  // Only the newest request may update the page; an older reply arriving late is ignored. Returns the new status.
  async function load() {
    const mine = ++seq.current;
    setLoading(true);
    setLoadError("");
    Promise.all([getStatus().catch(() => null), getConfig().catch(() => null)]).then(([general, actions]) => { if (mine === seq.current) setAbout({ status: general, actions }); });
    try {
      const next = normalizeKeyStatus(await getKey());
      if (mine !== seq.current) return null;
      setStatus(next);
      setDenied("");
      return next;
    } catch (e) {
      if (mine !== seq.current) return null;
      if (e.status === 403) { setDenied(keyErrorText(e)); setStatus(null); }
      else setLoadError(keyErrorText(e));
      return null;
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }

  useEffect(() => {
    if (canAdmin) load();
    else setLoading(false);
    return () => { seq.current += 1; };   // a reply after leaving the page changes nothing
  }, [canAdmin]);

  async function submitSave(e) {
    e.preventDefault();
    if (busy) return;
    const submitted = { key: key.trim(), password, test: testFirst };
    setKey("");
    setPassword("");
    setSaid("");
    setSaveError("");
    if (!looksLikeKey(submitted.key)) {
      setSaveError(FORMAT_ERROR);
      keyInput.current?.focus();   // nothing was sent, so the form is still enabled
      return;
    }
    const hidden = !assistantUseful(about?.status, about?.actions);
    setBusy("save");
    try {
      const result = await saveKey(submitted);
      tellBar();
      setSaid(saveResultText(result, submitted.test) + (hidden ? " The Assistant button is in the bar now." : ""));
      await load();
      focusNext.current = statusHeading;   // the result stands there, over the form
    } catch (err) {
      setSaveError(keyErrorText(err));
      if (err.status === 409) load();   // shows why: the master key is missing
      focusNext.current = keyInput;
    } finally {
      setBusy("");
    }
  }

  async function submitRemove(e) {
    e.preventDefault();
    if (busy) return;
    const submitted = { password: removePassword };
    setRemovePassword("");
    setSaid("");
    setRemoveError("");
    setBusy("remove");
    try {
      const result = await removeKey(submitted);
      tellBar();
      const next = await load();
      setSaid(removedLine(next || normalizeKeyStatus(result)));
      setRemoving(false);
      focusNext.current = statusHeading;   // the question is gone once the site key is
    } catch (err) {
      setRemoveError(keyErrorText(err));
      focusNext.current = removeInput;
    } finally {
      setBusy("");
    }
  }
  function keepKey() { setRemoving(false); setRemovePassword(""); setRemoveError(""); focusNext.current = removeButton; }

  const page = (tools, children) => <Page title="AI assistant" name="assistant" note="It answers questions about the lab, in Hebrew, from what this site knows." tools={tools}>{children}</Page>;
  if (!canAdmin || denied) return page(null, <p role="alert" className="k-note">{denied || "Only an Admin can see and change the assistant's settings."}</p>);

  const hasSiteKey = status?.source === "site" || !!status?.storedKeyUnreadable;
  const canSave = !!status && status.masterKeyConfigured && !busy;
  const link = status && connection(status, assistantUseful(about?.status, about?.actions), about?.status?.demo_reason_code);
  const actions = about?.actions && actionsText(about.actions);
  const missing = about && <p className="k-dim">This could not be read from the server.</p>;

  return page(<Btn icon="cycle" onClick={load} disabled={loading || !!busy}>Read again</Btn>, <div className="ac-assist">
    <div>
      <section className="k-card">
        <h2 ref={statusHeading} tabIndex={-1} className="ac-state">{link ? <><Mark kind={link.mark} size={14}/>{link.title}</> : "Connection"}</h2>
        <div className="ac-card-text">
          <div role="status" aria-live="polite">{said ? <p className="k-ok">{said}</p> : loading && !status ? <p>Reading the connection…</p> : null}</div>
          {loadError && <div role="alert" className="k-note ac-failed" data-tone="bad"><p>{loadError}{status ? " This is what was read before." : ""}</p><Btn size="sm" onClick={load} disabled={loading}>Try again</Btn></div>}
          {link?.lines.map(line => <p key={line}>{line}</p>)}
          {status && <Facts facts={[["Key in use", keyLine(status)]]}/>}
          {status?.storedKeyUnreadable && <p className="k-note" data-tone="warn">A key saved on this page can no longer be decrypted. Was LAB_MANAGER_MASTER_KEY changed? Save a new key, or remove this one.</p>}
        </div>
      </section>

      <section className="k-card">
        <h2>API key</h2>
        <div className="ac-card-text">
          <p>Create a key at <a className="k-lk" href={`https://${HELP_SITE}/settings/keys`} target="_blank" rel="noopener noreferrer">{HELP_SITE}</a>, under Settings, API Keys, Create Key. It starts with sk-ant- and is shown only once.
            {" "}Saved here, it is used instead of the key in the VM's .env file, within seconds and without a restart.</p>
          <p>With a key, a question and the lab data needed to answer it are sent to Anthropic. Passwords, keys, email addresses and who asked are not.</p>
          {status && !status.masterKeyConfigured && <p className="k-note" data-tone="warn">LAB_MANAGER_MASTER_KEY is not set on the VM, so a key saved here would not be protected. Saving is off until it is set in the VM's service environment.
            {" "}Until then the key can stand in the VM's .env file, as ASSISTANT_ANTHROPIC_API_KEY.</p>}
        </div>
        <form onSubmit={submitSave} aria-busy={busy === "save"}>
          <fieldset disabled={!canSave} className="ac-keyform">
            <label className="k-field"><span>Anthropic API key</span>
              <input ref={keyInput} className="k-in" type="password" name="assistant-api-key" value={key} onChange={e => setKey(e.target.value)} required
                autoComplete="one-time-code" spellCheck={false} autoCapitalize="off" autoCorrect="off" maxLength={KEY_MAX_LENGTH}
                placeholder="sk-ant-" data-1p-ignore="" data-lpignore="true"/>
              <small>Kept encrypted on the server. Only its last 4 characters are ever shown.</small></label>
            <label className="k-field"><span>Your password</span>
              <input className="k-in" type="password" value={password} onChange={e => setPassword(e.target.value)} required autoComplete="current-password" maxLength={256}/>
              {accountMode !== "accounts" && <small>The shared Lab Manager password.</small>}</label>
            <label className="k-check"><input type="checkbox" checked={testFirst} onChange={e => setTestFirst(e.target.checked)}/>Test the key before saving</label>
            {saveError && <p role="alert" className="k-note" data-tone="bad">{saveError}</p>}
            <div className="ac-save"><Btn type="submit" kind="go">{busy === "save" ? (testFirst ? "Testing the key" : "Saving") : "Save the key"}</Btn>
              {busy === "save" && testFirst && <span className="k-dim">The test asks Anthropic once and can take 15 seconds.</span>}
              {!status && !loading && <span className="k-dim">Saving is possible once the connection has been read.</span>}</div>
          </fieldset>
        </form>
        {hasSiteKey && <div className="ac-remove">{!removing ? <Btn kind="quiet" icon="trash" ref={removeButton} disabled={!!busy} onClick={() => { setRemoving(true); setSaid(""); focusNext.current = removeInput; }}>Remove the site key</Btn>
          : <form className="ac-keyform" onSubmit={submitRemove} aria-busy={busy === "remove"} onKeyDown={e => { if (e.key === "Escape" && !busy) { e.preventDefault(); keepKey(); } }}>
            <p>Remove the key that was saved here? The assistant then uses the key in the VM's .env file. Without one it is not connected.</p>
            <label className="k-field"><span>Your password</span>
              <input ref={removeInput} className="k-in" type="password" value={removePassword} onChange={e => setRemovePassword(e.target.value)} required autoComplete="current-password" maxLength={256} disabled={!!busy}/></label>
            {removeError && <p role="alert" className="k-note" data-tone="bad">{removeError}</p>}
            <div className="ac-save"><Btn type="submit" kind="danger" disabled={!!busy}>{busy === "remove" ? "Removing" : "Remove the key"}</Btn><Btn disabled={!!busy} onClick={keepKey}>Cancel</Btn></div>
          </form>}</div>}
      </section>
    </div>

    <div>
      <section className="k-card">
        <h2>Model and limits</h2>
        <div className="ac-card-text">
          {about?.status ? <Facts facts={modelFacts(about.status)}/> : missing || <p className="k-dim">Reading…</p>}
          <p>These settings are in the VM's service environment and change with a restart: ASSISTANT_MODEL, ASSISTANT_PER_MINUTE, ASSISTANT_PER_HOUR, and ASSISTANT_DAILY_LIMIT for everyone together.</p>
        </div>
      </section>
      <section className="k-card">
        <h2>Actions{actions && <span className="ac-onoff" data-on={actions.on || undefined}>{actions.title}</span>}</h2>
        <div className="ac-card-text">
          {actions ? actions.lines.map(line => <p key={line}>{line}</p>) : missing || <p className="k-dim">Reading…</p>}
          {actions && <p>{actions.on ? "To turn them off, remove" : "To turn them on, set"} ASSISTANT_ACTIONS_ENABLED{actions.on ? "" : "=true"} in the VM's service environment and restart the service. The project's docs/assistant-actions.md says what to check first.</p>}
        </div>
      </section>
    </div>
  </div>);
}
