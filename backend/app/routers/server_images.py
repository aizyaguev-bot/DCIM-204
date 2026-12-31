"""/api/server-images: which PXE image every server has, the images of the PXE menu, and burning one (server_images.py does
the work; docs/pxe-images.md).

Everyone who is signed in reads which image a server has; an Operator also sees addresses, reads a server now and burns an
image on a server an Admin named for it, with the server's name and the own password; an Admin says where the menu is and
which servers may be burnt."""
import json
import re
import time
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from .. import assignments, server_images, server_use, ssh_store
from ..config import get_settings
from ..database import get_db
from ..ping_monitor import validate_host
from ..server_images import BEFORE_RESTART, ImageBurn, ImageState, ServerImage
from ..server_use import iso
from . import ssh
from .server_use import body_of, one_more_check, operates

router = APIRouter(prefix="/api/server-images", tags=["server images"])
MENU_TEXT_LIMIT = 300_000
SHOWN_BURNS = 30
WHY = {"variables": "it uses values only the PXE server knows", "no_kickstart": "it has no kickstart file, so the installer would wait for somebody at the screen",
       "unsafe": "its arguments hold characters the site does not pass on", "address": "its repository or its kickstart file is not an http address",
       "two_disks": "its installer starts with more than one file (initrd)", "some": "the PXE menu has it only for some servers", "older": "an earlier version of the site read the menu. Have it read again"}
ALTHOUGH = re.compile(r"used|assigned:[A-Za-z0-9-]{0,64}")
SYSTEM = ("seen", "kernel", "host", "running_since", "repo", "kickstart")       # what a server says of its system, not of the computer


def written(reading, names):
    """An argument of the installer as it stands in its log: an address without a user name or a password."""
    value = next((line.partition("=")[2] for line in reading["installer"] if line.partition("=")[0] in names), "")
    return server_images.address_only(value) or value


def told(reading, entries, burns, operator):
    """What is known of one server. A Viewer learns the image, when it was installed, and the system."""
    if reading is None:
        return {"image": "", "how": "", "several": [], "more": 0, "installed_at": None, "os": ""}
    result = {**server_images.identify(reading, entries, burns), "installed_at": iso(reading["installed"]), "os": reading["os"]}
    burn = server_images.said_by(burns, reading)
    if burn is not None:
        result["installed_at"] = iso(burn.ended_at)
    if operator:
        result |= {"kernel": reading["kernel"], "model": reading["model"], "bios": reading["bios"], "boot": reading["boot"]["mode"], "serial": (reading["hardware"].split() + ["", ""])[1],
                   "host": reading["host"], "running_since": iso(reading["since"]), "lldp": reading["lldp"], "seen": server_images.seen_of(reading),
                   "repo": written(reading, server_images.REPO) or next((where["url"] for ks in reading["kickstarts"] for where in ks["from"]), ""), "kickstart": written(reading, server_images.KICKSTART),
                   "nics": [{key: nic[key] for key in ("name", "mac", "up", "speed", "address", "main", "switch", "port", "pxe", "file")} for nic in reading["nics"]]}
    return result


def shown(server, row, entries, burns, operator):
    """One server as the pages show it. One answer nobody thought of must not hide the other servers."""
    entry = {"name": server["name"], "read_at": iso(row.read_at) if row else None, "tried_at": iso(row.tried_at) if row else None, "reason": row.reason if row else "waiting"}
    try:
        entry |= told(server_use.loads(row.reading_json) if row else None, entries, burns, operator)
    except Exception:
        server_images.log.exception("PXE images: what was read of a server could not be shown")
        entry |= told(None, entries, burns, operator) | {"reason": "no_answer"}
    # The newest burn that restarted it into an installer: what was read before that is not of the system it has now.
    # One that was never read may be another server with the name of the one that was burnt.
    since = next((burn for burn in burns if burn.restart_at and burn.state != "failed"), None)
    if since is not None and row is not None and row.read_at and since.restart_at > row.read_at:
        entry = {name: value for name, value in entry.items() if name not in SYSTEM} | {"before_burn": True}
        if since.state == "done":                   # the new system could not be read yet: the burn itself is what is known
            entry |= {"image": since.title, "how": "burnt", "several": [], "more": 0, "installed_at": iso(since.ended_at), "os": ""}
        elif since.active_key is not None:
            entry |= {"installed_at": None, "os": ""}
    return entry


def elsewhere(burn, row, now):
    """Whether another computer has the name of the one that a burn left something on, since a day at least. Nothing is said of
    this one then, and it is said again when the first one is back."""
    reading, before = server_use.loads(row.reading_json) if row else None, server_use.loads(burn.before_json) or {}
    return bool(reading and server_images.another_computer(before, reading) and before.get("disk") and reading["disk"] and before["disk"] != reading["disk"]
                and burn.ended_at and burn.ended_at < now - 24 * 3600)


