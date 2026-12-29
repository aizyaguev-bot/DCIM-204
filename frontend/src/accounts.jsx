import { createContext, useContext, useEffect, useRef, useState } from "react";
import nvidiaLogo from "./assets/nvidia-logo.svg";
import { BareScreen, lazyPart } from "./components/LazyPart.jsx";

// The account pages (pages/AccountPages.jsx) load when first shown: they are not fetched before sign-in. Used like the
// pages themselves; AccountSettings is also the forced password change below.
export const AccountSettings = lazyPart(() => import("./pages/AccountPages.jsx"),
  { label: props => (props.forcePassword ? "the password change" : "Account settings"), name: "AccountSettings" });
export const UsersView = lazyPart(() => import("./pages/AccountPages.jsx"), { label: "Users", name: "UsersView" });

const defaultPreferences = { start_page: "dashboard", refresh_seconds: 15, confirm_power: true, compact_racks: false };
const legacy = { mode: "legacy", user: null, canOperate: true, canAdmin: true, preferences: defaultPreferences };
const AccountContext = createContext(legacy);
export const useAccounts = () => useContext(AccountContext);
const transport = window.__dcimAccountTransport ||= { fetch: window.fetch.bind(window), csrf: null, mode: "legacy" };
window.fetch = async function(input, init) {
  const url = new URL(input instanceof Request ? input.url : input, location.href);
  const localApi = url.origin === location.origin && url.pathname.startsWith("/api/");
  const method = (init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
  if (localApi && transport.csrf && !["GET", "HEAD", "OPTIONS"].includes(method)) {
    const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : {}));
    headers.set("X-DCIM-CSRF", transport.csrf);
    init = { ...init, headers };
  }
  const sentWith = transport.csrf;
  const response = await transport.fetch(input, init);
  if (localApi && transport.mode === "accounts" && !url.pathname.startsWith("/api/auth/")) {
    // Only a 401 for the session still in use ends it: a request sent before this tab signed in again says nothing.
    if (response.status === 401 && sentWith === transport.csrf) window.dispatchEvent(new Event("dcim-session-expired"));
    // Another tab may have signed in as someone else (the cookie is shared) or rotated the CSRF token: re-read who is signed in.
    else if (response.status === 403) window.dispatchEvent(new Event("dcim-session-check"));
  }
  return response;
};

// Tabs of this browser share one session cookie. A sign-in, sign-out or password change here tells the others to re-read it.
const sessionChannel = (() => { try { return typeof BroadcastChannel === "function" ? new BroadcastChannel("dcim-session") : null; } catch { return null; } })();
export function announceSessionChange(type = "change") {
  try { sessionChannel?.postMessage({ type }); } catch { /* channel unavailable: focus and 403 rechecks still apply */ }
}

// What the page still has to do with its session before a sign-out ends it (App.jsx frees the open console's port): done
// first wherever Sign out is pressed. A step that fails, or gets no answer in time, holds nobody back.
const LEAVE_MS = 1500;
const leaving = new Set();
export function beforeSignOut(step) { leaving.add(step); return () => { leaving.delete(step); }; }
const leavePage = () => Promise.race([Promise.allSettled([...leaving].map(async step => step())), new Promise(done => setTimeout(done, LEAVE_MS))]);

const UNREACHABLE = "The server could not be reached. Check the connection and try again.";

