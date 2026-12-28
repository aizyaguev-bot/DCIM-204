import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { useAccounts } from "../accounts";
import { useConfirm } from "../components/ConfirmDialog";
import { useSshStatus } from "../components/SshButton";
import {
  terminalUrl, currentCsrf, authMessage, inputMessages, resizeMessage, parseServerMessage, safeLinkUrl, createOutputFlow,
  connectionReducer, INITIAL_CONNECTION, BUSY_PHASES, ADMIN_SSH_URL, httpErrorText, sshAvailability, hostKeyState,
  sshStatusStore, shouldAutoConnect, copyText, KEY_SOURCE_TEXT, keySourceOf,
} from "../api/ssh";
import KeyInstallPanel from "../ssh/KeyInstallPanel.jsx";
import { DEFAULT_SIZE, LOG_TEXT, PHONE_KEYS, PHONE_SIZE, TEXT_SIZES, closedText, copiedWords, headline, keyData, labKey, newSessionMark, nextSize, pasteKeys, placeOf, plainWords, screenText, sentence, settingsLink, stateWord } from "../ssh/terminalModel.js";
import { Btn, Icon, IconBtn, Page } from "../ui/kit.jsx";
import { useLabWindow } from "../window/labWindowContext.js";
import { windowSearch } from "../window/windowUrl.js";
import "../ssh/terminal.css";

const THEME = { background: "#0a0d0a", foreground: "#d4d4d4", cursor: "#76b900", cursorAccent: "#0a0d0a", selectionBackground: "#3f6a14" };

// The browser terminal of one known server (/?tab=ssh&server=<key>): one line under the bar, the terminal takes the rest
// of the window. No private key or password ever reaches the browser: the backend signs in with the VM's own ssh command
// (the default), the VM account's SSH key files and/or the Lab Manager key (SSH settings) and streams only terminal text.
// When SSH is available for the server the page connects at once; after a close the person reconnects with Reconnect. Lab
// Manager never runs anything on the server by itself.
export default function SshTerminal({ serverKey, onExit }) {
  const { canOperate, canAdmin, mode } = useAccounts();
  if (!canOperate) return <Refusal text="SSH terminals require the Operator or Admin role." onExit={onExit}/>;
  if (mode === "legacy") return <Refusal text={sshAvailability({ name: serverKey || "server", accountMode: mode }).reason} onExit={onExit}/>;
  if (!serverKey) return <Refusal text="No server was selected. Open SSH from a server on the Lab page, or choose one in the list of the SSH settings." onExit={onExit} list/>;
  return <TerminalSession serverKey={serverKey} onExit={onExit} canAdmin={canAdmin} accountMode={mode}/>;
}

function Refusal({ text, onExit, list = false }) {
  return <Page title="SSH terminal" name="ssh-terminal">
    <p role="alert">{text}</p>
    <div className="st-go"><Btn kind="go" onClick={onExit}>Back to the lab</Btn>{list && <Btn href={ADMIN_SSH_URL}>Open the SSH settings</Btn>}</div>
  </Page>;
}

