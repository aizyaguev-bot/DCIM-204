"""scripts/edge-assets.py and the installer's opt-in hook (LAB_MANAGER_EDGE_ASSETS), in temporary folders only."""
import gzip
import importlib.util
import json
import os
from pathlib import Path
import re
import time

import pytest

from tests.test_monitoring_installer import deployment, installer  # noqa: F401  (the installer fixture)

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("edge_assets", ROOT / "scripts" / "edge-assets.py")
assets = importlib.util.module_from_spec(spec)
spec.loader.exec_module(assets)


def build(tmp_path, name, files):
    folder = tmp_path / name / "assets"
    folder.mkdir(parents=True)
    for file, data in files.items():
        (folder / file).write_bytes(data)
    return tmp_path / name


def run(*argv):
    return assets.main([str(arg) for arg in argv])


def aged(path, days):
    when = time.time() - days * 86400
    os.utime(path, (when, when))


def test_the_fingerprint_pattern_is_the_edges(tmp_path):
    template = (ROOT / "deploy" / "edge" / "lab-manager.conf.in").read_text()
    edge = re.search(r'"~\^/assets/(.+)\$" 1;', template).group(1)
    assert edge == assets.FINGERPRINT.pattern
    for name in ("index-Otr-UkS9.js", "index-HWePCS1b.css", "SshTerminal-PtFoAkYb.js", "logo-a_b-C9.d-12345678.svg"):
        assert assets.FINGERPRINT.fullmatch(name), name
    for name in ("index.js", "index-short.js", "index-Otr-UkS9.js.gz", "index-Otr-UkS9.html", "../x-Otr-UkS9.js"):
        assert not assets.FINGERPRINT.fullmatch(name), name


def test_sync_retains_fingerprinted_files_with_gzip_that_decodes_exactly(tmp_path, capsys):
    script = b"console.log('release a');\n" * 400
    dist = build(tmp_path, "a", {"index-AAAAAAAA.js": script, "index-BBBBBBBB.css": b"body{color:red}\n" * 300,
                                 "logo-CCCCCCCC.png": b"\x89PNG fixture", "robots.txt": b"not fingerprinted"})
    root = tmp_path / "retained"
    assert run("sync", "--root", root, "--dist", dist, "--release", "abc1234") == 0
    retained = root / "assets"
    assert (retained / "index-AAAAAAAA.js").read_bytes() == script
    assert gzip.decompress((retained / "index-AAAAAAAA.js.gz").read_bytes()) == script
    assert gzip.decompress((retained / "index-BBBBBBBB.css.gz").read_bytes()) == b"body{color:red}\n" * 300
    assert not (retained / "logo-CCCCCCCC.png.gz").exists(), "images are not gzipped"
    assert not (retained / "robots.txt").exists(), "only fingerprinted files are retained"
    record, = (root / "releases").glob("*-abc1234.json")
    assert json.loads(record.read_text())["files"] == ["index-AAAAAAAA.js", "index-BBBBBBBB.css", "logo-CCCCCCCC.png"]
    report = json.loads(capsys.readouterr().out)
    assert (report["added"], report["skipped"], report["conflicts"]) == (3, ["robots.txt"], [])


def test_sync_never_overwrites_a_fingerprinted_file(tmp_path, capsys):
    root = tmp_path / "retained"
    assert run("sync", "--root", root, "--dist", build(tmp_path, "a", {"index-AAAAAAAA.js": b"first"}), "--release", "a") == 0
    # The same release again (a rollback reinstall): identical files are kept as they are.
    assert run("sync", "--root", root, "--dist", build(tmp_path, "again", {"index-AAAAAAAA.js": b"first"}), "--release", "a") == 0
    other = build(tmp_path, "b", {"index-AAAAAAAA.js": b"other content", "index-DDDDDDDD.js": b"new"})
    assert run("sync", "--root", root, "--dist", other, "--release", "b") == assets.CONFLICT
    assert (root / "assets" / "index-AAAAAAAA.js").read_bytes() == b"first"
    assert (root / "assets" / "index-DDDDDDDD.js").read_bytes() == b"new", "the other files are still added"
    assert "index-AAAAAAAA.js" in capsys.readouterr().err
    assert not [path for path in (root / "assets").iterdir() if path.name.endswith(".tmp")]


