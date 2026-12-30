from contextlib import ExitStack, asynccontextmanager
from fastapi import APIRouter, Depends, Header, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import func, select
import asyncio, uuid, json, logging, math, pathlib, re, unicodedata

from .. import assignments, changes as change_feed, inventory_store, name_sync, server_images, server_use
from ..database import get_db
from ..models import Device, PduMaintenance
from ..pdu_locks import maintenance_lock
from ..schemas import DeviceCreate, DeviceOut, DevicePatch
from ..crypto import encrypt, decrypt

router = APIRouter(prefix="/api/devices", tags=["devices"])
log = logging.getLogger(__name__)

_BACKEND_DIR = pathlib.Path(__file__).parent.parent.parent
_labels_lock = asyncio.Lock()
# Device create/edit: the shared-address check and its commit run one at a time (taken after a maintenance lock).
_address_lock = asyncio.Lock()


async def _one_label_writer():
    """Label writes (one device, a server move, a global rename) run one at a time, so a labels revision
    check stays valid until the commit."""
    async with _labels_lock:
        yield


async def _rename_monitor_and_owner(db, old_name, new_name, apply=True):
    """Keep stable monitor IDs/history and owner assignments across inventory renames. Returns what a rename changes
    there ({"monitor": {before, after, host} | None, "owner": {name, before, after} | None}); writes only when apply."""
    from ..models import AssetOwner, PingTarget
    from ..ping_monitor import server_identity
    from ..engineers import owner_map
    old, new = server_identity(old_name), server_identity(new_name)
    if not old or not new:
        return {"monitor": None, "owner": None}
    target = await db.scalar(select(PingTarget).where(PingTarget.source_key == "server:" + old[0]))
    owner = None
    if old[0] != new[0]:
        collision = await db.scalar(select(PingTarget).where(PingTarget.source_key == "server:" + new[0]))
        if collision:
            raise HTTPException(409, "This server name already has a monitor. Choose a different name.")
        owners = await owner_map(db)
        if new[0] in owners:
            raise HTTPException(409, "This server name already has an owner. Choose a different name.")
        if old[0] in owners:
            owner = {"name": owners[old[0]], "before": old[1], "after": new[1]}
        if await server_images.burning(db, old[0]):
            raise HTTPException(409, "An image is being burnt on this server. Rename it when that has ended.")
        if apply:
            await server_images.renamed(db, old[0], new[0])
            await server_use.renamed(db, old[0], new[0])
            await assignments.renamed(db, old[0], new[0])
        assignment = await db.get(AssetOwner, old[0])
        if apply and (assignment or old[0] in owners):
            destination = await db.get(AssetOwner, new[0])
            if destination is None:
                destination = AssetOwner(asset_key=new[0]); db.add(destination)
            destination.engineer_id = assignment.engineer_id if assignment else None
            destination.legacy_name = assignment.legacy_name if assignment else owners[old[0]]
            if assignment is None:
                assignment = AssetOwner(asset_key=old[0]); db.add(assignment)
            # Tombstone prevents the old JSON fallback from resurrecting an owner.
            assignment.engineer_id, assignment.legacy_name = None, ""
    monitor = None
    if target and (target.source_key != "server:" + new[0] or target.name != new[1]):
        monitor = {"before": target.name, "after": new[1], "host": target.host}
    if apply and monitor:
        target.source_key, target.name = "server:" + new[0], new[1]
        target.revision += 1  # Ignore a probe still in flight for the old identity.
    return {"monitor": monitor, "owner": owner}


def _renamed_ids(fname: str, data, id_renames: dict[str, str]):
    """(data with the server ids renamed, changed) for one layout file: rack_positions {rack: [id]}, rack_slots
    {rack: {id: U}}, switch_assignments / rack_overrides {id: value}. Entries of an unexpected shape stay as they are."""
    if not isinstance(data, dict):
        return data, False

    def new(sid):
        return id_renames.get(sid, sid) if isinstance(sid, str) else sid

    if fname == "rack_positions.json":
        out = {rack: [new(s) for s in ids] if isinstance(ids, list) else ids for rack, ids in data.items()}
    elif fname == "rack_slots.json":
        out = {rack: {new(k): v for k, v in slots.items()} if isinstance(slots, dict) else slots
               for rack, slots in data.items()}
    else:
        out = {new(k): v for k, v in data.items()}
    return out, out != data


def _add_slot_pins(slots, pins) -> bool:
    """In place: rack_slots entries for `pins` ({rack: {id: U}}) where none is saved yet. True when one was added."""
    added = False
    for rack in sorted(pins):
        entries = slots.setdefault(rack, {})
        if isinstance(entries, dict):
            for sid, u in sorted(pins[rack].items()):
                if entries.get(sid) is None:
                    entries[sid] = u
                    added = True
    return added


def _rename_server_ids_in_file(path: pathlib.Path, id_renames: dict[str, str], pins=None) -> None:
    """Rename server IDs inside rack_positions / rack_slots / switch_assignments / rack_overrides JSON files (and pin
    rack_slots U numbers), with the same per-file lock and atomic writer as their PUT endpoints. An unreadable file
    is never overwritten."""
    if not path.exists() and not pins:
        return
    with inventory_store.locked_file(path, inventory_store.LAYOUT_SAVE_FAILED):
        try:
            data = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
        except Exception:
            return
        new_data, changed = _renamed_ids(path.name, data, id_renames)
        if pins and isinstance(new_data, dict):
            changed = _add_slot_pins(new_data, pins) or changed
        if changed:
            inventory_store.write_json(path, new_data)


@router.get("/", response_model=list[DeviceOut])
async def list_devices(db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Device).order_by(func.coalesce(Device.rack, "") == "", Device.rack, Device.name))
    return result.scalars().all()


def _check_address(ip: str):
    """One IP address or DNS host name: no scheme, port, path, quotes or spaces (it reaches drivers and proxied pages)."""
    from ..ping_monitor import validate_host
    try:
        if ip != ip.strip():
            raise ValueError
        validate_host(ip)
    except ValueError:
        raise HTTPException(422, "Enter a single IP address or DNS host name (no http://, port, path, quotes or spaces).") from None


def _check_name(name: str) -> str:
    """A device needs a visible name; it is stored without surrounding spaces. (Not a DeviceBase validator: DeviceOut
    inherits it, and listing a legacy row with a blank name must keep working.)"""
    name = name.strip()
    if not name:
        raise HTTPException(422, "Enter a device name.")
    return name


_UNSET_ADDRESSES = frozenset({"", "0.0.0.0", "::"})  # placeholders several rows may share


def _address_key(ip) -> str:
    """A device address in one comparable form: validate_host's (IPv6 compressed, host names lower-case) without a
    trailing dot. A legacy value validate_host refuses compares as written, lower-case."""
    from ..ping_monitor import validate_host
    text = str(ip or "").strip()
    try:
        key = validate_host(text)
    except ValueError:
        key = text.lower()
    return key.rstrip(".") if key.rstrip(".") else key


async def _reject_shared_address(db: AsyncSession, kind: str, ip: str, exclude_id: str | None = None):
    """Each PDU or KVM needs its own address: outlet commands and maintenance locks follow the device row, so two rows
    on one address would control one physical PDU twice. Racks and unset addresses are exempt; legacy duplicates are
    left as they are (only a create, or an edit of the address or kind, is checked)."""
    if kind not in _PORT_KINDS:
        return
    key = _address_key(ip)
    if key in _UNSET_ADDRESSES:
        return
    others = (await db.execute(select(Device).where(Device.kind.in_(_PORT_KINDS))
                               .execution_options(populate_existing=True))).scalars().all()
    for other in sorted(others, key=lambda d: ((d.name or "").casefold(), d.id)):
        if other.id != exclude_id and _address_key(other.ip) == key:
            name = (other.name or "").strip() or "Another device"
            raise HTTPException(409, f"{name} ({other.kind.upper()}) already uses this address. "
                                     "Each PDU or KVM needs its own address.")


DEVICE_KINDS = ("pdu", "kvm", "rack")
_KIND_NOUN = {"pdu": "PDU", "kvm": "KVM", "rack": "rack"}
KIND_INVALID = "The kind of a device is pdu, kvm or rack."
KIND_LOCKED = "The kind of a device cannot be changed. Add a new device of the other kind instead."


def _check_kind(kind):
    if kind not in DEVICE_KINDS:
        raise HTTPException(422, KIND_INVALID)
    return kind


def name_key(name) -> str:
    """A device name as names are compared: trimmed, spaces collapsed, case ignored."""
    return " ".join(str(name or "").split()).casefold()


def name_taken_text(kind, name) -> str:
    return f"{name} is already the name of another {_KIND_NOUN.get(kind, kind)}. Choose a different name."


async def name_owner(db: AsyncSession, kind: str, name: str, exclude_id: str | None = None):
    """Another device of `kind` whose name equals `name` (name_key), or None. Each PDU, KVM and rack row needs its own
    name: the 3D twin and the protected-outlets setting find devices by name."""
    key = name_key(name)
    if not key:
        return None
    rows = (await db.execute(select(Device).where(Device.kind == kind).execution_options(populate_existing=True))).scalars().all()
    return next((d for d in sorted(rows, key=lambda d: d.id) if d.id != exclude_id and name_key(d.name) == key), None)


async def _reject_shared_name(db: AsyncSession, kind: str, name: str, exclude_id: str | None = None):
    """409 when a new or changed name is already used by another device of that kind (legacy duplicates are only
    checked when the name itself changes, so they never block an unrelated edit)."""
    if await name_owner(db, kind, name, exclude_id):
        raise HTTPException(409, name_taken_text(kind, name.strip()))


@router.post("/", response_model=DeviceOut, status_code=201)
async def create_device(body: DeviceCreate, db: AsyncSession = Depends(get_db)):
    _check_kind(body.kind)
    name = _check_name(body.name)
    _check_address(body.ip)
    async with _address_lock:
        await _reject_shared_name(db, body.kind, name)
        await _reject_shared_address(db, body.kind, body.ip)
        dev = Device(
            id=str(uuid.uuid4()),
            name=name,
            kind=body.kind,
            model=body.model,
            ip=body.ip,
            rack=body.rack,
            port_count=body.port_count,
            notes=body.notes,
            username_enc=encrypt(body.username) if body.username else "",
            password_enc=encrypt(body.password) if body.password else "",
        )
        db.add(dev)
        await db.commit()
    await db.refresh(dev)
    return dev


async def _reject_if_in_maintenance(device_id: str, db: AsyncSession):
    # The maintenance restore list is only meaningful for the PDU at the address it was taken from.
    if await db.get(PduMaintenance, device_id, populate_existing=True):
        raise HTTPException(409, "PDU is in maintenance mode; restore it first")


@asynccontextmanager
async def _locked_device(device_id: str, db: AsyncSession):
    """Holds the PDU maintenance lock so the maintenance check and the commit cannot interleave with a shutdown."""
    await _get_or_404(device_id, db)  # unknown ids never get a lock entry
    async with maintenance_lock(device_id):
        dev = await db.scalar(select(Device).where(Device.id == device_id).execution_options(populate_existing=True))
        if not dev:
            raise HTTPException(status_code=404, detail="Device not found")
        yield dev


@router.put("/{device_id}", response_model=DeviceOut)
async def update_device(device_id: str, body: DeviceCreate, db: AsyncSession = Depends(get_db)):
    async with _locked_device(device_id, db) as dev:
        # The kind is fixed at creation (a PDU's outlets, alerts and maintenance follow its row; v2 spec §D.5).
        if body.kind != dev.kind:
            raise HTTPException(422, KIND_LOCKED)
        # An unchanged saved name or address never blocks other edits (legacy rows may hold either).
        name = _check_name(body.name) if body.name != dev.name else dev.name
        if body.ip != dev.ip:
            _check_address(body.ip)
        readdressed = body.ip != dev.ip
        if readdressed:
            await _reject_if_in_maintenance(device_id, db)
        async with _address_lock:  # lock order: the device's maintenance lock, then this one
            if name_key(name) != name_key(dev.name):
                await _reject_shared_name(db, dev.kind, name, exclude_id=device_id)
            if readdressed:
                await _reject_shared_address(db, body.kind, body.ip, exclude_id=device_id)
            dev.name = name
            dev.kind = body.kind
            dev.model = body.model
            dev.ip = body.ip
            dev.rack = body.rack
            dev.port_count = body.port_count
            dev.notes = body.notes
            if body.username:
                dev.username_enc = encrypt(body.username)
            if body.password:
                dev.password_enc = encrypt(body.password)
            await db.commit()
            if readdressed or body.username or body.password:
                # A cached status was read from the previous address / account: never show it for the new one.
                from . import kvms, pdus
                pdus.invalidate(device_id)
                kvms._cache.pop(device_id, None)
    await db.refresh(dev)
    return dev


@router.patch("/{device_id}/labels", status_code=200)
async def update_labels(
    device_id: str,
    labels: dict,
    db: AsyncSession = Depends(get_db),
    if_match: str | None = Header(default=None),
    _writer: None = Depends(_one_label_writer),
):
    dev = await _get_or_404(device_id, db)
    if if_match and if_match != inventory_store.revision(dev.labels):
        raise HTTPException(409, "Port labels on this device were changed in another session. Reload and try again.")
    new_labels, changed = _labels_after_patch(dev, labels)
    # Only this device's ports change: no cascade to other PDUs/KVMs, monitors, owners or rack layout files.
    # A move goes through /move-server and a deliberate global rename through /rename-opt.
    dev.labels_json = json.dumps(new_labels)
    await db.commit()
    # Only now, with the save committed: the ports whose saved label changed go to the PDU/KVM itself.
    names = await name_sync.queue({device_id: changed})
    return {"ok": True, "synced": [], "labels_revision": inventory_store.revision(new_labels), **names}


