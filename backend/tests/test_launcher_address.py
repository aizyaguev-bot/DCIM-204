"""Standalone Linux installers and updater must agree. No actual sockets, processes or /proc."""
from contextlib import nullcontext
import importlib.util
from io import BytesIO
from pathlib import Path
import socket

import pytest


def load(name):
    path = Path(__file__).resolve().parents[2] / "scripts" / (name + ".py")
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture(params=["install-monitoring", "install-barcode"])
def tool(request):
    return load(request.param)


updater = load("vm-auto-update")
PRIVATE = '\n# comment\n export LAB_MANAGER_BIND_HOST = "127.0.0.1" # local\nLAB_MANAGER_PORT=\'8001\'\n'


@pytest.mark.parametrize("text,host,port", [
    (None, "0.0.0.0", 8000),
    ('# LAB_MANAGER_PORT=9000\nOTHER="a\nLAB_MANAGER_PORT=9001\nb"\n', "0.0.0.0", 8000),
    (PRIVATE, "127.0.0.1", 8001),
    ("LAB_MANAGER_PORT=1024 # minimum\n", "0.0.0.0", 1024),
    ("LAB_MANAGER_BIND_HOST=::1\nLAB_MANAGER_PORT=65535\n", "::1", 65535),
])
def test_exact_live_and_preflight_commands(tool, tmp_path, monkeypatch, text, host, port):
    monkeypatch.setenv("LAB_MANAGER_BIND_HOST", "ignored.test")
    monkeypatch.setenv("LAB_MANAGER_PORT", "9000")
    if text is not None:
        (tmp_path / ".env").write_text(text, encoding="utf-8-sig")
    assert updater.backend_endpoint(tmp_path) == (tool.backend_address(tmp_path).probe_host, port)
    calls = []
    monkeypatch.setattr(tool.subprocess, "Popen", lambda argv, **kwargs: calls.append((argv, kwargs)))
    tool.start(tmp_path, "python", tmp_path / "live.log")
    tool.start(tmp_path, "python", tmp_path / "preflight.log", 54321, env={})
    prefix = ["python", "-m", "uvicorn", "app.main:app", "--host"]
    timeout = ["--timeout-graceful-shutdown", "10"] if hasattr(tool, "verify_monitoring") else []
    assert calls[0][0] == prefix + [host, "--port", str(port)] + timeout + [
        "--proxy-headers", "--forwarded-allow-ips", "127.0.0.1"]
    assert calls[0][1]["env"] is None and calls[0][1]["cwd"] == tmp_path / "backend"
    assert calls[1][0] == prefix + ["127.0.0.1", "--port", "54321"] + timeout
    assert calls[1][1]["env"] == {}


@pytest.mark.parametrize("setting", [
    "LAB_MANAGER_BIND_HOST=localhost", "LAB_MANAGER_BIND_HOST=", "LAB_MANAGER_BIND_HOST=127.1",
    "LAB_MANAGER_BIND_HOST=::1%scope", "LAB_MANAGER_BIND_HOST=127.0.0.1:8001",
    "LAB_MANAGER_PORT=1023", "LAB_MANAGER_PORT=65536", "LAB_MANAGER_PORT=+8001",
    "LAB_MANAGER_PORT=8_001", "LAB_MANAGER_PORT=8001.0", "LAB_MANAGER_PORT=''",
    "LAB_MANAGER_PORT=${PORT}", 'export LAB_MANAGER_PORT="8001', "LAB_MANAGER_PORT",
])
def test_invalid_address_stops_start_and_install_before_fetch(tool, tmp_path, monkeypatch, setting):
    monkeypatch.setenv("PORT", "8001")
    (tmp_path / ".env").write_text(setting + "\n")
    monkeypatch.setattr(tool.subprocess, "Popen", lambda *a, **kw: pytest.fail("unexpected process"))
    python = tmp_path / "backend" / ".venv" / "bin" / "python"
    python.parent.mkdir(parents=True)
    python.touch()
    monkeypatch.setattr(tool, "install_lock", lambda root: nullcontext())
    def git(root, *args):
        assert args == ("rev-parse", "--show-toplevel")
        return str(root)
    monkeypatch.setattr(tool, "git", git)
    key = setting.removeprefix("export ").split("=")[0]
    with pytest.raises(RuntimeError, match=key):
        tool.start(tmp_path, python, tmp_path / "live.log")
    with pytest.raises(RuntimeError, match=key):
        tool.install(tmp_path, "a" * 40)
    with pytest.raises(updater.UpdateError, match=key):
        updater.backend_endpoint(tmp_path)
    assert not (tmp_path / "live.log").exists()


