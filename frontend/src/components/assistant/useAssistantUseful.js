import { useEffect, useState } from "react";
import { getStatus } from "../../api/assistant.js";
import { getConfig as getActionConfig } from "../../api/assistantActions.js";

// The lab assistant is shown only when it adds something: a language model is connected (status mode "llm"), or
// assistant actions are turned on. Without either it would only answer in demo mode, so it stays hidden until an
// Admin connects a key (Admin › AI assistant) or turns actions on.
export function assistantUseful(status, actionConfig) {
  return status?.mode === "llm" || actionConfig?.enabled === true || status?.show_in_demo === true;
}

// Admin › AI assistant sends this after a key was saved or removed.
export const CHANGED_EVENT = "dcim-assistant-changed";
// null: this server, or this person, has it not. undefined: no answer now, as while Lab Manager starts again.
const failed = err => (err?.status >= 400 && err.status < 500 ? null : undefined);

// Asks now, every few minutes and at every CHANGED_EVENT, and tells the newest answer: an older one that comes later is
// dropped, and without an answer nothing changes, so an open panel stays. -> stop()
export function watchUseful(tell, { intervalMs = 5 * 60 * 1000, askStatus = getStatus, askActions = getActionConfig, page = window } = {}) {
  let latest = 0;
  const check = async () => {
    const mine = ++latest;
    const [status, actions] = await Promise.all([askStatus().catch(failed), askActions().catch(failed)]);
    const useful = assistantUseful(status, actions);
    if (mine === latest && (useful || (status !== undefined && actions !== undefined))) tell(useful);
  };
  check();
  const timer = setInterval(check, intervalMs);
  page.addEventListener(CHANGED_EVENT, check);
  return () => { latest += 1; clearInterval(timer); page.removeEventListener(CHANGED_EVENT, check); };
}

export default function useAssistantUseful() {
  const [useful, setUseful] = useState(false);
  useEffect(() => watchUseful(setUseful), []);
  return useful;
}