def _labels_after_patch(dev, labels: dict) -> tuple[dict, set]:
    """The rules of PATCH /{id}/labels for a device's whole label map: (the labels to store, the ports whose saved
    label changes). Raises 422. Reads the status cache only (never a device); writes nothing."""
    old_labels = json.loads(dev.labels_json) if dev.labels_json else {}
    if any(not isinstance(v, str) for v in labels.values()):
        raise HTTPException(422, "Label values must be text")
    # Keys this device already has are accepted whatever they are, so saved maps keep round-tripping.
    if any(not (k.isascii() and k.isdigit()) and k not in old_labels for k in labels):
        raise HTTPException(422, "Port keys must be numbers")
    new_labels = {str(k): v for k, v in labels.items() if v}
    # A port that had a saved label and is now empty or left out (DCIM's remove/move delete the key) keeps the
    # default name, so a name saved on the PDU/KVM itself cannot come back. Never-labelled ports stay absent.
    for port, before in old_labels.items():
        if port not in new_labels and isinstance(before, str) and before.strip():
            _clear_port(new_labels, dev, port)
    # The same for a port sent explicitly as "" whose server name comes only from the PDU/KVM itself (nothing saved,
    # status cache only): without the default name the device's own name would still show and the clear not stick.
    reported = _live_labels(dev)
    for port in (str(k) for k, v in labels.items() if not v):
        if port not in new_labels and _identity(reported.get(port)):
            _clear_port(new_labels, dev, port)
    return new_labels, {p for p in set(old_labels) | set(new_labels) if old_labels.get(p) != new_labels.get(p)}


@router.get("/sync-map")
async def get_sync_map(db: AsyncSession = Depends(get_db)):
    """Cross-reference all OPT labels across PDUs and KVMs."""
    result = await db.execute(select(Device))
    opt_index: dict[str, dict] = {}
    for dev in result.scalars().all():
        labels = json.loads(dev.labels_json) if dev.labels_json else {}
        for port, label in labels.items():
            if not label:
                continue
            key = label.lower()
            if key not in opt_index:
                opt_index[key] = {"opt_name": label, "pdus": [], "kvms": []}
            entry = {"device_id": dev.id, "device_name": dev.name, "port": port}
            if dev.kind == "pdu":
                opt_index[key]["pdus"].append(entry)
            elif dev.kind == "kvm":
                opt_index[key]["kvms"].append(entry)
    return sorted(opt_index.values(), key=lambda x: x["opt_name"].lower())


def _cleared_label(dev, port: str) -> str:
    """What a cleared port stores: the default name, so a name saved on the PDU/KVM itself cannot come back."""
    return f"Outlet {port}" if dev.kind == "pdu" else f"Port {port}"


def _clear_port(labels: dict, dev, port: str) -> None:
    """Numbered ports keep the default name. A legacy non-numeric key is removed: no hardware name sits behind it,
    and "Outlet A1" would read as a server name (server_identity only treats "Outlet/Port <digits>" as default)."""
    if port.isascii() and port.isdigit():
        labels[port] = _cleared_label(dev, port)
    else:
        labels.pop(port, None)


def _shown_labels(dev, labels: dict, port: str) -> set:
    """Every label a page may have shown for this port: the saved one, or with nothing saved, blank, the default
    name or the name the PDU/KVM itself reports (cached status, no device contact)."""
    saved = labels.get(port)
    if isinstance(saved, str) and saved.strip():
        return {saved.strip()}
    shown = {""}
    if port.isascii() and port.isdigit():
        shown.add(_cleared_label(dev, port))
    live = _live_labels(dev).get(port)
    if live:
        shown.add(live.strip())
    return shown


def _cached_ports(dev):
    """The port list of the PDU/KVM's in-memory status cache, or None when the cache has none (the device did not
    answer its last read, so its status lists no ports, or nothing read it since the backend started)."""
    from . import kvms, pdus
    cached = (pdus._cache if dev.kind == "pdu" else kvms._cache if dev.kind == "kvm" else {}).get(dev.id)
    entries = getattr(cached[1], "outlets" if dev.kind == "pdu" else "ports", None) if cached else None
    return list(entries) if entries else None


def _live_labels(dev, observed=None) -> dict:
    """Port names the PDU/KVM itself reported, from the in-memory status cache only (never contacts a device). When
    the cache has no port list, `observed` ({device id: {port: name}}, from _observed_labels) gives the names it
    reported at its last scheduled check instead."""
    entries = _cached_ports(dev)
    if entries is None:
        return dict((observed or {}).get(dev.id) or {})
    return {str(e.number): e.label for e in entries if isinstance(getattr(e, "label", None), str) and e.label.strip()}


def _effective_labels(dev, saved: dict, observed=None) -> dict:
    """What the pages show: saved labels, and for a port with nothing saved, the name the device reports."""
    labels = dict(saved)
    for port, label in _live_labels(dev, observed).items():
        labels.setdefault(port, label)
    return labels


async def _observed_labels(db, devices) -> dict:
    """{device id: {port: name}}: the port names each PDU/KVM reported at its last scheduled device check (the monitor's
    MonitorDeviceSnapshot, which keeps them across failures and restarts), for a device whose status cache has no port
    list now (unreachable, or not read since the backend started). A snapshot of another address or kind is ignored.
    Reads the database only; never contacts a device. Without it a move could not see a server named only on the
    KVM/PDU itself while that device is down, and would leave that port on the floor the server left (QA 2026-11-10)."""
    from ..models import MonitorDeviceSnapshot
    wanted = {dev.id: dev for dev in devices if dev.kind in _PORT_KINDS and _cached_ports(dev) is None}
    if not wanted:
        return {}
    rows = (await db.scalars(select(MonitorDeviceSnapshot).where(MonitorDeviceSnapshot.device_id.in_(list(wanted)))
                             .execution_options(populate_existing=True))).all()
    observed = {}
    for snap in rows:
        dev = wanted.get(snap.device_id)
        if dev is None or (snap.kind, snap.ip) != (dev.kind, dev.ip):
            continue
        try:
            ports = json.loads(snap.ports_json or "[]")
        except ValueError:
            continue
        names = {}
        for entry in ports if isinstance(ports, list) else []:
            number = entry.get("number") if isinstance(entry, dict) else None
            label = entry.get("label") if isinstance(entry, dict) else None
            if isinstance(number, int) and not isinstance(number, bool) and isinstance(label, str) and label.strip():
                names[str(number)] = label
        if names:
            observed[dev.id] = names
    return observed


def _unchecked_ports(devices, saved: dict, observed: dict, racks) -> list:
    """The PDUs/KVMs of `racks` (and those with no rack) whose own port names are not known now: the status cache has
    no port list for them, and some port has neither a saved label nor a name from the last scheduled check. A server
    named only on such a device cannot be seen by a move, so its port would not follow (the answer says so).
    [{device_id, device_name, kind, ports: [port numbers as text]}]."""
    out = []
    for dev in devices:
        if dev.kind not in _PORT_KINDS or (dev.rack and dev.rack not in racks) or _cached_ports(dev) is not None:
            continue
        known = {_number_key(port) for port, label in (saved.get(dev.id) or {}).items()
                 if isinstance(label, str) and label.strip()}
        known |= set((observed.get(dev.id) or {}))
        missing = [str(n) for n in range(1, min(dev.port_count or 0, _MAX_LISTED_PORTS) + 1) if str(n) not in known]
        if missing:
            out.append({"device_id": dev.id, "device_name": dev.name, "kind": dev.kind, "ports": missing})
    return out


@router.patch("/direct-label", status_code=200)
async def set_direct_label(body: dict, db: AsyncSession = Depends(get_db), _writer: None = Depends(_one_label_writer)):
    """Set a label on one device port without cascading to other devices. With `expected` (the label the page
    showed), a port changed in another session is refused instead of overwritten."""
    device_id = body.get("device_id")
    port = str(body.get("port", "")).strip()
    raw_label = body.get("label")
    if raw_label is not None and not isinstance(raw_label, str):
        raise HTTPException(status_code=400, detail="label must be text")
    label = (raw_label or "").strip()
    expected = body.get("expected")
    if not device_id or not port:
        raise HTTPException(status_code=400, detail="device_id and port required")
    if expected is not None and not isinstance(expected, str):
        raise HTTPException(status_code=400, detail="expected must be the label shown for the port")
    dev = await _get_or_404(device_id, db)
    labels = json.loads(dev.labels_json) if dev.labels_json else {}
    if expected is not None and expected.strip() not in _shown_labels(dev, labels, port):
        raise HTTPException(409, "This port changed in another session. Reload and try again.")
    before = labels.get(port)
    if label:
        labels[port] = label
    else:
        # A numbered port keeps the default name ("Outlet N" / "Port N"), so a name saved on the PDU/KVM itself
        # cannot come back; a legacy non-numeric key is removed.
        _clear_port(labels, dev, port)
    dev.labels_json = json.dumps(labels)
    await db.commit()
    names = await name_sync.queue({device_id: {port}} if labels.get(port) != before else {})
    return {"ok": True, **names}


_NOT_A_SERVER = '"{}" is not a server name (a default port name or placeholder). Change that port on its own page.'
_RENAME_EXISTS = "{} already exists — open it and use Swap with or Move."
_RENAME_CHANGED = "Changed since the preview. Preview again."


async def _plan_rename(db, old_name, new_name):
    """Everything a rename changes, computed without writing: (plan, devices, new saved labels, id renames, pins).
    Raises 409 when the new name is already another server (or its monitor / owner)."""
    old_id, new_id = _identity(old_name), _identity(new_name)
    whole_server = new_id[0] != old_id[0]
    devices = sorted((await db.execute(select(Device))).scalars().all(), key=_device_order)
    saved, readable = {}, set()
    for dev in devices:
        saved[dev.id], ok = _saved_labels(dev)
        if ok:
            readable.add(dev.id)
    port_devices = [d for d in devices if d.kind in _PORT_KINDS]
    shown = {d.id: _effective_labels(d, saved[d.id]) for d in port_devices}
    layouts, _ = _read_layouts(strict=False)
    index = _layout_ids(layouts)
    servers = _all_servers(port_devices, shown, layouts, await _monitor_names(db))
    if whole_server and (new_id[0] in servers or new_id[0] in index):
        existing = servers.get(new_id[0], {}).get("name") or new_id[1]
        raise HTTPException(409, _RENAME_EXISTS.format(existing))
    people = await _rename_monitor_and_owner(db, old_name, new_name, apply=False)

    # The monitor and owner follow the server identity, so a rename to another server renames every port of it
    # ("OPTN45 (PSU1)", "OPTN45 (PSU2)", the KVM port "OPTN45"), each keeping its own feed suffix. The exact name
    # (any case) becomes new_name; within one server (same identity) only the exact name changes.
    def renamed(label):
        if not isinstance(label, str):
            return label
        if label.strip().casefold() == old_name.casefold():
            return new_name
        if whole_server and _key_of(label) == old_id[0]:
            return _relabel(label, new_id[1])
        return label

    new_saved, changes, id_renames = {}, [], {old_name.lower(): new_name.lower()}
    for dev in devices:
        labels = saved[dev.id]
        # Unreadable saved labels are never overwritten.
        new_saved[dev.id] = {p: renamed(v) for p, v in labels.items()} if dev.id in readable else labels
        for port in sorted(labels, key=_port_order):
            before, after = labels[port], new_saved[dev.id][port]
            if before != after:
                changes.append({"device_id": dev.id, "device_name": dev.name, "kind": dev.kind, "port": port,
                                "before": before, "after": after})
                id_renames.setdefault(before.strip().lower(), after.lower())
    if whole_server:
        # Layout keys of this server with no port label left (DCIM keys them by the lower-case port label).
        for sid in sorted(index.get(old_id[0], ())):
            id_renames.setdefault(sid, _relabel(sid, new_id[1]).lower())
    after_layouts = {f: _renamed_ids(f, data, id_renames)[0] for f, data in layouts.items()}

    # The DCIM rack view numbers servers without a saved U by name: a new name could reorder them. Where any U would
    # change, the automatic U numbers of that rack are pinned as they are now (under their new ids).
    units = _dcim_units(port_devices, shown, layouts)
    shown_after = {d.id: _effective_labels(d, new_saved[d.id]) for d in port_devices}
    units_after = _dcim_units(port_devices, shown_after, after_layouts)
    pins = {}
    for rack, entries in units.items():
        after_rack = units_after.get(rack, {})
        if any(after_rack.get(id_renames.get(k, k), (None,))[0] != u for k, (u, _) in entries.items()):
            auto = {id_renames.get(k, k): u for k, (u, automatic) in entries.items() if automatic}
            if auto:
                pins[rack] = auto

    layout = []
    for fname in _LAYOUT_FILES:
        for key, value in sorted(layouts[fname].items(), key=lambda item: str(item[0])):
            if fname == "rack_slots.json" and isinstance(value, dict):
                pairs = [(key, k, _slot_value(v)) for k, v in value.items()]
            elif fname == "rack_positions.json" and isinstance(value, list):
                pairs = [(key, k, None) for k in value if isinstance(k, str)]
            elif fname in ("rack_overrides.json", "switch_assignments.json"):
                pairs = [(value if fname == "rack_overrides.json" and isinstance(value, str) else None, key, None)]
            else:
                continue
            for rack, sid, slot in pairs:
                if id_renames.get(sid, sid) != sid:
                    entry = {"file": fname, "rack": rack, "before": sid, "after": id_renames[sid]}
                    if fname == "rack_slots.json":
                        entry["slot"] = slot
                    layout.append(entry)
    slots_after = after_layouts["rack_slots.json"]
    for rack in sorted(pins):
        for sid, u in sorted(pins[rack].items()):
            if not isinstance(slots_after.get(rack), dict) or slots_after[rack].get(sid) is None:
                layout.append({"file": "rack_slots.json", "rack": rack, "before": None, "after": sid, "slot": u})

    position = None
    server = servers.get(old_id[0])
    if server:
        found = _position(server, index.get(old_id[0], set()), layouts)
        if found["rack"] is not None:
            slot = found["slot"]
            if slot is None:
                in_rack = units.get(found["rack"], {})
                slot = next((in_rack[i][0] for i in _dcim_ids(server) if i in in_rack), None)
            position = {"rack": found["rack"], "slot": slot}
    plan = {"old_name": old_name, "new_name": new_name, "changes": changes, "layout": layout, "position": position,
            **people}
    plan["plan_revision"] = inventory_store.revision(plan)
    return plan, devices, new_saved, id_renames, pins


