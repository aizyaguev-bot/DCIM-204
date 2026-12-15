"""Guarded pytest or a real FastAPI stack without the lab lifespan, run in a fresh case directory."""
import os
import sys
from contextlib import asynccontextmanager
from pathlib import Path

here = Path(__file__).resolve().parent
root = here.parents[2]
sys.path.insert(0, str(here))
import egress_guard  # noqa: E402

egress_guard.install()
if (root / ".env").exists():
    sys.exit("health fixture refuses a checkout with a .env")

mode = sys.argv[1]
ports = {"open": 47950, "shared": 47951, "accounts": 47952}
work = Path.cwd()
if mode not in (*ports, "pytest") or any(work.iterdir()):
    sys.exit("expected a health mode and an empty temporary working directory")
os.environ.update(
    DATABASE_URL=f"sqlite+aiosqlite:///{work / 'fixture.db'}",
    ACCOUNTS_ENABLED=str(mode == "accounts"),
    LAB_MANAGER_PASSWORD="fixture-only" if mode == "shared" else "",
    PING_MONITOR_ENABLED="false", EMAIL_ALERTS_ENABLED="false", DEVICE_NAME_SYNC="off",
    ASSISTANT_ENABLED="false", ASSISTANT_LLM_ENABLED="false", PXE_ENABLED="false", SSH_TERMINAL_ENABLED="false",
)
backend = root / "backend"
sys.path.insert(0, str(backend))

import pytest  # noqa: E402

if mode == "pytest":
    sys.exit(pytest.main([
        "-q", "-p", "no:cacheprovider", "--tb=short", "--show-capture=no", "--basetemp", str(work / "tmp"),
        str(backend / "tests/test_health.py"), str(backend / "tests/test_accounts.py"),
    ]))

import uvicorn  # noqa: E402
from app import changes, database, main  # noqa: E402
from tests.health_fakes import block_lab_calls  # noqa: E402


@asynccontextmanager
async def isolated_lifespan(app):
    await database.init_db()  # Empty tables for the /api/devices/ control; no bootstrap or schedulers.
    try:
        yield
    finally:
        await database.engine.dispose()


main.app.router.lifespan_context = isolated_lifespan
main._VERSION_FILE = work / "version.txt"
main._VERSION_FILE.write_text(f"health-fixture-{mode}", encoding="utf-8")
main.devices._BACKEND_DIR = work
main.inventory_store.ITEMS_FILE = work / "rack_items.json"
changes.FILE = work / "changes.json"
with pytest.MonkeyPatch.context() as patches:
    block_lab_calls(patches, work / "calls.json")
    uvicorn.run(main.app, host="127.0.0.1", port=ports[mode], access_log=False, proxy_headers=False)
