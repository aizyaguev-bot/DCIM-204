import sys, os, base64, secrets, asyncio, json, time
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", ".."))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from fastapi import FastAPI, Request, HTTPException, Header, Depends
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, Response
from contextlib import asynccontextmanager
from pydantic import BaseModel, ConfigDict, Field, StrictInt
import pathlib
import re

from .database import init_db, AsyncSessionLocal, get_db
from .models import Device
from .routers import devices, device_names, pdus, pdu_maintenance, kvms, kvm_proxy, inventory, monitoring, pxe, mapping_export, ssh, serial_details
from .routers import removed_servers, lab_delete, server_images, server_use
from .ping_monitor import monitor_loop
from .alerts import alert_loop
from .server_use import use_loop
from .server_images import images_loop
from .accounts import AccountAccess, bootstrap_admin, is_health_read, router as accounts_router
from .assistant.router import router as assistant_router
from .assistant.actions import runner as action_runner
from .assistant.actions.router import router as assistant_actions_router
from . import assignments, changes, confirm, inventory_store, name_sync
from .config import get_settings, twin_enabled
from sqlalchemy import select

FRONTEND_DIST = pathlib.Path(__file__).parent.parent.parent / "frontend" / "dist"
TWIN_DIR = pathlib.Path(__file__).parent.parent.parent / "lab-twin"

_VERSION_FILE        = pathlib.Path(__file__).parent.parent / "version.txt"
_CHANGELOG_FILE      = pathlib.Path(__file__).parent.parent.parent / "CHANGELOG.md"
_RACK_POSITIONS_FILE = pathlib.Path(__file__).parent.parent / "rack_positions.json"
_RACK_SLOTS_FILE     = pathlib.Path(__file__).parent.parent / "rack_slots.json"
_SWITCH_ASSIGN_FILE  = pathlib.Path(__file__).parent.parent / "switch_assignments.json"
_RACK_OVERRIDES_FILE = pathlib.Path(__file__).parent.parent / "rack_overrides.json"
_OPT_OWNERS_FILE     = pathlib.Path(__file__).parent.parent / "opt_owners.json"
_CHILLERS_FILE       = pathlib.Path(__file__).parent.parent / "chillers.json"


async def _warm_cache():
    """Pre-fetch all device statuses on startup so first page load is instant."""
    await asyncio.sleep(2)          # let DB settle
    async with AsyncSessionLocal() as db:
        result = await db.execute(select(Device))
        devs = result.scalars().all()
    tasks = []
    for dev in devs:
        if dev.kind == "pdu":
            tasks.append(pdus._refresh_background(dev.id, dev))
        elif dev.kind == "kvm":
            tasks.append(kvms._refresh_background(dev.id, dev))
    if tasks:
        await asyncio.gather(*tasks, return_exceptions=True)


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    from .engineers import bootstrap_engineers
    await bootstrap_engineers()
    await bootstrap_admin()
    try:
        # Marks assistant actions a restart interrupted; a failure here must never stop the site from starting.
        await action_runner.recover_interrupted(AsyncSessionLocal)
    except Exception as exc:  # noqa: BLE001
        print(f"assistant actions: interrupted-job recovery skipped ({type(exc).__name__})", file=sys.stderr)
    await name_sync.start()
    warmup = asyncio.create_task(_warm_cache())
    monitor = asyncio.create_task(monitor_loop())
    alerts = asyncio.create_task(alert_loop())
    use = asyncio.create_task(use_loop())
    images = asyncio.create_task(images_loop())
    try:
        yield
    finally:
        warmup.cancel()
        monitor.cancel()
        alerts.cancel()
        use.cancel()
        images.cancel()
        await asyncio.gather(warmup, monitor, alerts, use, images, return_exceptions=True)
        await name_sync.stop()
        if pxe._runner is not None:
            await pxe._runner.aclose()  # stops PXE job loops and closes their consoles


app = FastAPI(title="Lab Manager", lifespan=lifespan)


