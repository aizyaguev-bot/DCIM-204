import {createContext, useContext, useEffect, useState} from "react";
import {accountRequest} from "./accounts";
import {useLiveReload} from "./api/useLiveReload";
import {lazyPart} from "./components/LazyPart.jsx";

// Admin → Engineers (pages/EngineersView.jsx) loads when first shown; used like the page itself.
export const EngineersView = lazyPart(() => import("./pages/EngineersView.jsx"), {label: "Engineers", name: "EngineersView"});

const Directory = createContext(null);
export const useEngineers = () => useContext(Directory);

export function EngineersProvider({children}) {
  const [engineers,setEngineers] = useState(null);
  const [error,setError] = useState("");
  const [revision,setRevision] = useState(0);
  async function refresh() {
    try {setEngineers(await accountRequest("/engineers"));setError("");setRevision(v=>v+1);}
    catch(e){setError(e.message);throw e;}
  }
  useEffect(()=>{refresh().catch(()=>{});},[]);
  // Live sync: an engineer added, renamed or deactivated anywhere is in every owner list at once (and Racks reads the
  // owners again through `revision`).
  useLiveReload(["owners"], () => refresh().catch(()=>{}));
  return <Directory.Provider value={{engineers,error,refresh,revision}}>{children}</Directory.Provider>;
}

// The owner field of the DCIM panels (English, like the rest of the site); the Engineers admin page stays Hebrew.
export function OwnerSelect({owner="",onChange,label="Owner",disabled=false}) {
  const {engineers,error,refresh} = useEngineers();
  const [busy,setBusy] = useState(false);
  const [saveError,setSaveError] = useState("");
  const [saved,setSaved] = useState(false);
  const current = engineers?.find(e=>e.name===owner);
  async function choose(e) {
    const id=e.target.value || null;
    setBusy(true);setSaveError("");setSaved(false);
    try {await onChange(id);setSaved(true);}
    catch(e){setSaveError(e.message);}
    finally{setBusy(false);}
  }
  return <div className="min-w-0">
    <select aria-label={label} value={current?.id || (owner?"__current__":"")} onChange={choose} disabled={disabled||busy||!engineers||!!error}
      className="w-full min-w-0 bg-zinc-900 border border-zinc-700 px-2 py-2 text-sm focus:outline-none focus:border-nv-400 disabled:opacity-50">
      <option value="">No owner</option>
      {owner&&!current&&<option value="__current__" disabled>{owner} · current owner</option>}
      {engineers?.filter(e=>e.active||e.id===current?.id).map(e=><option key={e.id} value={e.id} disabled={!e.active}>{e.name}{e.active?"":" · inactive"}</option>)}
    </select>
    {error&&<p role="alert" className="text-xs text-rose-300 mt-1">The engineer list did not load. <button type="button" className="underline" onClick={()=>refresh().catch(()=>{})}>Retry</button></p>}
    {saveError&&<p role="alert" className="text-xs text-rose-300 mt-1">{saveError}</p>}
    {busy&&<span className="text-xs text-zinc-400">Saving…</span>}
    {saved&&!busy&&<span role="status" className="text-xs text-nv-300">Saved</span>}
  </div>;
}
