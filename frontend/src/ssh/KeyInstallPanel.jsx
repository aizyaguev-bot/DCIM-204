// Beside the terminal after the server refused the keys: the same restricted authorized_keys command as in the SSH
// settings, for this server only. Lab Manager never runs it; the person may copy it and run it on the server (for example
// from its KVM console). Remounted (key) when the server or the Lab Manager key changes.
import { useCallback, useEffect, useRef, useState } from "react";
import { NO_KEY_TEXT, classifyReason, httpErrorText, installRowFor, sshApi } from "../api/ssh";
import { Btn } from "../ui/kit.jsx";
import { Code, CopyBtn } from "./parts.jsx";
import { plainWords } from "./terminalModel.js";

export default function KeyInstallPanel({ serverKey, server, name, user, accountMode }) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const seq = useRef(0);
  const load = useCallback(async () => {
    const id = ++seq.current;
    setState(s => ({ ...s, loading: true }));
    try {
      const data = await sshApi.key(serverKey);
      if (id === seq.current) setState({ data, error: null, loading: false });
    } catch (error) {
      if (id === seq.current) setState(s => ({ data: s.data, error, loading: false }));
    }
  }, [serverKey]);
  useEffect(() => {
    load();
    return () => { seq.current++; };
  }, [load]);

  const row = installRowFor(state.data, server || { key: serverKey, name });
  const noKey = state.error && (state.error.status === 404 && classifyReason(state.error.detail) === "no-key");
  const placeholderIp = row && (row.source_ip === "<VM IP>" || /<VM IP>/.test(row.command));
  const moved = typeof row?.reason === "string" && row.reason.trim() ? plainWords(row.reason).slice(0, 400)
    : `The address of ${name} changed. An Admin must allow it again in the SSH settings before Lab Manager can connect.`;
  return <aside className="st-install" aria-labelledby="ssh-install-title">
    <h2 id="ssh-install-title" className="k-h2">Install the Lab Manager key on {name}</h2>
    <p>Run this once on {name}{user ? ` as ${user}` : ""}, for example from its KVM console. It adds one restricted line to ~/.ssh/authorized_keys, so Lab Manager can sign in with its own key. Lab Manager never runs it for you.</p>
    {state.loading && !state.data && <p role="status" className="k-dim">Reading the command</p>}
    {state.error && <div role="alert" className="k-note" data-tone="bad">
      {noKey ? plainWords(NO_KEY_TEXT) : `The command could not load: ${httpErrorText(state.error, { accountMode })}`}
      {!noKey && <p><Btn size="sm" onClick={load}>Try again</Btn></p>}
    </div>}
    {state.data && !row && <p>Lab Manager has no install command for {name}: SSH is not allowed for it.</p>}
    {row && <>
      {row.address_changed && <p className="k-note" data-tone="warn">{moved}</p>}
      {placeholderIp && <p className="k-note" data-tone="warn">Lab Manager could not work out its own address for {name}. Replace &lt;VM IP&gt; with the Lab Manager VM's address before running the command.</p>}
      <Code text={row.command} label={`Key-install command for ${name}`}/>
      <CopyBtn text={row.command} what={`for ${name}`}>Copy the command</CopyBtn>
    </>}
  </aside>;
}
