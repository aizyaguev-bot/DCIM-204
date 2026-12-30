"""/api/server-images: which PXE image every server has, and the images of the PXE menu (server_images.py does the work;
docs/pxe-images.md).

Everyone who is signed in reads which image a server has; an Operator also sees addresses, and has one server, all servers or
the menu read now; an Admin says where the menu is. Nothing here changes a server."""
import time

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from .. import server_images, server_use, ssh_store
from ..config import get_settings
from ..database import get_db
from ..ping_monitor import validate_host
from ..server_images import ImageState, ServerImage
from ..server_use import iso
from . import ssh
from .server_use import body_of, one_more_check, operates

router = APIRouter(prefix="/api/server-images", tags=["server images"])
MENU_TEXT_LIMIT = 300_000


def written(reading, names):
    """An argument of the installer as it stands in its log: an address without a user name or a password."""
    value = next((line.partition("=")[2] for line in reading["installer"] if line.partition("=")[0] in names), "")
    return server_images.address_only(value) or value


def told(reading, entries, operator):
    """What is known of one server. A Viewer learns the image, when it was installed, and the system."""
    if reading is None:
        return {"image": "", "how": "", "several": [], "more": 0, "installed_at": None, "os": ""}
    result = {**server_images.identify(reading, entries), "installed_at": iso(reading["installed"]), "os": reading["os"]}
    if operator:
        result |= {"kernel": reading["kernel"], "model": reading["model"], "bios": reading["bios"], "boot": reading["boot"]["mode"], "serial": (reading["hardware"].split() + ["", ""])[1],
                   "host": reading["host"], "running_since": iso(reading["since"]), "lldp": reading["lldp"],
                   "repo": written(reading, server_images.REPO) or next((where["url"] for ks in reading["kickstarts"] for where in ks["from"]), ""), "kickstart": written(reading, server_images.KICKSTART),
                   "nics": [{key: nic[key] for key in ("name", "mac", "up", "speed", "address", "main", "switch", "port", "pxe", "file")} for nic in reading["nics"]]}
    return result


def shown(server, row, entries, operator):
    """One server as the pages show it. One answer nobody thought of must not hide the other servers."""
    entry = {"name": server["name"], "read_at": iso(row.read_at) if row else None, "tried_at": iso(row.tried_at) if row else None, "reason": row.reason if row else "waiting"}
    try:
        return entry | told(server_use.loads(row.reading_json) if row else None, entries, operator)
    except Exception:
        server_images.log.exception("PXE images: what was read of a server could not be shown")
        return entry | told(None, entries, operator) | {"reason": "no_answer"}


async def answer(db, current):
    row, why_not = await server_images.state(db), await ssh_store.run_file_op(server_use.unavailable)
    operator, images, now = operates(current), server_images.images_of(row), time.time()
    rows = {image.server_key: image for image in (await db.execute(select(ServerImage))).scalars()}
    _, servers = await server_use.lab_servers(db)
    plain, entries = lambda value: server_images.address_only(value) or value, server_images.compared(images)
    public = [{"id": image["id"], "name": entry["name"], "title": image["title"], "group": image["group"],
               **({"repo": plain(image["repo"]), "kickstart": plain(image["ks"]), "changed": image["changed"], "left": image["left"]} if operator else {})} for image, entry in zip(images, entries)]
    return {"can_read": not why_not, "why_not": why_not, "reading": bool(not why_not and (row.round_wanted or row.lease_until > now)), "read_at": iso(row.round_at) if row.round_at else None,
            "servers": {server["key"]: shown(server, rows.get(server["key"]), entries, operator) for server in servers},
            "menu": {"images": public, "others": server_images.images_of(row, "others"), "reading": row.menu_until > now, "read_at": iso(row.menu_at), "tried_at": iso(row.menu_tried_at),
                     "error": row.menu_error, "pasted": bool(row.menu_text),
                     **({"from": row.menu_from, "server": row.pxe_server or server_images.repo_hosts()[1]} if operator else {})}}


def ready(why_not):
    if why_not:
        raise HTTPException(409, why_not)


@router.get("")
async def get_images(request: Request, response: Response, db: AsyncSession = Depends(get_db)):
    response.headers["Cache-Control"] = "no-store"
    if not getattr(get_settings(), "accounts_enabled", False):
        return {"can_read": False, "why_not": server_use.unavailable(), "reading": False, "read_at": None, "servers": {},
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
    if server_images.refused_now(await db.get(ServerImage, key)):
        raise HTTPException(409, "It refused the sign-in a moment ago. Try again in a few minutes.")
    one_more_check(current["user"]["id"])
    await db.rollback()             # the sign-in below must not hold the read transaction
    await server_images.read(server, await ssh_store.run_file_op(ssh_store.read_config), known, networks)
    response.headers["Cache-Control"] = "no-store"
    return await answer(db, current)


def settings_of(row):
    old, new = server_images.repo_hosts()
    return {"pxe_server": row.pxe_server, "default_server": new, "old_host": old, "new_host": new, "menu_path": row.menu_path, "menu_text": row.menu_text}


@router.get("/settings")
async def get_settings_of_images(request: Request, response: Response, db: AsyncSession = Depends(get_db)):
    ssh.principal(request, "Admin")
    response.headers["Cache-Control"] = "no-store"
    return settings_of(await server_images.state(db))


@router.put("/settings")
async def set_settings(request: Request, response: Response, db: AsyncSession = Depends(get_db)):
    ssh.principal(request, "Admin")
    body = await body_of(request, {"pxe_server", "menu_path", "menu_text"})
    row, values = await server_images.state(db), {}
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
    if any(values[field] != getattr(row, field) for field in values):
        await db.execute(update(ImageState).where(ImageState.id == 1).values(**values, **soon()))
        await db.commit()
        await ssh.event(db, request, "image_menu_changed")
        server_images.read_menu_soon()
        await db.refresh(row)
    response.headers["Cache-Control"] = "no-store"
    return settings_of(row)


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