def _validation_item(error: dict) -> dict:
    """Only loc, msg and type. A validator's own message is shown without Pydantic's "Value error, " prefix."""
    item = {key: error[key] for key in ("loc", "msg", "type") if key in error}
    if item.get("type") == "value_error" and isinstance(item.get("msg"), str):
        item["msg"] = item["msg"].removeprefix("Value error, ")
    return item


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, exc: RequestValidationError):
    """No `input` or `ctx`: a submitted value, such as a password, is never echoed back."""
    return JSONResponse({"detail": [_validation_item(error) for error in exc.errors()]}, status_code=422)


_basic_failures: dict[str, float] = {}  # client address -> time of its last wrong Basic password
_basic_lock = asyncio.Lock()            # one throttled check at a time, so pending attempts never count for each other


def _basic_password_ok(auth: str, password: str) -> bool:
    try:
        decoded = base64.b64decode(auth[6:]).decode()
        _, provided = decoded.split(":", 1)
        return secrets.compare_digest(provided, password)
    except Exception:
        return False


async def _basic_throttle(peer: str, valid: bool):
    """The maintenance password throttle's table, limit and window, per client address; a right password is refunded."""
    async with _basic_lock, AsyncSessionLocal() as db:
        try:
            digest = await confirm.reserve_attempt(db, "basic:client:" + peer)
        except HTTPException as exc:
            return JSONResponse({"detail": exc.detail}, status_code=exc.status_code, headers=exc.headers)
        if valid:
            await confirm.refund_attempt(db, digest)
    return None


@app.middleware("http")
async def basic_auth(request: Request, call_next):
    if get_settings().accounts_enabled or is_health_read(request.scope) or request.url.path == "/api/auth/status":
        return await call_next(request)
    password = get_settings().lab_manager_password
    if not password:
        return await call_next(request)
    if request.method in ("GET", "HEAD") and request.url.path in ("/api/version", "/api/changelog", "/api/rack-positions", "/api/rack-slots", "/api/switch-assignments", "/api/rack-items", "/api/rack-overrides", "/api/opt-owners", "/api/chillers"):  # public reads
        return await call_next(request)
    auth = request.headers.get("Authorization", "")
    if auth.startswith("Basic "):
        valid = _basic_password_ok(auth, password)
        peer = request.client.host if request.client else "unknown"
        now = time.monotonic()
        for key in [k for k, at in _basic_failures.items() if now - at >= confirm.FAILURE_WINDOW]:
            del _basic_failures[key]
        if not valid:
            _basic_failures[peer] = now  # marked before any await, so a concurrent right guess is throttled as well
        # Only addresses with a recent wrong password go through the throttle table.
        denied = await _basic_throttle(peer, valid) if peer in _basic_failures else None
        if denied:
            return denied
        if valid:
            return await call_next(request)
    return Response(
        status_code=401,
        headers={"WWW-Authenticate": 'Basic realm="Lab Manager"'},
        content="Unauthorized",
    )

app.add_middleware(
    CORSMiddleware,
    allow_origins=[] if get_settings().accounts_enabled else ["*"],
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["ETag"],
)
app.add_middleware(AccountAccess)
# Live sync: added last, so it is the outermost of these and counts only writes that every check let through (2xx).
app.add_middleware(changes.ChangeFeed)

# Before devices: its /name-sync/... and /{id}/device-names paths must never be read as a device id.
app.include_router(device_names.router)
app.include_router(devices.router)
app.include_router(mapping_export.router)
app.include_router(pdus.router)
app.include_router(pdu_maintenance.router)
app.include_router(kvms.router)
app.include_router(kvm_proxy.router)
app.include_router(inventory.router)
app.include_router(serial_details.router)
app.include_router(monitoring.router)
app.include_router(pxe.router)
app.include_router(server_use.router)
app.include_router(server_images.router)
app.include_router(ssh.router)
app.include_router(removed_servers.router)
app.include_router(lab_delete.router)
app.include_router(assistant_router)
app.include_router(assistant_actions_router)
app.include_router(accounts_router)
from . import engineers
app.include_router(engineers.router)
app.include_router(assignments.router)
app.include_router(changes.router)


@app.get("/api/health")
async def get_health():
    """Process liveness only; never check the database or lab here."""
    return JSONResponse({"status": "ok"}, headers={"Cache-Control": "no-store"})


@app.get("/api/version")
async def get_version():
    try:
        version = _VERSION_FILE.read_text().strip()
    except Exception:
        version = "unknown"
    return {"version": version}


