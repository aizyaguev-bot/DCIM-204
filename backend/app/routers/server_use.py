"""/api/ssh/use: who uses the lab servers over SSH (server_use.py has the check itself; docs/ssh-terminal.md, "SSH use").

Everyone who is signed in reads the states; an Operator also sees addresses and programs, checks now and names an address;
an Admin turns the option on and off and says which addresses are tools that do not count as use."""
import asyncio
from collections import defaultdict, deque
from contextlib import suppress
import time

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from .. import accounts, server_use, ssh_store
from ..config import get_settings
from ..database import get_db
from ..server_use import ServerUse, ServerUseAddress, ServerUseState, iso
from . import ssh

router = APIRouter(prefix="/api/ssh/use", tags=["ssh"])
OFF = "The SSH use is not checked: an Admin turns it on in the SSH settings"
FRESH_SECONDS = 15              # so new a reading is the answer to somebody who asks again
REFUSED_SECONDS = 150           # and a server that refused the sign-in is not asked again so soon, whoever wants it
CHECKS_A_MINUTE = 20            # of one user
_asked: dict[str, deque] = defaultdict(deque)


def operates(current):
    return accounts.ROLES[current["user"]["role"]] >= accounts.ROLES["Operator"]


async def answer(db, current):
    row, why_not = await server_use.option(db), await ssh_store.run_file_op(server_use.unavailable)
    now, operator, oldest = time.time(), operates(current), server_use.oldest_reading(row)
    result = {"enabled": row.enabled, "interval_minutes": row.interval_minutes, "intervals": list(server_use.INTERVALS),
              "can_check": not why_not, "why_not": why_not,
              "checking": bool(row.enabled and not why_not and (row.lease_until > now or row.next_run_at <= now)),
              "checked_at": iso(row.last_completed_at), "next_at": iso(row.next_run_at) if row.enabled and row.next_run_at else None, "servers": {}}
    if row.enabled:
        book = await server_use.address_book(db)
        rows = {use.server_key: use for use in (await db.execute(select(ServerUse))).scalars()}
        _, servers = await server_use.lab_servers(db)
        # The name goes with it: a name with a space or a dot has a key that a page cannot work out (ssh_store.slug).
        result["servers"] = {server["key"]: {"name": server["name"], **server_use.public(rows.get(server["key"]), book, operator, oldest)} for server in servers}
    return result


@router.get("")
async def get_use(request: Request, response: Response, db: AsyncSession = Depends(get_db)):
    response.headers["Cache-Control"] = "no-store"
    if not getattr(get_settings(), "accounts_enabled", False):
        return {"enabled": False, "interval_minutes": 5, "intervals": list(server_use.INTERVALS), "can_check": False,
                "why_not": server_use.unavailable(), "checking": False, "checked_at": None, "next_at": None, "servers": {}}
    return await answer(db, ssh.principal(request, "Viewer"))


async def body_of(request, fields):
    try:
        body = await request.json()
    except ValueError:
        body = None
    if not isinstance(body, dict) or not body or set(body) - fields:
        raise HTTPException(400, f"Supply {' or '.join(sorted(fields))}")
    return body


@router.put("")
async def set_use(request: Request, response: Response, db: AsyncSession = Depends(get_db)):
    current = ssh.principal(request, "Admin")
    body = await body_of(request, {"enabled", "interval_minutes"})
    row = await server_use.option(db)
    enabled, minutes = body.get("enabled", row.enabled), body.get("interval_minutes", row.interval_minutes)
    if type(enabled) is not bool:
        raise HTTPException(400, "enabled must be true or false")
    if type(minutes) is not int or minutes not in server_use.INTERVALS:
        raise HTTPException(400, "The interval must be one of " + ", ".join(map(str, server_use.INTERVALS)) + " minutes")
    if enabled and not row.enabled:
        why_not = await ssh_store.run_file_op(server_use.unavailable)
        if why_not:
            raise HTTPException(409, why_not)
    turned, changed = enabled != row.enabled, minutes != row.interval_minutes
    values = {"enabled": enabled, "interval_minutes": minutes}
    if enabled and turned:              # what was read before it was turned off is no answer today
        values["next_run_at"] = 0.0
        await db.execute(update(ServerUse).values(state="unknown", reason="waiting", since=None, checked_at=None, reading_json="", retry_at=0.0))
    elif enabled and changed:
        values["next_run_at"] = min(row.next_run_at, time.time() + minutes * 60)
    await db.execute(update(ServerUseState).where(ServerUseState.id == 1).values(**values))
    await db.commit()
    await db.refresh(row)
    if turned or changed:
        await ssh.event(db, request, ("use_check_on" if enabled else "use_check_off") if turned else "use_check_changed")
    server_use.wake()
    response.headers["Cache-Control"] = "no-store"
    return await answer(db, current)


