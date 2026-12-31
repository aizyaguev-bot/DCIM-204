// Saving a server's switch port (Operator): PUT /api/switch-assignments with If-Match, the value written under every
// DCIM id of the server (ownerKey.js withSwitch). Used by the server window's switch field and by the Lab page's band.
//   const saveSwitch = useSwitchSave(record, act);  await saveSwitch({ switch, port } | null)   throws the error to show
import { useCallback } from "react";
import { useLabWindow } from "../window/labWindowContext.js";
import { withSwitch } from "./ownerKey.js";
import { switchWords } from "./serverText.js";

export const SWITCH_CHANGED = "The switch list changed in another session, so nothing was saved. It was read again; check the values and save again.";

export function useSwitchSave(record, act) {
  const { data } = useLabWindow();
  return useCallback(async value => {
    try {
      // The If-Match is the ETag of the document this page shows: a change saved elsewhere since is refused (409).
      await act.during(async () => {
        const response = await fetch("/api/switch-assignments", {
          method: "PUT", cache: "no-store",
          headers: { "Content-Type": "application/json", ...(data.etags?.switches ? { "If-Match": data.etags.switches } : {}) },
          body: JSON.stringify(withSwitch(data.switches, record, value)),
        });
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          if (response.status === 409 || response.status === 428) throw new Error(SWITCH_CHANGED);
          throw new Error(typeof body.detail === "string" ? body.detail : `The switch port was not saved (HTTP ${response.status}).`);
        }
      });
    } finally {
      await act.reload(["layout"]);   // after a refused save too: the next one is checked against the list as it is now
    }
    // Said last: until the list is read again the field still counts as not saved, and the browser asks before the page is left.
    act.toast(value ? `Switch of ${record.name} set to ${switchWords(value)}.` : `Switch of ${record.name} cleared.`);
  }, [record, act, data.switches, data.etags?.switches]);
}