@app.get("/api/changelog")
async def get_changelog():
    try:
        text = _CHANGELOG_FILE.read_text(encoding="utf-8").strip()
    except Exception:
        text = "Changelog not found."
    return {"changelog": text}


def _get_layout(path, default, response: Response):
    data = inventory_store.read_layout(path, default)
    response.headers["ETag"] = inventory_store.revision(data)
    response.headers["Cache-Control"] = "no-store"
    return data


def _save_layout(path, default, payload: dict, if_match: str | None, response: Response):
    response.headers["ETag"] = inventory_store.save_layout(path, payload, if_match, default)
    return {"ok": True}


@app.get("/api/rack-positions")
async def get_rack_positions(response: Response):
    return _get_layout(_RACK_POSITIONS_FILE, {}, response)


@app.put("/api/rack-positions")
async def save_rack_positions(payload: dict, response: Response, if_match: str | None = Header(default=None)):
    return _save_layout(_RACK_POSITIONS_FILE, {}, payload, if_match, response)


@app.get("/api/rack-slots")
async def get_rack_slots(response: Response):
    return _get_layout(_RACK_SLOTS_FILE, {}, response)

@app.put("/api/rack-slots")
async def save_rack_slots(payload: dict, response: Response, if_match: str | None = Header(default=None)):
    return _save_layout(_RACK_SLOTS_FILE, {}, payload, if_match, response)


@app.get("/api/switch-assignments")
async def get_switch_assignments(response: Response):
    return _get_layout(_SWITCH_ASSIGN_FILE, {}, response)

@app.put("/api/switch-assignments")
async def save_switch_assignments(payload: dict, response: Response, if_match: str | None = Header(default=None)):
    return _save_layout(_SWITCH_ASSIGN_FILE, {}, payload, if_match, response)


@app.get("/api/rack-items")
async def get_rack_items(response: Response):
    data = inventory_store.read_items()
    response.headers["ETag"] = inventory_store.revision(data)
    response.headers["Cache-Control"] = "no-store"
    return data

@app.put("/api/rack-items")
async def save_rack_items(payload: dict, response: Response, if_match: str | None = Header(default=None)):
    saved = inventory_store.replace_items(payload, if_match)
    response.headers["ETag"] = inventory_store.revision(saved)
    return saved


@app.get("/api/rack-overrides")
async def get_rack_overrides(response: Response):
    return _get_layout(_RACK_OVERRIDES_FILE, {}, response)

@app.put("/api/rack-overrides")
async def save_rack_overrides(payload: dict, response: Response, if_match: str | None = Header(default=None)):
    return _save_layout(_RACK_OVERRIDES_FILE, {}, payload, if_match, response)


_PORT_LABELS = "port_labels"
_PORT_LABELS_NEED = "port_labels needs each PDU/KVM's labels and the labels_revision from GET /api/devices."


# A placeholder outlet label ("Empty", "KVM Power", "Spare", "Outlet 3", ...) is never a server (owner, 2026-11-10):
# every rack-layout save, like a move-server write, leaves such keys out of rack_slots, rack_positions and
# rack_overrides. One rule for both (devices.servers_only).
_servers_only = devices.servers_only


def _port_label_parts(part):
    """{device_id: {"data": {port: label}, "if_match": labels_revision}} -> {device_id: (labels, if_match)}."""
    if not isinstance(part, dict) or not part:
        raise HTTPException(422, _PORT_LABELS_NEED)
    if len(part) > devices.MAX_LAYOUT_LABEL_DEVICES:
        raise HTTPException(422, f"A move changes the labels of at most {devices.MAX_LAYOUT_LABEL_DEVICES} PDUs and KVMs.")
    parts = {}
    for device_id, entry in part.items():
        if (not device_id or not isinstance(entry, dict) or not isinstance(entry.get("data"), dict)
                or not isinstance(entry.get("if_match"), str) or not entry["if_match"]):
            raise HTTPException(422, _PORT_LABELS_NEED)
        parts[device_id] = (entry["data"], entry["if_match"])
    return parts