@router.post("/rename-opt", status_code=200)
async def rename_opt(body: dict, db: AsyncSession = Depends(get_db), _writer: None = Depends(_one_label_writer)):
    """Rename a server everywhere: its PDU outlets and KVM ports (each keeping its feed suffix), its rack layout ids,
    ping monitor and owner. dry_run returns what would change and a plan_revision; an Apply that sends it back is
    refused (409) if anything changed since. A name that is already another server, or a default port name, is refused."""
    raw_old, raw_new = body.get("old_name"), body.get("new_name")
    if any(v is not None and not isinstance(v, str) for v in (raw_old, raw_new)):
        raise HTTPException(status_code=400, detail="old_name and new_name must be text")
    dry_run, expected_plan = body.get("dry_run", False), body.get("plan_revision")
    if not isinstance(dry_run, bool):
        raise HTTPException(400, "dry_run must be true or false")
    if expected_plan is not None and not isinstance(expected_plan, str):
        raise HTTPException(400, "plan_revision must be the token from the preview")
    old_name = (raw_old or "").strip()
    new_name = (raw_new or "").strip()
    if not old_name or not new_name:
        raise HTTPException(status_code=400, detail="old_name and new_name required")
    if len(old_name) > _MAX_NAME or len(new_name) > _MAX_NAME:
        raise HTTPException(400, "Server names are at most 200 characters.")
    if old_name.lower() == new_name.lower():
        raise HTTPException(status_code=400, detail="Names are identical")
    for name in (old_name, new_name):
        # A default port name ("Outlet 5") or placeholder names no server: renaming it would relabel every cleared
        # port with that number on every device, and renaming to it would turn a server into a cleared port.
        if not _identity(name):
            raise HTTPException(400, _NOT_A_SERVER.format(name))

    plan, devices, new_saved, id_renames, pins = await _plan_rename(db, old_name, new_name)
    if dry_run:
        change_feed.unchanged()   # a preview writes nothing: open pages need not reload
        return {"ok": True, "dry_run": True, **plan}
    if expected_plan is not None and expected_plan != plan["plan_revision"]:
        raise HTTPException(409, _RENAME_CHANGED)

    await _rename_monitor_and_owner(db, old_name, new_name)
    updated, changed, revisions = [], {}, {}
    for dev in devices:
        ports = {c["port"] for c in plan["changes"] if c["device_id"] == dev.id}
        if ports:
            dev.labels_json = json.dumps(new_saved[dev.id])
            updated.append(dev.name)
            changed[dev.id] = ports
            revisions[dev.id] = inventory_store.revision(new_saved[dev.id])
    for fname in _LAYOUT_FILES:
        _rename_server_ids_in_file(_BACKEND_DIR / fname, id_renames, pins if fname == "rack_slots.json" else None)
    await db.commit()
    names = await name_sync.queue(changed)
    return {"ok": True, "updated_devices": updated, "labels_revisions": revisions, **names}


# ── Server locations: which PDU outlets / KVM ports / rack slot each server occupies, with an explicit move ──
# A server is an identity (ping_monitor.server_identity) and its PORTS are every saved PDU/KVM label with that
# identity. A move rewrites port labels and the rack layout files; it never touches monitors or owners, which
# follow the server, not the location.

_LAYOUT_FILES = ("rack_overrides.json", "rack_positions.json", "rack_slots.json", "switch_assignments.json")
_PORT_KINDS = ("pdu", "kvm")
_MAX_LISTED_PORTS = 512
_MAX_TARGET_PORTS = 64
_MAX_NAME = 200
_MAX_UNIT_IDS = 500
_MOVE_FAILED = "The move could not be saved. No changes were made; please retry."
_MOVE_HALF_SAVED = ("The move was only partly saved: the port labels changed but the rack positions did not. "
                    "Open the server and use Move to place it again.")
_LAYOUT_CHANGED = "The rack layout changed in another session during the move. No changes were made; preview again."
_MOVE_NOT_RESTORED = ("The move failed and the rack layout could not be fully restored ({files}). "
                      "Open the server and use Move to fix its rack place.")
# A server an Admin removed from the lab (routers/removed_servers.py) is hidden everywhere: it is never moved, swapped
# with or cleared until it is restored.
REMOVED_SERVER = "{} was removed from the lab. Restore it first (Equipment › Deleted items)."
_UNKNOWN_RACK = "There is no rack named {}. Choose one of the lab's racks."
_RACK_CASES = "Several racks are named {} with different capitals ({}). Choose one of them exactly."


class _LayoutNotRestored(Exception):
    """A layout write failed and putting back an already written file failed too: the move is partly applied."""

    def __init__(self, files):
        super().__init__(", ".join(files))
        self.files = files


def _identity(name):
    from ..ping_monitor import server_identity
    return server_identity(name) if isinstance(name, str) else None


def _key_of(name):
    found = _identity(name)
    return found[0] if found else None


def _short_number(value):
    """True for 1-9 ASCII digits: int() of it is cheap (saved files and request bodies can hold anything)."""
    return isinstance(value, str) and 0 < len(value) <= 9 and value.isascii() and value.isdigit()


def _port_order(port):
    port = str(port)
    return (0, int(port), "") if _short_number(port) else (1, 0, port)


def _number_key(port):
    """A numbered port as its plain number ("01" -> "1"); other keys unchanged."""
    port = str(port)
    return str(int(port)) if _short_number(port) else port


def _saved_port_key(saved: dict, port: str) -> str:
    """The key this numbered port already has in the saved labels ("01" and "1" are the same outlet), else "1"."""
    number = _number_key(port)
    if number in saved:
        return number
    return next((k for k in saved if isinstance(k, str) and _number_key(k) == number), number)


def _device_order(dev):
    return (dev.kind != "pdu", (dev.rack or "").casefold(), (dev.name or "").casefold(), dev.id)


def _saved_labels(dev):
    """(labels, readable). Unreadable saved labels read as no labels and are never overwritten by a move."""
    try:
        labels = json.loads(dev.labels_json or "{}")
    except ValueError:
        return {}, False
    return (labels, True) if isinstance(labels, dict) else ({}, False)


def _relabel(label: str, name: str) -> str:
    """`name` on a port that held `label`, keeping that port's own suffix ("OPTN44 (PSU2)" -> "optn45 (PSU2)")
    as long as the result still names the same server."""
    stripped = label.strip()
    found = _identity(stripped)
    suffix = stripped[len(found[1]):] if found else ""
    if suffix and _key_of(name + suffix) != _key_of(name):
        return name
    return name + suffix


def _servers(devices, labels):
    """identity key -> {"name": display name as first written, "ports": [(device, port, label)]} from saved labels."""
    servers = {}
    for dev in devices:
        saved = labels[dev.id]
        for port in sorted(saved, key=_port_order):
            found = _identity(saved[port])
            if found:
                servers.setdefault(found[0], {"name": found[1], "ports": []})["ports"].append((dev, port, saved[port]))
    return servers


def _read_layouts(strict):
    """The four layout files as dicts, plus the names of the files that exist. A missing file is empty; an unreadable
    one is empty for a listing but stops a move (it would otherwise be overwritten)."""
    layouts, present = {}, set()
    for fname in _LAYOUT_FILES:
        path = _BACKEND_DIR / fname
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            present.add(fname)
        except FileNotFoundError:
            data = {}
        except (OSError, ValueError):
            data = None
        if not isinstance(data, dict):
            if strict:
                raise HTTPException(503, f"The rack layout file {fname} cannot be read, so nothing was moved.")
            data = {}
        layouts[fname] = data
    return layouts, present


def _layout_ids(layouts, fnames=None):
    """identity key -> server ids used as keys in the layout files (DCIM keys them by the lower-case port label)."""
    fnames = set(fnames or _LAYOUT_FILES)
    index = {}

    def add(value):
        key = _key_of(value)
        if key:
            index.setdefault(key, set()).add(value)

    if "rack_slots.json" in fnames:
        for entries in layouts["rack_slots.json"].values():
            if isinstance(entries, dict):
                for value in entries:
                    add(value)
    if "rack_positions.json" in fnames:
        for entries in layouts["rack_positions.json"].values():
            if isinstance(entries, list):
                for value in entries:
                    add(value)
    for fname in ("rack_overrides.json", "switch_assignments.json"):
        if fname in fnames:
            for value in layouts[fname]:
                add(value)
    return index


_POSITION_LAYOUTS = ("rack_slots.json", "rack_positions.json", "rack_overrides.json")


def _all_servers(devices, labels, layouts, names):
    """Servers on PDU/KVM ports, plus servers with no port that the rack layout files or a ping monitor still know
    (unplaced or cleared): they stay listed and can be moved to ports. A monitor's name is the display name."""
    servers = _servers(devices, labels)
    portless = {}
    for key, ids in _layout_ids(layouts, _POSITION_LAYOUTS).items():
        if key not in servers:
            portless[key] = _identity(sorted(ids)[0])[1]
    for key, name in names.items():
        if key not in servers:
            portless[key] = name
    for key in sorted(portless):
        servers[key] = {"name": portless[key], "ports": []}
    return servers


async def _monitor_names(db):
    """identity key -> name for every server ping monitor (source "server:<key>")."""
    from ..models import PingTarget
    rows = (await db.execute(select(PingTarget.source_key, PingTarget.name)
                             .where(PingTarget.source_key.startswith("server:")))).all()
    names = {}
    for source_key, name in rows:
        found = _identity(source_key[len("server:"):])
        if found:
            names[found[0]] = name if _key_of(name) == found[0] else found[1]
    return names


def _pin(layouts, dcim_ids, rack, slot):
    """Keep a server at rack/slot under its current ids (rack override, and its U in that rack)."""
    overrides, slots = layouts["rack_overrides.json"], layouts["rack_slots.json"]
    if slot is not None:
        if rack not in slots:
            slots[rack] = {}
        elif not isinstance(slots[rack], dict):
            raise HTTPException(503, f"The rack layout file rack_slots.json has an invalid entry for {rack}, so nothing was moved.")
    for i in dcim_ids:
        overrides[i] = rack
        if slot is not None:
            slots[rack][i] = slot


def _dcim_ids(server):
    """The ids the DCIM view uses for this server: each port label, trimmed and lower-cased, in port order."""
    ids = []
    for _, _, label in server["ports"]:
        value = label.strip().lower()
        if value not in ids:
            ids.append(value)
    return ids or [server["name"].lower()]


def _slot_value(value):
    """A rack U from a layout file, or None. Only 1..9999 counts (a huge number or digit string is ignored)."""
    if isinstance(value, bool):
        return None
    if isinstance(value, str):
        value = value.strip()
        value = int(value) if 0 < len(value) <= 4 and value.isascii() and value.isdigit() else None
    elif isinstance(value, float):
        value = int(value) if value.is_integer() and 1 <= value <= 9999 else None
    return value if isinstance(value, int) and 1 <= value <= 9999 else None


def _position(server, ids, layouts):
    """Where the DCIM view shows a server: its rack override, else the rack of the first of its PDUs in which it has a
    saved U, else its first PDU's rack (as DCIM does), else the rack that lists it in rack_slots / rack_positions, else
    its KVM's rack; the slot is its U in that rack."""
    preferred = [i for i in _dcim_ids(server) if i in ids]
    ranked = preferred + sorted(set(ids) - set(preferred))
    overrides, slots, order = (layouts[f] for f in ("rack_overrides.json", "rack_slots.json", "rack_positions.json"))
    rack = next((overrides[i] for i in ranked if isinstance(overrides.get(i), str) and overrides[i].strip()), None)
    if rack is None:
        fed = [dev.rack for dev, _, _ in server["ports"] if dev.kind == "pdu" and dev.rack]
        rack = next((r for r in fed if isinstance(slots.get(r), dict) and any(i in slots[r] for i in ranked)), next(iter(fed), None))
    if rack is None:
        rack = next((r for r in sorted(slots) if isinstance(slots[r], dict) and any(i in slots[r] for i in ranked)), None)
    if rack is None:
        rack = next((r for r in sorted(order) if isinstance(order[r], list) and any(i in order[r] for i in ranked)), None)
    if rack is None:
        rack = next((dev.rack for dev, _, _ in server["ports"] if dev.rack), None)
    slot = None
    in_rack = slots.get(rack) if rack is not None else None
    if isinstance(in_rack, dict):
        slot = next((s for s in (_slot_value(in_rack.get(i)) for i in ranked if i in in_rack) if s is not None), None)
    return {"rack": rack, "slot": slot}


# ── The U numbers the DCIM rack view shows (`drawn` of GET /locations: the site draws each server there) ──────────
# DCIM draws each PDU outlet label (trimmed, lower-cased: its "DCIM id") in the label's rack override, else in the
# PDU's rack. Per rack it sorts them by rack_positions, then by name, takes the U from rack_slots and gives every one
# without a U the next free U from 1; the feeds of one server ("X", "X (PSU2)") stand on one floor, so a label without
# a U takes its server's. Custom rack items do not block a server's U. A move pins those automatic U
# numbers first (as the 3D twin's dcimMoveMany does), so taking or freeing a U, or a renamed id, cannot renumber them.
_NON_SERVER_LABEL = re.compile(r"^(empty|kvm[\s_-]*power|pdu|spare|free|n\/a|-+|optn?[\s_-]*x+)$", re.I)  # = the site's serverKey.js
_DEFAULT_OUTLET_LABEL = re.compile(r"outlet\s*[0-9]+|port\s*[0-9]+|\s*", re.I)  # DEFAULT_PORT_LABEL there
_JS_DECIMAL = re.compile(r"[+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?")
_ICU_PUNCTUATION = "_-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$"  # ASCII punctuation in ICU root collation order


def _js_number(value):
    """JavaScript Number(value) for a rack_slots value (NaN when it is not a number)."""
    if isinstance(value, bool):
        return int(value)
    if isinstance(value, (int, float)):
        return value
    if isinstance(value, str):
        text = value.strip()
        return 0 if not text else float(text) if _JS_DECIMAL.fullmatch(text) else math.nan
    return math.nan


def _locale_key(text: str):
    """Sort key close to String.prototype.localeCompare (ICU root collation) for server names: spaces, punctuation
    (ICU order), digits, then letters ignoring case and accents; then accents; then lower case before upper case."""
    primary, accents, case = [], [], []
    for ch in unicodedata.normalize("NFD", text):
        if unicodedata.combining(ch) and accents:
            accents[-1] += (ord(ch),)
            continue
        if ch.isspace():
            weight = (0, ord(ch))
        elif ch in _ICU_PUNCTUATION:
            weight = (1, _ICU_PUNCTUATION.index(ch))
        elif unicodedata.digit(ch, None) is not None:
            weight = (2, unicodedata.digit(ch))
        elif ch.isalpha():
            weight = (3, ch.casefold())
        else:
            weight = (1, 100 + ord(ch))
        primary.append(weight)
        accents.append(())
        case.append(1 if ch.isupper() else 0)
    return tuple(primary), tuple(accents), tuple(case), text


