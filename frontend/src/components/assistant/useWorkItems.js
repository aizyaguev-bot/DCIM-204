// The team's saved work items: read when the panel opens (their number stands on the panel's button), again when the
// list is shown, and after one was saved here. What the server has not confirmed is never shown as changed, and a list
// read before a confirmed change never undoes it.
import { useEffect, useRef, useState } from "react";
import { errorText, listWorkItems, updateWorkItem } from "../../api/assistant.js";
import { WORK_ITEMS_CHANGED_EVENT } from "./DraftEditor.jsx";
import { useSteady } from "./parts.jsx";
import { normalizeItems } from "./WorkItemsList.jsx";

const timeOf = iso => { const ms = Date.parse(iso || ""); return Number.isFinite(ms) ? ms : 0; };
const refusal = err => (err?.status === 403 ? "נדרשת הרשאת Operator כדי לעדכן משימה."
  : err?.status === 409 ? "עודכן על ידי משתמש אחר. הרשימה רועננה; בדוק את המצב העדכני ונסה שוב אם צריך."
  : err?.status === 404 ? "המשימה לא נמצאה. ייתכן שנמחקה; הרשימה רועננה." : errorText(err));

export default function useWorkItems({ open }) {
  const [items, setItems] = useState(null);                       // null: not read yet
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const seq = useRef(0), epoch = useRef(0), confirmed = useRef({});       // confirmed: id -> updated_at of its last confirmed change

  async function load() {
    const mine = ++seq.current;
    setLoading(true); setError("");
    try {
      const fresh = normalizeItems(await listWorkItems());
      if (mine !== seq.current) return;
      setItems(list => {
        const known = new Map((list || []).map(x => [x.id, x]));
        return fresh.map(item => (known.has(item.id) && confirmed.current[item.id] && timeOf(confirmed.current[item.id]) > timeOf(item.updated_at) ? known.get(item.id) : item));
      });
    } catch (err) { if (mine === seq.current) setError(errorText(err)); } finally { if (mine === seq.current) setLoading(false); }
  }
  // -> null, or why it was not changed.
  async function change(item, status) {
    const mine = epoch.current;
    try {
      const raw = await updateWorkItem(item.id, { status, ...(item.updated_at ? { expected_updated_at: item.updated_at } : {}) });
      if (mine !== epoch.current) return null;
      const next = (raw && typeof raw === "object" && raw.id && normalizeItems([raw])[0]) || { ...item, status, updated_at: new Date().toISOString() };
      confirmed.current[item.id] = next.updated_at || new Date().toISOString();
      setItems(list => (list || []).map(x => (x.id === item.id ? next : x)));
      return null;
    } catch (err) {
      if (mine !== epoch.current) return null;
      if (err?.status === 404 || err?.status === 409) await load();
      return refusal(err);
    }
  }
  // Another user, or the end of the session.
  function clear() { seq.current += 1; epoch.current += 1; confirmed.current = {}; setItems(null); setLoading(false); setError(""); }

  const steady = useSteady({ load, change, clear });
  useEffect(() => { if (open) steady.load(); }, [open, steady]);
  useEffect(() => {
    window.addEventListener(WORK_ITEMS_CHANGED_EVENT, steady.load);
    return () => window.removeEventListener(WORK_ITEMS_CHANGED_EVENT, steady.load);
  }, [steady]);
  useEffect(() => () => { seq.current += 1; epoch.current += 1; }, []);

  return { items, loading, error, openCount: items ? items.filter(x => x.status === "saved").length : 0, ...steady };
}
