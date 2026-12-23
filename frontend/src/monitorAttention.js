// Ping Monitor: which monitors need someone to look, and which PDU / KVM checks failed.
//
// A server needs attention for a problem of its own: no ping reply, a probe error, an overdue check, no address, a PDU
// outlet that is off, or a KVM port with no target. These are no faults and are not counted: "Configured · unverified"
// (the KVM lists the port but gives no live state), "Port unverified", "Awaiting check", "Disabled" and "Not linked".
// A paused monitor is never counted. A PDU or KVM whose own check failed is one problem of that device, not one per
// server: deviceProblems() lists it once, with the servers it affects. An overdue device observation is not listed
// there: device checks run with the ping round, so it comes with overdue ping checks (counted) and the page's
// "Monitor overdue" notice.

const PING_REASONS = {
  down: "No ping reply",
  error: "Ping probe error",
  stale: "Ping check overdue",
  unconfigured: "No address to ping",
};
const LINK_REASONS = {
  pdu: { off: "PDU outlet off" },
  kvm: { empty: "KVM port has no target" },
};
const DEVICE_FAILURE = "error";
const KINDS = ["pdu", "kvm"];

const links = (target, kind) => (Array.isArray(target?.[kind]) ? target[kind] : []);

// Why a monitor needs attention: a list of short reasons, empty when nothing is wrong with the server itself.
export function attentionReasons(target) {
  if (!target || target.status === "paused") return [];
  const reasons = [];
  if (PING_REASONS[target.status]) reasons.push(PING_REASONS[target.status]);
  for (const kind of KINDS) {
    for (const link of links(target, kind)) {
      const reason = LINK_REASONS[kind][link.status];
      if (reason) reasons.push(`${reason} (${link.device_name || link.device_id} · ${kind === "pdu" ? "outlet" : "port"} ${link.port})`);
    }
  }
  return reasons;
}

export const needsAttention = target => attentionReasons(target).length > 0;

// No PDU outlet or no KVM port carries this server's name.
export const isUnlinked = target => KINDS.some(kind => links(target, kind).length === 0);

// One of its PDUs or KVMs failed its own check, so the server's link state is not known.
export const hasDeviceFailure = target => KINDS.some(kind => links(target, kind).some(link => link.status === DEVICE_FAILURE));

// The PDUs and KVMs whose last check failed, each once: its name, kind, the explanation, the check time and the
// servers (monitor names) linked to it, by device name.
export function deviceProblems(targets = []) {
  const byDevice = new Map();
  for (const target of targets) {
    if (!target || target.status === "paused") continue;
    for (const kind of KINDS) {
      for (const link of links(target, kind)) {
        if (link.status !== DEVICE_FAILURE) continue;
        const key = `${kind}:${link.device_id}`;
        let entry = byDevice.get(key);
        if (!entry) {
          entry = { key, kind, device_id: link.device_id, device_name: link.device_name || String(link.device_id), device_ip: link.device_ip || "",
            detail: link.detail || "", checked_at: link.checked_at || null, servers: [] };
          byDevice.set(key, entry);
        }
        if (!entry.servers.includes(target.name)) entry.servers.push(target.name);
      }
    }
  }
  return [...byDevice.values()].sort((a, b) => a.device_name.localeCompare(b.device_name, undefined, { numeric: true }));
}

// The table filter of Ping Monitor. "attention": a problem of its own; "device": a PDU / KVM check failed; "unlinked":
// no PDU outlet or no KVM port; anything else is a ping status ("up", "down", "paused").
export function matchesMonitorFilter(target, filter) {
  if (!filter || filter === "all") return true;
  if (filter === "attention") return needsAttention(target);
  if (filter === "device") return target?.status !== "paused" && hasDeviceFailure(target);
  if (filter === "unlinked") return isUnlinked(target);
  return target?.status === filter;
}