def _dcim_units(devices, labels, layouts):
    """rack -> {DCIM id: (U, automatic)} for the servers the DCIM rack view draws, in its order. Pure: `labels` are
    the labels the pages show (saved, else reported by the device), `layouts` the four layout files."""
    overrides = layouts["rack_overrides.json"]
    # A server an Admin removed from the lab (routers/removed_servers.py) is not drawn by the pages, so it takes no U.
    from .removed_servers import hidden_for_labels
    hidden = hidden_for_labels({d.id: labels.get(d.id) or {} for d in devices})
    saved = layouts["rack_slots.json"]
    with_u = {rack: {_key_of(i) for i, u in entries.items() if u is not None}
              for rack, entries in saved.items() if isinstance(entries, dict)}
    shown = {}  # DCIM id -> (name, rack); the first PDU (in device-list order) that carries a label wins
    home = {}   # server -> its rack, as _position says: the first of its PDUs' racks in which it has a U. A feed from
    #             another rack's PDU stands there too, also when that PDU comes first and carries the same label.
    for dev in sorted((d for d in devices if d.kind == "pdu"), key=lambda d: (not d.rack, d.rack or "", d.name or "")):
        for label in (labels.get(dev.id) or {}).values():
            if not isinstance(label, str) or _DEFAULT_OUTLET_LABEL.fullmatch(label.strip()):
                continue
            key = label.strip().lower()
            if key not in shown:
                override = overrides.get(key)
                shown[key] = (label.strip(), override if isinstance(override, str) and override else dev.rack or None)
            if dev.rack and _key_of(label) in with_u.get(dev.rack, ()):
                home.setdefault(_key_of(label), dev.rack)
    for key, (name, rack) in shown.items():   # an override of one of its labels comes before that
        if key in overrides and rack is not None and _key_of(name) in with_u.get(rack, ()):
            home[_key_of(name)] = rack
    for key, (name, rack) in shown.items():
        if key not in overrides and not (isinstance(saved.get(rack), dict) and saved[rack].get(key) is not None):
            shown[key] = (name, home.get(_key_of(name), rack))
    by_rack = {}
    for key, (name, rack) in sorted(shown.items(), key=lambda item: _locale_key(item[1][0])):
        if rack is not None and not _NON_SERVER_LABEL.fullmatch(name) and _key_of(name) not in hidden:
            by_rack.setdefault(rack, []).append((key, name))
    units = {}
    for rack, entries in by_rack.items():
        order, slots = layouts["rack_positions.json"].get(rack), layouts["rack_slots.json"].get(rack)
        first = {}
        for position, value in enumerate(order if isinstance(order, list) else []):
            if isinstance(value, str):
                first.setdefault(value, position)
        slots = slots if isinstance(slots, dict) else {}
        entries.sort(key=lambda e: (0, first[e[0]]) if e[0] in first else (1, _locale_key(e[1])))
        u_map = {key: _js_number(slots[key]) for key, _ in entries if slots.get(key) is not None}
        used, automatic, next_u = set(u_map.values()), set(), 1
        floors = {}   # server -> (U, automatic), the same for all its feeds
        for key, name in entries:
            if key in u_map:
                floors.setdefault(_key_of(name), (u_map[key], False))
        for key, name in entries:
            if key not in u_map:
                if _key_of(name) not in floors:
                    while next_u in used:
                        next_u += 1
                    floors[_key_of(name)] = (next_u, True)
                    used.add(next_u)
                u_map[key], numbered = floors[_key_of(name)]
                if numbered:
                    automatic.add(key)
        units[rack] = {key: (u_map[key], key in automatic) for key, _ in entries}
    return units


def _automatic(units):
    """rack -> {DCIM id: U} for the automatically placed entries of _dcim_units."""
    auto = {}
    for rack, entries in units.items():
        pins = {key: u for key, (u, automatic) in entries.items() if automatic}
        if pins:
            auto[rack] = pins
    return auto


def _dcim_auto_slots(devices, labels, layouts):
    """rack -> {DCIM id: U} for the servers the DCIM rack view places automatically (no rack_slots entry)."""
    return _automatic(_dcim_units(devices, labels, layouts))


def _add_auto_pins(layouts, auto, racks, skip=frozenset()):
    """In place: each automatically placed DCIM id in `racks` gets a rack_slots entry with the U it shows now. Ids of
    the servers in `skip` (identity keys) stay automatic; a malformed rack entry is never replaced here."""
    slots = layouts["rack_slots.json"]
    for rack in sorted(r for r in racks if r in auto):
        pins = {key: u for key, u in auto[rack].items() if _key_of(key) not in skip}
        if not pins:
            continue
        entries = slots.setdefault(rack, {})
        if isinstance(entries, dict):
            for key, u in pins.items():
                if entries.get(key) is None:
                    entries[key] = u


def _with_auto_pins(layouts, auto, racks, skip=frozenset()):
    """A copy of `layouts` with the automatic U numbers in `racks` pinned (see _add_auto_pins). The caller's layouts are
    never changed: a move compares them with the files on disk to see what to write."""
    pinned = json.loads(json.dumps(layouts))
    _add_auto_pins(pinned, auto, racks, skip)
    return pinned


_VALUED_LAYOUTS = frozenset({"rack_slots.json", "rack_overrides.json", "switch_assignments.json"})
_LAYOUT_NAMES = {"rack_slots.json": "rack slots", "rack_overrides.json": "rack assignments",
                 "switch_assignments.json": "switch assignments", "rack_positions.json": "rack order"}


def _rename_layout_ids(layouts, renames, drop=frozenset(), strict=_VALUED_LAYOUTS):
    """Rename server ids in all four layout files at once (so a swap is one simultaneous rename); `drop` ids leave.
    When two ids would become one (dual feeds moved to plain-name ports), equal values merge; different values in a
    `strict` file are refused (409) rather than one silently lost. Elsewhere the entry already there is kept."""

    def remap(fname, keys, values=None):
        kept = [k for k in keys if not (isinstance(k, str) and k in drop)]
        fixed = {k for k in kept if isinstance(k, str) and k not in renames}
        out, produced = [], {}
        for k in kept:
            if isinstance(k, str) and k in renames:
                new = renames[k]
                if new in fixed or new in produced:
                    other = new if new in fixed else produced[new]
                    if values is not None and fname in strict and values[other] != values[k]:
                        raise HTTPException(409, f"The {_LAYOUT_NAMES[fname]} have different entries for {other} and "
                                                 f"{k}, which would both become {new}. Make them the same or remove "
                                                 "one in the DCIM view, then try again.")
                    continue
                produced[new] = k
                out.append((k, new))
            else:
                out.append((k, k))
        return out

    slots = layouts["rack_slots.json"]
    for rack, entries in list(slots.items()):
        if isinstance(entries, dict):
            slots[rack] = {new: entries[old] for old, new in remap("rack_slots.json", list(entries), entries)}
    order = layouts["rack_positions.json"]
    for rack, entries in list(order.items()):
        if isinstance(entries, list):
            order[rack] = [new for _, new in remap("rack_positions.json", entries)]
    for fname in ("rack_overrides.json", "switch_assignments.json"):
        data = layouts[fname]
        layouts[fname] = {new: data[old] for old, new in remap(fname, list(data), data)}


def _place(layouts, ids, dcim_ids, rack, slot):
    """Put one server at rack/slot: all its ids leave every rack, then each DCIM id gets the rack override and U."""
    drop = set(ids) | set(dcim_ids)
    slots, order, overrides = (layouts[f] for f in ("rack_slots.json", "rack_positions.json", "rack_overrides.json"))
    for entries in slots.values():
        if isinstance(entries, dict):
            for i in drop:
                entries.pop(i, None)
    for rack_name, entries in list(order.items()):
        if isinstance(entries, list):
            order[rack_name] = [i for i in entries if not (isinstance(i, str) and i in drop)]
    for i in drop:
        overrides.pop(i, None)
    if rack is None:
        return
    if slot is not None:
        if rack not in slots:
            slots[rack] = {}
        elif not isinstance(slots[rack], dict):
            raise HTTPException(503, f"The rack layout file rack_slots.json has an invalid entry for {rack}, so nothing was moved.")
    for i in dcim_ids:
        overrides[i] = rack
        if slot is not None:
            slots[rack][i] = slot


def _hidden_keys(labels):
    """Identity keys of the removed (hiding) servers, judged on the labels the pages show
    ({device id: {port: label}})."""
    from .removed_servers import hidden_for_labels
    return hidden_for_labels(labels)


def _json_u(value):
    """A U from _dcim_units for JSON: a whole number as int, another finite number as it is, else None (NaN)."""
    if isinstance(value, float):
        if not math.isfinite(value):
            return None
        return int(value) if value.is_integer() else value
    return value


def _switch_text(value):
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, int) and not isinstance(value, bool):
        return str(value)
    if isinstance(value, float) and math.isfinite(value):
        return str(int(value)) if value.is_integer() else str(value)
    return ""


def _switch_of(server, ids, assignments):
    """{switch, port} (text) that switch_assignments.json gives this server: the entry of its first DCIM id that has one
    (its port labels first, as _position ranks them), else of its other layout ids; None when no entry names a switch
    or port."""
    preferred = [i for i in _dcim_ids(server) if i in ids]
    for i in preferred + sorted(set(ids) - set(preferred)):
        value = assignments.get(i)
        if isinstance(value, dict):
            entry = {"switch": _switch_text(value.get("switch")), "port": _switch_text(value.get("port"))}
            if entry["switch"] or entry["port"]:
                return entry
    return None


async def _lab_racks(db):
    """The racks the lab has: the rack of every device (PDU, KVM, rack), every rack of the equipment list, and Main
    storage (always a rack, as routers/inventory.known_racks says, also before any unit is stored there)."""
    from .inventory import MAIN_STORAGE
    racks = {r for r in (await db.execute(select(Device.rack))).scalars().all() if isinstance(r, str) and r.strip()}
    racks.add(MAIN_STORAGE)
    try:
        racks |= {r for r in inventory_store.read_items() if isinstance(r, str) and r.strip()}
    except HTTPException:
        pass  # an unreadable equipment list only hides its rack names here
    return racks


def _layout_racks(layouts):
    """Rack names only the layout files use (GET /locations lists them too)."""
    racks = {r for f in ("rack_slots.json", "rack_positions.json") for r in layouts[f]}
    racks |= set(layouts["rack_overrides.json"].values())
    return {r for r in racks if isinstance(r, str) and r.strip()}


def _known_rack(name, lab_racks, layouts):
    """The rack a move to ports names, spelled as the lab spells it: "rack-05" is Rack-05 (a case-only difference
    would otherwise put the server in a rack no page draws). The lab's racks (_lab_racks) come first, then the racks
    only the layout files name; an exact name wins over a case-insensitive one. 409 for a rack the lab does not know,
    or a name that matches several racks that differ only in case."""
    for pool in (set(lab_racks), _layout_racks(layouts) - set(lab_racks)):
        if name in pool:
            return name
        same = sorted(r for r in pool if r.strip().casefold() == name.casefold())
        if len(same) == 1:
            return same[0]
        if same:
            raise HTTPException(409, _RACK_CASES.format(name, ", ".join(same)))
    raise HTTPException(409, _UNKNOWN_RACK.format(name))


def _port_out(dev, port, label=None):
    entry = {"device_id": dev.id, "device_name": dev.name, "port": port}
    if label is not None:
        entry["label"] = label
    return entry


async def _port_devices(db):
    devices = (await db.execute(select(Device).where(Device.kind.in_(_PORT_KINDS)))).scalars().all()
    return sorted(devices, key=_device_order)


@router.get("/locations")
async def get_locations(db: AsyncSession = Depends(get_db)):
    """Server-centric view: each server's rack, U slot, PDU outlets and KVM ports, plus the empty ports."""
    return await server_locations(db)


async def server_locations(db) -> dict:
    """GET /locations' body. Read-only (saved labels, status caches, rack layout files; never a device); the
    connections export reuses it so its Rack / U slot columns and server list match the Locations page.
    Each server row: key, name, rack, slot, kept_position, pdu, kvm, plus dcim_ids (the ids the Racks page and the
    layout files key it by: each port label trimmed and lower-cased, else its name), drawn ({rack, u, auto} where the
    Racks page draws its first drawn DCIM id; auto: the U is numbered automatically; null when it is not drawn) and
    removed (an Admin removed it from the lab and it is hidden everywhere)."""
    all_devices = (await db.execute(select(Device))).scalars().all()
    devices = sorted((d for d in all_devices if d.kind in _PORT_KINDS), key=_device_order)
    # As the pages show them: saved labels, else the name the PDU/KVM reports (status cache, else its last scheduled
    # check; no device contact). The same names as a move sees, so a move built from this list never clears a port.
    observed = await _observed_labels(db, devices)
    labels = {dev.id: _effective_labels(dev, _saved_labels(dev)[0], observed) for dev in devices}
    layouts, _ = _read_layouts(strict=False)
    index = _layout_ids(layouts)
    # Where the Racks page draws each DCIM id (rack, U, automatic U), and the servers removed from the lab.
    drawn_at = {i: (rack, u, auto) for rack, entries in _dcim_units(devices, labels, layouts).items()
                for i, (u, auto) in entries.items()}
    hidden = _hidden_keys(labels)
    rows = []
    for key, server in _all_servers(devices, labels, layouts, await _monitor_names(db)).items():
        ids = index.get(key, set())
        position = _position(server, ids, layouts)
        # Where the server stays once all its ports are cleared: the rack layout files alone (no PDU/KVM rack).
        kept = _position({"name": server["name"], "ports": []}, ids, layouts)
        dcim_ids = _dcim_ids(server)
        drawn = next(({"rack": drawn_at[i][0], "u": _json_u(drawn_at[i][1]), "auto": drawn_at[i][2]}
                      for i in dcim_ids if i in drawn_at), None)
        rows.append({"key": key, "name": server["name"], **position, "kept_position": kept,
                     **{kind: [_port_out(dev, port, label) for dev, port, label in server["ports"] if dev.kind == kind]
                        for kind in _PORT_KINDS},
                     "dcim_ids": dcim_ids, "drawn": drawn, "removed": key in hidden})
    rows.sort(key=lambda r: (r["rack"] is None, (r["rack"] or "").casefold(), r["slot"] is None, r["slot"] or 0,
                             r["name"].casefold(), r["key"]))
    empty = {kind: [] for kind in _PORT_KINDS}
    for dev in sorted(devices, key=lambda d: ((d.name or "").casefold(), d.id)):
        count = min(dev.port_count or 0, _MAX_LISTED_PORTS)
        used = {_number_key(port) for port, label in labels[dev.id].items() if _identity(label)}
        empty[dev.kind].extend(_port_out(dev, str(n)) for n in range(1, count + 1) if str(n) not in used)
    racks = {d.rack for d in all_devices if d.rack} | {r["rack"] for r in rows if r["rack"]}
    racks |= set(layouts["rack_slots.json"]) | set(layouts["rack_positions.json"])
    racks |= {v for v in layouts["rack_overrides.json"].values() if isinstance(v, str) and v.strip()}
    try:
        racks |= set(inventory_store.read_items())
    except HTTPException:
        pass  # an unreadable equipment list only hides its rack names here
    return {"servers": rows, "empty_ports": empty, "racks": sorted(racks, key=lambda r: (r.casefold(), r))}


