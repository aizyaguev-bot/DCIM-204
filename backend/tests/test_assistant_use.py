"""The assistant about the SSH use: who is on a server, what runs there and which servers are free (tools_use.py, demo.py)."""
import datetime as dt
import json
from types import SimpleNamespace

import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker

from app import server_use
from app.assignments import ServerAssignment
from app.assistant import demo, registry, tools_use
from app.assistant.contracts import Principal, ToolContext, ToolError
from app.models import PingTarget
from app.server_use import ServerUse, ServerUseAddress, ServerUseState

NOW = dt.datetime(2026, 12, 29, 10, tzinfo=dt.timezone.utc).timestamp()
DANA, NOAM, VM = "10.7.12.33", "10.7.12.40", "10.7.0.5"


def reading(**kwargs):
    return {"address": VM, "connections": [], "console": [], "jobs": [], "load": 0.1, "cores": 16, "busiest": [], **kwargs}


def connection(address, *running, age=7200, idle=30):
    return {"address": address, "age": age, "idle": idle, "user": "root", "seen": True, "running": [{"name": name, "age": 3600} for name in running]}


READINGS = {
    "opt11": reading(connections=[connection(DANA, "bringup.py")]),
    "opt12": reading(jobs=[{"name": "stress.sh", "age": 18000, "user": "root", "from": NOAM, "count": 1}]),
    "opt13": reading(connections=[connection(NOAM, idle=9 * 3600)]),
    "opt14": reading(), "opt15 dana levi": reading(),
}


@pytest.fixture
async def lab(db_session):
    def context(role="Operator", accounts=True, now=NOW):
        return ToolContext(principal=Principal(user_id="u", username="u", role=role), session_factory=async_sessionmaker(db_session.bind, expire_on_commit=False),
                           settings=SimpleNamespace(accounts_enabled=accounts, ping_monitor_timezone="UTC"), now=now, project_root=None)
    from app import ssh_store
    for name in ("OPT11", "OPT12", "OPT13", "OPT14", "OPT15 Dana Levi", "OPT16"):
        db_session.add(PingTarget(id=name, source_key=f"server:{name.lower()}", name=name, host=name.split()[0].lower(), source="manual"))
        said, at = READINGS.get(name.lower()), NOW - 60
        db_session.add(ServerUse(server_key=ssh_store.slug(name.lower()), state=server_use.state_of(said) if said else "unknown", reason="" if said else "auth_failed",
                                 since=NOW - 7200, checked_at=at, reading_json=json.dumps(said) if said else "", retry_at=0.0))
    db_session.add(ServerUseAddress(address=DANA, name="Dana Levi", host="", host_at=NOW, counts=True, first_seen=NOW, last_seen=NOW))
    db_session.add(ServerUseAddress(address=NOAM, name="", host="noam-vm.lab.example", host_at=NOW, counts=True, first_seen=NOW, last_seen=NOW))
    db_session.add(ServerUseState(id=1, enabled=True, interval_minutes=5, next_run_at=0.0, lease_owner="", lease_until=0.0, last_completed_at=NOW - 60))
    await db_session.commit()
    return SimpleNamespace(context=context, db=db_session)


async def test_the_tool_says_who_uses_what_and_what_is_free(lab):
    result = await tools_use.list_server_use(lab.context())
    assert result.data["counts"] == {"in_use": 1, "running": 1, "idle": 1, "free": 2, "unknown": 1} and result.data["enabled"] is True
    assert [(e["label"], e["state"]) for e in result.data["servers"]] == [("OPT11", "in_use"), ("OPT12", "running"), ("OPT13", "idle"), ("OPT14", "free"),
                                                                       ("OPT15 Dana Levi", "free"), ("OPT16", "unknown")]
    used, job = result.data["servers"][0], result.data["servers"][1]
    assert used["people"][0]["name"] == "Dana Levi" and used["people"][0]["address"] == DANA and used["people"][0]["running"] == ["bringup.py"]
    assert job["jobs"][0]["name"] == "stress.sh" and job["jobs"][0]["from"] == "noam-vm" and result.data["servers"][5]["reason"] == "auth_failed"
    assert [s.status for s in result.sources] == ["ok"]
    json.dumps(result.to_dict(), allow_nan=False)


