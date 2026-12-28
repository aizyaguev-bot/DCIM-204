// The ping incidents of one monitor, newest first: read on mount and when the change feed reports a monitoring change.
//   { rows, error, loaded }
import { useCallback, useEffect, useRef, useState } from "react";
import { useLiveReload } from "../api/useLiveReload.js";
import { monitorRequest } from "../components/monitoring/MonitorDetails.jsx";

export function useIncidents(targetId, limit = 100) {
  const [state, setState] = useState({ rows: [], error: "", loaded: false });
  const seq = useRef(0);
  const load = useCallback(async () => {
    const turn = ++seq.current;
    if (!targetId) { setState({ rows: [], error: "", loaded: true }); return; }
    try {
      const rows = await monitorRequest(`/incidents?target_id=${encodeURIComponent(targetId)}&limit=${limit}`);
      if (turn === seq.current) setState({ rows: Array.isArray(rows) ? rows : [], error: "", loaded: true });
    } catch (e) {
      if (turn === seq.current) setState(s => ({ ...s, error: e.message, loaded: true }));
    }
  }, [targetId, limit]);
  useEffect(() => { setState({ rows: [], error: "", loaded: false }); load(); }, [load]);
  useLiveReload(["monitoring"], load);
  return state;
}