def _choice(body, name):
    value = body.get(name)
    if value is not None and (not isinstance(value, str) or len(value) > _MAX_NAME or not _key_of(value)):
        raise HTTPException(400, "Choose a server by name.")
    return value


def _plan_move(body, devices, labels, unreadable, layouts, names, items=None, lab_racks=None):
    """Everything a move changes, computed in memory: (new labels, new layouts, response, new equipment list).
    Raises 400/404/409. items: the equipment list now (units_follow), else None; the plan then also lists the units
    that move with their servers ("units", only when there are any) and the 4th value is the list after the move
    (None when no unit moves). lab_racks (_lab_racks): a target_rack is spelled as the lab spells it and an unknown
    rack is refused (409); None takes it as it is. A removed server, as the mover or the target, is refused (409).
    The plan's "switch" lists each involved server's switch port before and after ({switch, port} or null): the
    switch_assignments.json entries follow the layout ids, so a swap or take-over changes them too."""
    if not isinstance(body.get("server"), str) or len(body["server"]) > _MAX_NAME or not _key_of(body["server"]):
        raise HTTPException(400, "Choose the server to move")
    target_server, target_ports = _choice(body, "target_server"), body.get("target_ports")
    if (target_server is None) == (target_ports is None):
        raise HTTPException(400, "Choose either a target server or target ports, not both")
    swap = body.get("swap", True)
    if not isinstance(swap, bool):
        raise HTTPException(400, "swap must be true or false")
    target_rack, target_slot = body.get("target_rack"), body.get("target_slot")
    if target_rack is not None and (not isinstance(target_rack, str) or not target_rack.strip()
                                    or len(target_rack) > _MAX_NAME):
        raise HTTPException(400, "Choose a rack name (at most 200 characters).")
    if target_slot is not None and (isinstance(target_slot, bool) or not isinstance(target_slot, int)
                                    or not 1 <= target_slot <= 999):
        raise HTTPException(400, "The slot must be a whole number from 1 to 999.")
    if target_server is not None and (target_rack is not None or target_slot is not None):
        raise HTTPException(400, "A target server brings its own rack and slot; choose a rack or slot only when moving to ports.")
    if target_rack is not None:
        target_rack = target_rack.strip()
        if lab_racks is not None:
            target_rack = _known_rack(target_rack, lab_racks, layouts)

    servers = _all_servers(devices, labels, layouts, names)
    key = _key_of(body["server"])
    mover = servers.get(key)
    if mover is None:
        raise HTTPException(404, "Server not found")
    hidden = _hidden_keys(labels)
    if key in hidden:
        raise HTTPException(409, REMOVED_SERVER.format(mover["name"]))
    # The DCIM view numbers servers without a saved U itself. Pin those numbers in every rack this move touches (the
    # mover's and target's racks, and the rack chosen), so the occupant check and the preview see them and no other
    # server's U changes. A ports-only move leaves the mover's own ids automatic: merging them could otherwise refuse
    # (two different pinned U for one id) a move that changes no position.
    units = _dcim_units(devices, labels, layouts)
    auto, dcim_rack = _automatic(units), {i: rack for rack, entries in units.items() for i in entries}
    touched = {k for k in (key, _key_of(target_server) if target_server is not None else None) if k in servers}
    plain_index = _layout_ids(layouts)
    racks = {rack for i, rack in dcim_rack.items() if _key_of(i) in touched}
    racks |= {_position(servers[k], plain_index.get(k, set()), layouts)["rack"] for k in touched}
    if target_rack is not None:
        racks.add(target_rack.strip())
    ports_only = target_server is None and target_rack is None and target_slot is None
    layouts = _with_auto_pins(layouts, auto, racks - {None}, skip={key} if ports_only else frozenset())
    index = _layout_ids(layouts)
    new_labels = {dev_id: dict(saved) for dev_id, saved in labels.items()}
    new_layouts = json.loads(json.dumps(layouts))
    involved, unplaced = [key], []

    if target_server is not None:
        tkey = _key_of(target_server)
        if tkey == key:
            raise HTTPException(400, "The server and the target server are the same")
        target = servers.get(tkey)
        if target is None:
            raise HTTPException(404, "Target server not found")
        if tkey in hidden:
            raise HTTPException(409, REMOVED_SERVER.format(target["name"]))
        involved.append(tkey)
        if swap:
            for dev, port, label in mover["ports"]:
                new_labels[dev.id][port] = _relabel(label, target["name"])
            renames = {i: _relabel(i, target["name"]).lower() for i in index.get(key, ())}
            drop = set()
        else:
            for dev, port, _ in mover["ports"]:
                _clear_port(new_labels[dev.id], dev, port)
            renames, drop = {}, index.get(key, set())
            unplaced.append(target["name"])
        for dev, port, label in target["ports"]:
            new_labels[dev.id][port] = _relabel(label, mover["name"])
        renames.update({i: _relabel(i, mover["name"]).lower() for i in index.get(tkey, ())})
        _rename_layout_ids(new_layouts, renames, drop)
    else:
        if not isinstance(target_ports, list) or not target_ports:
            raise HTTPException(400, "Choose at least one target port")
        if len(target_ports) > _MAX_TARGET_PORTS:
            raise HTTPException(400, f"Choose at most {_MAX_TARGET_PORTS} target ports")
        by_id = {dev.id: dev for dev in devices}
        chosen, seen = [], set()
        for entry in target_ports:
            port = entry.get("port") if isinstance(entry, dict) else None
            if isinstance(port, int) and not isinstance(port, bool):
                port = str(port)
            device_id = entry.get("device_id") if isinstance(entry, dict) else None
            if not isinstance(device_id, str) or not isinstance(port, str) or not port.strip():
                raise HTTPException(400, "Each target port needs a device_id and a port")
            port = port.strip()
            dev = by_id.get(device_id)
            if dev is None:
                raise HTTPException(404, "PDU or KVM not found")
            # A port is a 1-4 digit number within the device's port count, or a key the device already has.
            numbered = len(port) <= 4 and _short_number(port) and bool(dev.port_count) and 1 <= int(port) <= dev.port_count
            if port not in labels[dev.id] and not numbered:
                raise HTTPException(400, f"{dev.name} has no port {port}" if len(port) <= 16 else f"{dev.name} has no such port")
            if numbered:
                port = _saved_port_key(labels[dev.id], port)  # "01" and "1" are the same outlet
            same_port = [k for k in labels[dev.id] if k == port or (numbered and _number_key(k) == _number_key(port))]
            owner = next((o for o in (_key_of(labels[dev.id][k]) for k in same_port) if o and o != key), None)
            if owner:
                name = servers[owner]["name"]
                raise HTTPException(409, f"Port {_number_key(port)} on {dev.name} is used by {name}. "
                                         f"Choose {name} as the target to swap.")
            if (dev.id, port) not in seen:
                seen.add((dev.id, port))
                chosen.append((dev, port))
        keep = {(d.id, p) for d, p in chosen}
        for dev, port, _ in mover["ports"]:
            if (dev.id, port) not in keep:
                _clear_port(new_labels[dev.id], dev, port)
        for dev, port in chosen:
            if _key_of(labels[dev.id].get(port)) != key:
                new_labels[dev.id][port] = mover["name"]
        moved = _servers(devices, new_labels)[key]
        current_ids = _dcim_ids(moved)
        obsolete = {i for i in index.get(key, ()) if i not in current_ids}
        if obsolete:
            # The DCIM view keys positions by label, so the mover's layout entries follow its new labels. A rack
            # given here replaces the mover's rack entries and slot (and a slot alone its slot), so only conflicts
            # that survive the placement below stop the move.
            strict = set(_VALUED_LAYOUTS)
            if target_rack is not None:
                strict -= {"rack_slots.json", "rack_overrides.json"}
            elif target_slot is not None:
                strict -= {"rack_slots.json"}
            _rename_layout_ids(new_layouts, {i: current_ids[0] for i in sorted(obsolete)}, strict=strict)
        original = _position(mover, index.get(key, set()), layouts)
        if target_rack is None and target_slot is None:
            # Ports alone never move a server: a port on another rack's PDU must not change its rack or drop its U.
            after_index = _layout_ids(new_layouts)
            if original["rack"] is not None and _position(moved, after_index.get(key, set()), new_layouts) != original:
                _pin(new_layouts, current_ids, original["rack"], original["slot"])
        else:
            after_servers = _all_servers(devices, new_labels, new_layouts, names)
            after_index = _layout_ids(new_layouts)
            rack = target_rack.strip() if target_rack is not None else original["rack"]
            if rack is None:
                raise HTTPException(400, "Choose a rack for the slot")
            # Its own rack with no slot chosen keeps the U it has there; another rack without a slot has none yet.
            slot = target_slot if target_slot is not None else original["slot"] if rack == original["rack"] else None
            occupant = None
            if target_slot is not None:
                occupant = next((k for k, s in sorted(after_servers.items()) if k != key and
                                 _position(s, after_index.get(k, set()), new_layouts) == {"rack": rack, "slot": target_slot}), None)
            if occupant:
                # PDU outlets and KVM ports belong to the floor (owner, 2026-11-10). Swapping positions here would leave
                # the occupant on the mover's old floor with the outlet and KVM labels of the floor it left, and the
                # mover on a floor whose outlets still name the occupant. Only the swap with a target server rewrites
                # both floors' labels, so a move to ports goes to an empty slot only (swap true or false alike).
                name = after_servers[occupant]["name"]
                raise HTTPException(409, f"U{target_slot} in {rack} is used by {name}. Choose {name} as the target to "
                                         f"swap the two servers (their outlets and KVM ports swap too), or choose an empty slot.")
            _place(new_layouts, after_index.get(key, set()), current_ids, rack, slot)

    changes = []
    for dev in devices:
        before, after = labels[dev.id], new_labels[dev.id]
        for port in sorted(set(before) | set(after), key=_port_order):
            if before.get(port) != after.get(port):
                if dev.id in unreadable:
                    raise HTTPException(503, f"The saved port labels of {dev.name} cannot be read, so nothing was moved.")
                changes.append({"device_id": dev.id, "device_name": dev.name, "kind": dev.kind, "port": port,
                                "before": before.get(port), "after": after.get(port)})
    after_servers, after_index = _all_servers(devices, new_labels, new_layouts, names), _layout_ids(new_layouts)
    positions, switch = [], []
    for k in involved:
        name = servers[k]["name"]
        after_server = after_servers.get(k) or {"name": name, "ports": []}
        positions.append({"server": name,
                          "before": _position(servers[k], index.get(k, set()), layouts),
                          "after": _position(after_server, after_index.get(k, set()), new_layouts)})
        switch.append({"server": name,
                       "before": _switch_of(servers[k], index.get(k, set()), layouts["switch_assignments.json"]),
                       "after": _switch_of(after_server, after_index.get(k, set()),
                                           new_layouts["switch_assignments.json"])})
    plan = {"changes": changes, "positions": positions, "unplaced": unplaced, "switch": switch}
    units, items_after = ([], None) if items is None else \
        _units_following(servers, index, layouts, positions, items, body.get("unit_ids"))
    if units:
        plan["units"] = units
    # The preview's token: Apply sends it back and is refused if a fresh plan differs from what was previewed.
    plan["plan_revision"] = inventory_store.revision(plan)
    return new_labels, new_layouts, {"ok": True, **plan}, items_after


_UNIT_FLOORS = range(1, 43)   # the floors / shelves a unit can be on (unitModel.js unitU: 0 is the rack level)


def _unit_floor(item) -> int:
    """A unit's floor as the site reads it (unitModel.js unitU): a whole number 0-42 (also as text), else 0."""
    value = item.get("u") if isinstance(item, dict) else None
    if isinstance(value, str):
        value = _js_number(value) if value.strip() else math.nan
    elif isinstance(value, bool) or not isinstance(value, (int, float)):
        return 0
    if isinstance(value, float):
        if not value.is_integer():
            return 0
        value = int(value)
    return value if 0 <= value <= 42 else 0


def _unit_ids(body):
    """400 unless move-server's "unit_ids" is left out or a list of unit ids beside units_follow."""
    ids = body.get("unit_ids")
    if ids is None:
        return
    if body.get("units_follow") is not True:
        raise HTTPException(400, "unit_ids needs units_follow.")
    if not isinstance(ids, list) or not 0 < len(ids) <= _MAX_UNIT_IDS or \
            not all(isinstance(i, str) and 0 < len(i) <= _MAX_NAME for i in ids):
        raise HTTPException(400, f"unit_ids must be a list of 1 to {_MAX_UNIT_IDS} unit ids.")


