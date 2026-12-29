"""A server that was given to an engineer (app/assignments.py): who may say so, whose name is kept, that nobody overwrites
what somebody else did a moment ago, and that a rename, a removal and the assistant know of it. Simulated data only."""
import json
from contextlib import asynccontextmanager

import pytest
from sqlalchemy import select

from app import assignments, engineers
from app.assignments import ServerAssignment, assignment_map
from app.assistant import tools_use
from app.models import Engineer
from app.routers import devices
from tests.test_assistant_use import lab as use_lab                                                    # noqa: F401
from tests.test_removed_servers import lab as server_lab, remove, signed_in                            # noqa: F401


@pytest.fixture
async def lab(server_lab, monkeypatch):                                                                # noqa: F811
    server_lab.app.include_router(assignments.router)
    server_lab.app.include_router(engineers.router)
    monkeypatch.setattr(assignments, "today", lambda: "2026-12-29")
    async with server_lab.factory() as db:
        db.add_all([Engineer(id="eden", name="Eden Levi", name_key="eden levi", active=True), Engineer(id="gone", name="Noa Gone", name_key="noa gone", active=False)])
        await db.commit()
    return server_lab


@asynccontextmanager
async def person(lab, name="operator"):
    async with signed_in(lab, name) as c:
        yield c


async def put(c, key="optn45", **body):
    return await c.put(f"/api/assignments/{key}", json=body)


async def test_an_engineer_gets_a_server_until_it_comes_back(lab):
    async with person(lab) as c:
        assert (await c.get("/api/assignments")).json() == {}
        r = await put(c, engineer_id="eden", until="2027-01-05", note="  for the \n bring-up ")
        assert r.status_code == 200, r.text
        entry = r.json()["optn45"]
        assert {k: v for k, v in entry.items() if k != "rev"} == {"name": "Eden Levi", "engineer_id": "eden", "since": "2026-12-29", "until": "2027-01-05", "note": "for the bring-up", "by": "Operator"}
        assert (await c.get("/api/assignments")).json() == r.json()
        assert (await c.delete("/api/assignments/optn45", params={"rev": entry["rev"]})).json() == {}
        assert (await c.get("/api/assignments")).json() == {}


async def test_the_key_of_any_outlet_of_the_server_is_the_server(lab):
    async with person(lab) as c:
        assert list((await put(c, "OPTN45 (PSU2)", engineer_id="eden")).json()) == ["optn45"]


async def test_a_name_that_is_in_the_list_is_that_engineer_and_any_other_is_kept(lab):
    async with person(lab) as c:
        entry = (await put(c, name=" eden   LEVI ")).json()["optn45"]
        assert (entry["name"], entry["engineer_id"]) == ("Eden Levi", "eden")
        async with lab.factory() as db:
            (await db.get(Engineer, "eden")).name = "Eden L."
            await db.commit()
        assert (await c.get("/api/assignments")).json()["optn45"]["name"] == "Eden L.", "a rename in the list shows here"
        entry = (await put(c, "web-1", name="Zlil Z.")).json()["web-1"]
        assert (entry["name"], entry["engineer_id"]) == ("Zlil Z.", None)


async def test_nobody_overwrites_what_somebody_did_a_moment_ago(lab):
    async with person(lab) as c:
        first = (await put(c, engineer_id="eden")).json()["optn45"]["rev"]
        refused = await put(c, name="Dana")
        assert refused.status_code == 409 and "assigned to Eden Levi now" in refused.json()["detail"]
        second = (await put(c, name="Dana", rev=first)).json()["optn45"]
        assert second["name"] == "Dana" and second["rev"] != first
        assert (await c.delete("/api/assignments/optn45", params={"rev": first})).status_code == 409
        assert (await c.delete("/api/assignments/optn45", params={"rev": second["rev"]})).status_code == 200
        gone = await put(c, name="Dana", rev=second["rev"])
        assert gone.status_code == 409 and "not assigned any more" in gone.json()["detail"]
        assert (await c.get("/api/assignments")).json() == {}