def burn_of(burn, operator):
    entry = {"id": burn.id, "server": burn.server_key, "name": burn.name, "image": burn.title, "state": burn.state, "reason": burn.reason, "by": burn.by_name or burn.by,
             "started_at": iso(burn.started_at), "restart_at": iso(burn.restart_at), "ended_at": iso(burn.ended_at), "can_cancel": burn.state in BEFORE_RESTART,
             "busy": burn.active_key is not None, "left": burn.left if burn.active_key is None else 0}
    return entry | ({"detail": burn.detail} if operator else {})


async def answer(db, current):
    row, why_not = await server_images.state(db), await ssh_store.run_file_op(server_use.unavailable)
    operator, images, now = operates(current), server_images.images_of(row), time.time()
    rows = {image.server_key: image for image in (await db.execute(select(ServerImage))).scalars()}
    burns = (await db.execute(select(ImageBurn).order_by(ImageBurn.started_at.desc()))).scalars().all()
    of_server = {}
    for burn in burns:
        of_server.setdefault(burn.server_key, []).append(burn)
    _, servers = await server_use.lab_servers(db)
    allowed, given = server_images.burnable(row, servers), await assignments.assignment_map(db) if operator else {}
    plain, entries = lambda value: server_images.address_only(value) or value, server_images.compared(images)
    own = lambda image: list(filter(None, map(server_images.place, (image["kernel"], *image["initrd"][:1]))))
    public = [{"id": image["id"], "name": entry["name"], "title": image["title"], "group": image["group"], "why": image["why"], "on": image["on"],
               **({"repo": plain(image["repo"]), "kickstart": plain(image["ks"]), "changed": image["changed"], "left": image["left"], "files": own(image), "args": [server_images.told_argument(word) for word in image["args"]]}
                  if operator else {})} for image, entry in zip(images, entries)]
    told_burns = [burn_of(burn, operator) | ({"left": 0} if burn.left and elsewhere(burn, rows.get(burn.server_key), now) else {}) for burn in burns]
    has = lambda server: {name: found[name] for name in ("name", "rev")} if (found := server_images.given_to(given, server)) else None

    def of(server):
        """assigned: as a burn will see it, so that the dialog can say to whom."""
        return {**shown(server, rows.get(server["key"]), entries, of_server.get(server["key"], []), operator), "burnable": server["key"] in allowed, **({"assigned": has(server)} if operator else {})}
    return {"can_read": not why_not, "why_not": why_not, "reading": bool(not why_not and (row.round_wanted or row.lease_until > now)), "read_at": iso(row.round_at) if row.round_at else None,
            "servers": {server["key"]: of(server) for server in servers},
            "menu": {"images": public, "others": server_images.images_of(row, "others"), "reading": row.menu_until > now, "read_at": iso(row.menu_at), "tried_at": iso(row.menu_tried_at),
                     "error": row.menu_error, "pasted": bool(row.menu_text),
                     **({"from": row.menu_from, "server": row.pxe_server or server_images.repo_hosts()[1]} if operator else {})},
            "burns": [burn for n, burn in enumerate(told_burns) if n < SHOWN_BURNS or burn["busy"] or burn["left"]]}


def ready(why_not):
    if why_not:
        raise HTTPException(409, why_not)


@router.get("")
async def get_images(request: Request, response: Response, db: AsyncSession = Depends(get_db)):
    response.headers["Cache-Control"] = "no-store"
    if not getattr(get_settings(), "accounts_enabled", False):
        return {"can_read": False, "why_not": server_use.unavailable(), "reading": False, "read_at": None, "servers": {}, "burns": [],
                "menu": {"images": [], "others": [], "reading": False, "read_at": None, "tried_at": None, "error": "", "pasted": False}}
    return await answer(db, ssh.principal(request, "Viewer"))


@router.post("/read")
async def read_all(request: Request, db: AsyncSession = Depends(get_db)):
    """Read every server and the menu again; the loop does it, the pages are told when it is done."""
    ssh.principal(request, "Operator")
    ready(await ssh_store.run_file_op(server_use.unavailable))
    await server_images.state(db)
    await db.execute(update(ImageState).where(ImageState.id == 1).values(round_wanted=1))
    await db.commit()
    server_images.wake()
    return {"started": True}