def _units_following(servers, index, layouts, positions, items, only=None):
    """The units (rack items) that move with the servers of a move (owner, 2026-11-10: everything on the floor moves
    with its server), worked out as the Racks page does (serverMove.unitsMovingWith): every unit on the floor a moving
    server leaves goes to the floor it lands on, unless another server is on that floor too (then the units belong to
    that one as well). Worked out on the floors as they are now, so a swap swaps both floors' units. Returns (plan
    entries [{server, from, to, units: [{id, name}]}], the equipment list after the move, or None when no unit moves).
    only: the ids of the units that move ("unit_ids", an Undo), none beside them and all of them (409 when one is not on
    these floors any more): they came along with the server, so it takes them off a floor it shares as well."""
    def floor(place):
        return isinstance(place, dict) and isinstance(place.get("rack"), str) and type(place.get("slot")) is int \
            and place["slot"] in _UNIT_FLOORS

    before = {k: _position(s, index.get(k, set()), layouts) for k, s in servers.items()}
    moves = []
    for entry in positions:
        src, dst, key = entry["before"], entry["after"], _key_of(entry["server"])
        if src == dst or not floor(src) or not floor(dst):
            continue
        if only is None and any(other != key and place == src for other, place in before.items()):
            continue
        units = [item for item in items.get(src["rack"]) or [] if _unit_floor(item) == src["slot"]
                 and (only is None or item.get("id") in only)]
        if units:
            moves.append((entry["server"], src, dst, units))
    gone = set(only or ()) - {unit["id"] for *_, units in moves for unit in units}
    if gone:
        names = sorted(str(item.get("name") or item["id"]) for entries in items.values() for item in entries
                       if item.get("id") in gone)
        raise HTTPException(409, f"{', '.join(names) or 'A unit'} {'are' if len(names) > 1 else 'is'} not on the floor "
                                 "of its server any more. Nothing was moved.")
    if not moves:
        return [], None
    after = {rack: list(entries) for rack, entries in items.items()}
    pulled = []
    for _, src, dst, units in moves:
        ids = {unit["id"] for unit in units}
        after[src["rack"]] = [item for item in after[src["rack"]] if item.get("id") not in ids]
        pulled.extend((dst["rack"], {**unit, "u": dst["slot"]}) for unit in units)
    for rack, unit in pulled:
        after.setdefault(rack, []).append(unit)
    plan = [{"server": name, "from": dict(src), "to": dict(dst),
             "units": [{"id": unit["id"], "name": unit["name"] if isinstance(unit.get("name"), str) and unit["name"]
                        else unit["id"]} for unit in units]}
            for name, src, dst, units in moves]
    return plan, after


@router.post("/move-server", status_code=200)
async def move_server(body: dict, db: AsyncSession = Depends(get_db), _writer: None = Depends(_one_label_writer)):
    """Move a server to another server's location (swap, or take it over) or to empty ports, with its rack position.
    "swap" applies to a target server only. A move to ports never lands on a slot another server holds: that is a 409
    naming the server there, and the way to get that slot is to swap with that server (their outlets and KVM ports
    swap too), so no server is ever left on a floor with another floor's outlet and KVM labels.
    dry_run returns the same answer without writing, plus plan_revision; an Apply that sends it back is refused if
    anything changed since. Monitors and owners follow the server and are not touched. The answer's "switch" lists the
    switch port of each involved server before and after (it is part of the plan and its revision). A removed server
    (as the mover or the target) is refused (409: restore it first). "target_rack" is matched to the lab's racks
    ignoring case ("rack-05" is Rack-05); a rack the lab does not know is refused (409).

    PDU outlets and KVM ports belong to the floor (owner, 2026-11-10): the server that lands on a floor takes over its
    outlet and port, so the labels are rewritten and the PDU/KVM devices themselves never move. "rack_items"
    (optional, Apply only): {"data": the whole equipment list, "if_match": the ETag of GET /api/rack-items}, so the
    units on the floors move with their servers in the same all-or-nothing step (checked as PUT /api/rack-items checks
    it; a stale revision is 409 _ITEMS_CHANGED and nothing is written). The answer then carries the saved list as
    "rack_items" and its new ETag in "revisions". Placeholder outlet labels ("Empty", "KVM Power", "Outlet 3") are
    never kept as servers in rack_slots / rack_positions / rack_overrides: a move that writes the layout leaves them out.
    "units_follow": true lets the server work out which units go along (the plan's "units"); "unit_ids" with it names
    the only ones that do (the Undo of a move: other units may have been on that floor before).

    Order, so that a failure never leaves half a move behind: plan everything in memory; commit the port labels;
    then, holding the layout file locks with no await inside, write the changed layout files and put back the ones
    already written if any write fails; only after that (locks released) undo the labels in a second commit. No other
    layout writer can run between this move's file writes and their restore."""
    dry_run, expected_plan = body.get("dry_run", False), body.get("plan_revision")
    if not isinstance(dry_run, bool):
        raise HTTPException(400, "dry_run must be true or false")
    if expected_plan is not None and not isinstance(expected_plan, str):
        raise HTTPException(400, "plan_revision must be the token from the preview")
    units_follow = body.get("units_follow", False)
    if not isinstance(units_follow, bool):
        raise HTTPException(400, "units_follow must be true or false")
    if units_follow and body.get("rack_items") is not None:
        raise HTTPException(400, "Send either rack_items or units_follow, not both.")
    _unit_ids(body)
    items = None if dry_run else _move_items_part(body.get("rack_items"))
    devices, names = await _port_devices(db), await _monitor_names(db)
    observed = await _observed_labels(db, devices)
    saved, labels, unreadable = {}, {}, set()
    for dev in devices:
        saved[dev.id], readable = _saved_labels(dev)
        if not readable:
            unreadable.add(dev.id)
        # Names the PDU/KVM reports itself count as occupied ports and as the mover's own ports (status cache, else
        # the names of its last scheduled check: a KVM that is down now still has its ports follow the servers).
        labels[dev.id] = _effective_labels(dev, saved[dev.id], observed)
    original = {dev.id: dev.labels_json for dev in devices}
    # Layout files are replaced atomically, so this read needs no lock; the write below checks them again locked.
    layouts, present = _read_layouts(strict=True)
    # units_follow: the units on the floors move with their servers, worked out here (the Racks page sends its own
    # list in rack_items instead). The list is read without a lock; its ETag is checked again under the lock.
    items_now = inventory_store.read_items() if units_follow else None
    lab_racks = await _lab_racks(db)
    new_labels, new_layouts, result, items_after = _plan_move(body, devices, labels, unreadable, layouts, names,
                                                              items_now, lab_racks)
    result = {"ok": True, "dry_run": dry_run, **{k: v for k, v in result.items() if k != "ok"}}
    # The PDUs/KVMs of the racks this move touches whose own port names are not known now: their ports were not
    # checked (a server named only on such a device keeps its port). Not part of the plan; pages show a warning.
    racks = {place["rack"] for entry in result["positions"] for place in (entry["before"], entry["after"])
             if place.get("rack")}
    unchecked = _unchecked_ports(devices, saved, observed, racks)
    if unchecked:
        result["unchecked"] = unchecked
    if dry_run:
        change_feed.unchanged()   # a preview writes nothing: open pages need not reload
        return result
    if expected_plan is not None and expected_plan != result["plan_revision"]:
        raise HTTPException(409, "Changed since the preview. Preview again.")
    if items_after is not None:
        items = (items_after, inventory_store.revision(items_now))
    if items is not None:
        _checked_move_items(items)   # 409 / 422 / 503 now, before anything is written (checked again when written)

    # 1. The port labels. Nothing else has been written yet, so a failed commit needs only a rollback.
    changed = {}
    for dev in devices:
        if new_labels[dev.id] != labels[dev.id]:
            written = _saved_after(saved[dev.id], labels[dev.id], new_labels[dev.id])
            dev.labels_json = json.dumps(written)
            changed[dev.id] = {p for p in set(saved[dev.id]) | set(written) if saved[dev.id].get(p) != written.get(p)}
    error, cancelled = await _finish_commit(db)
    if error is not None:
        log.error("Server move was not saved (%s); no layout file was written", type(error).__name__)
        await _rollback(db)
        if cancelled:
            raise asyncio.CancelledError()
        raise HTTPException(503, _MOVE_FAILED)

    # 2. The layout files and the units, all-or-nothing (see _write_layouts).
    try:
        saved_items = _write_layouts((body, devices, labels, unreadable, names, items_now, lab_racks), layouts,
                                     present, new_labels, new_layouts, result, items)
    except BaseException as failure:
        # 3. Put the labels back as well. The files are as they were before the move, unless restoring one of them
        # failed too (_LayoutNotRestored): then the answer says so. A write or lock error otherwise reaches here as
        # the file lock's generic 503 (locked_file turns an OSError into it).
        unrestored = failure.files if isinstance(failure, _LayoutNotRestored) else []
        refused = isinstance(failure, HTTPException) and failure.detail != inventory_store.LAYOUT_SAVE_FAILED
        if isinstance(failure, Exception) and not refused:
            cause = failure.__cause__ or failure.__context__ or failure
            log.error("Server move: a rack layout file could not be written (%s); undoing the move",
                      type(cause).__name__)
        reverted, cancelled_again = await _revert_labels(db, devices, original)
        if not isinstance(failure, Exception):
            raise failure  # KeyboardInterrupt, SystemExit, CancelledError: undone as far as possible, then passed on
        if unrestored:
            detail = _MOVE_NOT_RESTORED.format(files=", ".join(unrestored))
            if not reverted:
                detail += " The port labels could not be put back either."
            raise HTTPException(503, detail) from None
        if not reverted:
            raise HTTPException(503, _MOVE_HALF_SAVED) from None
        if cancelled or cancelled_again:
            raise asyncio.CancelledError() from None
        if refused:
            raise failure  # 409 layout changed, or 503 unreadable layout file: nothing was written
        raise HTTPException(503, _MOVE_FAILED) from None
    if saved_items is not None:
        result["rack_items"] = saved_items
        result["revisions"] = {inventory_store.ITEMS_STORE: inventory_store.revision(saved_items)}
        change_feed.note("inventory")   # the units moved with their servers
    # Labels and layout files are both saved (also when only the caller went away): now the device names follow.
    result.update(await name_sync.queue(changed))
    if cancelled:
        raise asyncio.CancelledError()  # saved; only the caller went away
    return result


def _saved_after(saved: dict, before: dict, after: dict) -> dict:
    """The saved labels after a move: only ports whose shown label changed are written (a reported device name
    that the move leaves alone stays unsaved)."""
    result = dict(saved)
    for port in set(before) | set(after):
        if before.get(port) != after.get(port):
            if port in after:
                result[port] = after[port]
            else:
                result.pop(port, None)
    return result


async def _finish_commit(db):
    """Commit and wait for the outcome even if the request is cancelled meanwhile, so the layout files are kept
    exactly when the labels were saved. Returns (error or None, cancelled)."""
    commit = asyncio.ensure_future(db.commit())
    cancelled = False
    while not commit.done():
        try:
            await asyncio.shield(commit)
        except asyncio.CancelledError:
            if not commit.done():
                cancelled = True
        except Exception:
            pass
    if commit.cancelled():
        return asyncio.CancelledError(), cancelled
    return commit.exception(), cancelled


async def _rollback(db):
    try:
        await db.rollback()
    except BaseException:
        log.exception("Rollback after a failed server move did not finish")


async def _revert_labels(db, devices, original):
    """Second commit after the layout files could not be written: every port label as it was before the move.
    Returns (reverted, cancelled)."""
    for dev in devices:
        if dev.labels_json != original[dev.id]:
            dev.labels_json = original[dev.id]
    error, cancelled = await _finish_commit(db)
    if error is not None:
        log.error("Server move: the port labels could not be put back (%s)", type(error).__name__)
        await _rollback(db)
        return False, cancelled
    return True, cancelled


def _lock_layouts(stack, with_items=False):
    """The same per-file locks as the layout PUT endpoints (and the equipment list's with_items), always taken in one
    order: by path, as inventory_store.save_layouts_with_items takes them for PUT /api/rack-layout."""
    files = [(_BACKEND_DIR / fname, inventory_store.LAYOUT_SAVE_FAILED) for fname in _LAYOUT_FILES]
    if with_items:
        files.append((inventory_store.ITEMS_FILE, inventory_store.ITEMS_SAVE_FAILED))
    for path, detail in sorted(files, key=lambda f: str(f[0])):
        stack.enter_context(inventory_store.locked_file(path, detail))


# ── the units that move with a server (POST /move-server "rack_items") ──
_ITEMS_NEED = "rack_items needs the whole equipment list and the ETag of GET /api/rack-items."
_ITEMS_CHANGED = ("The units on these floors were changed in another session. Nothing was moved; check the move and "
                  "confirm again.")


def _move_items_part(part):
    """None, or {"data": {rack: [unit, ...]}, "if_match": "<ETag>"} -> (data, if_match). 400 for any other shape."""
    if part is None:
        return None
    if (not isinstance(part, dict) or not isinstance(part.get("data"), dict) or not isinstance(part.get("if_match"), str)
            or not part["if_match"]):
        raise HTTPException(400, _ITEMS_NEED)
    inventory_store.reject_non_finite(part["data"])
    return part["data"], part["if_match"]


def _checked_move_items(items):
    """The equipment list as a move saves it (the PUT /api/rack-items checks: 422 shape / U / details, 409 duplicate
    barcode, serial or MAC; each moved unit gets a "moved" history entry). 409 when it changed since its ETag."""
    payload, expected = items
    current = inventory_store.read_items()
    if expected != inventory_store.revision(current):
        raise HTTPException(409, _ITEMS_CHANGED)
    return inventory_store.checked_items(current, payload, inventory_store.MOVED_WITH_SERVER_NOTE)


_POSITION_STORES = {"rack_slots.json": "rack_slots", "rack_positions.json": "rack_positions",
                    "rack_overrides.json": "rack_overrides"}


def servers_only(name, data):
    """A placeholder outlet label ("Empty", "KVM Power", "Spare", "Outlet 3", ...) is never a server (owner,
    2026-11-10): a move leaves such keys out of rack_slots, rack_positions and rack_overrides (store names), also ones
    saved there before. Everything else, and any value of an unexpected shape, is kept as it is."""
    def server(key):
        return not isinstance(key, str) or _identity(key) is not None
    if name == "rack_overrides":
        return {key: value for key, value in data.items() if server(key)}
    if name == "rack_slots":
        return {rack: {key: u for key, u in ids.items() if server(key)} if isinstance(ids, dict) else ids
                for rack, ids in data.items()}
    if name == "rack_positions":
        return {rack: [key for key in ids if server(key)] if isinstance(ids, list) else ids
                for rack, ids in data.items()}
    return data


