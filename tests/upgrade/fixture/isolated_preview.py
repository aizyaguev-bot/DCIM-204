"""tests/browser/preview-server.py behind the loopback-only egress guard.

Usage: python tests/upgrade/fixture/isolated_preview.py <port>
Refuses to start next to a live .env, so device credentials can never reach the fixture.
"""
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
runpy.run_path(str(target), run_name="__main__")
