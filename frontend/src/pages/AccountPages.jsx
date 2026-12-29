// Account settings (?tab=account, and the forced change of a temporary password) and Admin, Users. accounts.jsx loads
// this file when one of them is first shown, so nothing of it is fetched before sign-in. The rules: accountModel.js.
import { useEffect, useId, useRef, useState } from "react";
import { accountRequest, useAccounts } from "../accounts.jsx";
import { useLiveReload } from "../api/useLiveReload.js";
import { useConfirm } from "../components/ConfirmDialog.jsx";
import { BareScreen } from "../components/LazyPart.jsx";
import useDialogFocus from "../components/racks/useDialogFocus.js";
import { usePageSearch, useSearch } from "../shell/searchContext.js";
import { copyText } from "../ui/copyText.js";
import { Btn, Field, MenuBtn, Page, Seg } from "../ui/kit.jsx";
import { useLabWindow } from "../window/labWindowContext.js";
import { dayText, filterUsers, makePassword, preferencesBody, REFRESH_SECONDS, ROLES, roleYou, signInText, START_PAGES, startPageOf, suggestUsername,
  userChanged, usernameError, userQuestion, usersNote, userStatus, userTarget, whenText } from "./accountModel.js";

// ── shared by the parts of these pages ──
// The saves of one part: run(name, save) keeps what came of the last one. save() answers the text to show.
function useSaves() {
  const [busy, setBusy] = useState("");
  const [last, setLast] = useState(null);
  async function run(name, save) {
    setBusy(name); setLast(null);
    try { setLast({ name, text: await save() }); return true; }
    catch (e) { setLast({ name, text: e.message, bad: true }); return false; }
    finally { setBusy(""); }
  }
  return { busy, run, clear: () => setLast(null), of: name => (last?.name === name ? last : null) };
}
// What came of a save, beside its button. The status is always there, so a screen reader hears it when it fills.
const Result = ({ of }) => (of?.bad ? <p role="alert" className="ac-result k-bad">{of.text}</p> : <p role="status" className="ac-result">{of?.text || ""}</p>);

// A password change: the old one, the new one twice. What was typed stays when it is refused.
function PasswordForm({ current, action, onSaved = null, onCancel = null }) {
  const { user, accept } = useAccounts();
  const [form, setForm] = useState({ current: "", next: "", again: "" });
  const [shown, setShown] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const ref = useRef(null);
  function refuse(text, field) {
    setError(text);
    requestAnimationFrame(() => { const input = ref.current?.elements[field]; input?.focus(); input?.select(); });
  }
  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setError("");
    if (form.next !== form.again) { refuse("The two new passwords are not the same.", "again"); return; }
    setBusy(true);
    try { accept(await accountRequest("/me/password", "PUT", { current_password: form.current, new_password: form.next }), "password"); onSaved?.(); }
    catch (e) { refuse(e.message, /new password/i.test(e.message) ? "next" : "current"); }
    finally { setBusy(false); }
  }
  const secret = (name, label, more) => <div className="ac-secret">
    <Field label={label}><input name={name} className="k-in" type={shown && name !== "current" ? "text" : "password"} value={form[name]} onChange={e => setForm(f => ({ ...f, [name]: e.target.value }))}
      required maxLength={256} autoCapitalize="none" autoCorrect="off" spellCheck={false} {...more}/></Field>
    {name === "next" && <button type="button" aria-pressed={shown} onClick={() => setShown(s => !s)}>{shown ? "Hide" : "Show"}<span className="k-sr"> the new password</span></button>}
  </div>;
  return <form ref={ref} onSubmit={submit}>
    {/* For the password manager: whose password this is. */}
    <input type="text" name="username" autoComplete="username" value={user.username} readOnly tabIndex={-1} aria-hidden="true" className="k-sr"/>
    {secret("current", current, { autoComplete: "current-password", autoFocus: true })}
    {secret("next", "New password", { autoComplete: "new-password", minLength: 8, placeholder: "At least 8 characters" })}
    {secret("again", "New password again", { autoComplete: "new-password", minLength: 8 })}
    {error && <p role="alert" className="k-note" data-tone="bad">{error}</p>}
    <div className="ac-save"><Btn type="submit" kind="go" disabled={busy}>{busy ? "Saving" : action}</Btn>{onCancel && <Btn onClick={onCancel}>Cancel</Btn>}</div>
  </form>;
}