@router.post("/{key}/read")
async def read_one(key: str, request: Request, response: Response, db: AsyncSession = Depends(get_db)):
    current = ssh.principal(request, "Operator")
    ready(await ssh_store.run_file_op(server_use.unavailable))
    known, servers = await server_use.lab_servers(db)
    server, networks = ssh.server_in(servers, key), await ssh.lab_networks(db)
    if await db.scalar(select(ImageBurn.id).where(ImageBurn.active_key == key)):
        raise HTTPException(409, "An image is being burnt on this server. The site reads it when that ends.")
    if server_images.refused_now(await db.get(ServerImage, key)):
        raise HTTPException(409, "It refused the sign-in a moment ago. Try again in a few minutes.")
    one_more_check(current["user"]["id"])
    await db.rollback()             # the sign-in below must not hold the read transaction
    await server_images.read(server, await ssh_store.run_file_op(ssh_store.read_config), known, networks)
    response.headers["Cache-Control"] = "no-store"
    return await answer(db, current)


def settings_of(row, servers):
    """addresses: of every server. burn_servers: of those that may be burnt; an Admin's word counts for the address they saw."""
    old, new, allowed, addresses = *server_images.repo_hosts(), server_images.burnable(row, servers), {server["key"]: server["host"] for server in servers}
    return {"pxe_server": row.pxe_server, "default_server": new, "old_host": old, "new_host": new, "menu_path": row.menu_path, "menu_text": row.menu_text,
            "burn_servers": {key: host for key, host in addresses.items() if key in allowed}, "addresses": addresses}


@router.get("/settings")
async def get_settings_of_images(request: Request, response: Response, db: AsyncSession = Depends(get_db)):
    ssh.principal(request, "Admin")
    response.headers["Cache-Control"] = "no-store"
    row = await server_images.state(db)
    return settings_of(row, (await server_use.lab_servers(db))[1])


@router.put("/settings")
async def set_settings(request: Request, response: Response, db: AsyncSession = Depends(get_db)):
    ssh.principal(request, "Admin")
    body = await body_of(request, {"pxe_server", "menu_path", "menu_text", "burn_servers"})
    row, values = await server_images.state(db), {}
    _, servers = await server_use.lab_servers(db)
    for field, limit in (("pxe_server", 253), ("menu_path", 300), ("menu_text", MENU_TEXT_LIMIT)):
        if field in body and (not isinstance(body[field], str) or len(body[field]) > limit):
            raise HTTPException(400, "The menu is too long" if field == "menu_text" else f"{field} must be a text of at most {limit} characters")
    if "pxe_server" in body:
        try:
            values["pxe_server"] = validate_host(body["pxe_server"].strip()) if body["pxe_server"].strip() else ""
        except ValueError:
            raise HTTPException(400, "The PXE server must be an address or a host name") from None
    if "menu_path" in body:
        values["menu_path"] = server_images.place(body["menu_path"]) if body["menu_path"].strip() else ""
        if body["menu_path"].strip() and not values["menu_path"]:
            raise HTTPException(400, "The place of the menu must be a path on the PXE server, such as grub/grub.cfg")
    if "menu_text" in body:
        values["menu_text"] = body["menu_text"].strip()
        if values["menu_text"] and not (await server_images.parsed(values["menu_text"]))[0]:
            raise HTTPException(400, "No image was found in this text. Paste the whole grub.cfg of the PXE server.")
    if "burn_servers" in body:
        hosts, named = {server["key"]: server for server in servers}, body["burn_servers"]
        if not isinstance(named, dict) or not all(key in hosts and isinstance(host, str) for key, host in named.items()):
            raise HTTPException(400, "burn_servers must be servers of the lab, each with its address")
        if moved := next((hosts[key]["name"] for key, host in named.items() if hosts[key]["host"] != host), ""):
            raise HTTPException(409, f"The address of {moved} changed since this page was opened. Look at it again.")
        values["burn_json"] = json.dumps(dict(sorted(named.items())))
    changed = {field for field in values if values[field] != getattr(row, field)}
    if changed:
        menu = changed - {"burn_json"}
        await db.execute(update(ImageState).where(ImageState.id == 1).values(**values, **(soon() if menu else {})))
        await db.commit()
        if menu:
            await ssh.event(db, request, "image_menu_changed")
            server_images.read_menu_soon()
        if "burn_json" in changed:
            await ssh.event(db, request, "burn_servers_changed")
        await db.refresh(row)
    response.headers["Cache-Control"] = "no-store"
    return settings_of(row, servers)


def soon():
    return {"menu_until": time.time() + server_images.MENU_SECONDS + server_images.SUM_SECONDS}


@router.post("/menu")
async def read_menu(request: Request, db: AsyncSession = Depends(get_db)):
    """Read the menu again. It may take minutes when the PXE server is silent: the pages are told when it is done."""
    current, row = ssh.principal(request, "Operator"), await server_images.state(db)
    if not row.menu_until > time.time():            # one that is under way does it
        one_more_check(current["user"]["id"])
        await db.execute(update(ImageState).where(ImageState.id == 1).values(**soon()))
        await db.commit()
        server_images.read_menu_soon()
    return {"started": True}


