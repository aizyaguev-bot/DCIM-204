import { useEffect, useState } from "react";
import { accountRequest, useAccounts } from "../accounts.jsx";
import { useConfirm } from "../components/ConfirmDialog.jsx";

// The account pages (Account settings, also the forced password change, and Admin → Users). accounts.jsx loads them
// when first shown, so they are not part of the code fetched before sign-in.

function Card({title,hint,children}) { return <section className="account-card"><header><h2>{title}</h2><p>{hint}</p></header><div className="account-fields">{children}</div></section>; }
function Result({error,message}) { return error ? <p className="account-error" role="alert">{error}</p> : message ? <p className="text-sm text-nv-300" role="status">{message}</p> : null; }

export function AccountSettings({forcePassword=false}) {
  const {user,preferences,updateUser,accept,logout} = useAccounts();
  const [profile,setProfile] = useState({name:user?.name || "",email:user?.email || ""});
  const [prefs,setPrefs] = useState({...preferences});
  const [password,setPassword] = useState({current_password:"",new_password:"",confirm:""});
  const [result,setResult] = useState({});
  const [busy,setBusy] = useState("");
  if(!user) return <p className="p-6 text-zinc-400">User accounts are not enabled on this VM yet.</p>;
  async function save(section,fn) {
    setBusy(section);setResult({});
    try {const message = await fn();setResult({[section]:{message:typeof message === "string" ? message : "Saved."}});}
    catch(e){setResult({[section]:{error:e.message}});}
    finally{setBusy("");}
  }
  return <main className="account-page">
    <div className="mb-5"><h1 className="text-2xl font-bold text-white">{forcePassword?"Change your temporary password":"Account settings"}</h1><p className="text-sm text-zinc-400 mt-2">{forcePassword?"Choose a new password before using Lab Manager.":"Your profile, password and preferences."}</p></div>
    <div className="account-grid">
      {!forcePassword && <Card title="Profile" hint="Your name and contact details."><form className="account-fields" onSubmit={e=>{e.preventDefault();save("profile",async()=>updateUser(await accountRequest("/me","PUT",profile)));}}>
        <label>Full name<input value={profile.name} onChange={e=>setProfile({...profile,name:e.target.value})} required maxLength={120}/></label>
        <label>Email<input type="email" value={profile.email} onChange={e=>setProfile({...profile,email:e.target.value})} maxLength={254} placeholder="name@nvidia.com"/></label>
        <div className="grid grid-cols-2 gap-3"><label>Username<input value={user.username} readOnly/></label><label>Role<input value={user.role} readOnly/></label></div>
        <Result {...result.profile}/><button className="account-primary" disabled={!!busy}>Save profile</button>
      </form></Card>}
      <Card title="Password" hint="At least 8 characters. Other sessions will be signed out."><form className="account-fields" onSubmit={e=>{e.preventDefault();save("password",async()=>{
        if(password.new_password!==password.confirm) throw new Error("New passwords do not match.");
        const {confirm,...body}=password;accept(await accountRequest("/me/password","PUT",body),"password");setPassword({current_password:"",new_password:"",confirm:""});
      });}}>
        <label>Current password<input type="password" autoComplete="current-password" value={password.current_password} onChange={e=>setPassword({...password,current_password:e.target.value})} required maxLength={256}/></label>
        <label>New password<input type="password" autoComplete="new-password" value={password.new_password} onChange={e=>setPassword({...password,new_password:e.target.value})} required minLength={8} maxLength={256}/></label>
        <label>Confirm new password<input type="password" autoComplete="new-password" value={password.confirm} onChange={e=>setPassword({...password,confirm:e.target.value})} required minLength={8} maxLength={256}/></label>
        <Result {...result.password}/><button className="account-primary" disabled={!!busy}>Change password</button>
      </form></Card>
      {!forcePassword && <Card title="Preferences" hint="Saved to your account across browsers."><form className="account-fields" onSubmit={e=>{e.preventDefault();save("prefs",async()=>updateUser(await accountRequest("/me/preferences","PUT",prefs)));}}>
        <label>Start page<select aria-label="Start page" value={prefs.start_page} onChange={e=>setPrefs({...prefs,start_page:e.target.value})}>{[["dashboard","Dashboard"],["racks","Racks"],["inventory","Inventory"],["power","Power"],["consoles","Consoles"],["monitoring","Ping Monitor"]].map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
        <label>Auto-refresh<select aria-label="Auto-refresh" value={prefs.refresh_seconds} onChange={e=>setPrefs({...prefs,refresh_seconds:Number(e.target.value)})}>{[5,15,30,60].map(n=><option key={n} value={n}>{n} seconds</option>)}</select></label>
        <label className="account-check"><input type="checkbox" checked={prefs.confirm_power} onChange={e=>setPrefs({...prefs,confirm_power:e.target.checked})}/>Ask before Power off and Power cycle</label>
        <label className="account-check"><input type="checkbox" checked={prefs.compact_racks} onChange={e=>setPrefs({...prefs,compact_racks:e.target.checked})}/>Compact rack cards (hide empty shelves 05–08)</label>
        <Result {...result.prefs}/><button className="account-primary" disabled={!!busy}>Save preferences</button>
      </form></Card>}
      <Card title="Session" hint={`${user.username} · ${user.role}`}><p className="text-sm text-zinc-500">Member since {new Date(user.created_at*1000).toLocaleDateString()}</p><button className="account-secondary" onClick={()=>save("session",logout)} disabled={!!busy}>Sign out</button><Result {...result.session}/>
        {!forcePassword && <><p className="text-sm text-zinc-500">Kept sessions stay signed in until they are ended. Lost a laptop, or replaced the lab TV? End every other session of your account; this browser stays signed in.</p>
        <button className="account-secondary" disabled={!!busy} onClick={()=>save("others",async()=>{const {ended}=await accountRequest("/me/end-other-sessions","POST");return ended ? `Signed out of ${ended} other ${ended===1?"browser":"browsers"}.` : "No other browser was signed in.";})}>Sign out other browsers</button><Result {...result.others}/></>}</Card>
    </div>
  </main>;
}

// The user a question showed against the list read again when it is answered: a refusal text, or null when unchanged.
function userChanged(shown, list) {
  const now = (Array.isArray(list) ? list : []).find(u => u.id === shown.id);
  if (!now) return `${shown.username} is no longer a user. Nothing was changed.`;
  if (now.username !== shown.username || now.role !== shown.role || now.enabled !== shown.enabled)
    return `${shown.username} was changed by someone else meanwhile (now ${now.role}, ${now.enabled ? "active" : "disabled"}). Nothing was changed; close this and try again.`;
  return null;
}

export function UsersView() {
  const {user,canAdmin} = useAccounts();
  const [users,setUsers] = useState(null);
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [adding,setAdding] = useState(false);
  const [temporary,setTemporary] = useState(null);
  const [notice,setNotice] = useState("");
  const [form,setForm] = useState({name:"",username:"",role:"Viewer",password:""});
  const confirm = useConfirm();
  async function refresh(){setUsers(await accountRequest("/users"));}
  useEffect(()=>{if(canAdmin)refresh().catch(e=>setError(e.message));},[canAdmin]);
  if(!canAdmin) return <p role="alert" className="p-6">Only administrators can manage users.</p>;
  async function action(fn){setBusy(true);setError("");setNotice("");try{await fn();await refresh();}catch(e){setError(e.message);}finally{setBusy(false);}}
  // Every account change asks in the app and names the user as shown; the list is read again before the answer counts, and
  // a user another administrator changed or removed meanwhile is not touched.
  const ask = (u,question) => confirm({...question, targets:[`${u.name} (${u.username}) · ${u.role} · ${u.enabled?"Active":"Disabled"}`],
    revalidate: async()=>{const list=await accountRequest("/users");setUsers(list);return userChanged(u,list);}});
  // Signs the user out everywhere (a lost laptop, a replaced TV) without disabling the account or changing its password.
  async function endSessions(u){
    if(!(await ask(u,{title:`End every session of ${u.username}?`,action:"End sessions",impact:"They are signed out on every browser and device and can sign in again with their password."}))) return;
    action(async()=>{const {ended}=await accountRequest(`/users/${u.id}/end-sessions`,"POST");setNotice(`${u.username}: ${ended} ${ended===1?"session":"sessions"} ended.`);});
  }
  // Each change ends the user's sessions, so a stray arrow key or click never applies it. On Cancel the controlled
  // select stays on the saved role.
  async function changeRole(u,role){
    if(role===u.role || !(await ask(u,{title:`Change ${u.username} from ${u.role} to ${role}?`,action:"Change role",tone:"primary",impact:"Their sessions will end."}))) return;
    action(()=>accountRequest(`/users/${u.id}`,"PATCH",{role}));
  }
  async function toggleEnabled(u){
    const question = u.enabled ? {title:`Disable ${u.username}?`,action:"Disable",impact:"Their sessions will end and they cannot sign in until an administrator enables the account again."}
      : {title:`Enable ${u.username}?`,action:"Enable",tone:"primary",impact:"They can sign in again with their current password."};
    if(await ask(u,question)) action(()=>accountRequest(`/users/${u.id}`,"PATCH",{enabled:!u.enabled}));
  }
  async function resetPassword(u){
    if(await ask(u,{title:`Reset the password for ${u.username}?`,action:"Reset password",impact:"Their sessions will end."}))
      action(async()=>setTemporary({username:u.username,...await accountRequest(`/users/${u.id}/reset-password`,"POST")}));
  }
  async function removeUser(u){
    if(await ask(u,{title:`Remove ${u.username}?`,action:"Remove",impact:"The account is deleted and its sessions end; they can no longer sign in."}))
      action(()=>accountRequest(`/users/${u.id}`,"DELETE"));
  }
  const formatTime = ts => ts ? new Date(ts*1000).toLocaleString() : "Never";
  return <main className="account-page max-w-none">
    <div className="flex flex-wrap justify-between items-end gap-4 mb-5"><div><h1 className="text-2xl font-bold text-white">Users</h1><p className="text-sm text-zinc-400 mt-2">Admin manages users and devices · Operator controls power and edits racks · Viewer can view.</p></div><button className="account-primary" onClick={()=>setAdding(true)}>Add user</button></div>
    <div className="user-kpis">{[["Users",users?.length],["Admins",users?.filter(u=>u.role==="Admin").length],["Operators",users?.filter(u=>u.role==="Operator").length],["Disabled",users?.filter(u=>!u.enabled).length]].map(([label,count])=><div key={label}><span>{label}</span><strong>{count??"—"}</strong></div>)}</div>
    {error && !adding && <p className="account-error my-3" role="alert">{error}</p>}
    {notice && <p className="text-sm text-nv-300 my-3" role="status">{notice}</p>}
    <div className="user-table-wrap"><table className="user-table"><thead><tr>{["Name","Username","Role","Status","Created","Last sign-in","Actions"].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>
      {users?.map(u=><tr key={u.id} className={!u.enabled?"opacity-60":""}><td className="font-semibold text-white">{u.name} {u.id===user.id&&<span className="text-zinc-500 font-normal">(you)</span>}</td><td className="font-mono">{u.username}</td>
        <td><select aria-label={`Role for ${u.username}`} value={u.role} disabled={busy||u.id===user.id} onChange={e=>changeRole(u,e.target.value)}>{["Admin","Operator","Viewer"].map(r=><option key={r}>{r}</option>)}</select></td>
        <td className={u.enabled?"text-nv-300":"text-zinc-500"}>{u.enabled?"Active":"Disabled"}</td><td>{formatTime(u.created_at)}</td><td>{formatTime(u.last_login_at)}</td>
        <td><div className="flex gap-2"><button className="account-secondary" disabled={busy||u.id===user.id} onClick={()=>resetPassword(u)}>Reset password</button>
          <button className="account-secondary" disabled={busy||u.id===user.id} onClick={()=>endSessions(u)} title="Sign this user out on every browser and device">End sessions</button>
          <button className="account-secondary" disabled={busy||u.id===user.id} onClick={()=>toggleEnabled(u)}>{u.enabled?"Disable":"Enable"}</button>
          <button className="account-secondary text-rose-300" disabled={busy||u.id===user.id} onClick={()=>removeUser(u)}>Remove</button></div></td>
      </tr>)}
    </tbody></table>{users===null && !error && <p className="p-4 text-zinc-500">Loading users…</p>}</div>
    {adding && <div className="account-modal"><form role="dialog" aria-modal="true" aria-label="Add user" className="auth-panel account-fields" onSubmit={e=>{e.preventDefault();action(async()=>{await accountRequest("/users","POST",form);setForm({name:"",username:"",role:"Viewer",password:""});setAdding(false);});}}>
      <h2 className="text-xl font-bold text-white">Add user</h2>
      <label>Full name<input required maxLength={120} value={form.name} onChange={e=>setForm({...form,name:e.target.value})} autoFocus/></label>
      <label>Username<input required minLength={3} maxLength={32} value={form.username} onChange={e=>setForm({...form,username:e.target.value})}/></label>
      <label>Role<select value={form.role} onChange={e=>setForm({...form,role:e.target.value})}>{["Viewer","Operator","Admin"].map(r=><option key={r}>{r}</option>)}</select></label>
      <label>Temporary password<input required type="password" autoComplete="new-password" minLength={8} maxLength={256} value={form.password} onChange={e=>setForm({...form,password:e.target.value})}/></label>
      <p className="text-xs text-zinc-500">The user must change this password at first sign-in.</p><Result error={error}/><button className="account-primary" disabled={busy}>Create user</button><button type="button" className="account-secondary" disabled={busy} onClick={()=>{setAdding(false);setError("");setForm({name:"",username:"",role:"Viewer",password:""});}}>Cancel</button>
    </form></div>}
    {temporary && <div className="account-modal"><div role="dialog" aria-modal="true" aria-label="Temporary password" className="auth-panel"><h2 className="text-lg font-bold">Temporary password for {temporary.username}</h2><p className="text-sm text-zinc-400">Shown only here. Share it privately; the user must change it at sign-in.</p><code className="break-all p-3 bg-zinc-950 border border-zinc-800 rounded">{temporary.temporary_password}</code><button className="account-primary" onClick={()=>setTemporary(null)}>Done</button></div></div>}
  </main>;
}