// ── Account settings ──
export function AccountSettings({ forcePassword = false }) {
  const { user } = useAccounts();
  if (forcePassword) return <ForcedPassword/>;
  return <Page title="Account settings" name="account">
    {user ? <div className="ac-two"><You/><Behaviour/></div> : <p className="k-note">User accounts are not enabled on this VM yet, so there is nothing to set here.</p>}
  </Page>;
}

// A temporary password opens nothing but this screen (accounts.jsx shows it instead of the site).
function ForcedPassword() {
  const { user, logout } = useAccounts();
  const saves = useSaves();
  return <BareScreen>
    <h1>Change your temporary password</h1>
    <p>You are signed in as <b>{user.username}</b>. Choose a password of your own before you use Lab Manager.</p>
    <PasswordForm current="Temporary password" action="Save and continue"/>
    <div className="ac-door-foot"><p><b>Not you?</b> <button type="button" className="k-lk" disabled={!!saves.busy} onClick={() => saves.run("out", logout)}>Sign out</button></p><Result of={saves.of("out")}/></div>
  </BareScreen>;
}

// The name, the e-mail address, the password and where the account is signed in.
function You() {
  const { user, updateUser, logout } = useAccounts();
  const saves = useSaves();
  const [typed, setTyped] = useState({});                         // only what was typed: the rest follows what is saved
  const [changing, setChanging] = useState(false);
  const passwordRef = useRef(null);
  const id = useId();
  const saved = { name: user.name || "", email: user.email || "" }, profile = { ...saved, ...typed };
  const changed = profile.name !== saved.name || profile.email !== saved.email;
  const field = name => ({ className: "k-in", value: profile[name], onChange: e => { saves.clear(); setTyped(t => ({ ...t, [name]: e.target.value })); } });
  const closePassword = () => { setChanging(false); requestAnimationFrame(() => passwordRef.current?.focus()); };
  return <section className="k-card ac-part" aria-labelledby={id}>
    <h2 id={id}>You</h2>
    <form className="ac-fields" onSubmit={e => { e.preventDefault(); saves.run("profile", async () => { updateUser(await accountRequest("/me", "PUT", profile)); setTyped({}); return "Saved."; }); }}>
      <Field label="Full name"><input {...field("name")} dir="auto" autoComplete="name" required maxLength={120}/></Field>
      <Field label="Email"><input {...field("email")} type="email" autoComplete="email" maxLength={254} placeholder="name@nvidia.com"/></Field>
      <div className="ac-save"><Btn type="submit" kind={changed ? "go" : ""} aria-label="Save profile" disabled={!changed || !!saves.busy}>Save</Btn><Result of={saves.of("profile")}/></div>
    </form>
    <div className="ac-row"><div><strong>Username</strong><p>You sign in with it. It cannot be changed. Added {dayText(user.created_at)}.</p></div><span className="k-mono">{user.username}</span></div>
    <div className="ac-row"><div><strong>Role</strong><p>{roleYou(user.role)}{user.role !== "Admin" && " An Admin can change your role."}</p></div><b>{user.role}</b></div>
    <div className="ac-row"><div><strong>Password</strong><p>Changing it signs you out everywhere else.</p></div>
      {!changing && <Btn ref={passwordRef} onClick={() => { saves.clear(); setChanging(true); }}>Change password</Btn>}
      {changing && <PasswordForm current="Current password" action="Save the new password" onCancel={closePassword}
        onSaved={() => { closePassword(); saves.run("password", async () => "Password changed. Your other browsers are signed out."); }}/>}
      {!changing && saves.of("password") && <Result of={saves.of("password")}/>}</div>
    <div className="ac-row"><div><strong>Other browsers</strong><p>For a lost laptop or a TV that was replaced: this signs you out everywhere except here.</p></div>
      <Btn disabled={!!saves.busy} onClick={() => saves.run("others", async () => { const { ended } = await accountRequest("/me/end-other-sessions", "POST"); return ended ? `Signed out of ${ended} other ${ended === 1 ? "browser" : "browsers"}.` : "No other browser was signed in."; })}>Sign out other browsers</Btn>
      {saves.of("others") && <Result of={saves.of("others")}/>}</div>
    <div className="ac-row"><div><strong>This browser</strong><p>Only this browser is signed out.</p></div>
      <Btn icon="signout" disabled={!!saves.busy} onClick={() => saves.run("out", logout)}>Sign out</Btn>
      {saves.of("out") && <Result of={saves.of("out")}/>}</div>
  </section>;
}