export async function accountRequest(path, method = "GET", body) {
  const response = await fetch(`/api${path}`, { method, cache: "no-store", headers: body ? {"Content-Type":"application/json"} : {}, body: body ? JSON.stringify(body) : undefined })
    .catch(() => { throw new Error(UNREACHABLE); });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = typeof data.detail === "string" ? data.detail : Array.isArray(data.detail) ? data.detail.map(e => e?.msg).filter(Boolean).join("; ") : "";
    const error = new Error(detail || `Request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return data;
}

const AUTH_FIELDS = ["mode", "registration_enabled", "setup_required", "csrf_token"];
const sameAuth = (a, b) => !!a && !!b && AUTH_FIELDS.every(key => a[key] === b[key]) && JSON.stringify(a.user ?? null) === JSON.stringify(b.user ?? null);

// One session event -> the next {auth, ended, notice}. `ended` keeps the user whose page stays mounted (inert, under the
// sign-in overlay) after the session ended without a sign-out in this tab. The same state object comes back when
// nothing visible changed, so a recheck that finds the same session re-renders nothing.
function nextSession(state, event) {
  const shown = state.auth?.user || state.ended?.user || null;
  switch (event.type) {
    case "status": {
      const mode = event.data.mode || "accounts";
      const user = mode === "accounts" ? event.data.user || null : null;
      const auth = { ...state.auth, ...event.data, mode, user };
      let { ended, notice } = state;
      if (!user) {
        // A sign-out in another tab is often noticed first through a 401 on this page; its message then names the reason.
        const why = event.reason === "signed-out-elsewhere" ? event.reason : state.ended?.reason || "ended";
        if (shown && mode === "accounts") ended = state.ended?.reason === why ? state.ended : { user: shown, reason: why };
      } else {
        ended = null;
        if (shown && shown.id !== user.id) notice = `Signed in as ${user.name} (${user.role}) from another tab or window. This page now uses that account.`;
        else if (shown && shown.role !== user.role) notice = `Your role is now ${user.role}.`;
      }
      return sameAuth(auth, state.auth) && ended === state.ended && notice === state.notice ? state : { auth, ended, notice };
    }
    case "signed-in":   // this tab signed in, registered or changed its password
      return { auth: { ...state.auth, mode: "accounts", user: event.data.user, csrf_token: event.data.csrf_token }, ended: null, notice: "" };
    case "signed-out":  // a deliberate sign-out here: no message, and the page is not kept
      return { auth: { ...state.auth, user: null, csrf_token: null }, ended: null, notice: "" };
    case "expired": {   // a 401 here, or a sign-out in another tab (same cookie, so the same session)
      const why = event.reason || "ended";
      if (state.auth?.user) return { auth: { ...state.auth, user: null, csrf_token: null }, ended: { user: state.auth.user, reason: why }, notice: "" };
      return state.ended && event.reason && state.ended.reason !== why ? { ...state, ended: { ...state.ended, reason: why } } : state;
    }
    case "user":
      return state.auth?.user ? { ...state, auth: { ...state.auth, user: event.user } } : state;
    case "dismiss":
      return state.notice ? { ...state, notice: "" } : state;
    default:
      return state;
  }
}

export function AccountsProvider({ children }) {
  const [session, setSession] = useState({ auth: null, ended: null, notice: "" });
  const [error, setError] = useState("");
  const pending = useRef(null);
  const epoch = useRef(0);   // bumped when this tab signs in or out or its session ends; status answers requested before are stale
  const { auth, ended, notice } = session;
  const over = useRef(false);   // the sign-in lies over a page whose session ended
  over.current = !!ended && auth?.mode === "accounts" && !auth.user;
  const update = event => setSession(state => nextSession(state, event));
  function local(event, announce) {
    epoch.current += 1;
    transport.mode = "accounts";
    transport.csrf = event.data?.csrf_token || null;
    update(event);
    announceSessionChange(announce);
  }
  const accept = (data, announce = "login") => local({ type: "signed-in", data }, announce);
  function refresh(reason = "check") {
    // One status request at a time. A check asked for while one is in flight may follow a change that request
    // predates (another tab just signed in), so it runs once more afterwards: a burst of 403s, focus events and
    // messages costs at most two requests, and the last answer is never older than the last reason to ask.
    const current = pending.current;
    if (current?.epoch === epoch.current) {
      if (reason !== "check" || !current.queued) current.queued = reason;   // "signed out in another tab" wins over a plain check
      current.again ||= current.promise.then(() => refresh(current.queued));
      return current.again;
    }
    const started = epoch.current;
    const promise = (async () => {
      try {
        const response = await fetch("/api/auth/status", {cache:"no-store"});
        let data;
        // An older VM can serve the new design before account support is installed.
        if (response.status === 404 || (response.ok && !response.headers.get("content-type")?.includes("application/json"))) data = {mode:"legacy", user:null};
        else {
          if (!response.ok) throw new Error("The server could not say who is signed in. It may be restarting; try again in a minute.");
          data = await response.json();
          if (!["legacy", "accounts"].includes(data.mode)) throw new Error("The server gave an unexpected answer about who is signed in.");
        }
        if (started !== epoch.current) return;
        transport.mode = data.mode;
        transport.csrf = data.csrf_token || null;
        update({ type: "status", data, reason });
        setError("");
      } catch (e) { if (started === epoch.current) setError(e instanceof TypeError ? UNREACHABLE : e.message); }
    })().finally(() => { if (pending.current?.promise === promise) pending.current = null; });
    pending.current = { epoch: started, promise };
    return promise;
  }
  async function logout() {
    await leavePage();
    try { await accountRequest("/auth/logout", "POST"); }
    catch (e) { if (e.status !== 401) throw e; }   // the session had already ended on the server: signed out all the same
    local({ type: "signed-out" }, "logout");
  }
  useEffect(() => {
    refresh("load");
    // A status answer requested before the session ended would bring the page back for a moment: ignore it.
    const end = reason => { epoch.current += 1; transport.csrf = null; update({ type: "expired", reason }); };
    const expired = event => { if (!event.detail?.fromAccounts) end(); };
    const check = () => { if (transport.mode === "accounts") refresh(); };
    const visible = () => { if (document.visibilityState === "visible") check(); };
    const message = event => {
      if (transport.mode !== "accounts") return;
      // Tabs share the session cookie, so a sign-out in another tab has already ended this tab's session: say so at
      // once, then re-read the status in case that tab signed in again meanwhile.
      if (event.data?.type === "logout") { end("signed-out-elsewhere"); refresh("signed-out-elsewhere"); }
      else refresh();
    };
    // Registered before any page exists, so it runs first: nothing under the sign-in hears a key. A dialog left open there
    // would close on Escape together with what was typed in it, and would keep Tab from moving in the form.
    const keys = event => { if (over.current) event.stopImmediatePropagation(); };
    window.addEventListener("keydown", keys, true);
    window.addEventListener("dcim-session-expired", expired);
    window.addEventListener("dcim-session-check", check);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", visible);
    sessionChannel?.addEventListener("message", message);
    return () => {
      window.removeEventListener("keydown", keys, true);
      window.removeEventListener("dcim-session-expired", expired);
      window.removeEventListener("dcim-session-check", check);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", visible);
      sessionChannel?.removeEventListener("message", message);
    };
  }, []);
  // However the end was noticed, the page's own listeners (assistant, voice) stop as they do on a 401.
  useEffect(() => { if (ended) window.dispatchEvent(new CustomEvent("dcim-session-expired", { detail: { fromAccounts: true } })); }, [ended]);
  if (!auth) return <BareScreen>{error
    ? <><h1>Lab Manager does not answer</h1><p role="alert" className="k-note" data-tone="bad">{error}</p>
        <div className="ac-save"><button type="button" className="k-btn go" onClick={() => { setError(""); refresh("load"); }}>Try again</button></div></>
    : <p role="status" className="k-dim" data-late="">Connecting to Lab Manager…</p>}</BareScreen>;
  const accounts = auth.mode === "accounts";
  const user = accounts ? auth.user || null : null;
  // While the session-ended overlay is up, the page underneath keeps the account it was built for.
  const shown = user || ended?.user || null;
  const value = {
    ...auth, user: shown, accept, refresh,
    preferences: {...defaultPreferences, ...shown?.preferences},
    canOperate: !accounts || ["Operator","Admin"].includes(shown?.role),
    canAdmin: !accounts || shown?.role === "Admin",
    updateUser: user => update({ type: "user", user }),
    logout,
  };
  if (user?.must_change_password) return <AccountContext.Provider value={value}><AccountSettings forcePassword /></AccountContext.Provider>;
  // A fixed slot: the same user signing in again keeps the page and its unsaved input; another user gets a fresh page.
  const slot = accounts ? shown?.id : "legacy";
  const covered = accounts && !user;
  // The account notice sits in the page flow above the app, so it never covers the header. It stays until dismissed:
  // a banner that vanished on a timer would shift the page under the pointer. The live region is always present so
  // screen readers announce the text when it appears.
  const showNotice = !!notice && !covered;
  return <AccountContext.Provider value={value}>
    <div role="status" className={showNotice ? "ac-notice" : "k-sr"}>
      {showNotice && <><span dir="auto">{notice}</span><button type="button" className="k-btn sm" aria-label="Dismiss account notice" onClick={() => update({ type: "dismiss" })}>Dismiss</button></>}
    </div>
    {slot && <div key={slot} style={{display:"contents"}} inert={covered ? "" : undefined} aria-hidden={covered ? "true" : undefined}>{children}</div>}
    {covered && <SignIn key={ended ? "ended" : "sign-in"} ended={ended} />}
  </AccountContext.Provider>;
}

// The lab display (?tab=display) is a wall TV: its sign-in is drawn at TV scale and asks for the lab's Viewer account.
const onLabDisplay = () => { try { return new URLSearchParams(window.location.search).get("tab") === "display"; } catch { return false; } };

const ENDED_TEXT = {
  ended: "Your session ended: it expired or an administrator changed your account. Sign in again to continue.",
  "signed-out-elsewhere": "You signed out in another tab. Sign in again to continue.",
};
// The field an answer is about: the focus goes there, and what was typed stays.
const FIELD_OF = { 401: "password", 409: "username" };

function SignIn({ ended = null }) {
  const {accept,refresh,registration_enabled,setup_required} = useAccounts();
  const tv = onLabDisplay();
  const [signup,setSignup] = useState(false);
  const [form,setForm] = useState(() => ({name:"",username:ended?.user?.username || "",password:"",confirm:"",remember:false}));
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const overlay = useRef(null);
  const formRef = useRef(null);
  const [typingIn] = useState(() => document.activeElement);   // the page's field the overlay took the focus from
  // The page's portals (assistant launcher, dialogs) live directly in <body>, outside the inert slot: cover them too.
  useEffect(() => {
    const own = overlay.current;
    if (!own) return;
    const marked = new Set();
    const cover = node => {
      if (node.nodeType !== 1 || node.contains(own) || node.hasAttribute("inert") || ["SCRIPT","STYLE","LINK"].includes(node.tagName)) return;
      node.setAttribute("inert", ""); marked.add(node);
    };
    [...document.body.children].forEach(cover);
    const observer = new MutationObserver(records => records.forEach(record => record.addedNodes.forEach(cover)));
    observer.observe(document.body, {childList:true});
    return () => {
      observer.disconnect(); marked.forEach(node => node.removeAttribute("inert"));
      // Signed in again as the same user: the page is still there, and so is the place where the person was typing.
      if (typingIn instanceof HTMLElement && typingIn !== document.body && typingIn.isConnected) typingIn.focus({ preventScroll: true });
    };
  }, []);
  const change = e => setForm({...form,[e.target.name]:e.target.type === "checkbox" ? e.target.checked : e.target.value});
  function selectTab(create) {
    if (create !== signup) setForm(f => ({...f, remember:false}));
    setSignup(create);
    setError("");
  }
  // What was typed stays; the field to correct gets the focus, its text selected so typing replaces it.
  function refuse(text, field) {
    setError(text);
    const input = field && formRef.current?.elements[field];
    if (input) requestAnimationFrame(() => { input.focus(); input.select?.(); });
  }
  async function submit(e) {
    e.preventDefault();setError("");
    if (busy) return;
    if (signup && form.password !== form.confirm) return refuse("The two passwords are not the same.", "confirm");
    setBusy(true);
    try { const {confirm,name,...login} = form; accept(await accountRequest(signup ? "/auth/register" : "/auth/login","POST",signup ? {...login,name} : login)); }
    catch(e){refuse(e.message, FIELD_OF[e.status]);}
    finally{setBusy(false);}
  }
  const parts = { ended, form, change, submit, formRef, error, busy, signup, selectTab, registration: registration_enabled, setup: setup_required, onCheck: () => refresh("load") };
  if (tv) {
    if (!ended) return <div className="auth-screen auth-tv"><TvForm {...parts}/></div>;
    return <div ref={overlay} className="auth-screen fixed inset-0 z-[1000] overflow-y-auto bg-zinc-950 auth-tv" role="dialog" aria-modal="true" aria-labelledby="sign-in-title"><TvForm {...parts}/></div>;
  }
  if (!ended) return <BareScreen><SiteForm {...parts}/></BareScreen>;
  // Opaque and above everything: the page underneath is inert until someone signs in.
  return <BareScreen ref={overlay} className="fixed inset-0 z-[1000]" role="dialog" aria-modal="true" aria-labelledby="sign-in-title"><SiteForm {...parts}/></BareScreen>;
}

// The site's own form. It loads before sign-in, so it is drawn with the class names of the kit (ui/kit.css) and of
// pages/account.css and imports no control.
function SiteForm({ ended, form, change, submit, formRef, error, busy, signup, selectTab, registration, setup, onCheck }) {
  const [shown, setShown] = useState(false);     // the password as text
  if (setup) return <>
    <h1 id="sign-in-title">Lab Manager has no users yet</h1>
    <p role="alert">The first account, an Admin, is made on the server and not on this page.</p>
    <ol className="ac-steps">
      <li>On the VM, set <code className="k-mono">LAB_MANAGER_PASSWORD</code> in Lab Manager's <code className="k-mono">.env</code> file. It becomes the first Admin's password.</li>
      <li>Restart the Lab Manager service.</li>
      <li>Come back here and sign in as <code className="k-mono">admin</code>, or as the name in <code className="k-mono">ACCOUNTS_ADMIN_USERNAME</code> if it is set.</li>
    </ol>
    <button type="button" className="k-btn go is-wide" onClick={onCheck}>Check again</button>
  </>;
  const secret = (name, label, more) => <div className="ac-secret">
    <label className="k-field"><span>{label}</span><input name={name} className="k-in" type={shown ? "text" : "password"} value={form[name]} onChange={change} required maxLength={256}
      autoCapitalize="none" autoCorrect="off" spellCheck={false} {...more}/></label>
    {name === "password" && <button type="button" aria-pressed={shown} onClick={() => setShown(s => !s)}>{shown ? "Hide" : "Show"}<span className="k-sr"> password</span></button>}
  </div>;
  return <>
    <h1 id="sign-in-title">{ended ? "Sign in to Lab Manager again" : signup ? "Create your account" : "Sign in to Lab Manager"}</h1>
    {ended ? <p role="alert" className="k-note">{ENDED_TEXT[ended.reason] || ENDED_TEXT.ended} Unsaved input on this page is kept if you sign in as the same user.</p>
      : <p>Lab 204 in Yokneam, for internal use only.</p>}
    {registration && <div className="k-seg" role="tablist" aria-label="Sign in or create an account">
      <button type="button" role="tab" aria-selected={!signup} onClick={() => selectTab(false)}>Sign in</button>
      <button type="button" role="tab" aria-selected={signup} onClick={() => selectTab(true)}>Create account</button>
    </div>}
    {/* A form of its own per kind, so a password manager never mixes a saved password with a new one. */}
    <form key={signup ? "new" : "known"} ref={formRef} onSubmit={submit}>
      {signup && <label className="k-field"><span>Full name</span><input name="name" className="k-in" dir="auto" value={form.name} onChange={change} autoComplete="name" required maxLength={120} autoFocus/></label>}
      <label className="k-field"><span>Username</span><input name="username" className="k-in" value={form.username} onChange={change} autoComplete="username" required maxLength={32}
        autoCapitalize="none" autoCorrect="off" spellCheck={false} autoFocus={!ended?.user && !signup}/></label>
      {secret("password", "Password", { autoComplete: signup ? "new-password" : "current-password", minLength: signup ? 8 : 1, autoFocus: !!ended?.user, placeholder: signup ? "At least 8 characters" : undefined })}
      {signup && secret("confirm", "Confirm password", { autoComplete: "new-password", minLength: 8 })}
      <div className="ac-tick"><input id="sign-in-remember" name="remember" type="checkbox" aria-describedby="remember-help" checked={form.remember} onChange={change}/>
        <label htmlFor="sign-in-remember">Keep me signed in</label>
        <small id="remember-help">{form.remember ? "Your session renews while this browser is in use. You or an administrator can end it. Not for a shared computer."
          : "You will be signed out after some hours. Leave this unticked on a shared computer."}</small></div>
      {error && <p role="alert" className="k-note" data-tone="bad">{error}</p>}
      <button type="submit" className="k-btn go is-wide" disabled={busy}>{busy ? signup ? "Creating the account" : "Signing in" : signup ? "Create account" : "Sign in"}</button>
    </form>
    <div className="ac-door-foot">
      {signup ? <p>New accounts start as Viewer. An Admin can change your role.</p> : <>
        <p><b>No account yet?</b> {registration ? "Create one above. It starts as Viewer." : "Ask a lab admin to add you."}</p>
        <p><b>Forgot your password?</b> Ask a lab admin to reset it in Admin, Users.</p></>}
    </div>
  </>;
}

// The wall TV's form belongs to the lab display, not to the site: it keeps that page's scale and colours (index.css .auth-tv).
function TvForm({ ended, form, change, submit, formRef, error, busy, signup, selectTab, registration, setup }) {
  return <div className="auth-panel">
    <div><img src={nvidiaLogo} alt="NVIDIA" width="120" height="24" className="mb-3"/>
      <h1 id="sign-in-title" className="auth-tv-title">Lab display signed out — sign in with the lab's Viewer account</h1>
      <p className="text-xs text-zinc-500 mt-1">Lab 204 in Yokneam, for internal use only.</p></div>
    {ended && <p role="alert" className="text-sm text-amber-300">{ENDED_TEXT[ended.reason] || ENDED_TEXT.ended}</p>}
    {setup ? <p role="alert">Lab Manager has no users yet. The first account, an Admin, is made on the server; the sign-in page on a computer says how.</p> : <>
    {registration && <div className="auth-tabs" role="tablist"><button role="tab" aria-selected={!signup} onClick={()=>selectTab(false)}>Sign in</button><button role="tab" aria-selected={signup} onClick={()=>selectTab(true)}>Create account</button></div>}
    <form ref={formRef} onSubmit={submit} className="account-fields">
      {signup && <label>Full name<input name="name" value={form.name} onChange={change} autoComplete="name" required maxLength={120}/></label>}
      <label>Username<input name="username" value={form.username} onChange={change} autoComplete="username" required maxLength={32} autoFocus={!ended?.user}/></label>
      <label>Password<input name="password" type="password" value={form.password} onChange={change} autoComplete={signup?"new-password":"current-password"} required minLength={signup?8:1} maxLength={256} autoFocus={!!ended?.user}/></label>
      {signup && <label>Confirm password<input name="confirm" type="password" value={form.confirm} onChange={change} autoComplete="new-password" required minLength={8} maxLength={256}/></label>}
      <label className="account-check"><input name="remember" type="checkbox" aria-describedby="remember-help" checked={form.remember} onChange={change}/>Keep me signed in</label>
      <p id="remember-help" className="text-xs text-zinc-500">{form.remember ? "This TV’s session renews while the display is in use. You or an administrator can end it." : "Tick this box to keep the wall display signed in."}</p>
      {error && <p role="alert" className="account-error">{error}</p>}
      <button className="account-primary" disabled={busy}>{busy ? signup ? "Creating the account" : "Signing in" : signup ? "Create account" : "Sign in"}</button>
      <p className="text-xs text-zinc-500">{signup ? "New accounts start as Viewer. An Admin can change your role." : "Forgot the password? Ask a lab admin to reset it in Admin, Users."}</p>
    </form></>}
  </div>;
}