@app.put("/api/rack-layout")
async def save_rack_layout(payload: dict, db=Depends(get_db)):
    """Move servers (Racks page, Digital Twin Move / swap): rack_slots, rack_positions and rack_overrides change
    together or not at all. Body: {"rack_slots": {"data": {...}, "if_match": "<ETag of GET /api/rack-slots>"},
    "rack_positions": ..., "rack_overrides": ..., "rack_items": ..., "port_labels": ...} (any non-empty subset).
    "rack_items" (optional) is the whole equipment list with the ETag of GET /api/rack-items, so the units on a
    server's floor move with it in the same step; it is checked as PUT /api/rack-items checks it (422 shape / U /
    details, 409 duplicate barcode, serial or MAC; linked barcodes and tracking history kept, each moved unit gets a
    "moved" history entry). Placeholder outlet labels ("Empty", "KVM Power", ...) are never stored as servers in the
    three layout stores (_servers_only); the revisions answered are those of what was stored.
    "port_labels" (optional): {"<PDU/KVM id>": {"data": {port: label}, "if_match": "<its labels_revision from GET
    /api/devices>"}}. Outlets and ports stay with their floors, so a swap or move rewrites their labels: each
    device's whole map under the rules of PATCH /api/devices/{id}/labels (Lab Manager's saved labels, never what a
    device reports), saved in the same all-or-nothing step (devices.save_labels_with_layout). PDU and KVM devices
    themselves (rack, side, position) are never changed here.
    A stale revision of any part is 409 and nothing is written; a failed write puts back what was already written.
    Returns the new ETag of every store, the saved equipment list as "rack_items" when it was part of the save, and
    "labels_revisions" ({device id: new labels_revision}) with the device name sync fields when port_labels was."""
    stores = {"rack_slots": (_RACK_SLOTS_FILE, {}), "rack_positions": (_RACK_POSITIONS_FILE, {}),
              "rack_overrides": (_RACK_OVERRIDES_FILE, {})}
    entries, items, labels = [], None, None
    for name, part in payload.items():
        if name == _PORT_LABELS:
            labels = _port_label_parts(part)
            continue
        if name not in stores and name != inventory_store.ITEMS_STORE:
            raise HTTPException(422, f"Unknown rack layout store: {name}")
        if not isinstance(part, dict) or not isinstance(part.get("data"), dict) or not isinstance(part.get("if_match"), str):
            raise HTTPException(422, "Each rack layout store needs its data and the if_match revision from its GET.")
        if name == inventory_store.ITEMS_STORE:
            items = (part["data"], part["if_match"])
            continue
        path, default = stores[name]
        entries.append((name, path, _servers_only(name, part["data"]), part["if_match"], default))
    if not entries and items is None and labels is None:
        raise HTTPException(422, "Nothing to save.")
    answer = {"ok": True}
    if labels is None:
        answer["revisions"], saved_items = inventory_store.save_layouts_with_items(entries, items)
    else:
        (answer["revisions"], saved_items), answer["labels_revisions"], names = await devices.save_labels_with_layout(
            db, labels, check=lambda: inventory_store.save_layouts_with_items(entries, items, check_only=True),
            write=lambda: inventory_store.save_layouts_with_items(entries, items))
        answer.update(names)
        changes.note("devices", "monitoring")   # the outlets and ports name other servers now; monitors follow
    if items is not None:
        changes.note("inventory")
        answer["rack_items"] = saved_items
    return answer


@app.get("/api/opt-owners")
async def get_opt_owners(db=Depends(get_db)):
    return await engineers.owner_map(db)

@app.put("/api/opt-owners")
async def save_opt_owners(payload: dict, db=Depends(get_db)):
    return await engineers.replace_legacy_owners(payload, db)


_CHILLERS_EMPTY = {"units": [], "connections": []}


def _account_username(request: Request):
    """The signed-in account's username for the cooling history; None without accounts (shared password or open)."""
    current = getattr(request.state, "account", None)
    return (current or {}).get("user", {}).get("username")


