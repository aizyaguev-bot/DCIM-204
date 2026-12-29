// The list of engineers for the whole site: every Owner field offers it (server/sections/OwnerNetworkBlock.jsx,
// units/UnitWindow.jsx), and Admin, Engineers (pages/EngineersView.jsx) changes it.
import { createContext, useContext, useEffect, useState } from "react";
import { accountRequest } from "./accounts.jsx";
import { useLiveReload } from "./api/useLiveReload";
import { lazyPart } from "./components/LazyPart.jsx";

// Admin → Engineers (pages/EngineersView.jsx) loads when first shown; used like the page itself.
export const EngineersView = lazyPart(() => import("./pages/EngineersView.jsx"), {label: "Engineers", name: "EngineersView"});

const AGAIN_MS = 15000;                   // a list that could not be read is asked for again, like the lab's others (LabWindowProvider.jsx)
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
  useEffect(() => {
    if (!error) return undefined;
    const timer = setInterval(() => { if (!document.hidden) refresh().catch(() => {}); }, AGAIN_MS);
    return () => clearInterval(timer);
  }, [error]);
  // Live sync: an engineer added, renamed or deactivated anywhere is in every owner list at once (and what reads the
  // owners again does so through `revision`).
  useLiveReload(["owners"], () => refresh().catch(() => {}));
  return <Directory.Provider value={{ engineers, error, refresh, revision }}>{children}</Directory.Provider>;
}
