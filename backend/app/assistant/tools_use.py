"""Who uses the servers over SSH and which are free: the last answers of the option "SSH use" (app/server_use.py), and
which servers were given to an engineer (app/assignments.py): such a server is not free, whoever is connected to it.

Reads what the last round kept and contacts no server. The person who asks learns what the site shows them:
server_use.public() leaves a Viewer no address and no program. A server that was not read is unknown, never free.
"""
from __future__ import annotations

from collections import Counter

from sqlalchemy import select
from sqlalchemy.exc import OperationalError

from .. import server_use
from ..assignments import assignment_map
from .contracts import Source, ToolContext, ToolError, ToolResult, ToolSpec, age, iso
from .tools_status import _argument, _cap_lists, _guard, _key, _safe

STATES = ("in_use", "running", "idle", "free", "unknown")
OFF = ("The check who uses the servers over SSH is off (an Admin turns it on in Admin, SSH, SSH use), so it is not known "
       "who uses a server, what runs on it or whether it is free.")
CAVEATS = ["People sign in with the same account: somebody is known only by the address (a VM) the connection comes from."]


def _source(ctx, status="ok", at=None, note=""):
    return Source("server_use", "SSH use", "server_use", iso(at), age(at, ctx.now), status, note)


def _given(entry) -> dict:
    return {"to": entry["name"], **{key: entry[key] for key in ("since", "until", "note") if entry[key]}}


async def read_use(db, settings, operator: bool, now: float) -> tuple[server_use.ServerUseState | None, list[dict]]:
    """The option when it is on, and every server as the site shows it to this person; (None, []) while it is off."""
    option = await db.get(server_use.ServerUseState, 1)
    if option is None or not option.enabled or not getattr(settings, "accounts_enabled", False):
        return None, []
    rows = {row.server_key: row for row in (await db.execute(select(server_use.ServerUse))).scalars()}
    book, (_, servers), entries, given = await server_use.address_book(db), await server_use.lab_servers(db), [], await assignment_map(db)
    for item in servers:
        said = server_use.public(rows.get(item["key"]), book, operator, server_use.oldest_reading(option, now), now)
        entries.append({"id": _key(item["name"]) or item["key"], "label": item["name"],
                        **{key: value for key, value in said.items() if value not in (None, "", [], 0, False)},
                        **({"assigned": _given(given[_key(item["name"])])} if _key(item["name"]) in given else {})})
    return option, entries


async def list_server_use(ctx: ToolContext, state: str | None = None, server: str | None = None) -> ToolResult:
    _guard(ctx)
    if state is not None and state not in STATES:
        raise ToolError("state must be one of " + ", ".join(STATES) + ".")
    wanted = None if server is None else _argument(server, "server").casefold().removeprefix("server:")
    try:
        async with ctx.session_factory() as db:
            option, entries = await read_use(db, ctx.settings, ctx.principal.allows("Operator"), ctx.now)
            given = [{"id": key, **_given(entry)} for key, entry in sorted((await assignment_map(db)).items())]
    except OperationalError:
        note = "Source temporarily unavailable; it is not known which servers are free."
        return ToolResult({"enabled": None, "servers": []}, [_source(ctx, "unavailable", note=note)], [note])
    if option is None:
        return ToolResult({"enabled": False, "servers": [], **({"assigned": given[:200]} if given else {})}, [_source(ctx, "disabled", note=OFF)], [OFF])
    at = option.last_completed_at
    late = at is None or at < server_use.oldest_reading(option, ctx.now)
    ready = [entry for entry in entries if not (entry["state"] == "free" and "assigned" in entry)]       # given to somebody: not free
    counts = Counter(entry["state"] for entry in ready)
    if wanted is not None:
        exact = [entry for entry in entries if wanted in (entry["label"].casefold(), entry["id"].casefold())]
        entries = exact or [entry for entry in entries if _key(wanted) and entry["id"] == _key(wanted)]
    if state is not None:
        entries = [entry for entry in (ready if state == "free" else entries) if entry["state"] == state]
    entries.sort(key=lambda entry: (STATES.index(entry["state"]), entry["label"].casefold()))
    data, clipped = _cap_lists(_safe({"enabled": True, "interval_minutes": option.interval_minutes, "checked_at": iso(at),
                                      "counts": {key: counts.get(key, 0) for key in STATES}, "total": len(entries), "servers": entries,
                                      **({"assigned": given} if given else {})}))
    note = "The last round of the check is old; servers read before it are unknown." if late else ""
    caveats = CAVEATS + ([note] if note else []) + (["The list of servers is truncated to 200."] if clipped else [])
    return ToolResult(data, [_source(ctx, "stale" if late else "ok", at, note)], caveats)


TOOLS: list[ToolSpec] = [
    ToolSpec("list_server_use", "Who is connected to the lab servers over SSH, what was left running on them, and which servers are free now, as the last round of the site's check read it, and which servers were given (assigned) to an engineer: such a server is not free, even when nobody is connected. States: in_use (somebody is connected and active), running (nobody is active, but a program that somebody started still runs or the processor is busy), idle (connected, but nothing runs and no key was pressed for an hour), free, unknown (not read; reason says why: never call it free). people: name (given name, DNS name or address of the VM they connect from), since, idle_minutes, running; jobs: programs left running and by whom; last_used. Optional filters: state, or one server by its name. Use it for: is a server free, which servers are free, who is on a server, what runs there. Contacts no server.",
             {"type": "object", "additionalProperties": False, "properties": {
                 "state": {"type": ["string", "null"], "enum": [*STATES, None]},
                 "server": {"type": ["string", "null"], "minLength": 1, "maxLength": 120}}, "required": []}, "Viewer", list_server_use),
]