class ChillerRestore(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: StrictInt = Field(ge=1)


@app.get("/api/chillers")
async def get_chillers(response: Response):
    return _get_layout(_CHILLERS_FILE, _CHILLERS_EMPTY, response)

@app.put("/api/chillers")
async def save_chillers(payload: dict, request: Request, response: Response, if_match: str | None = Header(default=None)):
    """Same contract as the other layout stores (optional If-Match, 409 when stale). Units are never deleted: a payload
    that leaves out a unit id of the current document is 422 and changes nothing. The document it replaces is kept in
    chillers_history.json; a chillers.json that exists but cannot be read is 503 and is never overwritten."""
    response.headers["ETag"] = inventory_store.save_versioned(_CHILLERS_FILE, payload, if_match, _CHILLERS_EMPTY,
                                                              _account_username(request))
    return {"ok": True}

@app.get("/api/chillers/history")
async def get_chillers_history(response: Response):
    """Operator (it names who saved). Newest first: {versions: [{revision, at, by, units, action, removed, places
    [, restored_from]}]} where each version is a document a save or restore replaced; `units` is its unit count,
    `places` its units ({id, name, rack, u}) and `removed` the units that the replacing write left out (only older
    servers left units out)."""
    response.headers["Cache-Control"] = "no-store"
    history = inventory_store.read_history(_CHILLERS_FILE)
    return {"versions": [inventory_store.public_version(v) for v in reversed(history["versions"])]}

@app.post("/api/chillers/restore")
async def restore_chillers(body: ChillerRestore, request: Request, response: Response,
                           if_match: str | None = Header(default=None)):
    """Operator. If-Match is the current ETag of GET /api/chillers (428 without it, 409 when stale, 404 unknown revision).
    Writes that version as the current document, keeping every current unit the version does not hold where it is now
    (a restore never deletes a unit); the replaced document becomes a new history version, so a restore can be undone.
    Returns the written document with the new ETag."""
    document, etag = inventory_store.restore_version(_CHILLERS_FILE, body.revision, if_match, _CHILLERS_EMPTY,
                                                     _account_username(request))
    response.headers["ETag"] = etag
    response.headers["Cache-Control"] = "no-store"
    return document


_TWIN_DATA_FILE = TWIN_DIR / "lab-data.json"

@app.get("/api/twin-data")
async def get_twin_data(response: Response):
    """Digital twin inventory (lab-twin/lab-data.json), with an ETag for the twin's If-Match save."""
    return _get_layout(_TWIN_DATA_FILE, {}, response)

@app.put("/api/twin-data")
async def save_twin_data(payload: dict, response: Response, if_match: str | None = Header(default=None)):
    """Save edits made inside the twin (items, shelves, rack mapping); a stale If-Match is refused with 409.
    Hebrew stays readable in lab-data.json (ensure_ascii=False), as the file was always written."""
    response.headers["ETag"] = inventory_store.save_layout(_TWIN_DATA_FILE, payload, if_match, {}, ensure_ascii=False)
    return {"ok": True}


# Serve built React frontend if it exists
if FRONTEND_DIST.exists():
    app.mount("/assets", StaticFiles(directory=str(FRONTEND_DIST / "assets")), name="assets")
    # While the 3D twin is switched off (config.twin_enabled) its address opens the Lab page instead.
    if TWIN_DIR.exists() and twin_enabled():
        app.mount("/twin", StaticFiles(directory=str(TWIN_DIR), html=True), name="twin")
    else:
        @app.get("/twin", include_in_schema=False)
        @app.get("/twin/{rest:path}", include_in_schema=False)
        async def twin_switched_off(rest: str = ""):
            return RedirectResponse("/?tab=lab", status_code=307)

    @app.api_route("/favicon.ico", methods=["GET", "HEAD"], include_in_schema=False)
    def favicon():
        # Follow the current Vite hash even if older assets are still on disk.
        index = (FRONTEND_DIST / "index.html").read_text(encoding="utf-8")
        match = re.search(r'href="/assets/(nvidia-mark-[\w-]+\.svg)"', index)
        if match:
            icon = FRONTEND_DIST / "assets" / match[1]
            if icon.is_file():
                return FileResponse(icon, media_type="image/svg+xml", headers={"Cache-Control": "no-cache"})
        raise HTTPException(status_code=404, detail="Not found")

    @app.get("/{full_path:path}", include_in_schema=False)
    async def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not found")
        index = FRONTEND_DIST / "index.html"
        return FileResponse(str(index), headers={"Cache-Control": "no-cache, no-store, must-revalidate"})
