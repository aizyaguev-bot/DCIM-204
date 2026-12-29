"""Servers that were given to an engineer ("Assign" on the site): who has it, since when, until when, and a note.

A mark for the people of the lab: the server stands out on the map with the name on it and is not counted as free. It is
not its owner (engineers.py: whose server it is) and not who is connected to it now (server_use.py), and it changes
nothing on the server. One row per server, kept until somebody says that it came back. The person is an engineer of the
list or a name that was typed; a name that is in the list is kept as that engineer, so a rename there shows here too.

GET /api/assignments                 Viewer    {server key: {name, engineer_id, since, until, note, by, rev}}
PUT /api/assignments/{key}           Operator  {engineer_id | name, since, until, note, rev}
DELETE /api/assignments/{key}?rev=   Operator  the server came back
Both writes answer with the whole list. rev is the one the page showed (empty: it was not assigned then). When another one
is there by now they are refused with 409, so nobody takes a server away from who got it a moment ago.
The key is the server's identity (ping_monitor.server_identity), as for the owners and the monitors.
"""
from datetime import date, datetime
from uuid import uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
import unicodedata

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from sqlalchemy import ForeignKey, String, delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.orm.exc import StaleDataError

from .config import get_settings
from .database import Base, get_db
from .engineers import name_key
from .models import Engineer, PingTarget
from .ping_monitor import inventory_sources, server_identity

router = APIRouter(prefix="/api/assignments", tags=["assignments"])


class ServerAssignment(Base):
    __tablename__ = "server_assignments"
    server_key: Mapped[str] = mapped_column(String, primary_key=True)
    engineer_id: Mapped[str | None] = mapped_column(ForeignKey("engineers.id"), nullable=True)
    name: Mapped[str] = mapped_column(String, default="")               # somebody who is not in the list of engineers
    since: Mapped[str] = mapped_column(String)                          # days, "2026-12-29"
    until: Mapped[str] = mapped_column(String, default="")
    note: Mapped[str] = mapped_column(String, default="")
    given_by: Mapped[str] = mapped_column(String, default="")
    rev: Mapped[str] = mapped_column(String)
    # The writes themselves look at rev, and give the next one: of two at the same moment one is refused.
    __mapper_args__ = {"version_id_col": rev, "version_id_generator": lambda _: uuid4().hex}


def today() -> str:
    try:
        zone = ZoneInfo(getattr(get_settings(), "ping_monitor_timezone", "Asia/Jerusalem"))
    except (ZoneInfoNotFoundError, ValueError):
        zone = ZoneInfo("UTC")
    return datetime.now(zone).date().isoformat()


def one_line(value: str) -> str:
    return " ".join("".join(" " if unicodedata.category(ch).startswith(("C", "Z")) else ch for ch in value).split())


class AssignmentEdit(BaseModel):
    model_config = ConfigDict(extra="forbid")
    engineer_id: str | None = Field(default=None, max_length=64)
    name: str = Field(default="", max_length=120)
    since: date | None = None                                           # none: today
    until: date | None = None
    note: str = Field(default="", max_length=300)
    rev: str = Field(default="", max_length=64)

    @field_validator("name", "note")
    @classmethod
    def clean(cls, value):
        return one_line(value)

    @model_validator(mode="after")
    def somebody(self):
        if not self.engineer_id and not self.name:
            raise ValueError("Say who gets the server")
        return self


async def assignment_map(db) -> dict:
    rows = (await db.execute(select(ServerAssignment, Engineer).outerjoin(Engineer, Engineer.id == ServerAssignment.engineer_id))).all()
    return {row.server_key: {"name": person.name if person else row.name, "engineer_id": person.id if person else None, "since": row.since,
                             "until": row.until, "note": row.note, "by": row.given_by, "rev": row.rev} for row, person in rows}


async def renamed(db, old, new):
    """A server got another name (keys of the inventory): it is still assigned."""
    if old != new and await db.get(ServerAssignment, old) is not None:
        await db.execute(delete(ServerAssignment).where(ServerAssignment.server_key == new))
        await db.execute(update(ServerAssignment).where(ServerAssignment.server_key == old).values(server_key=new))


async def ended(db, key):
    """The server was taken out of the lab: nobody has it any more. Never commits."""
    await db.execute(delete(ServerAssignment).where(ServerAssignment.server_key == key))


async def _server(db, key):
    """The key of a server the lab knows (an outlet or a console port carries its name, or it is monitored), else 404. The
    monitor of a server that was deleted is kept, so that one is asked for by itself."""
    from .routers.removed_servers import hidden_keys                    # imported late: it imports this module
    found = server_identity(key) if len(key) <= 200 else None
    if found and found[0] not in await hidden_keys(db) and (found[0] in await inventory_sources(db) or await db.scalar(select(PingTarget.id).where(PingTarget.source_key == "server:" + found[0]))):
        return found[0]
    raise HTTPException(404, "This server is not in the lab")


async def _current(db, key, rev):
    """What is saved now, when it is what the page showed."""
    row = await db.get(ServerAssignment, key)
    if (row.rev if row else "") == rev:
        return row
    if row is None:
        raise HTTPException(409, "This server is not assigned any more. Look at it again.")
    person = await db.get(Engineer, row.engineer_id) if row.engineer_id else None
    raise HTTPException(409, f"Somebody changed this meanwhile: the server is assigned to {person.name if person else row.name} now. Look at it again.")


async def _save(db):
    try:
        await db.commit()
    except (IntegrityError, StaleDataError) as exc:
        await db.rollback()
        raise HTTPException(409, "Somebody changed this meanwhile. Look at it again.") from exc


def _by(request) -> str:
    user = (getattr(request.state, "account", None) or {}).get("user", {})
    return user.get("name") or user.get("username") or ""


@router.get("")
async def list_assignments(db: AsyncSession = Depends(get_db)):
    return await assignment_map(db)


@router.put("/{key:path}")
async def assign(key: str, body: AssignmentEdit, request: Request, db: AsyncSession = Depends(get_db)):
    key = await _server(db, key)
    row = await _current(db, key, body.rev)
    if body.engineer_id:
        person = await db.get(Engineer, body.engineer_id)
    else:
        person = await db.scalar(select(Engineer).where(Engineer.name_key == name_key(body.name), Engineer.active))
    # Somebody who left the list keeps the server until it comes back, but does not get another one.
    if body.engineer_id and (person is None or not person.active and (row is None or row.engineer_id != person.id)):
        raise HTTPException(409, "Choose an active engineer from the list")
    since = body.since.isoformat() if body.since else today()
    if body.until and body.until.isoformat() < since:
        raise HTTPException(422, "The return date is before the day the server was given")
    if row is None:
        row = ServerAssignment(server_key=key)
        db.add(row)
    row.engineer_id, row.name = (person.id, "") if person else (None, body.name)
    row.since, row.until, row.note = since, body.until.isoformat() if body.until else "", body.note
    row.given_by = _by(request)
    await _save(db)
    return await assignment_map(db)


@router.delete("/{key:path}")
async def give_back(key: str, rev: str = "", db: AsyncSession = Depends(get_db)):
    found = server_identity(key) if len(key) <= 200 else None
    row = await _current(db, found[0] if found else key, rev)
    if row is not None:
        await db.delete(row)
        await _save(db)
    return await assignment_map(db)