def test_sync_reports_a_corrupt_gzip_without_replacing_it(tmp_path):
    root = tmp_path / "retained"
    dist = build(tmp_path, "a", {"index-AAAAAAAA.js": b"x" * 5000})
    (root / "assets").mkdir(parents=True)
    (root / "assets" / "index-AAAAAAAA.js.gz").write_bytes(b"not gzip")
    assert run("sync", "--root", root, "--dist", dist, "--release", "a") == assets.CONFLICT
    assert (root / "assets" / "index-AAAAAAAA.js.gz").read_bytes() == b"not gzip"


def test_prune_deletes_only_old_files_no_recent_release_lists(tmp_path, capsys):
    root = tmp_path / "retained"
    for number, name in enumerate(["old-AAAAAAAA.js", "middle-BBBBBBBB.js", "newest-CCCCCCCC.js"]):
        assert run("sync", "--root", root, "--dist", build(tmp_path, f"r{number}", {name: b"x" * 2000}), "--release", f"r{number}") == 0
    retained = root / "assets"
    (retained / "young-DDDDDDDD.js").write_bytes(b"in no release, synced recently")
    (retained / "notes.txt").write_text("not a retained file")
    for path in [*retained.iterdir(), *(root / "releases").iterdir()]:
        if path.name != "young-DDDDDDDD.js":
            aged(path, 90)
    capsys.readouterr()
    assert run("prune", "--root", root, "--keep-days", 30, "--keep-releases", 2, "--dry-run") == 0
    planned = json.loads(capsys.readouterr().out)
    assert sorted(planned["deleted"]) == ["old-AAAAAAAA.js", "old-AAAAAAAA.js.gz"]
    assert (retained / "old-AAAAAAAA.js").exists(), "a dry run deletes nothing"
    assert run("prune", "--root", root, "--keep-days", 30, "--keep-releases", 2) == 0
    left = sorted(path.name for path in retained.iterdir())
    assert left == ["middle-BBBBBBBB.js", "middle-BBBBBBBB.js.gz", "newest-CCCCCCCC.js", "newest-CCCCCCCC.js.gz",
                    "notes.txt", "young-DDDDDDDD.js"]
    assert [path.name.split("-", 1)[1] for path in sorted((root / "releases").iterdir())] == ["r1.json", "r2.json"]


def test_prune_does_nothing_while_no_release_is_recorded(tmp_path, capsys):
    root = tmp_path / "retained"
    (root / "assets").mkdir(parents=True)
    (root / "assets" / "old-AAAAAAAA.js").write_bytes(b"x")
    aged(root / "assets" / "old-AAAAAAAA.js", 400)
    assert run("prune", "--root", root) == 0
    assert (root / "assets" / "old-AAAAAAAA.js").exists()
    assert "no release recorded" in capsys.readouterr().out


def test_verify_finds_bad_gzip_missing_and_different_files(tmp_path, capsys):
    root = tmp_path / "retained"
    dist = build(tmp_path, "a", {"index-AAAAAAAA.js": b"y" * 3000, "index-BBBBBBBB.css": b"z" * 3000})
    assert run("sync", "--root", root, "--dist", dist, "--release", "a") == 0
    assert run("verify", "--root", root, "--dist", dist) == 0
    (root / "assets" / "index-AAAAAAAA.js.gz").write_bytes(gzip.compress(b"something else"))
    (root / "assets" / "index-BBBBBBBB.css").unlink()
    capsys.readouterr()
    assert run("verify", "--root", root, "--dist", dist) == 1
    problems = json.loads(capsys.readouterr().out)["problems"]
    assert "index-AAAAAAAA.js.gz does not decode to index-AAAAAAAA.js" in problems
    assert "index-BBBBBBBB.css of the newest release is missing" in problems
    assert "index-BBBBBBBB.css is not retained with identical content" in problems


