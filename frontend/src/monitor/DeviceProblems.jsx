// PDUs and KVMs whose own check failed, each once with the servers on it (monitorAttention.js deviceProblems): it is one
// problem of the device, not one of every server on it. The reason and the servers open on a click.
import { useState } from "react";
import { Btn, Mark } from "../ui/kit.jsx";
import { fullStamp, stamp } from "./time.js";

export default function DeviceProblems({ devices, time, filtered, onFilter, onOpen }) {
  const [why, setWhy] = useState(null);                 // the key of the device whose reason is open
  const one = devices.length === 1;
  const filter = <Btn size="sm" kind="quiet" aria-pressed={filtered} onClick={onFilter}>{filtered ? "Show all servers" : `Show the servers on ${one ? "it" : "them"}`}</Btn>;
  return <section className="k-note pm-devs" data-tone="warn" data-device-problems="" aria-label="PDUs and KVMs that could not be read">
    <ul>{devices.map(d => { const at = stamp(d.checked_at, time), on = why === d.key; return <li key={d.key} data-device-problem={d.device_id}>
      <Mark kind="error" size={14}/>
      <p><b dir="auto">{d.device_name}</b> could not be read{at && <span title={fullStamp(d.checked_at, time)}> at {at}</span>}, {d.servers.length} {d.servers.length === 1 ? "server is" : "servers are"} on it.</p>
      <div>{one && filter}<Btn size="sm" kind="quiet" aria-expanded={on} aria-label={`Why ${d.device_name} could not be read`} onClick={() => setWhy(on ? null : d.key)}>Why</Btn>
        <Btn size="sm" aria-label={`Open ${d.device_name}`} onClick={() => onOpen(d.device_id)}>Open {d.kind === "kvm" ? "KVM" : "PDU"}</Btn></div>
      {on && <div className="pm-why"><p>{d.detail}</p><p>Servers: <bdi dir="auto">{d.servers.join(", ")}</bdi></p>
        <p>The {d.kind === "kvm" ? "console" : "power"} state of these servers is not known now. It is the device's own connection that failed, which does not mean that a server lost power.</p></div>}
    </li>; })}</ul>
    {!one && filter}
  </section>;
}
