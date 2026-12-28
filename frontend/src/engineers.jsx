// The list of engineers for the whole site: every Owner field offers it (server/sections/OwnerNetworkBlock.jsx,
// units/UnitWindow.jsx), and Admin, Engineers (pages/EngineersView.jsx) changes it.
import { createContext, useContext, useEffect, useState } from "react";
import { accountRequest } from "./accounts.jsx";
import { useLiveReload } from "./api/useLiveReload";
import { lazyPart } from "./components/LazyPart.jsx";
import { cx } from "./ui/kit.jsx";

// Admin → Engineers (pages/EngineersView.jsx) loads when first shown; used like the page itself.
export const EngineersView = lazyPart(() => import("./pages/EngineersView.jsx"), {label: "Engineers", name: "EngineersView"});

const Directory = createContext(null);
export const useEngineers = () => useContext(Directory);

export function EngineersProvider({ children }) {
  const [engineers, setEngineers] = useState(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  async function refresh() {
    try { setEngineers(await accountRequest("/engineers")); setError(""); setRevision(v => v + 1); }
    catch (e) { setError(e.message); throw e; }
  }
  useEffect(() => { refresh().catch(() => {}); }, []);
  // Live sync: an engineer added, renamed or deactivated anywhere is in every owner list at once (and what reads the
  // owners again does so through `revision`).
  useLiveReload(["owners"], () => refresh().catch(() => {}));
  return <Directory.Provider value={{ engineers, error, refresh, revision }}>{children}</Directory.Provider>;
}

// An Owner field that saves as soon as a name is chosen. onChange(engineer id or null) saves it, or throws the reason.
export function OwnerSelect({ owner = "", onChange, label = "Owner", disabled = false }) {
  const { engineers, error, refresh } = useEngineers();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState(null);                         // { ok, text }: how the last change ended
  const current = engineers?.find(e => e.name === owner);
  async function choose(e) {
    const id = e.target.value || null;
    setBusy(true); setSaid(null);
    try { await onChange(id); setSaid({ ok: true, text: "Saved." }); }
    catch (e) { setSaid({ ok: false, text: e.message }); }
    finally { setBusy(false); }
  }
  return <div className="ac-owner">
    <select className="k-in" aria-label={label} value={current?.id || (owner ? "__current__" : "")} onChange={choose} disabled={disabled || busy || !engineers || !!error}>
      <option value="">No owner</option>
      {owner && !current && <option value="__current__" disabled>{owner} (not in the list)</option>}
      {engineers?.filter(e => e.active || e.id === current?.id).map(e => <option key={e.id} value={e.id} disabled={!e.active}>{e.name}{e.active ? "" : " (inactive)"}</option>)}
    </select>
    {error && <p role="alert" className="k-bad">The list of engineers could not be read. <button type="button" className="k-lk" onClick={() => refresh().catch(() => {})}>Try again</button></p>}
    {(busy || said) && <p role={said && !said.ok && !busy ? "alert" : "status"} className={cx(said && !said.ok && !busy && "k-bad")}>{busy ? "Saving…" : said.text}</p>}
  </div>;
}