def _write_layouts(plan_inputs, layouts, present, new_labels, new_layouts, result, items=None):
    """Write a move's layout changes, and the units that move with it (items: (equipment list, ETag) or None), under
    the layout file locks (and the equipment list's). The locks are synchronous (they also serialize uvicorn workers),
    so nothing here awaits: a layout save waiting on one of them only waits for this function. Returns the saved
    equipment list (None without items).

    If another session saved a layout file since the plan was made, the move is planned again on the current files
    and goes ahead only when it changes exactly the same labels and positions (that other edit is kept); otherwise
    409 and nothing is written. The units are checked again here (409 _ITEMS_CHANGED when the list changed since its
    ETag). Any failure while writing, including KeyboardInterrupt or cancellation, puts back every file already
    written before the locks are released, then propagates; if a file cannot be put back, an Exception becomes
    _LayoutNotRestored naming the files (a BaseException still propagates as it is)."""
    body, devices, labels, unreadable, names, items_now, lab_racks = plan_inputs
    with ExitStack() as locks:
        _lock_layouts(locks, with_items=items is not None)
        current, current_present = _read_layouts(strict=True)
        if current != layouts or current_present != present:
            try:
                replanned_labels, new_layouts, replanned, _ = _plan_move(body, devices, labels, unreadable, current,
                                                                         names, items_now, lab_racks)
            except HTTPException as exc:
                raise HTTPException(409, _LAYOUT_CHANGED) from exc
            if replanned_labels != new_labels or replanned["plan_revision"] != result["plan_revision"]:
                raise HTTPException(409, _LAYOUT_CHANGED)
            layouts, present = current, current_present
        new_layouts = {fname: servers_only(_POSITION_STORES[fname], data) if fname in _POSITION_STORES else data
                       for fname, data in new_layouts.items()}
        saved_items = previous_items = None
        if items is not None:
            saved_items = _checked_move_items(items)
            try:
                previous_items = inventory_store.ITEMS_FILE.read_bytes()
            except FileNotFoundError:
                previous_items = None
            except OSError as exc:
                raise HTTPException(503, inventory_store.ITEMS_SAVE_FAILED) from exc
        written, items_written = [], False
        try:
            for fname in _LAYOUT_FILES:
                if new_layouts[fname] != layouts[fname]:
                    written.append(fname)
                    inventory_store.write_json(_BACKEND_DIR / fname, new_layouts[fname])
            if saved_items is not None:
                items_written = True
                inventory_store.write_items(saved_items)
        except BaseException as exc:
            unrestored = _restore_layouts(written, layouts, present)
            if items_written and not _restore_items(previous_items):
                unrestored.append(inventory_store.ITEMS_FILE.name)
            if unrestored:
                if isinstance(exc, Exception):
                    raise _LayoutNotRestored(unrestored) from exc
                log.error("Server move interrupted; rack layout files not restored: %s", ", ".join(unrestored))
            raise
    return saved_items


def _restore_items(previous):
    """Still under the locks: the equipment list's exact bytes from before the move (None: it did not exist).
    True when the file holds them afterwards."""
    path = inventory_store.ITEMS_FILE
    try:
        inventory_store._put_back(path, previous)
    except Exception as exc:  # noqa: BLE001 - checked below
        log.error("Could not restore the equipment list after a failed server move (%s)", type(exc).__name__)
    return inventory_store._holds_bytes(path, previous)


def _restore_layouts(written, layouts, present):
    """Still under the layout locks that covered the writes: put back each file the move wrote (a file it created is
    removed). Nobody else can have saved them in between. Returns the files that do not hold their content from
    before the move afterwards (a file whose own write failed and was left untouched counts as restored)."""
    failed = []
    for fname in written:
        path = _BACKEND_DIR / fname
        try:
            if fname in present:
                inventory_store.write_json(path, layouts[fname])
            else:
                path.unlink(missing_ok=True)
        except Exception as exc:
            if not _holds(path, layouts[fname] if fname in present else None):
                log.error("Could not restore %s after a failed server move (%s)", fname, type(exc).__name__)
                failed.append(fname)
    return failed


def _holds(path, expected):
    """True when the file holds exactly `expected` (None: the file does not exist)."""
    try:
        return json.loads(path.read_text(encoding="utf-8")) == expected
    except FileNotFoundError:
        return expected is None
    except (OSError, ValueError):
        return False


# ── PUT /api/rack-layout with "port_labels": a server move on the Racks page, with the floors' outlets and ports ──
MAX_LAYOUT_LABEL_DEVICES = 64
LAYOUT_LABELS_CHANGED = ("The PDU outlet or KVM port labels were changed in another session. Nothing was moved; "
                         "reload and try again.")
_LAYOUT_LABELS_FAILED = "The move could not be saved. Nothing was moved; please retry."
_LAYOUT_LABELS_HALF_SAVED = ("The move was only partly saved: the PDU outlet and KVM port labels changed but the rack "
                             "layout did not. Open the server and use Choose ports to fix its outlet and port labels.")


async def save_labels_with_layout(db, parts: dict, check, write):
    """The outlet and port labels of a server move, saved all or nothing with its rack layout part.

    PDU outlets and KVM ports belong to the floor, not to the server (owner, 2026-11-10): when servers swap floors
    or move, each one takes over the outlet and port of the floor it lands on, so the move rewrites those labels.
    `parts`: {device_id: (labels, if_match)}: each PDU/KVM's whole label map under the rules of PATCH /{id}/labels,
    with the labels_revision of GET /api/devices (Lab Manager's saved labels, never what the device reports).
    `check()` checks the layout part without writing anything; `write()` writes it all or nothing and returns its
    result. Both are synchronous: they hold the layout file locks and never await.

    Order, so that a refusal or failure never leaves half a move (as /move-server): every label revision and rule and
    the layout part are checked first (one stale revision: 409, nothing written); then the labels are committed and
    the layout part written; if that write fails, the labels are put back in a second commit. Only once both are
    saved do the changed names go to the PDUs/KVMs (device name sync). Returns (write()'s result,
    {device_id: new labels_revision}, the name sync answer fields)."""
    async with _labels_lock:
        devices, planned, changed = [], {}, {}
        for device_id, (labels, expected) in parts.items():
            dev = await db.scalar(select(Device).where(Device.id == device_id).execution_options(populate_existing=True))
            if dev is None:
                raise HTTPException(404, "PDU or KVM not found")
            if dev.kind not in _PORT_KINDS:
                raise HTTPException(422, "Only PDU outlet and KVM port labels move with a server.")
            if not _saved_labels(dev)[1]:
                raise HTTPException(503, f"The saved port labels of {dev.name} cannot be read, so nothing was moved.")
            if expected != inventory_store.revision(dev.labels):
                raise HTTPException(409, LAYOUT_LABELS_CHANGED)
            planned[dev.id], changed[dev.id] = _labels_after_patch(dev, labels)
            devices.append(dev)
        check()
        original = {dev.id: dev.labels_json for dev in devices}
        for dev in devices:
            dev.labels_json = json.dumps(planned[dev.id])
        error, cancelled = await _finish_commit(db)
        if error is not None:
            log.error("Rack layout save: the port labels were not saved (%s); nothing was written", type(error).__name__)
            await _rollback(db)
            if cancelled:
                raise asyncio.CancelledError()
            raise HTTPException(503, _LAYOUT_LABELS_FAILED)
        try:
            result = write()
        except BaseException as failure:
            reverted, cancelled_again = await _revert_labels(db, devices, original)
            # Pages that read the labels in between reload them: a refused answer counts nothing for live sync.
            await change_feed.record(("devices", "monitoring"))
            if not isinstance(failure, Exception):
                raise failure  # KeyboardInterrupt, SystemExit, CancelledError: undone as far as possible, then passed on
            if not reverted:
                raise HTTPException(503, _LAYOUT_LABELS_HALF_SAVED) from None
            if cancelled or cancelled_again:
                raise asyncio.CancelledError() from None
            raise failure  # 409 / 422 / 428 / 503 of the layout part: the labels are as they were
        names = await name_sync.queue({device_id: ports for device_id, ports in changed.items() if ports})
    if cancelled:
        raise asyncio.CancelledError()  # saved; only the caller went away
    return result, {dev.id: inventory_store.revision(planned[dev.id]) for dev in devices}, names


# ── Assistant location changes (assistant/actions/locations.py): the same planner and writer as the endpoints ──
# Each answer has the move-server shape ({ok, dry_run, changes, positions, unplaced, plan_revision}); refusals are the
# same HTTPExceptions. `expected` is the {changes, positions, unplaced} the user confirmed in the assistant's card:
# its revision is the preview's plan_revision, so anything that changed since is refused (409) and nothing is written.

_CLEAR_FAILED = "The change could not be saved. No changes were made; please retry."
_PREVIEW_CHANGED = "Changed since the preview. Preview again."
_CLEAR_LAYOUT_UNREADABLE = "A rack layout file cannot be read, so nothing was changed."


async def plan_move(db, body: dict) -> dict:
    """The POST /move-server dry-run answer, under the label writer lock."""
    async with _labels_lock:
        return await move_server({**body, "dry_run": True}, db)


async def apply_move(db, body: dict, expected: dict | None = None) -> dict:
    """POST /move-server exactly (same order, locks, restore on failure); refused when the plan is not `expected`."""
    send = {**body, "dry_run": False}
    if expected is not None:
        send["plan_revision"] = inventory_store.revision(expected)
    async with _labels_lock:
        return await move_server(send, db)


async def plan_clear(db, server: str) -> dict:
    """Clearing a server's location: every PDU outlet / KVM port it is on gets the default name (as POST
    /clear-server does); its rack layout entries are kept, so its rack position is kept (only the automatic U numbers
    of the servers drawn after it may be pinned: plan "pins")."""
    async with _labels_lock:
        return await _clear(db, server, True)


async def apply_clear(db, server: str, expected: dict | None = None) -> dict:
    async with _labels_lock:
        return await _clear(db, server, False, expected)


@router.post("/clear-server", status_code=200)
async def clear_server(body: dict, db: AsyncSession = Depends(get_db), _writer: None = Depends(_one_label_writer)):
    """Clear a server's location (Operator). Body {server, dry_run?, plan_revision?}: every PDU outlet and KVM port
    that names the server gets its default name ("Outlet N" / "Port N"), all in one save. Its rack layout entries are
    kept: the server is no longer drawn on Racks, and its saved rack place is kept for a later move. When freeing its
    automatically numbered U would move the servers drawn after it to other floors, their automatic U numbers are
    pinned in rack_slots.json ("pins": [{rack, id, slot}], part of the plan), as move-server and Remove from lab do:
    every other server stays on its floor with that floor's outlet and port. dry_run returns the plan
    ({changes, positions, unplaced}, plus "pins" when there are any) and a plan_revision and writes nothing; an Apply
    that sends the plan_revision back is refused (409) if anything changed since. A removed server is refused (409:
    restore it first). After the save the new port names go to the PDUs/KVMs (device name sync), as move-server does."""
    dry_run, expected_plan = body.get("dry_run", False), body.get("plan_revision")
    if not isinstance(dry_run, bool):
        raise HTTPException(400, "dry_run must be true or false")
    if expected_plan is not None and not isinstance(expected_plan, str):
        raise HTTPException(400, "plan_revision must be the token from the preview")
    result = await _clear(db, body.get("server"), dry_run, plan_revision=expected_plan)
    if dry_run:
        change_feed.unchanged()   # a preview writes nothing: open pages need not reload
    return result


def _freed_u_pins(key, devices, labels, new_labels, layouts):
    """[{rack, id, slot}]: the automatic U numbers clearing server `key` pins. The DCIM rack view gives a server without
    a saved U the next free U, so freeing the cleared server's automatic U would move the servers drawn after it to
    other floors, whose outlets and KVM ports are not theirs. In each rack where any other server's U would change,
    every other automatically numbered server is pinned at the U it shows now (as move-server and Remove from lab
    pin). The cleared server's own entries stay as they are; a malformed rack entry is never replaced."""
    before, after = _dcim_units(devices, labels, layouts), _dcim_units(devices, new_labels, layouts)
    slots, pins = layouts["rack_slots.json"], []
    for rack, entries in sorted(before.items()):
        if rack in slots and not isinstance(slots[rack], dict):
            continue
        auto = {i: u for i, (u, automatic) in entries.items() if automatic and _key_of(i) != key}
        if any(after.get(rack, {}).get(i, (None,))[0] != u for i, u in auto.items()):
            pins += [{"rack": rack, "id": i, "slot": u} for i, u in sorted(auto.items())]
    return pins


def _save_clear_pins(key, devices, labels, new_labels, pins):
    """Write a clear's "pins" into rack_slots.json, before its labels are saved. The layout files are read again
    strictly (an unreadable file is never overwritten: 503) and must still give the previewed pins (else 409);
    save_layouts refuses (409) when another session saved rack_slots.json in between. Returns the save_layouts entry
    that puts the file back."""
    try:
        layouts, _ = _read_layouts(strict=True)
    except HTTPException as exc:
        raise HTTPException(503, _CLEAR_LAYOUT_UNREADABLE) from exc
    if _freed_u_pins(key, devices, labels, new_labels, layouts) != pins:
        raise HTTPException(409, _PREVIEW_CHANGED)
    before = layouts["rack_slots.json"]
    after = json.loads(json.dumps(before))
    for pin in pins:
        after.setdefault(pin["rack"], {})[pin["id"]] = pin["slot"]
    path = _BACKEND_DIR / "rack_slots.json"
    saved = inventory_store.save_layouts([("rack_slots.json", path, after, inventory_store.revision(before), {})])
    return "rack_slots.json", path, before, saved["rack_slots.json"], {}


def _put_back_clear_pins(entry):
    """After a failed label commit: rack_slots.json as it was before the clear (best effort: a pin left behind only
    repeats the U number the server shows anyway)."""
    try:
        inventory_store.save_layouts([entry])
    except Exception as exc:  # noqa: BLE001 - logged; the answer is the 503 of the failed commit
        log.error("Clearing a server: the pinned U numbers could not be taken back (%s)", type(exc).__name__)


async def _clear_plan(db, server, refuse_removed: bool = True):
    """What clearing a server's ports changes, computed without writing (no lock taken: callers hold _labels_lock).
    Returns (plan, devices, saved labels, shown labels, new shown labels). The plan has "pins" (_freed_u_pins) only
    when other servers' automatic U numbers must be pinned. 400 for a name that is no server, 404 for a server on no
    port, 409 for a removed server (unless refuse_removed is False), 503 for unreadable saved labels."""
    if not isinstance(server, str) or len(server) > _MAX_NAME or not _key_of(server):
        raise HTTPException(400, "Choose the server to clear")
    devices = await _port_devices(db)
    observed = await _observed_labels(db, devices)
    saved, labels, unreadable = {}, {}, set()
    for dev in devices:
        saved[dev.id], readable = _saved_labels(dev)
        if not readable:
            unreadable.add(dev.id)
        labels[dev.id] = _effective_labels(dev, saved[dev.id], observed)
    found = _servers(devices, labels).get(_key_of(server))
    if found is None:
        raise HTTPException(404, "Server not found on any PDU or KVM port")
    if refuse_removed and _key_of(server) in _hidden_keys(labels):
        raise HTTPException(409, REMOVED_SERVER.format(found["name"]))
    new_labels = {dev_id: dict(current) for dev_id, current in labels.items()}
    for dev, port, _ in found["ports"]:
        _clear_port(new_labels[dev.id], dev, port)
    changes = []
    for dev in devices:
        before, after = labels[dev.id], new_labels[dev.id]
        for port in sorted(set(before) | set(after), key=_port_order):
            if before.get(port) != after.get(port):
                if dev.id in unreadable:
                    raise HTTPException(503, f"The saved port labels of {dev.name} cannot be read, so nothing was changed.")
                changes.append({"device_id": dev.id, "device_name": dev.name, "kind": dev.kind, "port": port,
                                "before": before.get(port), "after": after.get(port)})
    layouts, _ = _read_layouts(strict=False)   # the position shown (this change keeps it) and the U numbers drawn
    position = _position(found, _layout_ids(layouts).get(_key_of(server), set()), layouts)
    plan = {"changes": changes, "positions": [{"server": found["name"], "before": position, "after": dict(position)}],
            "unplaced": []}
    # Freeing an automatic U never moves the servers drawn after it: their U numbers are pinned (part of the plan).
    pins = _freed_u_pins(_key_of(server), devices, labels, new_labels, layouts)
    if pins:
        plan["pins"] = pins
    plan["plan_revision"] = inventory_store.revision(plan)
    return plan, devices, saved, labels, new_labels


