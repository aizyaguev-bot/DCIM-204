// Host keys: how Lab Manager knows that it talks to the right server. With the VM's own ssh command the VM account's
// known_hosts decides and Lab Manager's pins count for nothing; otherwise a key is pinned on the first connection and an
// Admin compares it with the server's own console. A changed key is never accepted by itself.
import { useSearch } from "../shell/searchContext.js";
import { Btn, Mark } from "../ui/kit.jsx";
import { Code, CopyBtn } from "./parts.jsx";
import { forgetKeyCommand, HOST_KEY_CHECK, hostKeyRows, nameList } from "./settingsModel.js";
import { ServerName } from "./ServersPart.jsx";
import { useListSearch, useShown } from "./settingsParts.jsx";

// refused: the servers that could not be read (SSH use, PXE images) because their key changed.
export default function HostKeysPart({ s, refused, admin, focus, act, onAccept }) {
  return <section className="ss-part" aria-labelledby="ss-h-host-keys" data-part="host-keys">
    <header className="ss-h"><h2 id="ss-h-host-keys">Host keys</h2></header>
    {!s.status ? !s.error && <p role="status" className="ss-none">Reading the host keys</p> : s.source === "system" ? <KnownHosts s={s} refused={refused}/> : <Pins s={s} admin={admin} focus={focus} act={act} onAccept={onAccept}/>}
  </section>;
}

function KnownHosts({ s, refused }) {
  const changed = s.rows.filter(row => row.last?.word === "Host key changed" || refused.includes(row.key)), lines = changed.length ? changed.map(row => forgetKeyCommand(row.address)) : ["ssh-keygen -R <IP address of the server>"];
  return <div className="ss-text">
    <p><b>Host keys are checked by the VM account's known_hosts</b></p>
    <p>There is nothing to confirm here. A server whose key changed is refused, and the pins that Lab Manager kept with other sign-in keys are not used.</p>
    {changed.length > 0 && <p className="k-note" data-tone="warn">Refused, because the host key changed: {nameList(changed.map(row => row.name), 6)}.</p>}
    <p>A reinstalled server has a new key. When you know that it was reinstalled, remove the old line on the VM, as the account that runs Lab Manager, then connect again. When it was not reinstalled, do not connect: someone may be intercepting the connection.</p>
    <Code text={lines.join("\n")} label="Command that removes an old host key on the VM"/>
    {changed.length > 0 && <CopyBtn text={lines.join("\n")} what="that removes the old host key">Copy the command</CopyBtn>}
  </div>;
}

const STATE = { changed: ["Changed, connections refused", "bad"], unconfirmed: ["Pinned, not confirmed", "warn"], confirmed: ["Confirmed", ""] };
function Pins({ s, admin, focus, act, onAccept }) {
  const { q } = useSearch(), keys = hostKeyRows(s.servers), all = ["changed", "unconfirmed", "confirmed"].flatMap(state => keys[state].map(row => ({ ...row, state })));
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean), list = all.filter(row => { const text = `${row.name} ${STATE[row.state][0]} ${row.pinned} ${row.offered}`.toLowerCase(); return words.every(word => text.includes(word)); });
  useListSearch("Filter by server or fingerprint", list.length);
  useShown(focus, list.length);
  return <>
    <div className="ss-text"><p>Lab Manager pins the key that a server shows on the first connection, and refuses the server when it shows another one later. Compare a key on the server's own console (KVM), not over SSH, before you confirm it:</p>
      <Code text={HOST_KEY_CHECK} label="Command that prints the server's host key fingerprints"/><CopyBtn text={HOST_KEY_CHECK} what="that prints the host key fingerprints">Copy the command</CopyBtn></div>
    {list.length > 0 && <div className="ss-wrap"><table className="k-table ss-small" data-table="pins"><thead><tr><th scope="col">Server</th><th scope="col">State</th><th scope="col">Fingerprint</th><th scope="col"><span className="k-sr">Confirm</span></th></tr></thead>
      <tbody>{list.map(row => { const [word, tone] = STATE[row.state]; return <tr key={row.key} data-key={row.key} data-on={row.key === focus || undefined}>
        <th scope="row"><ServerName row={row} act={act}/></th>
        <td className={tone ? `k-${tone}` : undefined}><span className="ss-last">{tone && <Mark kind={tone === "bad" ? "down" : "error"}/>}{word}</span></td>
        <td className="k-mono ss-print">{row.state === "changed" ? <><span className="k-dim">old {row.pinned || "unknown"}</span><span>new {row.offered}</span></> : row.pinned || "Unknown"}</td>
        <td className="ss-end">{admin && row.state === "changed" && <Btn size="sm" aria-label={`Accept new key of ${row.name}`} onClick={() => onAccept(row, row.pinned, row.offered)}>Accept new key</Btn>}
          {admin && row.state === "unconfirmed" && row.pinned && <Btn size="sm" aria-label={`Confirm key of ${row.name}`} onClick={() => onAccept(row, row.pinned, row.pinned)}>Confirm key</Btn>}</td>
      </tr>; })}</tbody></table></div>}
    {all.length > 0 && !list.length && <p className="ss-none" role="status">{`No host key matches “${q.trim()}”.`}</p>}
    {keys.none.length > 0 && <p className="ss-text">Not pinned yet, pinned on the first connection ({keys.none.length}): <span className="k-dim" dir="auto">{keys.none.map(row => row.name).join(", ")}</span></p>}
    {!admin && <p className="ss-foot">Only an Admin can change which servers allow SSH, SSH users and host keys.</p>}
  </>;
}