def test_relative_root_is_refused(tmp_path):
    assert run("sync", "--root", "relative/dir", "--dist", build(tmp_path, "a", {}), "--release", "a") == 2


# ── the installer hook ──────────────────────────────────────────────────────────────────────────────────────────

def test_installs_change_nothing_without_the_setting(deployment, monkeypatch):
    target, commit, old, events = deployment
    monkeypatch.setattr(installer, "sync_edge_assets", lambda *args: events.append("edge assets"))
    installer.install(target, commit)
    assert events == ["preflight", "stop", "start"]


def test_successful_install_syncs_the_release_after_the_start(deployment, monkeypatch, tmp_path, capsys):
    target, commit, old, events = deployment
    retained = tmp_path / "edge" / "retained"
    (target / ".env").write_text(f"LAB_MANAGER_EDGE_ASSETS={retained}\n")
    calls = []
    def sync(root, python, directory, release):
        events.append("edge assets")
        calls.append((root, directory, release))
    monkeypatch.setattr(installer, "sync_edge_assets", sync)
    installer.install(target, commit)
    assert events == ["preflight", "stop", "start", "edge assets"]
    assert calls == [(target.resolve(), retained, commit)]
    assert "Edge assets retained in " + str(retained) in capsys.readouterr().out


def test_a_failed_asset_sync_only_warns(deployment, monkeypatch, tmp_path, capsys):
    target, commit, old, events = deployment
    (target / ".env").write_text(f"LAB_MANAGER_EDGE_ASSETS={tmp_path / 'retained'}\n")
    monkeypatch.setattr(installer, "sync_edge_assets", lambda *args: "edge-assets.py sync exited 3: conflict")
    installer.install(target, commit)
    assert installer.git(target, "rev-parse", "HEAD") == commit
    assert "Edge assets not updated" in capsys.readouterr().err


def test_a_failed_install_does_not_sync(deployment, monkeypatch, tmp_path):
    target, commit, old, events = deployment
    (target / ".env").write_text(f"LAB_MANAGER_EDGE_ASSETS={tmp_path / 'retained'}\n")
    monkeypatch.setattr(installer, "sync_edge_assets", lambda *args: events.append("edge assets"))
    def readiness(*args, **kwargs):
        if kwargs.get("expected_version"):
            raise RuntimeError("Simulated startup failure")
    monkeypatch.setattr(installer, "wait_ready", readiness)
    with pytest.raises(RuntimeError, match="startup failure"):
        installer.install(target, commit)
    assert "edge assets" not in events


@pytest.mark.parametrize("value, message", [("relative/retained", "absolute path"), ("{project}/retained", "outside the project")])
def test_a_wrong_setting_stops_before_the_service(deployment, value, message):
    target, commit, old, events = deployment
    (target / ".env").write_text("LAB_MANAGER_EDGE_ASSETS=" + value.format(project=target) + "\n")
    with pytest.raises(RuntimeError, match=message):
        installer.install(target, commit)
    assert events == []
    assert installer.git(target, "rev-parse", "HEAD") == old


def test_the_hook_runs_the_installed_script(tmp_path):
    project = tmp_path / "project"
    (project / "scripts").mkdir(parents=True)
    (project / "scripts" / "edge-assets.py").write_bytes((ROOT / "scripts" / "edge-assets.py").read_bytes())
    (project / "frontend" / "dist" / "assets").mkdir(parents=True)
    (project / "frontend" / "dist" / "assets" / "index-AAAAAAAA.js").write_bytes(b"w" * 4000)
    import sys
    retained = tmp_path / "retained"
    assert installer.sync_edge_assets(project, Path(sys.executable), retained, "0123456789abcdef") is None
    assert gzip.decompress((retained / "assets" / "index-AAAAAAAA.js.gz").read_bytes()) == b"w" * 4000
    assert [path.name.split("-", 1)[1] for path in (retained / "releases").iterdir()] == ["0123456.json"]
    (project / "scripts" / "edge-assets.py").unlink()
    assert installer.sync_edge_assets(project, Path(sys.executable), retained, "0123456789abcdef") == "this release has no scripts/edge-assets.py"