async def _clear(db, server, dry_run: bool, expected: dict | None = None, plan_revision: str | None = None) -> dict:
    """Plan (dry_run) or apply clearing a server's ports; the caller holds _labels_lock. An Apply is refused (409)
    when the fresh plan is not `expected` (the plan itself) or its revision is not `plan_revision`. Its "pins" are
    written first (rack_slots.json; put back if the labels then fail to save), then the labels in one commit. After
    the commit the changed port names are queued for the PDUs/KVMs (name_sync) and the answer carries its fields."""
    plan, devices, saved, labels, new_labels = await _clear_plan(db, server)
    result = {"ok": True, "dry_run": dry_run, **plan}
    if dry_run:
        return result
    if expected is not None and inventory_store.revision(expected) != plan["plan_revision"]:
        raise HTTPException(409, _PREVIEW_CHANGED)
    if plan_revision is not None and plan_revision != plan["plan_revision"]:
        raise HTTPException(409, _PREVIEW_CHANGED)
    # The pinned U numbers first: a 409 / 503 there leaves everything as it was.
    pinned = _save_clear_pins(_key_of(server), devices, labels, new_labels, plan["pins"]) if plan.get("pins") else None
    changed = {}
    for dev in devices:
        if new_labels[dev.id] != labels[dev.id]:
            written = _saved_after(saved[dev.id], labels[dev.id], new_labels[dev.id])
            dev.labels_json = json.dumps(written)
            changed[dev.id] = {p for p in set(saved[dev.id]) | set(written) if saved[dev.id].get(p) != written.get(p)}
    error, cancelled = await _finish_commit(db)
    if error is not None:
        log.error("Clearing a server's ports was not saved (%s)", type(error).__name__)
        await _rollback(db)
        if pinned is not None:
            _put_back_clear_pins(pinned)
        if cancelled:
            raise asyncio.CancelledError()
        raise HTTPException(503, _CLEAR_FAILED)
    if pinned is not None:
        change_feed.note("layout")   # rack_slots.json changed too: open Racks pages and the 3D twin reload it
    # Saved (also when only the caller went away): now the device names follow.
    result.update(await name_sync.queue(changed))
    if cancelled:
        raise asyncio.CancelledError()  # saved; only the caller went away
    return result


DELETE_MOVED = ("Reload the page: PDUs, KVMs and racks are deleted from their window now, so they can be restored.")


@router.delete("/{device_id}", status_code=204)
async def delete_device(device_id: str, db: AsyncSession = Depends(get_db)):
    """Retired (v2 spec §D.5): every delete goes through POST /api/lab/delete (preview, Deleted list, Restore). A page
    still built before that answers 409 with what to do; nothing is deleted."""
    raise HTTPException(409, DELETE_MOVED)


# ── PATCH /api/devices/{id}: Edit details and Correct rack (Admin; v2 spec §D.6) ─────────────────────────────────────
RACK_ALONE = "Change the rack on its own (Correct rack…)."
CONFIRM_NAME = "Type the device name to confirm."
PATCH_NEEDS_PREVIEW = "Preview the change first (dry_run), then send its plan_revision."
PATCH_CHANGED = "The device changed since the preview. Nothing was saved; preview again."
_PATCH_TEXT_FIELDS = ("name", "ip", "model", "notes")


async def _servers_moving(db, dev, new_rack):
    """[{key, name, from, to}]: the servers whose rack changes when `dev` (a PDU or KVM) moves to `new_rack`. The rack a
    server is drawn in comes from _position: its rack override, else its first PDU's rack, else the layout files, else
    its KVM's rack, so a KVM-only server moves with its KVM."""
    from types import SimpleNamespace
    if dev.kind not in _PORT_KINDS:
        return []
    devices = await _port_devices(db)
    observed = await _observed_labels(db, devices)
    labels = {d.id: _effective_labels(d, _saved_labels(d)[0], observed) for d in devices}
    layouts, _ = _read_layouts(strict=False)
    index = _layout_ids(layouts)
    hidden = _hidden_keys(labels)
    moved = SimpleNamespace(id=dev.id, kind=dev.kind, rack=new_rack, name=dev.name)
    out = []
    for key, server in _all_servers(devices, labels, layouts, await _monitor_names(db)).items():
        if key in hidden or not any(d.id == dev.id for d, _, _ in server["ports"]):
            continue
        ids = index.get(key, set())
        before = _position(server, ids, layouts)["rack"]
        after = _position({**server, "ports": [(moved if d.id == dev.id else d, p, l) for d, p, l in server["ports"]]},
                          ids, layouts)["rack"]
        if before != after:
            out.append({"key": key, "name": server["name"], "from": before, "to": after})
    return sorted(out, key=lambda s: (s["name"].casefold(), s["key"]))


def _named_ports(dev):
    """The port numbers whose saved label is a name (not blank, not the default "Outlet N" / "Port N")."""
    return sorted(int(_number_key(p)) for p, label in _saved_labels(dev)[0].items()
                  if _short_number(_number_key(p)) and isinstance(label, str) and not _DEFAULT_OUTLET_LABEL.fullmatch(label.strip()))


def _protected_names(dev):
    """The POWER_PROTECTED_OUTLETS entries that name this PDU: ([outlet numbers], named by its name rather than its id)."""
    from ..config import get_settings
    raw = str(getattr(get_settings(), "power_protected_outlets", "") or "").strip()
    outlets, by_name = [], False
    if not raw or raw.lower() == "none":
        return outlets, by_name
    for entry in (part.strip() for part in raw.split(",")):
        ref, sep, number = entry.rpartition(":")
        ref = ref.strip()
        if not sep or ref not in (dev.id, dev.name):
            continue
        by_name = by_name or (ref == dev.name and ref != dev.id)
        if number.strip().isdigit():
            outlets.append(int(number.strip()))
    return outlets, by_name


def _runs(numbers):
    return ", ".join(f"{a}–{b}" if a != b else f"{a}" for a, b in _number_runs(numbers))


def _number_runs(numbers):
    runs = []
    for n in sorted(set(numbers)):
        if runs and n == runs[-1][1] + 1:
            runs[-1][1] = n
        else:
            runs.append([n, n])
    return runs


async def _patch_plan(db, dev, body):
    """The change a PATCH makes: {changes: [{field, before, after}], servers_moving, blockers: [text], plan_revision}.
    Raises 422 for a value that can never be saved (blank name, bad address, rack mixed with other fields)."""
    sent = body.model_dump(exclude_unset=True)
    if "kind" in sent:
        raise HTTPException(422, KIND_LOCKED)
    sent.pop("confirm_name", None)
    sent.pop("plan_revision", None)
    if "rack" in sent and len(sent) > 1:
        raise HTTPException(422, RACK_ALONE)
    if not sent:
        raise HTTPException(422, "Nothing to change.")
    noun = _KIND_NOUN.get(dev.kind, dev.kind)
    changes, blockers = [], []
    if "name" in sent:
        name = _check_name(sent["name"] or "")
        if name != dev.name:
            changes.append({"field": "name", "before": dev.name, "after": name})
            if name_key(name) != name_key(dev.name) and await name_owner(db, dev.kind, name, exclude_id=dev.id):
                blockers.append(name_taken_text(dev.kind, name))
            if dev.kind == "pdu" and _protected_names(dev)[1]:
                blockers.append(f"POWER_PROTECTED_OUTLETS names {dev.name} by its name. Change that server setting first; "
                                "after a rename the list would be invalid and block every Off and Cycle.")
    if "ip" in sent:
        ip = sent["ip"] or ""
        if ip != dev.ip:
            _check_address(ip)
            changes.append({"field": "ip", "before": dev.ip, "after": ip})
            if await db.get(PduMaintenance, dev.id, populate_existing=True):
                blockers.append("PDU is in maintenance mode; restore it first")
            try:
                await _reject_shared_address(db, dev.kind, ip, exclude_id=dev.id)
            except HTTPException as exc:
                blockers.append(str(exc.detail))
    for field in ("model", "notes"):
        if field in sent and (sent[field] or "") != (getattr(dev, field) or ""):
            changes.append({"field": field, "before": getattr(dev, field) or "", "after": sent[field] or ""})
    for field in ("username", "password"):
        if sent.get(field):   # blank keeps the stored one
            changes.append({"field": field, "before": "set" if getattr(dev, field + "_enc") else "not set", "after": "changed"})
    if "enabled" in sent and sent["enabled"] is not None and bool(sent["enabled"]) != bool(dev.enabled):
        changes.append({"field": "enabled", "before": bool(dev.enabled), "after": bool(sent["enabled"])})
    if "port_count" in sent and sent["port_count"] is not None and sent["port_count"] != (dev.port_count or 0):
        count = sent["port_count"]
        changes.append({"field": "port_count", "before": dev.port_count or 0, "after": count})
        if count > 0:
            word = "outlets" if dev.kind == "pdu" else "ports"
            one = word[:-1]
            named = [n for n in _named_ports(dev) if n > count]
            if len(named) == 1:
                blockers.append(f"{one.capitalize()} {named[0]} still carries a name; clear it first.")
            elif named:
                blockers.append(f"{word.capitalize()} {_runs(named)} still carry names; clear them first.")
            protected = [n for n in (_protected_names(dev)[0] if dev.kind == "pdu" else []) if n > count]
            if protected:
                blockers.append(f"POWER_PROTECTED_OUTLETS names {one if len(protected) == 1 else word} {_runs(protected)} "
                                f"of {dev.name}; change that setting first.")
    moving = []
    if "rack" in sent:
        rack = " ".join(str(sent["rack"] or "").split())
        if rack != (dev.rack or ""):
            changes.append({"field": "rack", "before": dev.rack or "", "after": rack})
            moving = await _servers_moving(db, dev, rack or None)
    plan = {"changes": changes, "servers_moving": moving, "blockers": blockers}
    plan["plan_revision"] = inventory_store.revision({**plan, "device": dev.id, "noun": noun})
    return plan


@router.patch("/{device_id}")
async def patch_device(device_id: str, body: DevicePatch, dry_run: bool = False, db: AsyncSession = Depends(get_db)):
    """Edit details or Correct rack (Admin). Body: {name?, ip?, username?, password?, model?, port_count?, notes?,
    enabled?} (a blank username or password keeps the stored one; kind cannot be patched), or {rack, confirm_name?} on
    its own (422 when mixed). ?dry_run=true answers {dry_run, changes, servers_moving: [{key, name, from, to}], blockers,
    plan_revision} and writes nothing. Apply needs that plan_revision (428 without it, 409 when anything changed) and
    no blockers (409). A rack change also needs confirm_name equal to the device name whenever servers move with it or
    any port carries a name (422). Locks: the label writer, then the device's maintenance lock, then the address lock.
    Answers {ok, device, changes, servers_moving}."""
    async with _labels_lock:
        async with _locked_device(device_id, db) as dev:
            async with _address_lock:
                plan = await _patch_plan(db, dev, body)
                if dry_run:
                    change_feed.unchanged()   # a preview writes nothing: open pages need not reload
                    return {"dry_run": True, **plan}
                if not body.plan_revision:
                    raise HTTPException(428, PATCH_NEEDS_PREVIEW)
                if body.plan_revision != plan["plan_revision"]:
                    raise HTTPException(409, PATCH_CHANGED)
                if plan["blockers"]:
                    raise HTTPException(409, plan["blockers"][0])
                fields = {c["field"] for c in plan["changes"]}
                if "rack" in fields and (plan["servers_moving"] or _named_ports(dev)) and \
                        (body.confirm_name or "").strip() != (dev.name or "").strip():
                    raise HTTPException(422, CONFIRM_NAME)
                sent = body.model_dump(exclude_unset=True)
                if "name" in fields:
                    dev.name = _check_name(sent["name"])
                if "ip" in fields:
                    dev.ip = sent["ip"]
                for field in ("model", "notes"):
                    if field in fields:
                        setattr(dev, field, sent[field] or "")
                if "username" in fields:
                    dev.username_enc = encrypt(sent["username"])
                if "password" in fields:
                    dev.password_enc = encrypt(sent["password"])
                if "enabled" in fields:
                    dev.enabled = bool(sent["enabled"])
                if "port_count" in fields:
                    dev.port_count = sent["port_count"]
                if "rack" in fields:
                    dev.rack = " ".join(str(sent["rack"] or "").split())
                await db.commit()
                if fields & {"ip", "username", "password", "model"}:
                    # A cached status was read from the previous address / account / model: never show it again.
                    from . import kvms, pdus
                    pdus.invalidate(device_id)
                    kvms._cache.pop(device_id, None)
    await db.refresh(dev)
    return {"ok": True, "device": DeviceOut.model_validate(dev).model_dump(),
            "changes": plan["changes"], "servers_moving": plan["servers_moving"]}


async def _get_or_404(device_id: str, db: AsyncSession) -> Device:
    result = await db.execute(select(Device).where(Device.id == device_id))
    dev = result.scalar_one_or_none()
    if not dev:
        raise HTTPException(status_code=404, detail="Device not found")
    return dev


def get_creds(dev: Device) -> tuple[str, str]:
    """Decrypt stored credentials for a device."""
    username = decrypt(dev.username_enc) if dev.username_enc else ""
    password = decrypt(dev.password_enc) if dev.password_enc else ""
    return username, password