async def in_the_way(db, server):
    """Who has the server ("assigned:" and which assignment that is) or works on it ("used"), as far as the site knows: the burn
    asks once more on the server itself."""
    given = server_images.given_to(await assignments.assignment_map(db), server)
    row, option = await db.get(server_use.ServerUse, server["key"]), await db.get(server_use.ServerUseState, 1)
    used = option is not None and option.enabled and row is not None and row.state in ("in_use", "running") and (row.checked_at or 0) >= server_use.oldest_reading(option)
    return {**({f"assigned:{given['rev']}": f"it is assigned to {given['name']}"} if given else {}), **({"used": "somebody uses it"} if used else {})}


@router.post("/{key}/burn")
async def burn(key: str, request: Request, response: Response, db: AsyncSession = Depends(get_db)):
    current = ssh.principal(request, "Operator")
    ssh.enabled()
    ready(await ssh_store.run_file_op(server_use.unavailable))
    body = await ssh.reconfirm(request, db)
    if (set(body) != {"image", "name", "seen", "although"} or not all(isinstance(body[field], str) for field in ("image", "name", "seen"))
            or not isinstance(body["although"], list) or not all(isinstance(what, str) and ALTHOUGH.fullmatch(what) for what in body["although"])):
        raise HTTPException(400, "Supply image, name, seen and although")
    known, servers = await server_use.lab_servers(db)
    server, row = ssh.server_in(servers, key), await server_images.state(db)
    if key not in server_images.burnable(row, servers):
        raise HTTPException(403, "An Admin has not allowed burning on this server")
    if body["name"].strip().casefold() != server["name"].casefold():
        raise HTTPException(400, f"Type the name of the server: {server['name']}")
    # What the dialog showed is what is erased: just that must have been read last, and answer when the burn begins.
    last = await db.get(ServerImage, key)
    seen = server_images.seen_of(server_use.loads(last.reading_json) if last else None)
    if not seen:
        raise HTTPException(409, "Which computer this is was not read yet. Have the server read again; its SSH user must be root.")
    if body["seen"] != seen:
        raise HTTPException(409, "Another computer or another system was read there since this page was shown. Look at what is on it now, then burn it.")
    images = server_images.images_of(row)
    image, title = next((found for found in zip(images, server_images.names_of(images)) if found[0]["id"] == body["image"]), (None, ""))
    if image is None:
        raise HTTPException(409, "The PXE menu changed meanwhile. Choose the image again.")
    if image["why"]:
        raise HTTPException(409, f"This image cannot be burnt from the site: {WHY.get(image['why'], image['why'])}.")
    if image["on"] not in ("", server_use.loads(last.reading_json)["boot"]["mode"]):
        raise HTTPException(409, f"The PXE menu has this image only for servers that start with {image['on'].upper()}.")
    config = await ssh_store.run_file_op(ssh_store.read_config)
    ssh.approved_host(server, config, ssh.blocked_hosts(config, known))
    if way := [said for what, said in (await in_the_way(db, server)).items() if what not in body["although"]]:
        raise HTTPException(409, f"Nothing was done: {' and '.join(way)}. Say that it may be erased all the same.")
    if await db.scalar(select(func.count()).select_from(ImageBurn).where(ImageBurn.active_key.is_not(None))) >= server_images.MAX_BURNS:
        raise HTTPException(409, f"{server_images.MAX_BURNS} servers are being burnt now. Wait until one of them is done.")
    user = current["user"]
    db.add(ImageBurn(id=uuid4().hex, active_key=key, server_key=key, name=server["name"], host=server["host"], title=title, entry_json=json.dumps(image), by=user["username"],
                     by_name=user.get("name") or user["username"], although=" ".join(sorted(set(body["although"]))), state="checking", reason="", detail="", left=0,
                     before_json=json.dumps({"seen": seen}), after_json="{}", started_at=time.time(), lease_owner="", lease_until=0.0))
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, "An image is already being burnt on this server") from None
    await ssh.event(db, request, "burn_started", key, server["host"])
    server_images.wake()
    response.headers["Cache-Control"] = "no-store"
    return await answer(db, current)


@router.post("/{key}/burn/cancel")
async def cancel(key: str, request: Request, response: Response, db: AsyncSession = Depends(get_db)):
    current = ssh.principal(request, "Operator")
    # active_key stays until what was prepared on the server is taken back (Burning.cancelled).
    done = (await db.execute(update(ImageBurn).where(ImageBurn.active_key == key, ImageBurn.state.in_(BEFORE_RESTART)).values(state="cancelled", ended_at=time.time()))).rowcount
    await db.commit()
    if not done:
        raise HTTPException(409, "It cannot be stopped any more: the server was told to restart, or the burn has ended")
    await ssh.event(db, request, "burn_cancelled", key)
    server_images.wake()
    response.headers["Cache-Control"] = "no-store"
    return await answer(db, current)