@pytest.mark.parametrize("returns", [False, True])
async def test_of_two_at_the_same_moment_one_is_told(lab, monkeypatch, returns):
    """Both have read the same before either writes: the check of rev alone lets both through."""
    async with person(lab) as c:
        rev, real, met = (await put(c, engineer_id="eden")).json()["optn45"]["rev"], assignments._current, []

        async def read_then_somebody_else_writes(db, key, said):
            row = await real(db, key, said)
            if not met:
                met.append("meanwhile")
                met.append((await put(c, name="Dana", rev=rev)).status_code)
            return row
        monkeypatch.setattr(assignments, "_current", read_then_somebody_else_writes)
        r = await (c.delete("/api/assignments/optn45", params={"rev": rev}) if returns else put(c, name="Noam", rev=rev))
        assert (met, r.status_code) == (["meanwhile", 200], 409) and "changed this meanwhile" in r.json()["detail"]
        assert (await c.get("/api/assignments")).json()["optn45"]["name"] == "Dana"


@pytest.mark.parametrize("key,body,status", [
    ("optn45", {}, 422), ("optn45", {"name": "  "}, 422), ("optn45", {"name": "Dana", "since": "2026-12-29", "until": "2026-12-28"}, 422),
    ("optn45", {"name": "Dana", "until": "tomorrow"}, 422), ("optn45", {"name": "Dana", "more": 1}, 422), ("optn45", {"engineer_id": "nobody"}, 409),
    ("optn45", {"engineer_id": "gone"}, 409), ("optn99", {"name": "Dana"}, 404), ("Outlet 3", {"name": "Dana"}, 404)])
async def test_what_makes_no_sense_is_refused_and_nothing_is_kept(lab, key, body, status):
    async with person(lab) as c:
        assert (await put(c, key, **body)).status_code == status
        assert (await c.get("/api/assignments")).json() == {}


async def test_an_engineer_who_left_keeps_the_server_until_it_comes_back(lab):
    async with person(lab) as c:
        rev = (await put(c, engineer_id="eden")).json()["optn45"]["rev"]
        async with lab.factory() as db:
            (await db.get(Engineer, "eden")).active = False
            await db.commit()
        r = await put(c, engineer_id="eden", note="still there", rev=rev)
        assert r.status_code == 200 and r.json()["optn45"]["note"] == "still there"
        assert (await put(c, "web-1", engineer_id="eden")).status_code == 409


async def test_a_viewer_sees_it_and_changes_nothing(lab):
    async with person(lab) as c:
        rev = (await put(c, engineer_id="eden")).json()["optn45"]["rev"]
    async with person(lab, "viewer") as c:
        assert (await c.get("/api/assignments")).json()["optn45"]["name"] == "Eden Levi"
        assert (await put(c, name="Dana", rev=rev)).status_code == 403
        assert (await c.delete("/api/assignments/optn45", params={"rev": rev})).status_code == 403


async def test_it_follows_a_rename_and_ends_with_the_server(lab):
    async with person(lab, "admin") as c:
        await put(c, engineer_id="eden")
        await put(c, "optn44", name="Dana")
        renamed = await c.post("/api/devices/rename-opt", json={"old_name": "OPTN44", "new_name": "OPTN46"})
        assert renamed.status_code == 200, renamed.text
        assert {k: v["name"] for k, v in (await c.get("/api/assignments")).json().items()} == {"optn45": "Eden Levi", "optn46": "Dana"}
        removed = await remove(c)
        assert removed.status_code == 200, removed.text
        assert list((await c.get("/api/assignments")).json()) == ["optn46"]
        assert (await put(c, engineer_id="eden")).status_code == 404, "its monitor is still there, the server is not"
    async with lab.factory() as db:
        assert [row.server_key for row in (await db.execute(select(ServerAssignment))).scalars()] == ["optn46"]


async def test_the_assistant_never_calls_it_free(use_lab):                                             # noqa: F811
    use_lab.db.add(ServerAssignment(server_key="opt14", name="Dana Levi", since="2026-12-20", until="2027-01-05", note="", given_by="", rev="1"))
    await use_lab.db.commit()
    result = (await tools_use.list_server_use(use_lab.context())).data
    assert result["counts"]["free"] == 1 and result["assigned"] == [{"id": "opt14", "to": "Dana Levi", "since": "2026-12-20", "until": "2027-01-05"}]
    assert next(s for s in result["servers"] if s["id"] == "opt14")["assigned"]["to"] == "Dana Levi"
    free = (await tools_use.list_server_use(use_lab.context(), state="free")).data["servers"]
    assert [s["label"] for s in free] == ["OPT15 Dana Levi"]
    off = (await tools_use.list_server_use(use_lab.context(accounts=False))).data
    assert off["enabled"] is False and off["assigned"][0]["to"] == "Dana Levi", "who has it is known without the SSH use"
    json.dumps(result, allow_nan=False)