// How the site behaves for this account, in every browser it is used in.
function Behaviour() {
  const { user, updateUser } = useAccounts();
  const saves = useSaves();
  const [typed, setTyped] = useState({});
  const id = useId();
  const stored = user.preferences || {};
  const saved = { startPage: startPageOf(stored.start_page), refresh: REFRESH_SECONDS.includes(stored.refresh_seconds) ? stored.refresh_seconds : 15 };
  const now = { ...saved, ...typed }, changed = now.startPage !== saved.startPage || now.refresh !== saved.refresh;
  const set = (name, value) => { saves.clear(); setTyped(t => ({ ...t, [name]: value })); };
  return <section className="k-card ac-part" aria-labelledby={id}>
    <h2 id={id}>How the site behaves for you</h2>
    <form onSubmit={e => { e.preventDefault(); saves.run("prefs", async () => { updateUser(await accountRequest("/me/preferences", "PUT", preferencesBody(stored, now))); setTyped({}); return "Saved."; }); }}>
      <div className="ac-row"><div><strong>Start page</strong><p id={`${id}-start`}>Opens when you come to the site without a link to one of its pages.</p></div>
        <select className="k-in" aria-label="Start page" aria-describedby={`${id}-start`} value={now.startPage} onChange={e => set("startPage", e.target.value)}>
          {START_PAGES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
      <div className="ac-row"><div><strong>Read the devices every</strong><p>Outlets and console ports are read this often. What people change on the site shows at once.</p></div>
        <Seg label="Read the devices every" value={now.refresh} options={REFRESH_SECONDS.map(n => [n, `${n} s`])} onChange={value => set("refresh", value)}/></div>
      <div className="ac-save"><Btn type="submit" kind={changed ? "go" : ""} aria-label="Save preferences" disabled={!changed || !!saves.busy}>Save</Btn><Result of={saves.of("prefs")}/></div>
    </form>
    <p className="ac-aside">Both belong to your account, so they are the same in every browser you sign in with. Switching an outlet always asks first.</p>
  </section>;
}

// ── Users ──
// Why the own account is changed elsewhere, or by somebody else.
const OWN = { password: "Change your own password in Account settings", sessions: "Sign out your other browsers in Account settings",
  role: "Only another Admin can change your role", enabled: "You cannot disable your own account", remove: "You cannot remove your own account" };
const WAIT = "Another change is being saved";

export function UsersView() {
  const { user, canAdmin } = useAccounts();
  const { act } = useLabWindow();
  const { q } = useSearch();
  const [users, setUsers] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [slip, setSlip] = useState(null);                         // sign-in details to hand over: { title, name, username, password }
  const confirm = useConfirm();
  async function refresh() { setUsers(await accountRequest("/users")); }
  // A change by another Admin shows here at once; a change made here is read again when it is saved.
  const live = useLiveReload(["other"], () => refresh().catch(() => {}));
  const load = () => refresh().then(() => setError(""), e => setError(e.message));
  useEffect(() => { if (canAdmin) load(); }, [canAdmin]);
  const shown = users ? filterUsers(users, q) : [];
  usePageSearch({ id: "users", placeholder: "Find a user by name or role", found: users && q.trim() ? shown.length : null });
  if (!canAdmin) return <Page title="Users" name="users"><p role="alert" className="k-note">Only an Admin can manage users.</p></Page>;

  async function action(change) {
    if (busy) return;
    setBusy(true); setError("");
    try { await live.during(async () => { const done = await change(); await refresh(); if (done) act.toast(done); }); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  // Every change of an account asks in the app and names the user as shown; the list is read again before the answer
  // counts, and a user another Admin changed or removed meanwhile is not touched.
  const ask = (u, change, role) => confirm({ ...userQuestion(change, u, role), targets: [userTarget(u)],
    revalidate: async () => { const list = await accountRequest("/users"); setUsers(list); return userChanged(u, list); } });
  // Signs the user out everywhere (a lost laptop, a replaced TV) without disabling the account or changing its password.
  async function endSessions(u) {
    if (!(await ask(u, "sessions"))) return;
    action(async () => { const { ended } = await accountRequest(`/users/${u.id}/end-sessions`, "POST"); return `${u.username}: ${ended} ${ended === 1 ? "session" : "sessions"} ended.`; });
  }
  async function changeRole(u, role) {
    if (role === u.role || !(await ask(u, "role", role))) return;
    action(async () => { await accountRequest(`/users/${u.id}`, "PATCH", { role }); return `${u.username} is now ${role}.`; });
  }
  async function toggleEnabled(u) {
    if (!(await ask(u, u.enabled ? "disable" : "enable"))) return;
    action(async () => { await accountRequest(`/users/${u.id}`, "PATCH", { enabled: !u.enabled }); return `${u.username} is ${u.enabled ? "disabled" : "enabled"}.`; });
  }
  async function resetPassword(u) {
    if (!(await ask(u, "password"))) return;
    action(async () => { const { temporary_password } = await accountRequest(`/users/${u.id}/reset-password`, "POST"); setSlip({ title: `Temporary password for ${u.username}`, username: u.username, password: temporary_password }); });
  }
  async function removeUser(u) {
    if (!(await ask(u, "remove"))) return;
    action(async () => { await accountRequest(`/users/${u.id}`, "DELETE"); return `${u.username} is removed.`; });
  }
  // A refused choice stays in the menu and says why.
  const why = (u, change) => { const note = u.id === user.id ? OWN[change] : busy ? WAIT : undefined; return { disabled: !!note, note }; };
  const menu = u => [
    { id: "password", label: "Reset password", icon: "key", ...why(u, "password"), onSelect: () => resetPassword(u) },
    { id: "sessions", label: "End sessions", icon: "signout", ...why(u, "sessions"), onSelect: () => endSessions(u) }, "-",
    { id: "enabled", label: u.enabled ? "Disable" : "Enable", icon: u.enabled ? "pause" : "play", ...why(u, "enabled"), onSelect: () => toggleEnabled(u) },
    { id: "remove", label: "Remove", icon: "trash", tone: u.id === user.id ? undefined : "danger", ...why(u, "remove"), onSelect: () => removeUser(u) },
  ];
  const roles = u => {
    const { disabled, note } = why(u, "role");
    return [note, ...ROLES.map(role => ({ id: role.id, label: role.id, checked: role.id === u.role, disabled, note: role.may, onSelect: () => changeRole(u, role.id) }))];
  };

  return <Page title="Users" name="users" note={users && usersNote(users)} tools={<Btn icon="plus" kind="go" disabled={!users} onClick={() => setAdding(true)}>Add user</Btn>}>
    {error && <div role="alert" className="k-note ac-failed" data-tone="bad"><p>{error}</p>{!users && <Btn size="sm" onClick={load}>Try again</Btn>}</div>}
    {users ? <div className="k-table-wrap"><table className="k-table ac-table">
      <thead><tr><th scope="col">Name</th><th scope="col">Username</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col">Email</th><th scope="col">Last sign-in</th><th scope="col">Added</th><th scope="col"><span className="k-sr">Actions</span></th></tr></thead>
      <tbody>{shown.map(u => <tr key={u.id} data-off={u.enabled ? undefined : ""}>
        <td><b dir="auto">{u.name}</b>{u.id === user.id && <span className="k-dim"> (you)</span>}</td>
        <td className="k-mono">{u.username}</td>
        <td><MenuBtn kind="quiet" size="sm" className="ac-value" aria-label={`Role for ${u.username}: ${u.role}`} menuLabel={`Role for ${u.username}`} items={() => roles(u)}>{u.role}</MenuBtn></td>
        <td data-usual={u.enabled && !u.must_change_password ? "" : undefined}><span className="ac-say"><span>{userStatus(u)}</span>{u.enabled && u.must_change_password && <small>temporary password</small>}</span></td>
        <td className="ac-mail">{u.email}</td>
        <td className="k-num" data-label="Last sign-in">{whenText(u.last_login_at)}</td>
        <td className="k-num" data-label="Added">{dayText(u.created_at)}</td>
        <td className="ac-do"><div>
          {u.id !== user.id && <Btn size="sm" kind="quiet" className="is-quick" aria-label={`Reset password of ${u.username}`} aria-disabled={busy || undefined} onClick={() => { if (!busy) resetPassword(u); }}>Reset password</Btn>}
          <MenuBtn icon="more" kind="quiet" size="sm" square label={`Actions for ${u.username}`} items={() => menu(u)}/></div></td>
      </tr>)}</tbody></table>
      {!shown.length && <p className="ac-wait">{q.trim() ? `No user matches “${q.trim()}”.` : "There are no users."}</p>}</div>
      : !error && <p role="status" className="ac-wait">Reading the users…</p>}
    {adding && <AddUserDialog taken={(users || []).map(u => u.username)} onClose={() => setAdding(false)}
      onAdd={async form => { const added = await live.during(async () => { const made = await accountRequest("/users", "POST", form); await refresh().catch(() => {}); return made; });
        setAdding(false); setSlip({ title: "Sign-in details", name: added.name, username: added.username, password: form.password }); }}/>}
    {slip && <SignInSlip {...slip} onClose={() => setSlip(null)}/>}
  </Page>;
}

// The sheet of this page's two dialogs: a head, a body, its buttons. Escape closes it; a click beside it does not, so
// nothing typed and no password shown once is lost to a stray click.
function Sheet({ title, sub = null, foot, onClose, onSubmit = null, initialRef, busyRef, panelRef, children }) {
  const id = useId();
  const own = useRef(null), ref = panelRef || own;
  useDialogFocus(ref, { initialRef, busyRef, onEscape: onClose });
  const inside = <><div className="dlg-head"><h2 id={id} className="racks-dialog-title" dir="auto">{title}</h2>{sub && <p className="dlg-sub">{sub}</p>}</div>
    <div className="dlg-body">{children}</div><div className="dlg-foot">{foot}</div></>;
  return <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4">
    <section ref={ref} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} className="racks-dialog dlg ac-dlg">{onSubmit ? <form onSubmit={onSubmit} noValidate>{inside}</form> : inside}</section>
  </div>;
}

// taken: the usernames in use, so the suggested one is free. onAdd(form) adds the user or throws the server's refusal.
function AddUserDialog({ taken, onAdd, onClose }) {
  const [form, setForm] = useState(() => ({ name: "", username: null, role: "Viewer", password: makePassword() }));    // username null: follows the name
  const [wrong, setWrong] = useState({});                         // { name | username | password | all: what is wrong }
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false), nameRef = useRef(null), userRef = useRef(null), passwordRef = useRef(null);
  const username = form.username ?? suggestUsername(form.name, taken);
  const set = (field, value) => { setForm(f => ({ ...f, [field]: value })); setWrong({}); };
  const refuse = (field, text) => { setWrong({ [field]: text }); ({ name: nameRef, username: userRef, password: passwordRef })[field]?.current?.focus(); };
  async function submit(e) {
    e.preventDefault();
    if (busyRef.current) return;
    if (!form.name.trim()) return refuse("name", "Type the person's name.");
    if (usernameError(username)) return refuse("username", usernameError(username));
    if (form.password.length < 8) return refuse("password", "At least 8 characters.");
    busyRef.current = true; setBusy(true); setWrong({});
    try { await onAdd({ name: form.name.trim(), username: username.trim().toLowerCase(), role: form.role, password: form.password }); }
    catch (error) { busyRef.current = false; setBusy(false); refuse(error.status === 409 ? "username" : "all", error.message); }
  }
  const mark = field => ({ "aria-invalid": wrong[field] ? "true" : undefined });
  const hint = (field, text) => (wrong[field] ? <span role="alert" className="k-bad">{wrong[field]}</span> : text);
  return <Sheet title="Add user" sub="They sign in with a temporary password and then choose their own." onClose={onClose} onSubmit={submit} initialRef={nameRef} busyRef={busyRef}
    foot={<><Btn disabled={busy} onClick={onClose}>Cancel</Btn><Btn type="submit" kind="go" disabled={busy}>{busy ? "Adding" : "Add user"}</Btn></>}>
    <Field label="Full name" hint={hint("name")}><input ref={nameRef} className="k-in" dir="auto" autoComplete="off" maxLength={120} value={form.name} onChange={e => set("name", e.target.value)} {...mark("name")}/></Field>
    <Field label="Username" hint={hint("username", "Small letters, digits, dots and dashes.")}><input ref={userRef} className="k-in" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={32}
      value={username} onChange={e => set("username", e.target.value)} {...mark("username")}/></Field>
    <fieldset className="ac-roles"><legend>Role</legend>{ROLES.map(role => <label key={role.id}><input type="radio" name="role" value={role.id} checked={form.role === role.id} onChange={() => set("role", role.id)}/><span>{role.id}</span><small>{role.may}</small></label>)}</fieldset>
    <Field label="Temporary password" hint={hint("password", "Made up for you. You can type another one.")}><input ref={passwordRef} className="k-in k-mono" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={256}
      value={form.password} onChange={e => set("password", e.target.value)} {...mark("password")}/></Field>
    {wrong.all && <p role="alert" className="k-note" data-tone="bad">{wrong.all}</p>}
  </Sheet>;
}

// The details a person needs to sign in the first time. The password is shown here and nowhere else.
function SignInSlip({ title, name = "", username, password, onClose }) {
  const [copied, setCopied] = useState(null);                     // null | true | false
  const copyRef = useRef(null), panelRef = useRef(null);
  const address = `${window.location.origin}/`;
  async function copy() { setCopied(await copyText(signInText({ address, username, password }), panelRef.current)); copyRef.current?.focus(); }
  return <Sheet title={title} sub={name ? `${name} can sign in now.` : null} onClose={onClose} initialRef={copyRef} panelRef={panelRef}
    foot={<><p role="status">{copied === true ? "Copied. Send it privately." : copied === false ? "The browser did not allow copying. Select the text and copy it." : ""}</p>
      <Btn onClick={onClose}>Done</Btn><Btn ref={copyRef} kind="go" onClick={copy}>Copy sign-in details</Btn></>}>
    <dl className="k-dl ac-slip"><dt>Address</dt><dd>{address}</dd><dt>Username</dt><dd className="k-mono">{username}</dd><dt>Temporary password</dt><dd className="is-key"><code className="k-mono">{password}</code></dd></dl>
    <p>The password is shown only here. Send it privately. At the first sign-in Lab Manager asks for a new one.</p>
  </Sheet>;
}