function TerminalSession({ serverKey, onExit, canAdmin, accountMode }) {
  const confirm = useConfirm();   // stable: the terminal's link handler below keeps the first one
  const { act } = useLabWindow();
  const status = useSshStatus();
  const server = status.data?.servers?.find(s => s?.key === serverKey) || null;
  const name = server?.name || serverKey;
  const availability = status.data
    ? sshAvailability({ status: status.data, name: server?.name || serverKey, accountMode, protocol: window.location.protocol })
    : null;
  const blockedReason = availability && !availability.enabled ? availability.reason : "";
  // A loaded status without key_source means the default ("system"); "" while nothing is loaded.
  const keySource = keySourceOf(status.data);
  const [conn, dispatch] = useReducer(connectionReducer, INITIAL_CONNECTION);
  const [printed, setPrinted] = useState(false);   // the terminal has text to read
  const [size, setSize] = useState(() => (window.matchMedia("(max-width: 1000px)").matches ? PHONE_SIZE : DEFAULT_SIZE));
  const [copied, setCopied] = useState("");
  const [noticeRead, setNoticeRead] = useState("");
  const hostRef = useRef(null);
  const termRef = useRef(null);
  const refitRef = useRef(() => {});
  const socketRef = useRef(null);
  const outputRef = useRef(null);
  const attemptRef = useRef(0);
  const autoStartedRef = useRef("");      // the server this page already connected to by itself
  const primaryRef = useRef(null);
  const copyTimer = useRef(null);
  const sizeRef = useRef(size);
  const phaseRef = useRef(conn.phase);
  phaseRef.current = conn.phase;
  const serverRef = useRef({ name, user: server?.user, keySource });
  serverRef.current = { name, user: server?.user, keySource };

  // Keystrokes and size changes go to the server only while the SSH session is open: before that the
  // socket carries just the CSRF message.
  const send = useCallback(text => {
    const ws = socketRef.current;
    if (ws && ws.readyState === WebSocket.OPEN && text && phaseRef.current === "connected") ws.send(text);
  }, []);

  const disconnect = useCallback((userAction) => {
    outputRef.current?.dispose();
    outputRef.current = null;
    const ws = socketRef.current;
    socketRef.current = null;
    if (!ws) return;
    ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
    try { ws.close(1000, "Closed by user"); } catch {}
    if (userAction) dispatch({ type: "local-close", attempt: attemptRef.current });
  }, []);

  const connect = useCallback(() => {
    disconnect(false);
    const attempt = ++attemptRef.current;
    dispatch({ type: "start", attempt });
    let ws;
    try { ws = new WebSocket(terminalUrl(serverKey, window.location)); }
    catch { dispatch({ type: "close", attempt, code: 1006, reason: "" }); return; }
    socketRef.current = ws;
    const term = termRef.current;
    const output = createOutputFlow({
      write: (data, consumed) => term.write(data, consumed),
      send: message => ws.send(message),
      isActive: () => attempt === attemptRef.current && socketRef.current === ws
        && ws.readyState === WebSocket.OPEN && !!term && termRef.current === term,
    });
    outputRef.current = output;
    let opened = false, wrote = false;
    ws.onopen = () => {
      if (attempt !== attemptRef.current) return;
      opened = true;
      dispatch({ type: "open", attempt });
      // The first message carries this session's CSRF token (never the URL), or the server closes with 4403.
      ws.send(authMessage(currentCsrf()));
    };
    ws.onmessage = event => {
      if (attempt !== attemptRef.current) return;
      const msg = parseServerMessage(event.data);
      if (!msg) return;
      if (msg.type === "output") { output.write(msg.data); if (!wrote) { wrote = true; setPrinted(true); } return; }
      dispatch({ type: "status", attempt, state: msg.state, reason: msg.reason });
      if (msg.state === "connected") {
        const current = termRef.current;
        const size = current && resizeMessage(current.cols, current.rows);
        if (size) { try { ws.send(size); } catch {} }
        current?.focus();
      }
    };
    ws.onclose = event => {
      output.dispose();
      if (outputRef.current === output) outputRef.current = null;
      if (attempt !== attemptRef.current) return;
      if (socketRef.current === ws) socketRef.current = null;
      // Refused before the handshake (the browser gets no reason): reload the status, which names the cause.
      if (!opened) sshStatusStore.refresh({ force: true });
      const { name: serverName, user, keySource: source } = serverRef.current;
      dispatch({ type: "close", attempt, code: event.code, reason: event.reason, server: serverName, user, keySource: source });
    };
  }, [serverKey, disconnect]);

  // One xterm per page; resize follows the container. Hardened options: links open only as http(s) in a
  // new tab without opener, no clipboard/image/proposed-API addons, default (disabled) window options,
  // bounded scrollback, and the remote title is never copied anywhere.
  useEffect(() => {
    const term = new Terminal({
      cursorBlink: true, scrollback: 5000, fontSize: sizeRef.current, theme: THEME, allowProposedApi: false,
      fontFamily: '"JetBrains Mono", Consolas, ui-monospace, monospace',
      linkHandler: {
        allowNonHttpProtocols: false,
        activate: (event, text) => {
          const url = safeLinkUrl(text);
          if (!url) return;
          // The tab opens inside the confirm click (onAccept), so the browser allows it.
          confirm({ title: "Open this link from the terminal in a new tab?", action: "Open link", tone: "primary", targets: [url],
            impact: "The link comes from the server's terminal output. It opens in a new tab that cannot reach this page.",
            onAccept: () => { window.open(url, "_blank", "noopener,noreferrer"); } });
        },
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(hostRef.current);
    termRef.current = term;
    const refit = () => { try { fit.fit(); } catch {} };
    refitRef.current = refit;
    refit();
    const inputs = term.onData(data => { for (const message of inputMessages(data)) send(message); });
    let resizeTimer = null;
    const resizes = term.onResize(({ cols, rows }) => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => send(resizeMessage(cols, rows)), 120);
    });
    let frame = 0;
    const observer = new ResizeObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(refit); });
    observer.observe(hostRef.current);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      clearTimeout(resizeTimer);
      clearTimeout(copyTimer.current);
      inputs.dispose();
      resizes.dispose();
      outputRef.current?.dispose();
      outputRef.current = null;
      refitRef.current = () => {};
      term.dispose();
      termRef.current = null;
    };
  }, [send]);

  // The size of the terminal's text, for this visit only: nothing about a terminal is stored.
  useEffect(() => {
    sizeRef.current = size;
    if (!termRef.current || termRef.current.options.fontSize === size) return;
    termRef.current.options.fontSize = size;
    refitRef.current();
  }, [size]);

  // Leaving the page (or another server) ends the session; another server starts again from "idle" and connects
  // by itself like a freshly opened page, on an empty terminal.
  useEffect(() => () => {
    disconnect(false);
    autoStartedRef.current = "";
    termRef.current?.reset();
    setPrinted(false);
    dispatch({ type: "reset" });
  }, [serverKey, disconnect]);

  // Connect at once when SSH is available for this server; never when the status is missing or refuses.
  const availableNow = !!availability?.enabled;
  useEffect(() => {
    if (!shouldAutoConnect({ status: status.data, availability: { enabled: availableNow }, phase: conn.phase,
      alreadyStarted: autoStartedRef.current === serverKey })) return;
    autoStartedRef.current = serverKey;
    connect();
    termRef.current?.focus();
  }, [status.data, availableNow, conn.phase, serverKey, connect]);

  useEffect(() => {
    const previous = document.title;
    document.title = `SSH · ${name}`;
    return () => { document.title = previous; };
  }, [name]);

  // When the server refused the keys, show this server's Lab Manager key-install command next to the terminal; not
  // with the VM's ssh command ("system"), which never offers the Lab Manager key.
  const closedKind = conn.phase === "closed" ? conn.closed?.kind : "";
  const showInstall = closedKind === "auth-failed" && keySource !== "system" && !!status.data?.key_exists;

  // Keyboard users land on Reconnect after a session ends (unless they are already somewhere else).
  useEffect(() => {
    if (conn.phase !== "closed") return;
    const active = document.activeElement;
    if (!active || active === document.body || hostRef.current?.contains(active)) primaryRef.current?.focus();
  }, [conn.phase]);

  function start() {
    if (printed && termRef.current) termRef.current.write(newSessionMark(termRef.current.buffer.active.type === "alternate"));
    autoStartedRef.current = serverKey;
    connect();
    termRef.current?.focus();
  }

  function close() {
    disconnect(true);
    // A tab opened from an SSH button closes; otherwise return to the app.
    try { window.close(); } catch {}
    setTimeout(() => { if (!window.closed) onExit(); }, 150);
  }

  // The Lab page with this server selected. An open session ends with the page, so that asks first; with Ctrl or the
  // middle button the browser opens it in a tab of its own and the session goes on.
  const target = { kind: "server", id: labKey(server, serverKey) };
  async function toServer(event) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const { href } = event.currentTarget;
    if (phaseRef.current === "connected" && !(await confirm({ title: `Leave the terminal of ${name}?`, action: "End session and leave", tone: "primary", targets: [name],
      impact: "The SSH session ends, and a program that still runs in it may stop. To keep the session, hold Ctrl when you press the button: the server then opens in a new tab." }))) return;
    if (act.goTo) act.goTo("lab", { target }); else window.location.assign(href);
  }

  // The selected text, or all of it (what a phone needs, where nothing can be selected).
  async function copy() {
    const term = termRef.current;
    if (!term) return;
    const picked = term.getSelection(), buffer = term.buffer.active;
    const rows = picked ? [] : Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i)).filter(Boolean).map(line => ({ text: line.translateToString(true), wrapped: line.isWrapped }));
    const text = picked || screenText(rows);
    const ok = !text || await copyText(text);
    setCopied(ok ? copiedWords(text, { picked: !!picked }) : "The browser did not allow copying");
    clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied(""), 2500);
  }
  // A press on a tool leaves the keyboard in the terminal; with the Tab key the tools work as usual.
  const keepFocus = event => event.preventDefault();

  const busy = BUSY_PHASES.includes(conn.phase);
  const live = busy || conn.phase === "connected";
  const closed = conn.phase === "closed" ? conn.closed : null;
  const statusError = !status.data && status.error ? httpErrorText(status.error, { accountMode }) : "";
  const statusLoading = status.loading && !status.data && !status.error;
  const keyState = hostKeyState(server);
  const host = server?.approved_host || server?.host || "";
  const account = server?.user && host ? `${server.user}@${host}` : "";
  const how = KEY_SOURCE_TEXT[keySource] || "";
  const canStart = !live && !blockedReason && !statusLoading;
  // After a changed host key Reconnect is not the advice (the text says when it is safe), so it is not the green button.
  const primary = live
    ? <Btn ref={primaryRef} onClick={() => disconnect(true)}>{busy ? "Cancel" : "Disconnect"}</Btn>
    : <Btn ref={primaryRef} kind={/host-key|4409/.test(conn.closed?.kind || "") ? "" : "go"} onClick={start} disabled={!canStart} title={blockedReason ? plainWords(blockedReason) : undefined}>{conn.phase === "idle" ? "Connect" : "Reconnect"}</Btn>;

  // What happened and the next step stand together: in the middle while the terminal is empty, else under the line.
  const place = placeOf(conn.phase, printed);
  const blocked = !live && blockedReason ? plainWords(blockedReason) : "";
  const reason = closed ? closedText(closed, printed) : blocked;
  const words = reason ? headline(reason, closed ? `The SSH session to ${name} did not open` : `SSH to ${name} is not available`)
    : statusError ? { title: "The SSH status could not load", rest: `${sentence(statusError)} Press Connect to try anyway.` }
    : busy || availableNow ? { title: `Connecting to ${name}`, rest: [account && `As ${account}, port 22.`, how && `${how}.`].filter(Boolean).join(" ") }
    : { title: `Checking whether SSH is available for ${name}`, rest: "" };
  const alert = closed ? closed.tone === "error" : !!(blocked || statusError);
  const more = closed && blocked && blocked !== reason ? blocked : "";
  const settings = canAdmin && !live ? settingsLink({ kind: closed?.kind, approval: server?.approval, text: `${reason} ${more}`, serverKey }) : "";
  const actions = <div className="st-go">
    {primary}
    {!live && (blocked || statusError) && <Btn onClick={() => sshStatusStore.refresh({ force: true })} disabled={status.loading}>Check again</Btn>}
    {settings && <Btn href={settings} target="_blank" rel="noopener noreferrer">Open the SSH settings</Btn>}
  </div>;

  return <main className="st" data-page="ssh-terminal" data-place={place} aria-label={`SSH terminal for ${name}`}>
    <header className="st-line">
      <div className="st-who">
        <h1 dir="auto" title={name}>{name}</h1>
        <p title={[account && `${account}, port 22.`, how && `${how}.`].filter(Boolean).join(" ") || undefined}>
          {account ? <span className="k-mono">{account}</span> : <span>{statusLoading ? "Reading the server's details" : statusError || (server ? "The SSH user and address are not shown" : "The server's details are not available")}</span>}
          {account && <span className="k-dim">port 22</span>}
          {account && how && <span className="st-how">{how}</span>}
          {keyState.state === "unconfirmed" && keySource !== "system" && <span className="k-warn">host key not yet confirmed by an Admin</span>}
        </p>
      </div>
      <p role="status" aria-live="polite" className="st-state" data-phase={busy ? "busy" : conn.phase} data-tone={closed?.tone}><i aria-hidden="true"/>{stateWord(conn.phase)}</p>
      <div className="st-tools">
        {place === "line" && primary}
        <span className="st-copy" onMouseDown={keepFocus}><Btn onClick={copy} disabled={!printed} title="Copies the selected text, or everything on the terminal when nothing is selected">Copy</Btn><span role="status">{copied}</span></span>
        <span className="st-size" role="group" aria-label="Text size" onMouseDown={keepFocus}>
          <Btn square aria-label="Smaller text" title="Smaller text" disabled={size <= TEXT_SIZES[0]} onClick={() => setSize(s => nextSize(s, -1))}><span aria-hidden="true">A</span></Btn>
          <Btn square aria-label="Larger text" title="Larger text" disabled={size >= TEXT_SIZES.at(-1)} onClick={() => setSize(s => nextSize(s, 1))}><span aria-hidden="true">A</span></Btn>
        </span>
      </div>
      <Btn className="st-back" href={`/${windowSearch("?tab=lab", target)}`} onClick={toServer} aria-label="Back to the server"><Icon name="back" size={18}/><span>Back to the server</span></Btn>
      <Btn className="st-close" onClick={close} title="Ends the session and closes this tab">Close</Btn>
    </header>
    {conn.notice && noticeRead !== conn.notice && <div role="status" className="st-note" data-tone="warn">
      <p>{plainWords(conn.notice)}</p>
      {canAdmin && <Btn size="sm" href={settingsLink({ kind: "host-key-changed", serverKey })} target="_blank" rel="noopener noreferrer">Compare the key</Btn>}
      <IconBtn kind="quiet" size="sm" icon="close" label="Hide this note" onClick={() => { setNoticeRead(conn.notice); termRef.current?.focus(); }}/>
    </div>}
    {place === "note" && <div role={alert ? "alert" : "status"} className="st-note" data-tone={alert ? "bad" : undefined}>
      <p>{reason || `${words.title}. ${words.rest}`}{more && ` ${more}`}</p>
      {actions}
    </div>}
    <div className="st-body" data-install={showInstall ? "" : undefined}>
      <div className="st-stage">
        <div className="st-screen"><div ref={hostRef}/></div>
        {place === "cover" && <div className="st-cover"><div role={alert ? "alert" : "status"}>
          <h2>{words.title}{alert && "."}</h2>
          {words.rest && <p>{words.rest}</p>}
          {more && <p>{more}</p>}
          {!alert && !closed && <p className="k-dim">{LOG_TEXT}</p>}
        </div>{actions}</div>}
      </div>
      {showInstall && <KeyInstallPanel key={`${serverKey}:${status.data.public_key_fingerprint || ""}`} serverKey={serverKey} server={server}
        name={name} user={server?.user || ""} accountMode={accountMode}/>}
    </div>
    <div className="st-keys" role="group" aria-label="Keys a phone keyboard does not have" onMouseDown={keepFocus}>
      {PHONE_KEYS.map(([label, id]) => <Btn key={id} disabled={conn.phase !== "connected"} onClick={() => { for (const message of inputMessages(keyData(id, termRef.current?.modes.applicationCursorKeysMode))) send(message); }}>{label}</Btn>)}
    </div>
    <footer className="st-foot"><span>Paste with {pasteKeys(navigator.platform)}. To copy, select text and press Copy; without a selection it copies everything.</span><span>{LOG_TEXT}</span></footer>
  </main>;
}
