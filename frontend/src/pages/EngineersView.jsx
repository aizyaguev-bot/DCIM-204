import {useState} from "react";
import {accountRequest, useAccounts} from "../accounts";
import {useEngineers} from "../engineers";

// Admin → Engineers. engineers.jsx loads it when first shown.

export function EngineersView() {
  const {canAdmin} = useAccounts();
  const {engineers,error:loadError,refresh} = useEngineers();
  const [name,setName] = useState("");
  const [editing,setEditing] = useState(null);
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [query,setQuery] = useState("");
  async function action(fn) {
    setBusy(true);setError("");
    try {await fn();await refresh();}
    catch(e){setError(e.message);}
    finally{setBusy(false);}
  }
  if(!canAdmin) return <p role="alert">ניהול מהנדסים זמין למנהל בלבד.</p>;
  return <main className="account-page max-w-none" dir="rtl" lang="he">
    <div className="mb-5"><h1 className="text-2xl font-bold text-white">מהנדסים</h1><p className="text-sm text-zinc-400 mt-2">בחר מהרשימה בשדה Owner בציוד. מהנדס לא חייב להיות משתמש באתר.</p></div>
    <form className="flex flex-wrap gap-3 items-end mb-5" onSubmit={e=>{e.preventDefault();action(async()=>{await accountRequest(editing?`/engineers/${editing.id}`:"/engineers",editing?"PUT":"POST",{name});setName("");setEditing(null);});}}>
      <label className="account-fields flex-1 min-w-48">שם המהנדס<input required maxLength={120} value={name} onChange={e=>setName(e.target.value)} disabled={busy} autoComplete="off"/></label>
      <button className="account-primary" disabled={busy}>{editing?"שמור שם":"הוסף מהנדס"}</button>
      {editing&&<button type="button" className="account-secondary" disabled={busy} onClick={()=>{setEditing(null);setName("");}}>ביטול</button>}
    </form>
    {(error||loadError)&&<p role="alert" className="account-error mb-3">{error||loadError} <button onClick={()=>refresh().catch(()=>{})}>נסה שוב</button></p>}
    <input aria-label="חיפוש מהנדס" placeholder="חיפוש מהנדס…" value={query} onChange={e=>setQuery(e.target.value)} className="w-full sm:w-72 bg-zinc-900 border border-zinc-700 px-3 py-2 mb-4"/>
    <div className="user-table-wrap"><table className="user-table"><thead><tr><th>שם</th><th>סטטוס</th><th>פעולות</th></tr></thead><tbody>
      {engineers?.filter(p=>p.name.toLowerCase().includes(query.toLowerCase())).map(p=><tr key={p.id}><td dir="auto" className="font-semibold text-white">{p.name}</td><td>{p.active?"פעיל":"לא פעיל"}</td><td><div className="flex flex-wrap gap-2">
        <button className="account-secondary" disabled={busy} onClick={()=>{setEditing(p);setName(p.name);}}>ערוך</button>
        <button className="account-secondary" disabled={busy} onClick={()=>action(()=>accountRequest(`/engineers/${p.id}`,"PUT",{name:p.name,active:!p.active}))}>{p.active?"הפוך ללא פעיל":"הפעל"}</button>
      </div></td></tr>)}
    </tbody></table>{!engineers&&!loadError&&<p className="p-4">טוען רשימה…</p>}</div>
    <p className="text-xs text-zinc-500 mt-3">השבתת מהנדס שומרת את הבעלות הקיימת ומסירה אותו מבחירות חדשות.</p>
  </main>;
}
