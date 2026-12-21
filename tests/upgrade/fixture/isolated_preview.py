"""tests/browser/preview-server.py behind the loopback-only egress guard.

Usage: python tests/upgrade/fixture/isolated_preview.py <port>
Refuses to start next to a live .env, so device credentials can never reach the fixture.
"""
from functools import partial
import runpy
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

uvicorn.run(preview["main"].app, host="127.0.0.1", port=int(sys.argv[1]) if len(sys.argv) > 1 else 8766,
            access_log=False)