async def test_a_viewer_gets_what_the_page_shows_a_viewer(lab):
    text = json.dumps((await tools_use.list_server_use(lab.context("Viewer"))).to_dict())
    assert "Dana Levi" in text and not any(secret in text for secret in ("10.7.", "noam", "bringup", "stress", "root"))


@pytest.mark.parametrize("server,found", [("opt11", ["OPT11"]), ("server:opt11", ["OPT11"]), ("OPT15 Dana Levi", ["OPT15 Dana Levi"]), ("opt99", [])])
async def test_one_server_is_asked_for_by_its_name(lab, server, found):
    assert [e["label"] for e in (await tools_use.list_server_use(lab.context(), server=server)).data["servers"]] == found


async def test_a_filter_and_a_wrong_one(lab):
    assert [e["label"] for e in (await tools_use.list_server_use(lab.context(), state="free")).data["servers"]] == ["OPT14", "OPT15 Dana Levi"]
    with pytest.raises(ToolError, match="state must be one of"):
        await tools_use.list_server_use(lab.context(), state="empty")


async def test_nothing_is_said_while_the_option_is_off_or_there_are_no_accounts(lab):
    off = await tools_use.list_server_use(lab.context(accounts=False))
    assert off.data == {"enabled": False, "servers": []} and off.sources[0].status == "disabled"
    (await lab.db.get(ServerUseState, 1)).enabled = False
    await lab.db.commit()
    assert (await tools_use.list_server_use(lab.context())).data["enabled"] is False


async def test_an_old_round_makes_nothing_free(lab):
    late = await tools_use.list_server_use(lab.context(now=NOW + 3600))
    assert late.data["counts"] == {"in_use": 0, "running": 0, "idle": 0, "free": 0, "unknown": 6} and late.sources[0].status == "stale"


# ── the answers without a language model ──
async def ask(lab, question, context=None, role="Operator"):
    ctx = lab.context(role)
    tools = [spec for spec in registry.tools_for(ctx.principal) if spec.name == "list_server_use"]
    return (await demo.answer(question=question, history=[], context=context or {}, ctx=ctx, tools=tools))["answer"]


async def test_which_servers_are_free(lab):
    answer = await ask(lab, "אילו שרתים פנויים עכשיו?")
    assert "2 שרתים פנויים, שרת אחד בשימוש, באחד רצה עבודה, חיבור לא פעיל אחד, אחד לא ידוע." in answer["summary"]
    assert answer["facts"][0]["text"] == "פנויים: OPT14, OPT15 Dana Levi." and answer["facts"][0]["source_ids"] == ["server_use"]
    assert [ref["id"] for ref in answer["entity_refs"]] == ["opt14", "opt15 dana levi"] or [ref["label"] for ref in answer["entity_refs"]] == ["OPT14", "OPT15 Dana Levi"]
    assert any("OPT16 (לא קיבל את הכניסה של Lab Manager)" in line for line in answer["missing_data"])


@pytest.mark.parametrize("question,said", [
    ("מי מחובר ל-opt11?", ["opt11", "בשימוש", "Dana Levi (מריץ bringup.py)"]), ("Is opt14 free?", ["פנוי: אף אחד לא מחובר"]),
    ("מה רץ על opt12?", ["רצה בו עבודה", "stress.sh (השאיר noam-vm)"]), ("האם opt13 פנוי?", ["חיבור לא פעיל", "noam-vm (פעיל לאחרונה לפני 9 שעות)"]),
    ("האם opt16 פנוי?", ["לא ידוע אם", "לא קיבל את הכניסה"]), ("האם opt99 פנוי?", ["אינו נבדק"]),
])
async def test_one_server_in_a_sentence(lab, question, said):
    summary = (await ask(lab, question))["summary"]
    assert all(part.casefold() in summary.casefold() for part in said), summary