@pytest.mark.parametrize("bind,host", [
    ("0.0.0.0", "127.0.0.1"), ("127.0.0.1", "127.0.0.1"), ("127.0.0.2", "127.0.0.2"),
    ("::", "::1"), ("::1", "::1"), ("2001:db8::2", "2001:db8::2"),
])
def test_occupancy_and_readiness_use_probe_address(tool, tmp_path, monkeypatch, bind, host):
    (tmp_path / ".env").write_text(f"LAB_MANAGER_BIND_HOST={bind}\nLAB_MANAGER_PORT=8001\n")
    address = tool.backend_address(tmp_path)
    assert address.probe_host == host
    assert updater.backend_endpoint(tmp_path) == (host, 8001)
    class Probe:
        def settimeout(self, timeout):
            assert timeout == 1
        def connect_ex(self, endpoint):
            assert endpoint == (host, 8001)
            return 0
    def fake_socket(family):
        assert family == (socket.AF_INET6 if ":" in host else socket.AF_INET)
        return nullcontext(Probe())
    monkeypatch.setattr(tool.socket, "socket", fake_socket)
    assert tool.port_occupied(address.port, address.probe_host)
    urls = []
    def response(url, timeout):
        urls.append(url)
        return BytesIO(b"{}")
    monkeypatch.setattr(tool.urllib.request, "urlopen", response)
    tool.wait_ready(address.port, host=address.probe_host)
    base = "http://" + (f"[{host}]" if ":" in host else host) + ":8001"
    assert urls == [base + "/api/version", base + "/api/rack-items"]


def test_process_recognition_includes_legacy_but_not_other_projects_or_ports(tool, tmp_path, monkeypatch):
    (tmp_path / ".env").write_text(PRIVATE)
    proc = tmp_path / "proc"
    backend = tmp_path / "backend"
    backend.mkdir()
    for pid, args in enumerate([["--port", "8000"], ["--port", "8001"], [], ["--port=8001"],
                                ["--port", "9000"], ["--port=9000"], ["--port"], [], []], 1):
        directory = proc / str(pid)
        directory.mkdir(parents=True)
        app = "other:app" if pid == 8 else "app.main:app"
        command = ["python", "-m", "uvicorn", app, *args]
        (directory / "cmdline").write_bytes(("\0".join(command) + "\0").encode())
    # Represent /proc/<pid>/cwd without requiring symlink privileges on Windows.
    resolve = Path.resolve
    def cwd(path, *args, **kwargs):
        if path.name == "cwd" and path.parent.parent == proc:
            return resolve(tmp_path if path.parent.name == "9" else backend)
        return resolve(path, *args, **kwargs)
    monkeypatch.setattr(Path, "resolve", cwd)
    monkeypatch.setattr(tool.os, "getuid", lambda: proc.stat().st_uid, raising=False)
    assert sorted(tool.service_pids(tmp_path, proc)) == [1, 2, 3, 4]
    assert sorted(tool.service_pids(tmp_path, proc, current_only=True)) == [2, 4]
    with (proc / "2" / "cmdline").open("ab") as out:
        out.write(b"--proxy-headers\0--forwarded-allow-ips\0" b"127.0.0.1\0")
    (tmp_path / ".env").write_text("LAB_MANAGER_PORT=8002\n")
    with pytest.raises(RuntimeError, match="another port"):
        tool.service_pids(tmp_path, proc)
    monkeypatch.setattr(tool.os, "getuid", lambda: proc.stat().st_uid + 1)
    assert tool.service_pids(tmp_path, proc) == []