@router.post("/check")
async def check_all(request: Request, db: AsyncSession = Depends(get_db)):
    ssh.principal(request, "Operator")
    if not (await server_use.option(db)).enabled:
        raise HTTPException(409, OFF)
    await db.execute(update(ServerUseState).where(ServerUseState.id == 1).values(next_run_at=0.0))
    # Somebody asks for it: also the servers that are left alone for an hour are tried again.
    await db.execute(update(ServerUse).where(ServerUse.retry_at > 0, ServerUse.checked_at < time.time() - REFUSED_SECONDS).values(retry_at=0.0))
    await db.commit()
    server_use.wake()
    return {"started": True}


def one_more_check(user):
    """Every check is a sign-in on a server: one user starts only so many a minute."""
    now, mine = time.monotonic(), _asked[user]
    while mine and mine[0] <= now - 60:
        mine.popleft()
    if len(mine) >= CHECKS_A_MINUTE:
        raise HTTPException(429, "Too many checks in one minute. Try again shortly.")
    mine.append(now)


@router.post("/{key}/check")
async def check_one(key: str, request: Request, db: AsyncSession = Depends(get_db)):
    current = ssh.principal(request, "Operator")
    if not (await server_use.option(db)).enabled:
        raise HTTPException(409, OFF)
    why_not = await ssh_store.run_file_op(server_use.unavailable)
    if why_not:
        raise HTTPException(409, why_not)
    known, servers = await server_use.lab_servers(db)
    server, networks = ssh.server_in(servers, key), await ssh.lab_networks(db)
    row = await db.get(ServerUse, key)
    refused, again_at = row is not None and row.retry_at > 0, None
    if row is None or not 0 <= time.time() - (row.checked_at or 0) < (REFUSED_SECONDS if refused else FRESH_SECONDS):
        one_more_check(current["user"]["id"])
        await db.rollback()         # the sign-in below must not hold the read transaction
        config = await ssh_store.run_file_op(ssh_store.read_config)
        await server_use.check(server, config, known, networks)
        with suppress(asyncio.TimeoutError):
            await asyncio.wait_for(server_use.name_addresses(), 10)
        row = await db.get(ServerUse, key, populate_existing=True)
    elif refused:                   # not asked: whoever has just put it right must not read that it was refused again
        again_at = iso(row.checked_at + REFUSED_SECONDS)
    return {"server": {"name": server["name"], **server_use.public(row, await server_use.address_book(db), operates(current))}, "again_at": again_at}


async def address_rows(db, only=None):
    book, oldest = await server_use.address_book(db), server_use.oldest_reading(await server_use.option(db))
    places = {}
    for row in (await db.execute(select(ServerUse).where(ServerUse.state != "unknown", ServerUse.checked_at >= oldest))).scalars():
        for address in {c["address"] for c in (server_use.loads(row.reading_json) or {}).get("connections", [])}:
            places.setdefault(address, []).append(row.server_key)
    rows = [entry for entry in book.values() if only is None or entry.address == only]
    guesses = await server_use.suggestions(db, [entry.address for entry in rows if not entry.name])
    return [{"address": entry.address, "host": entry.host, "name": entry.name, "suggested": guesses.get(entry.address, ""), "counts": entry.counts,
             "first_seen": iso(entry.first_seen), "last_seen": iso(entry.last_seen), "servers": sorted(places.get(entry.address, []))}
            for entry in sorted(rows, key=lambda entry: -entry.last_seen)]


@router.get("/addresses")
async def get_addresses(request: Request, response: Response, db: AsyncSession = Depends(get_db)):
    ssh.principal(request, "Operator")
    response.headers["Cache-Control"] = "no-store"
    return {"addresses": await address_rows(db)}


@router.put("/addresses")
async def set_address(request: Request, response: Response, db: AsyncSession = Depends(get_db)):
    current = ssh.principal(request, "Operator")
    body = await body_of(request, {"address", "name", "counts"})
    if "counts" in body:
        ssh.principal(request, "Admin")
        if type(body["counts"]) is not bool:
            raise HTTPException(400, "counts must be true or false")
    if not set(body) & {"name", "counts"}:
        raise HTTPException(400, "Supply name or counts")
    address = server_use.canonical(body.get("address"))
    entry = await db.get(ServerUseAddress, address) if address else None
    if entry is None:
        raise HTTPException(404, "Nobody has connected from this address")
    named = "name" in body and server_use.clean_name(body["name"]) != entry.name
    switched = "counts" in body and body["counts"] != entry.counts
    if named:
        entry.name = server_use.clean_name(body["name"])
    if switched:
        entry.counts = body["counts"]
    await db.commit()
    if switched:
        await server_use.rework(db)
    if named or switched:
        await ssh.event(db, request, "use_address_changed" if switched else "use_address_named", host=address)
    response.headers["Cache-Control"] = "no-store"
    return {"address": (await address_rows(db, only=address))[0]}
