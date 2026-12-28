import { useSyncExternalStore } from "react";
import { useAccounts } from "../accounts";
import { DISABLED_TEXT, INSECURE_TEXT, sshAvailability, sshStatusStore, terminalPageUrl, serverKey } from "../api/ssh";
import { Icon } from "../ui/Icon.jsx";
import { useLabWindow } from "../window/labWindowContext.js";

// Shared /api/ssh/status snapshot: one request for every SSH button on the page, refreshed when older than a minute.
export function useSshStatus() {
  return useSyncExternalStore(sshStatusStore.subscribe, sshStatusStore.getSnapshot);
}

const base = "inline-flex items-center justify-center gap-1 rounded border font-mono font-semibold whitespace-nowrap transition";
const sizes = { sm: "px-2 py-0.5 text-[10px]", md: "px-2.5 py-1 text-xs" };

// What is wrong for the whole site is a setting: Admin, SSH explains it; here only that it is so, and what to use.
const PLAIN = { [INSECURE_TEXT]: "SSH is off here, because this site is not encrypted. Use Console.", [DISABLED_TEXT]: "SSH is switched off for this site. Use Console." };

// "SSH" for one server (Operator+ only). Opens the terminal page in a new tab; when SSH cannot be used
// it stays focusable but inactive: its tooltip, its accessible name and a click give the reason.
// look="k": a button of the shared controls (ui/kit.css) with its icon.
export default function SshButton({ name, size = "sm", className = "", look = "" }) {
  const { canOperate, mode } = useAccounts();
  if (!canOperate || !serverKey(name)) return null;
  const kit = look === "k";
  const cls = kit ? `k-btn ${className}` : `${base} ${sizes[size] || sizes.sm} ${className}`;
  // Without user accounts SSH is refused anyway; no status request is made.
  if (mode === "legacy") return <Unavailable name={name} cls={cls} kit={kit} reason={sshAvailability({ name, accountMode: mode }).reason} />;
  return <SshButtonLive name={name} cls={cls} kit={kit} mode={mode} />;
}

const Text = ({ kit }) => <>{kit && <Icon name="ssh"/>}SSH</>;

function Unavailable({ name, cls, reason, kit = false }) {
  const { act } = useLabWindow(), why = PLAIN[reason] || reason;
  return <button type="button" aria-disabled="true" title={why} aria-label={`SSH to ${name} unavailable: ${why}`}
    onClick={e => { e.preventDefault(); e.stopPropagation(); act.toast?.(why, { tone: "error", timeout: 6000 }); }}
    className={kit ? cls : `${cls} border-zinc-800 text-zinc-600 cursor-not-allowed`}><Text kit={kit}/></button>;
}

function SshButtonLive({ name, cls, mode, kit = false }) {
  const snapshot = useSshStatus();
  const { enabled, reason, server } = sshAvailability({ status: snapshot.data, error: snapshot.error, loading: snapshot.loading,
    name, accountMode: mode, protocol: window.location.protocol });
  if (!enabled) return <Unavailable name={name} cls={cls} kit={kit} reason={reason} />;
  return <a href={terminalPageUrl(server.key)} target="_blank" rel="noopener noreferrer" title={reason}
    aria-label={`SSH to ${server.name || name} (opens a terminal page in a new tab)`}
    onClick={e => e.stopPropagation()}
    className={kit ? cls : `${cls} border-nv-400/50 text-nv-300 hover:bg-nv-400/10 hover:border-nv-400 focus:outline-none focus-visible:ring-1 focus-visible:ring-nv-400`}><Text kit={kit}/></a>;
}
