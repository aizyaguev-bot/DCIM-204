"""tests/browser/preview-server.py behind the loopback-only egress guard.

Usage: python tests/upgrade/fixture/isolated_preview.py <port>
Refuses to start next to a live .env, so device credentials can never reach the fixture.
DCIM_PREVIEW_DATABASE=<file>: starts on a copy of the database another preview left, not on a new one with test data.
"""
from contextlib import closing
from functools import partial
import os
import runpy
import sqlite3
import sys
from pathlib import Path

here = Path(__file__).resolve().parent
root = here.parents[2]
if (root / ".env").exists():
    sys.exit("isolated preview: refusing to run in a checkout that has a .env (use a disposable checkout)")

sys.path.insert(0, str(here))
import egress_guard  # noqa: E402

egress_guard.install()
target = root / "tests" / "browser" / "preview-server.py"
sys.argv = [str(target), *sys.argv[1:]]
# Let the fixture select its temporary database BEFORE any app import. Do not run its
# __main__ block: install the fakes before Uvicorn starts the lifespan or accepts requests.
preview = runpy.run_path(str(target))

import uvicorn  # noqa: E402
from fastapi import HTTPException  # noqa: E402
from app import ping_monitor  # noqa: E402
from app.routers import ssh  # noqa: E402


async def fixture_ping(host):
    return ping_monitor.ProbeResult("up", 1.2)


async def unresolved_addresses(host, *, cached=True):
    # Even a read of SSH status in a server window otherwise does DNS for every target.
    return None


async def unresolved_target(host):
    # Fail closed before any route lookup, connection or SSH subprocess.
    raise HTTPException(403, ssh.UNRESOLVED_DETAIL)


ping_monitor.ping = fixture_ping
# run_round captured the real ping function as a default argument at import time.
ping_monitor.run_round = partial(ping_monitor.run_round, probe=fixture_ping)
ssh.host_addresses = unresolved_addresses
ssh.resolve_target = unresolved_target
ssh.local_addresses = lambda: {"127.0.0.1", "::1"}

handed_over = os.environ.get("DCIM_PREVIEW_DATABASE")
if handed_over:
    # As the installed site starts after an update: the app's own start-up, on whatever tables are there. The fixture's
    # would add its rows a second time. Pings and mail are switched off, so these two loops of the app end at once.
    with (closing(sqlite3.connect(f"{Path(handed_over).resolve().as_uri()}?mode=rw", uri=True)) as left,
          closing(sqlite3.connect(preview["data"] / "preview.db")) as copy):
        left.backup(copy)
    preview["main"].app.router.lifespan_context = preview["main"].lifespan
    print(f"ISOLATED_PREVIEW_DATA={preview['data']}", flush=True)

uvicorn.run(preview["main"].app, host="127.0.0.1", port=int(sys.argv[1]) if len(sys.argv) > 1 else 8766,
            access_log=False)