async def test_a_server_that_was_given_to_somebody_is_not_called_free(lab):
    lab.db.add_all([ServerAssignment(server_key=key, name=name, since="2026-12-20", until=until, note="", given_by="")
                    for key, name, until in (("opt14", "Eden Levi", "2027-01-05"), ("opt11", "Noa", ""), ("opt16", "Roy", ""))])
    await lab.db.commit()
    said = {key: (await ask(lab, f"האם {key} פנוי?"))["summary"] for key in ("opt14", "opt11", "opt16", "opt15")}
    assert "OPT14 הוקצה ל-Eden Levi עד 2027-01-05, ולכן הוא לא פנוי. אף אחד לא מחובר אליו" in said["opt14"]
    assert "בשימוש" in said["opt11"] and said["opt11"].endswith("השרת הוקצה ל-Noa.")
    assert "OPT16 הוקצה ל-Roy, ולכן הוא לא פנוי. לא ידוע אם מישהו מחובר אליו" in said["opt16"] and "OPT15 Dana Levi פנוי:" in said["opt15"]
    answer = await ask(lab, "אילו שרתים פנויים עכשיו?")
    assert "שרת אחד פנוי" in answer["summary"] and "אחד הוקצה ואינו בשימוש" in answer["summary"]
    facts = [fact["text"] for fact in answer["facts"]]
    assert facts[0] == "פנויים: OPT15 Dana Levi." and facts[1] == "הוקצו למישהו, ולכן לא פנויים: OPT11 (Noa), OPT14 (Eden Levi עד 2027-01-05), OPT16 (Roy)."
    assert [ref["label"] for ref in answer["entity_refs"]] == ["OPT15 Dana Levi"]
    (await lab.db.get(ServerUseState, 1)).enabled = False
    await lab.db.commit()
    off = await ask(lab, "האם opt14 פנוי?")
    assert "כבויה" in off["summary"] and "opt14 (Eden Levi עד 2027-01-05)" in off["facts"][0]["text"], "who has it is known without the check"


async def test_the_server_that_is_open_and_who_uses_the_lab(lab):
    viewed = {"tab": "lab", "detail": {"kind": "server", "id": "opt11"}}
    assert "Dana Levi" in (await ask(lab, "השרת הזה פנוי?", viewed))["summary"]
    everyone = await ask(lab, "מי משתמש בשרתים?", viewed)
    assert [ref["label"] for ref in everyone["entity_refs"]] == ["OPT11", "OPT12", "OPT13"] and len(everyone["facts"]) == 5
    (await lab.db.get(ServerUseState, 1)).enabled = False
    await lab.db.commit()
    assert "כבויה" in (await ask(lab, "מי משתמש בשרתים?"))["summary"]


@pytest.mark.parametrize("question,intent", [
    ("אילו שרתים פנויים?", "use"), ("מי מחובר ל-Optn88?", "use"), ("מה רץ על Opt60?", "use"), ("Who is on opt11?", "use"), ("which servers are free?", "use"),
    ("יש קומה פנויה?", "capacity"), ("איפה יש מקום פנוי לשרת?", "capacity"), ("איזה שקע פנוי ב-PDU Rack-04?", "capacity"), ("איזה פורט קונסולה בשימוש?", "overview"),
    ("free floor in Rack-05?", "capacity"), ("מי השתמש ב-Optn88 בעבר?", "history"), ("לאן מחובר Optn88?", "overview"),
])
def test_what_is_a_question_about_the_use(question, intent):
    assert demo.classify(question) == intent


async def test_the_questions_the_panel_offers_get_an_answer_about_the_use(lab):
    assert "פנויים" in (await ask(lab, "אילו שרתים פנויים?"))["summary"]
    assert (await ask(lab, "מי מחובר לשרת OPT11?"))["summary"].endswith("Dana Levi (מריץ bringup.py).")
    assert "OPT15 Dana Levi פנוי" in (await ask(lab, "מי מחובר לשרת OPT15 Dana Levi?"))["summary"]
    assert "OPT15 Dana Levi פנוי" in (await ask(lab, "opt15 פנוי?"))["summary"], "the first word of a name is enough"
    both = await ask(lab, "האם opt14 ו-opt12 פנויים?")
    assert "OPT14 פנוי" in both["summary"] and "stress.sh" in both["summary"] and [ref["label"] for ref in both["entity_refs"]] == ["OPT12", "OPT14"]
