// Allowed networks: where Lab Manager may open SSH at all, and the servers that are left out because of their address. With
// the VM's own ssh command these are the lab networks: around the saved PDU and KVM addresses, and what the owner adds in
// the .env file on the VM. That part cannot be read here, so the page says so.
import { Btn } from "../ui/kit.jsx";
import { labNetworks, leftOut, nameList } from "./settingsModel.js";
import { Code } from "./parts.jsx";
import { serverKey } from "../api/ssh";
import { useShown } from "./settingsParts.jsx";
import { ServerName } from "./ServersPart.jsx";

export default function NetworksPart({ s, focus, devices, act }) {
  const out = leftOut(s.rows), system = s.source === "system", networks = system ? labNetworks(devices) : [];
  useShown(focus, out.length);
  return <section className="ss-part" aria-labelledby="ss-h-networks" data-part="networks">
    <header className="ss-h"><h2 id="ss-h-networks">Allowed networks</h2></header>
    <div className="ss-text">
      {system ? <p>Lab Manager opens SSH only inside the lab networks: the network around every saved PDU and KVM address, and the networks the owner adds on the VM. An address outside them is refused, also when somebody changes a server's address.</p>
        : <p>Lab Manager opens SSH only to the saved address of a server that is allowed under Servers. The lab networks count only when it signs in with this VM's ssh command.</p>}
      <p>The Lab Manager VM itself and loopback, link-local and multicast addresses are always refused.</p>
    </div>
    {out.length > 0 && <><h3 className="k-h2 ss-sub">{system ? `Not allowed automatically (${out.length})` : `Not allowed: no usable address (${out.length})`}</h3>
      <div className="ss-wrap"><table className="k-table ss-small" data-table="left-out"><thead><tr><th scope="col">Server</th><th scope="col">Address</th><th scope="col">Why</th><th scope="col"><span className="k-sr">Set the address</span></th></tr></thead>
        <tbody>{out.map(row => <tr key={row.key} data-key={row.key} data-on={row.key === focus || undefined}>
          <th scope="row"><ServerName row={row} act={act}/></th><td className="k-mono">{row.host || "None"}</td><td>{row.why || row.word}</td>
          <td className="ss-end"><Btn kind="quiet" size="sm" aria-label={`Set its address, ${row.name}, in the Ping monitor`} onClick={() => act.goTo("monitoring", { params: { focus: serverKey(row.name) || row.key } })}>Set its address</Btn></td>
        </tr>)}</tbody></table></div></>}
    {system && <><h3 className="k-h2 ss-sub">Lab networks</h3>
      {networks.length ? <div className="ss-wrap"><table className="k-table ss-small" data-table="networks"><thead><tr><th scope="col">Network</th><th scope="col">Because of</th></tr></thead>
        <tbody>{networks.map(({ network, names }) => <tr key={network}><th scope="row" className="k-mono">{network}</th><td title={names.join(", ")}>{nameList(names, 6)}</td></tr>)}</tbody></table></div>
        : <p>No PDU or KVM has an IP address, so only the networks the owner added on the VM are allowed.</p>}
      <div className="ss-text"><p>To allow another network, the owner writes it into the .env file of Lab Manager on the VM and restarts Lab Manager. Networks that are added there are not listed here. For example:</p>
        <Code text="SSH_ALLOWED_NETWORKS=10.20.0.0/16,192.168.7.0/24" label="Example line for the .env file"/></div></>}
  </section>;
}
