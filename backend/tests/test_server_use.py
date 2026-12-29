"""Who uses the servers over SSH (server_use.py): made-up answers of the command, and SSH servers on 127.0.0.1 only."""
import asyncio
from contextlib import contextmanager
import json
import re
import shutil
import subprocess
import sys
import time
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update

from app import accounts, server_use, ssh_store
from app.models import PingTarget
from app.routers import removed_servers, server_use as routes, ssh
from app.server_use import CheckFailure, ServerUse, ServerUseAddress, ServerUseState, parse, state_of
from tests.test_ssh import api, browser, library, no_system_ssh_config  # noqa: F401 (fixtures)

NOW = 1_800_000_000
MARK = "0123456789abcdef"
VM, DANA, NOAM, TOOL = "10.7.0.5", "10.7.12.33", "10.7.12.40", "10.7.12.99"


def ps(pid, parent, age, name, tty="?", cpu=0.0, user="root"):
    return f"{pid:>7} {parent:>7} {age:>11} {cpu:>4.1f} {tty:<8} {user:<32} {name}"


def socket(address, port, *pids, local="10.7.10.11:22"):
    users = ",".join(f'("sshd",pid={pid},fd=4)' for pid in pids)
    return f"0      0      {local}   {address}:{port} " + (f"users:({users})" if pids else "")


def scope(pid, session):
    return f"{pid:>7} 0::/user.slice/user-0.slice/session-{session}.scope"


def login(session, address="", service="sshd", kind="user"):
    return f"Id={session}\nName=root\nRemoteHost={address}\nService={service}\nClass={kind}\n"


BASE = [ps(1, 0, "40-03:04:05", "systemd"), ps(1200, 1, "40-03:04:00", "sshd")]
OWN = [ps(9001, 1200, "00:00", "sshd"), ps(9002, 9001, "00:00", "sshd"), ps(9003, 9002, "00:00", "sh"), ps(9010, 9003, "00:00", "ps", cpu=99.0)]


def answer(net=(), tty=(), processes=(), group=(), script=(), sessions=(), load="0.10 0.20 0.30 1/900 9010", cores=16, own=True, pids=True, mark=MARK):
    """What the command prints on a server, with the connection of the check itself."""
    return "\n".join([
        f"@@lm-use {mark} begin", f"@self 9003 {VM} 52144 10.7.10.11 22", f"@now {NOW}", f"@load {load}", f"@cores {cores}", "@net",
        "Recv-Q Send-Q Local Address:Port Peer Address:Port Process", *net, *([socket(VM, 52144, *([9002, 9001] if pids else []))] if own else []),
        "@tty", *tty, "@ps", *BASE, *processes, *OWN, "@group", *group, *([scope(p, 900) for p in (9001, 9002, 9003, 9010)] if own else []),
        "@script", *script, "@sessions", *sessions, *([login(900, VM)] if own else []), f"@@lm-use {mark} end", ""])


def read(**parts):
    return parse(answer(**parts), MARK)


# Dana runs bringup.py with its four workers; Noam's shell stands still.
TWO_PEOPLE = dict(
    net=[socket(DANA, 51514, 2101, 2088), socket(NOAM, 50022, 2301, 2288)],
    tty=[f"/dev/pts/0 {NOW - 30}", f"/dev/pts/1 {NOW - 1200}", f"/dev/tty1 {NOW - 900000}"],
    processes=[ps(2088, 1200, "02:05:00", "sshd"), ps(2101, 2088, "02:05:00", "sshd"), ps(2102, 2101, "02:05:00", "bash", "pts/0"), ps(2150, 2102, "01:59:00", "python3", "pts/0", 95.0),
               *(ps(2151 + n, 2150, "01:58:00", "python3", "pts/0", 40.0) for n in range(4)),
               ps(2288, 1200, "01:30:00", "sshd"), ps(2301, 2288, "01:30:00", "sshd"), ps(2302, 2301, "01:30:00", "bash", "pts/1")],
    group=[*(scope(p, 5) for p in (2088, 2101, 2102, 2150, 2151, 2152, 2153, 2154)), *(scope(p, 6) for p in (2288, 2301, 2302))],
    script=[f"{p} bringup.py" for p in (2150, 2151, 2152, 2153, 2154)], sessions=[login(5, DANA), login(6, NOAM)], load="4.10 3.20 2.90 5/900 9010", cores=32)


# ── what the answer says ────────────────────────────────────────────────────────────────────────────────────────────

def test_people_are_told_apart_by_their_address_and_the_check_does_not_count_itself():
    reading = read(**TWO_PEOPLE)
    dana, noam = reading["connections"]
    assert dana == {"address": DANA, "age": 7500, "idle": 30, "seen": True, "user": "root", "running": [{"name": "bringup.py", "age": 7140}]}
    assert noam == {"address": NOAM, "age": 5400, "idle": 1200, "seen": True, "user": "root", "running": []}
    assert reading["address"] == VM and reading["jobs"] == [] and reading["console"] == []
    assert reading["load"] == 3.2 and reading["cores"] == 32 and reading["busiest"] == ["bringup.py"]
    assert state_of(reading) == "in_use"


def test_an_empty_server_is_free():
    reading = read()
    assert reading["connections"] == [] and reading["jobs"] == [] and reading["busiest"] == []
    assert state_of(reading) == "free"


def test_centos_7_with_mapped_addresses_and_the_old_control_groups():
    old = lambda pid, session: f"{pid:>5} 11:memory:/user.slice,10:pids:/user.slice,1:name=systemd:/user.slice/user-0.slice/session-{session}.scope"
    reading = read(net=[f'0      0        [::ffff:10.7.10.11]:22      [::ffff:{DANA}]:51514      users:(("sshd",pid=2101,fd=3))'],
                   tty=[f"/dev/pts/0 {NOW - 7300}"], processes=[ps(2101, 1200, "1-02:00:00", "sshd"), ps(2102, 2101, "1-02:00:00", "bash", "pts/0"),
                                                               ps(3000, 1, "3-00:00:00", "ib_write_bw")],
                   group=[old(2101, 5), old(2102, 5), old(3000, 4)], sessions=[login(4, NOAM), login(5, DANA)])
    assert [(c["address"], c["age"], c["idle"]) for c in reading["connections"]] == [(DANA, 93600, 7300)]
    assert reading["jobs"] == [{"name": "ib_write_bw", "age": 259200, "user": "root", "from": NOAM, "count": 1}]
    assert state_of(reading) == "running"
    assert state_of({**reading, "jobs": []}) == "idle"


def test_what_somebody_left_running_is_found_and_what_the_system_runs_is_not():
    reading = read(processes=[
        ps(3000, 1, "05:00:00", "bash"), ps(3001, 3000, "00:10", "sleep"),                                       # nohup bash stress.sh &
        ps(3100, 1, "2-00:00:00", "tmux: server"), ps(3101, 3100, "2-00:00:00", "bash", "pts/3"), ps(3102, 3101, "20:00:00", "python3", "pts/3"),
        ps(3110, 3100, "2-00:00:00", "bash", "pts/4"), ps(3111, 3110, "1-00:00:00", "vim", "pts/4"),             # an empty pane and an editor
        ps(3200, 800, "00:05", "python3"),                                                                        # cron
        ps(3300, 900, "3-00:00:00", "gnome-session-b"), ps(3301, 3300, "3-00:00:00", "firefox"),                  # the desktop on the screen
        ps(3400, 1, "9-00:00:00", "Xvnc"), ps(3401, 3400, "9-00:00:00", "gnome-shell"), ps(3402, 3401, "9-00:00:00", "gnome-terminal-"), ps(3403, 3402, "9-00:00:00", "bash", "pts/7"),
        ps(3404, 3403, "03:00:00", "python3", "pts/7"),                                                           # work in the terminal of a VNC desktop
        ps(3500, 1, "40-00:00:00", "postgres"), ps(3600, 3000, "00:00", "python3 <defunct>")],
        group=[scope(3000, 7), scope(3001, 7), *(scope(p, 8) for p in (3100, 3101, 3102, 3110, 3111)), scope(3200, 31), scope(3300, 2), scope(3301, 2),
               *(scope(p, 9) for p in (3400, 3401, 3402, 3403, 3404)), scope(3600, 7), " 1200 0::/system.slice/sshd.service"],
        script=["3000 stress.sh", "3102 soak.py", "3200 backup.py", "3404 scan.py"],
        sessions=[login(7, NOAM), login(8, DANA), login(31, service="crond"), login(2, service="gdm-password"), login(9, DANA)])
    assert [(job["name"], job["age"], job["from"]) for job in reading["jobs"]] == [("soak.py", 72000, DANA), ("stress.sh", 18000, NOAM), ("scan.py", 10800, DANA)]
    assert state_of(reading) == "running"


def test_new_openssh_and_a_pane_of_tmux_with_a_scope_of_its_own():
    pane = "0::/user.slice/user-0.slice/user@0.service/tmux-spawn-6f0a.scope"
    reading = read(net=[socket(DANA, 51514, 2101, 2088).replace('"sshd"', '"sshd-session"')], tty=[f"/dev/pts/0 {NOW - 5}"],
                   processes=[ps(2088, 1200, "10:00", "sshd-session"), ps(2101, 2088, "10:00", "sshd-session"), ps(2102, 2101, "10:00", "bash", "pts/0"), ps(2103, 2102, "09:00", "tmux: client", "pts/0"),
                              ps(3100, 1, "1-00:00:00", "tmux: server"), ps(3101, 3100, "1-00:00:00", "bash", "pts/2"), ps(3102, 3101, "23:00:00", "perftest", "pts/2")],
                   group=[*(scope(p, 5) for p in (2088, 2101, 2102, 2103)), f" 3100 {pane}", f" 3101 {pane}", f" 3102 {pane}"], sessions=[login(5, DANA)])
    assert reading["connections"][0]["running"] == [] and reading["connections"][0]["user"] == "root"
    assert [(job["name"], job["from"]) for job in reading["jobs"]] == [("perftest", "")]
    assert state_of(reading) == "in_use"        # a key was pressed five seconds ago


def test_sessions_that_systemd_does_not_know_stay_in_the_service_of_sshd():
    service = "0::/system.slice/ssh.service"
    reading = read(processes=[ps(3000, 1, "02:00:00", "iperf3")], group=[f" 1200 {service}", f" 3000 {service}"])
    assert [job["name"] for job in reading["jobs"]] == ["iperf3"]


def test_without_systemd_and_with_netstat():
    text = answer(own=False, processes=[ps(2101, 1200, "03:00:00", "sshd"), ps(2102, 2101, "03:00:00", "csh", "pts/0"), ps(2110, 2102, "00:50", "make", "pts/0"),
                                        ps(3000, 1, "06:00:00", "simv", "pts/5"), ps(3001, 1, "06:00:00", "crond")],
                  net=["Active Internet connections (w/o servers)", "Proto Recv-Q Send-Q Local Address           Foreign Address         State       PID/Program name",
                       f"tcp        0      0 10.7.10.11:22           {DANA}:51514        ESTABLISHED 2101/sshd: root@pts",
                       f"tcp        0      0 10.7.10.11:22           {NOAM}:50022        TIME_WAIT   -",
                       f"tcp        0      0 10.7.10.11:22           {VM}:52144          ESTABLISHED 9001/sshd: root@not",
                       "tcp        0      0 10.7.10.11:41000        10.7.10.12:22           ESTABLISHED 4000/ssh"], tty=[f"/dev/pts/0 {NOW - 50}"])
    reading = parse(text, MARK)
    assert [(c["address"], [r["name"] for r in c["running"]]) for c in reading["connections"]] == [(DANA, ["make"])]
    assert [job["name"] for job in reading["jobs"]] == ["simv"]


def test_an_account_that_is_not_root_sees_only_the_addresses():
    reading = read(net=[socket(DANA, 51514)], pids=False)
    assert [(c["address"], c["seen"], c["idle"]) for c in reading["connections"]] == [(DANA, False, None)]
    assert state_of(reading) == "in_use"        # connected, and nothing says that the session stands still


def test_who_is_only_knocking_is_not_there_and_a_tunnel_is_an_idle_session():
    knock = read(net=[socket(DANA, 51514, 2088)], processes=[ps(2088, 1200, "00:07", "sshd"), ps(2089, 2088, "00:07", "sshd")])
    assert knock["connections"] == [] and state_of(knock) == "free"
    tunnel = read(net=[socket(DANA, 51514, 2088)], processes=[ps(2088, 1200, "08:00:00", "sshd"), ps(2089, 2088, "08:00:00", "sshd")])
    assert [c["running"] for c in tunnel["connections"]] == [[]] and state_of(tunnel) == "idle"


def test_a_login_at_the_console_counts_and_a_desktop_there_does_not():
    reading = read(tty=[f"/dev/tty2 {NOW - 100}", f"/dev/ttyS0 {NOW - 90000}"], sessions=[login(3, service="login"), login(4, service="login")],
                   processes=[ps(700, 1, "9-00:00:00", "Xorg", "tty1"), ps(800, 1, "05:00", "login"), ps(801, 800, "05:00", "bash", "tty2"), ps(802, 801, "04:00", "mlxconfig", "tty2"),
                              ps(810, 1, "3-00:00:00", "bash", "ttyS0"), ps(820, 1, "9-00:00:00", "agetty", "tty3")], group=[scope(801, 3), scope(802, 3), scope(810, 4)])
    assert reading["console"] == [{"user": "root", "age": 300, "idle": 100, "running": [{"name": "mlxconfig", "age": 240}]},
                                  {"user": "root", "age": 259200, "idle": 90000, "running": []}]
    assert reading["jobs"] == [] and state_of(reading) == "in_use"


def test_an_editor_over_ssh_is_use_and_its_server_that_stayed_behind_is_no_job():
    editor = dict(processes=[ps(2088, 1200, "01:00:00", "sshd"), ps(2089, 2088, "01:00:00", "sshd"), ps(2090, 2089, "01:00:00", "bash"), ps(4000, 1, "01:00:00", "node"), ps(4001, 4000, "01:00:00", "node")],
                  group=[*(scope(p, 5) for p in (2088, 2089, 2090)), scope(4000, 5), scope(4001, 5)], sessions=[login(5, DANA)])
    joined = {**editor, "processes": [*editor["processes"][:3], ps(4000, 2090, "01:00:00", "node"), ps(4001, 4000, "01:00:00", "node")]}
    here = read(net=[socket(DANA, 51514, 2089, 2088)], script=["4000 /ide", "4001 /ide"], **joined)
    assert here["connections"][0]["running"] == [{"name": "VS Code", "age": 3600}] and state_of(here) == "in_use"
    gone = read(script=["4000 /ide", "4001 /ide"], **editor)
    assert gone["jobs"] == [] and state_of(gone) == "free"


@pytest.mark.parametrize("text", ["", "bash: /bin/sh: not found", answer()[:-30], answer(mark="ffff"), answer().replace(ps(1, 0, "40-03:04:05", "systemd"), "").split("@ps")[0] + f"@ps\n@@lm-use {MARK} end\n",
                                  "This account is not available.\n"])
def test_an_answer_that_is_not_whole_is_no_answer(text):
    with pytest.raises(CheckFailure) as error:
        parse(text, MARK)
    assert error.value.reason == "no_answer"


def test_what_the_accounts_start_files_print_is_not_read():
    noise = "Welcome!\n@ps\n1 0 1:00 0 ? root evil\n@@lm-use 1111 begin\n"
    text = (noise + answer(**TWO_PEOPLE) + "@net\n0 0 10.7.10.11:22 1.2.3.4:5\n").replace("\n", "\r\n")
    assert parse(text, MARK) == read(**TWO_PEOPLE)


def test_names_are_plain_and_short():
    reading = read(processes=[ps(3000, 1, "02:00:00", "\x1b[31mרץ" + "x" * 90)], group=[scope(3000, 7)], sessions=[login(7, "a\x07b" + "c" * 400)])
    job = reading["jobs"][0]
    assert re.fullmatch(r"[\x20-\x7e]{1,40}", job["name"]) and re.fullmatch(r"[\x20-\x7e]{1,253}", job["from"])


# ── what it means ───────────────────────────────────────────────────────────────────────────────────────────────────

def session(address=DANA, idle=None, running=(), seen=True, age=9000):
    return {"address": address, "age": age, "idle": idle, "seen": seen, "user": "root", "running": [{"name": n, "age": a} for n, a in running]}


def reading_of(*connections, jobs=(), console=(), load=0.0, cores=16):
    return {"address": VM, "connections": list(connections), "console": list(console), "jobs": list(jobs), "load": load, "cores": cores, "busiest": []}


@pytest.mark.parametrize("reading,ignored,state", [
    (reading_of(), (), "free"),
    (reading_of(session(idle=3599)), (), "in_use"), (reading_of(session(idle=3600)), (), "idle"), (reading_of(session(idle=None)), (), "idle"),
    (reading_of(session(idle=9999, running=[("python3", 5)])), (), "in_use"),
    (reading_of(load=0.99), (), "free"), (reading_of(load=1.0), (), "running"), (reading_of(load=1.0, cores=128), (), "free"), (reading_of(load=6.4, cores=128), (), "running"),
    (reading_of(session(idle=7200), load=3.0), (), "running"),
    (reading_of(load=None, cores=None), (), "free"),
    (reading_of(session(TOOL, idle=5)), {TOOL}, "free"), (reading_of(session(TOOL, running=[("python3", 60)])), {TOOL}, "free"),
    (reading_of(session(TOOL, running=[("python3", 600)])), {TOOL}, "running"), (reading_of(session(TOOL), session(DANA, idle=5)), {TOOL}, "in_use"),
])
def test_the_state_of_a_reading(reading, ignored, state):
    assert state_of(reading, ignored) == state


# ── the command itself, run by this computer's shell with a made-up ps, ss and loginctl ─────────────────────────────

STUBS = r"""
timeout() { shift; "$@"; }
ss() { [ "$*" = '-tnp state established ( sport = :2222 )' ] || echo "WRONG ss $*"; echo 'Recv-Q Send-Q Local Address:Port Peer Address:Port'; echo '0 0 10.7.10.11:2222 10.7.12.33:51514 users:(("sshd",pid=300,fd=4))'; }
loginctl() { echo "asked $*" >> "$LOG"; echo Id=5; echo Name=root; echo RemoteHost=10.7.12.33; echo Service=sshd; echo Class=user; }
stat() { echo "/dev/pts/0 1799999990"; }
ps() { case "$*" in
  *args=*) cat "$ARGS";;
  *'pid= -o cgroup='*) echo ' 300 0::/user.slice/user-0.slice/session-5.scope'; echo ' 301 0::/user.slice/user-0.slice/session-5.scope'; echo ' 77 0::/system.slice/docker-9.scope';;
  *cgroup=*) echo '0::/user.slice/user-0.slice/session-5.scope'; echo '0::/user.slice/user-0.slice/session-5.scope';;
  *comm=*) echo '  1 0 40-01:02:03 0.0 ? root systemd'; echo '300 1 02:00 0.0 ? root sshd'; echo '301 300 02:00 0.0 pts/0 root bash';;
  *) echo "WRONG ps $*";; esac; }
"""
COMMAND_LINES = [       # what ps shows, and the only thing that may leave the server
    ("python3 /root/tests/bringup.py --password hunter2 --host opt11", "bringup.py"), ("/usr/bin/python3.9 -u run.py", "run.py"), ("python3 -W ignore -X dev run.py", "run.py"),
    ("python3 -m pytest tests/secret", "pytest"), ("python3 -c import os; os.system('x hunter2')", None), ("python3 -uc print('hunter2')", None), ("python3", None),
    ("bash /root/stress.sh hunter2", "stress.sh"), ("/bin/bash -eo pipefail ./go.sh", "go.sh"), ("bash -ex ./go", "go"), ("bash -lc TOKEN=hunter2 ./go.sh", None), ("sh -c export hunter2; ./x", None), ("bash -s hunter2", None),
    ("-bash", None), ("bash TOKEN=hunter2", None), ("perl -ne print hunter2 file", None), ("perl -I /opt/lib tool.pl hunter2", "tool.pl"), ("ruby -e puts(:hunter2)", None),
    ("java -Xmx4g -Dkey=hunter2 -cp /a/hunter2.jar com.lab.Main hunter2", "com.lab.Main"), ("java -jar /opt/agent.jar hunter2", "agent.jar"), ("node /srv/app/server.js hunter2", "server.js"), ("node -e hunter2()", None),
    ("expect -f login.exp hunter2", "login.exp"), ("expect -c spawn hunter2", None), ("sshpass -p hunter2 ssh root@opt12", None), ("mysql -phunter2", None), ("/usr/bin/env hunter2", None),
    ("/root/.vscode-server/bin/abc/node /root/.vscode-server/x --connection-token=hunter2", "/ide"), ("sh /root/.cursor-server/bin/server.sh hunter2", "/ide")]


@pytest.mark.skipif(not shutil.which("sh"), reason="no shell here")
def test_the_command_reads_and_tells_only_names(tmp_path):
    (tmp_path / "args").write_text("".join(f"{500 + n:>6} {line}\n" for n, (line, _) in enumerate(COMMAND_LINES)), encoding="ascii", newline="\n")
    log = tmp_path / "log"
    head = f"ARGS='{(tmp_path / 'args').as_posix()}'; LOG='{log.as_posix()}'; SSH_CONNECTION='{VM} 52144 10.7.10.11 2222'\n" + STUBS
    done = subprocess.run([shutil.which("sh"), "-s"], input=(head + server_use.SCRIPT.replace("MARK", MARK)).encode(), capture_output=True, timeout=60)
    text = done.stdout.decode("utf-8", "replace").replace("\r", "")
    assert done.returncode == 0 and "WRONG" not in text
    assert "hunter2" not in text                # no argument, whatever it holds
    script = text.split("@script\n")[1].split("@sessions")[0].splitlines()
    assert script == [f"{500 + n} {name}" for n, (_, name) in enumerate(COMMAND_LINES) if name]
    assert log.read_text().split() == "asked --no-pager show-session 5 -p Id -p Name -p RemoteHost -p Service -p Class".split()
    reading = parse(text, MARK)
    assert [(c["address"], c["age"]) for c in reading["connections"]] == [(DANA, 120)]
    assert "docker" not in text


def test_the_command_only_reads():
    code = re.sub(r"'[^']*'", "''", server_use.SCRIPT)
    assert not re.search(r"\b(rm|mv|cp|tee|touch|mkdir|kill|pkill|chmod|chown|dd|systemctl|reboot|shutdown|sudo|curl|wget|sh|bash|eval)\b", code)
    assert set(re.findall(r">+\s*(\S+)", code)) <= {"/dev/null;", "/dev/null"}
    assert server_use.SCRIPT.isascii() and "\r" not in server_use.SCRIPT


# ── through the site ────────────────────────────────────────────────────────────────────────────────────────────────

@pytest.fixture
async def use(api, monkeypatch, tmp_path):  # noqa: F811
    """The site with four servers; what each of them answers stands in use.answers (a text, or the reason of a failure)."""
    monkeypatch.setattr(server_use, "AsyncSessionLocal", api.factory)
    for module in (server_use, routes):
        monkeypatch.setattr(module, "get_settings", lambda: api.settings)
    monkeypatch.setattr(server_use, "_checks", {})
    monkeypatch.setattr(server_use, "_wake", None)
    monkeypatch.setattr(server_use, "unavailable", lambda: "")
    monkeypatch.setattr(server_use, "reverse_name", lambda address: {NOAM: "noam-vm.lab.example"}.get(address, ""))
    recorded = []

    async def record(domains):
        recorded.append(domains)
    monkeypatch.setattr(server_use.changes, "record", record)
    hidden = set()

    async def hidden_keys(db):
        return hidden
    monkeypatch.setattr(removed_servers, "hidden_keys", hidden_keys)
    answers, asked = {"local": TWO_PEOPLE, "opt12": {}, "opt13": "auth_failed", "opt14": "unreachable"}, []

    async def probe(server, config, known, networks, mark):
        asked.append(server["key"])
        await asyncio.sleep(0.01)
        said = answers[server["key"]]
        if isinstance(said, str):
            raise CheckFailure(said)
        return answer(mark=mark, **said)
    monkeypatch.setattr(server_use, "probe", probe)
    async with api.factory() as db:
        for name in ("OPT12", "OPT13", "OPT14"):
            db.add(PingTarget(id=name, source_key=f"server:{name.lower()}", name=name, host=name.lower(), source="manual"))
        await db.commit()
        db.add(ServerUseState(id=1, enabled=True, interval_minutes=5, next_run_at=0.0, lease_owner="", lease_until=0.0))
        await db.commit()
    api.app.include_router(routes.router)
    return SimpleNamespace(**vars(api), answers=answers, asked=asked, recorded=recorded, hidden=hidden)


def get(client):
    response = client.get("/api/ssh/use")
    assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
    return response.json()


async def test_a_round_reads_every_server_and_says_why_one_could_not_be_read(use):
    await server_use.run_round()
    with browser(use, "operator") as client:
        answer_ = get(client)
    assert answer_["enabled"] is True and answer_["intervals"] == [2, 5, 10, 15, 30, 60] and answer_["can_check"] is True
    states = {key: (entry["state"], entry["reason"]) for key, entry in answer_["servers"].items()}
    assert states == {"local": ("in_use", ""), "opt12": ("free", ""), "opt13": ("unknown", "auth_failed"), "opt14": ("unknown", "unreachable")}
    entry = answer_["servers"]["local"]
    assert [(p["name"], p["kind"], p["address"], p["host"], p["idle_minutes"], p["running"]) for p in entry["people"]] == [
        (DANA, "address", DANA, "", 0, ["bringup.py"]), ("noam-vm", "host", NOAM, "noam-vm.lab.example", 20, [])]
    assert entry["load"] == 3.2 and entry["cores"] == 32 and entry["busy"] is True and entry["busiest"] == ["bringup.py"]
    assert entry["last_used"]["by"] == DANA and answer_["servers"]["opt12"]["last_used"] is None
    assert answer_["servers"]["opt12"] | {"checked_at": "", "since": ""} == {"state": "free", "reason": "", "checked_at": "", "since": "", "people": [], "jobs": [], "jobs_total": 0,
        "last_used": None, "load": 0.2, "cores": 16, "busy": False, "busiest": []}


async def test_a_viewer_learns_the_state_and_given_names_only(use):
    use.answers["opt12"] = dict(processes=[ps(3000, 1, "05:00:00", "stress")], group=[scope(3000, 7)], sessions=[login(7, NOAM)])
    await server_use.run_round()
    with browser(use, "operator") as client:
        assert client.put("/api/ssh/use/addresses", json={"address": DANA, "name": "Dana Levi"}).status_code == 200
    with browser(use, "viewer") as client:
        text = client.get("/api/ssh/use").text
        for path, method, body in (("", "PUT", {"enabled": False}), ("/check", "POST", None), ("/local/check", "POST", None), ("/addresses", "GET", None), ("/addresses", "PUT", {"address": DANA, "name": "x"})):
            assert client.request(method, f"/api/ssh/use{path}", json=body).status_code == 403
    for secret in ("10.7.", "noam", "bringup", "root", "stress", "3.2"):
        assert secret not in text
    servers = json.loads(text)["servers"]
    assert [set(p) for p in servers["local"]["people"]] == [{"name", "kind", "since", "idle_minutes"}] * 2
    assert [(p["name"], p["kind"]) for p in servers["local"]["people"]] == [("Dana Levi", "named"), ("", "other")]
    assert set(servers["local"]) == {"state", "reason", "checked_at", "since", "people", "jobs_total", "last_used"}
    assert servers["opt12"]["state"] == "running" and servers["opt12"]["jobs_total"] == 1 and servers["opt12"]["last_used"]["by"] == ""
    assert servers["local"]["last_used"]["by"] == "Dana Levi"


async def test_a_name_for_an_address(use):
    async with use.factory() as db:
        for number, name in enumerate(("Old Name", "Dana Levi")):
            db.add(ssh_store.SshSession(user=f"u{number}", user_name=name, server_key="local", host="127.0.0.1", client_ip=DANA, started_at=float(number), ended_at=float(number + 1)))
        await db.commit()
    await server_use.run_round()
    with browser(use, "operator") as client:
        rows = {row["address"]: row for row in client.get("/api/ssh/use/addresses").json()["addresses"]}
        assert set(rows) == {DANA, NOAM} and rows[DANA]["suggested"] == "Dana Levi" and rows[DANA]["servers"] == ["local"] and rows[NOAM]["host"] == "noam-vm.lab.example"
        saved = client.put("/api/ssh/use/addresses", json={"address": f"::ffff:{DANA}", "name": "  Dana\u2028 \x07 Levi "}).json()["address"]
        assert (saved["name"], saved["suggested"], saved["counts"]) == ("Dana Levi", "", True)
        assert get(client)["servers"]["local"]["people"][0]["name"] == "Dana Levi" and get(client)["servers"]["local"]["people"][0]["kind"] == "named"
        assert get(client)["servers"]["local"]["last_used"]["by"] == "Dana Levi"
        for body, status in (({"address": "10.7.9.9", "name": "x"}, 404), ({"address": "opt11", "name": "x"}, 404), ({"address": DANA, "name": "x" * 61}, 400), ({"address": DANA, "name": 5}, 400),
                             ({"address": DANA}, 400), ({"address": DANA, "name": "x", "more": 1}, 400), ([], 400), ({"address": DANA, "counts": False}, 403)):
            assert client.put("/api/ssh/use/addresses", json=body).status_code == status, body
        assert client.put("/api/ssh/use/addresses", json={"address": DANA, "name": ""}).json()["address"]["name"] == ""
        assert get(client)["servers"]["local"]["people"][0]["kind"] == "address"
    async with use.factory() as db:
        events = (await db.execute(select(ssh_store.SshSession.event, ssh_store.SshSession.user).where(ssh_store.SshSession.event.like("use_%")))).all()
    assert [tuple(row) for row in events] == [("use_address_named", "operator")] * 2


async def test_an_address_that_is_a_tool_does_not_make_a_server_used(use):
    use.answers["opt12"] = dict(net=[socket(TOOL, 40000, 2089, 2088)], tty=[], processes=[ps(2088, 1200, "00:30", "sshd"), ps(2089, 2088, "00:30", "sshd"), ps(2090, 2089, "00:30", "cat")],
                                group=[scope(p, 5) for p in (2088, 2089, 2090)], sessions=[login(5, TOOL)])
    await server_use.run_round()
    with browser(use) as client:
        assert get(client)["servers"]["opt12"]["state"] == "in_use"
        used = get(client)["servers"]["opt12"]["last_used"]
        entry = client.put("/api/ssh/use/addresses", json={"address": TOOL, "counts": False}).json()["address"]
        assert entry["counts"] is False and entry["servers"] == ["opt12"]
        now = get(client)["servers"]["opt12"]
        assert now["state"] == "free" and now["people"] == [] and now["last_used"] == used
        assert get(client)["servers"]["local"]["state"] == "in_use"
        assert client.put("/api/ssh/use/addresses", json={"address": TOOL, "counts": "no"}).status_code == 400
        client.put("/api/ssh/use/addresses", json={"address": TOOL, "counts": True})
        assert get(client)["servers"]["opt12"]["state"] == "in_use"
    async with use.factory() as db:
        assert (await db.execute(select(ssh_store.SshSession.event).where(ssh_store.SshSession.event.like("use_%")))).scalars().all() == ["use_address_changed"] * 2


async def test_a_server_that_refused_the_sign_in_is_left_alone_for_an_hour_unless_somebody_asks(use):
    await server_use.run_round()
    use.asked.clear()
    await server_use.run_round()
    assert sorted(use.asked) == ["local", "opt12", "opt14"]
    with browser(use, "operator") as client:
        use.answers["opt13"] = {}
        assert client.post("/api/ssh/use/opt13/check").json()["server"]["state"] == "free"
        use.answers["opt13"] = "host_key_changed"
        assert client.post("/api/ssh/use/opt13/check").json()["server"] | {"checked_at": "", "since": ""} == {"state": "unknown", "reason": "host_key_changed", "checked_at": "", "since": "",
            "people": [], "jobs": [], "jobs_total": 0, "last_used": None, "load": None, "cores": None, "busy": False, "busiest": []}
        use.asked.clear()
        await server_use.run_round()
        assert "opt13" not in use.asked
        assert client.post("/api/ssh/use/check").json() == {"started": True}
        await server_use.run_round()
        assert "opt13" in use.asked


async def test_the_option_is_off_until_an_admin_turns_it_on(use):
    async with use.factory() as db:
        await db.execute(ServerUseState.__table__.delete())
        await db.commit()
    with browser(use) as client:
        first = get(client)
        assert first["enabled"] is False and first["servers"] == {} and first["interval_minutes"] == 5 and first["next_at"] is None and first["checking"] is False
        assert client.post("/api/ssh/use/check").status_code == client.post("/api/ssh/use/local/check").status_code == 409
        for body in ({"enabled": "yes"}, {"interval_minutes": 1}, {"interval_minutes": True}, {"interval_minutes": "5"}, {}, {"enabled": True, "x": 1}, [1]):
            assert client.put("/api/ssh/use", json=body).status_code == 400, body
        on = client.put("/api/ssh/use", json={"enabled": True, "interval_minutes": 10}).json()
        assert on["enabled"] is True and on["interval_minutes"] == 10 and on["checking"] is True
        assert set(on["servers"]) == {"local", "opt12", "opt13", "opt14"} and {(s["state"], s["reason"]) for s in on["servers"].values()} == {("unknown", "waiting")}
        await server_use.run_round()
        assert get(client)["servers"]["local"]["state"] == "in_use"
        assert client.put("/api/ssh/use", json={"interval_minutes": 30}).json()["interval_minutes"] == 30
        assert client.put("/api/ssh/use", json={"enabled": False}).json()["servers"] == {}
        again = client.put("/api/ssh/use", json={"enabled": True}).json()["servers"]["local"]
        assert (again["state"], again["reason"], again["checked_at"]) == ("unknown", "waiting", None)       # yesterday's reading is no answer
        assert again["last_used"]["by"] == DANA                                                              # but it was used then
        monkey = [row["event"] for row in client.get("/api/ssh/sessions").json() if row["event"].startswith("use_")]
        assert monkey == ["use_check_on", "use_check_off", "use_check_changed", "use_check_on"]
    with browser(use, "operator") as client:
        assert client.put("/api/ssh/use", json={"enabled": False}).status_code == 403


async def test_it_cannot_be_turned_on_where_ssh_cannot_run(use, monkeypatch):
    monkeypatch.setattr(server_use, "unavailable", lambda: "This VM cannot run the ssh command.")
    with browser(use) as client:
        assert get(client)["can_check"] is False and get(client)["why_not"] == "This VM cannot run the ssh command."
        assert client.post("/api/ssh/use/local/check").status_code == 409
        client.put("/api/ssh/use", json={"enabled": False})
        refused = client.put("/api/ssh/use", json={"enabled": True})
        assert refused.status_code == 409 and refused.json()["detail"] == "This VM cannot run the ssh command."


async def test_an_old_reading_is_not_shown_as_the_state_of_now(use):
    await server_use.run_round()
    async with use.factory() as db:
        await db.execute(update(ServerUse).values(checked_at=time.time() - 16 * 60))
        await db.commit()
    with browser(use, "operator") as client:
        entry = get(client)["servers"]["opt12"]
        assert (entry["state"], entry["reason"], entry["since"]) == ("unknown", "late", None) and entry["checked_at"] and entry["load"] is None
        assert get(client)["servers"]["local"]["people"] == [] and get(client)["servers"]["local"]["last_used"]["by"] == DANA
        assert get(client)["servers"]["opt14"]["reason"] == "unreachable"
        assert [row["servers"] for row in client.get("/api/ssh/use/addresses").json()["addresses"]] == [[], []]
        assert client.post("/api/ssh/use/local/check").json()["server"]["state"] == "in_use"
        async with use.factory() as db:
            await db.execute(update(ServerUseState).values(interval_minutes=60))
            await db.execute(update(ServerUse).values(checked_at=time.time() - 100 * 60))
            await db.commit()
        assert get(client)["servers"]["opt12"]["state"] == "free"          # with a round an hour, that is the last one


async def test_removed_servers_are_not_read_and_not_shown(use):
    await server_use.run_round()
    use.hidden.add("opt12")
    use.asked.clear()
    await server_use.run_round()
    assert "opt12" not in use.asked
    with browser(use, "operator") as client:
        assert "opt12" not in get(client)["servers"]
        assert client.post("/api/ssh/use/opt12/check").status_code == 404 and client.post("/api/ssh/use/nobody/check").status_code == 404
    async with use.factory() as db:
        assert await db.get(ServerUse, "opt12") is None


async def test_a_terminal_of_the_site_is_the_person_who_opened_it(use):
    use.answers["local"] = dict(net=[socket(VM, 50001, 2101, 2088), socket(VM, 50002, 2301, 2288)], tty=[f"/dev/pts/0 {NOW - 30}", f"/dev/pts/1 {NOW - 30}"],
                                processes=[ps(2088, 1200, "10:00", "sshd"), ps(2101, 2088, "10:00", "sshd"), ps(2102, 2101, "10:00", "bash", "pts/0"),
                                           ps(2288, 1200, "03:00:00", "sshd"), ps(2301, 2288, "03:00:00", "sshd"), ps(2302, 2301, "03:00:00", "bash", "pts/1")])
    async with use.factory() as db:
        db.add(ssh_store.SshSession(user="dana", user_name="Dana Levi", server_key="local", host="127.0.0.1", started_at=time.time() - 601))
        db.add(ssh_store.SshSession(user="noam", user_name="Noam", server_key="opt12", host="127.0.0.1", started_at=time.time() - 601))
        db.add(ssh_store.SshSession(user="old", user_name="Old", server_key="local", host="127.0.0.1", started_at=time.time() - 601, ended_at=time.time() - 500))
        await db.commit()
    await server_use.run_round()
    with browser(use, "operator") as client:
        people = get(client)["servers"]["local"]["people"]
    assert sorted((p["name"], p["kind"]) for p in people) == [("Dana Levi", "site"), ("Lab Manager VM", "vm")]
    with browser(use, "viewer") as client:
        assert sorted((p["name"], p["kind"]) for p in get(client)["servers"]["local"]["people"]) == [("", "other"), ("Dana Levi", "site")]


async def test_two_who_ask_at_once_share_one_sign_in(use):
    async with use.factory() as db:
        known, servers = await server_use.lab_servers(db)
    server = next(s for s in servers if s["key"] == "local")
    await asyncio.gather(*(server_use.check(server, {}, known, []) for _ in range(5)))
    assert use.asked == ["local"]
    await server_use.check(server, {}, known, [])
    assert use.asked == ["local", "local"]


async def test_since_holds_while_the_state_does(use):
    await server_use.run_round()
    async with use.factory() as db:
        first = (await db.get(ServerUse, "opt12")).since
    await asyncio.sleep(0.02)
    await server_use.run_round()
    async with use.factory() as db:
        assert (await db.get(ServerUse, "opt12")).since == first
    use.answers["opt12"] = TWO_PEOPLE
    await server_use.run_round()
    async with use.factory() as db:
        assert (await db.get(ServerUse, "opt12")).since > first


async def test_one_process_runs_a_round_and_the_pages_are_told(use):
    loops = [asyncio.create_task(server_use.use_loop()) for _ in range(2)]
    try:
        for _ in range(200):
            await asyncio.sleep(0.02)
            if use.recorded:
                break
        assert use.recorded == [("use",)] and sorted(use.asked) == ["local", "opt12", "opt13", "opt14"]
        async with use.factory() as db:
            row = await db.get(ServerUseState, 1)
            assert row.lease_owner == "" and row.next_run_at > time.time() + 240 and row.last_completed_at
            assert not await server_use.claim(db, "other", time.time())
            assert await server_use.claim(db, "other", time.time() + 301) and not await server_use.claim(db, "third", time.time() + 302)
    finally:
        for task in loops:
            task.cancel()
        await asyncio.gather(*loops, return_exceptions=True)


async def test_the_loop_rests_while_the_option_is_off_or_ssh_cannot_run(use, monkeypatch):
    monkeypatch.setattr(server_use, "unavailable", lambda: "No ssh here.")
    task = asyncio.create_task(server_use.use_loop())
    await asyncio.sleep(0.2)
    async with use.factory() as db:
        assert (await db.get(ServerUseState, 1)).next_run_at == 0.0
        await db.execute(update(ServerUseState).values(enabled=False))
        await db.commit()
    monkeypatch.setattr(server_use, "unavailable", lambda: "")
    server_use.wake()
    await asyncio.sleep(0.2)
    task.cancel()
    await asyncio.gather(task, return_exceptions=True)
    assert use.asked == [] and use.recorded == []


async def test_an_answer_nobody_thought_of_does_not_end_the_round(use, monkeypatch):
    real = server_use.parse

    def broken(text, mark):
        if "bringup.py" in text:
            raise RuntimeError("unexpected")
        return real(text, mark)
    monkeypatch.setattr(server_use, "parse", broken)
    await server_use.run_round()
    with browser(use, "operator") as client:
        servers = get(client)["servers"]
    assert (servers["local"]["state"], servers["local"]["reason"]) == ("unknown", "no_answer") and servers["opt12"]["state"] == "free"


async def test_strangers_are_forgotten_and_named_addresses_stay(use):
    old = time.time() - 91 * 86400
    async with use.factory() as db:
        for address, name, counts in (("10.7.1.1", "", True), ("10.7.1.2", "Named", True), ("10.7.1.3", "", False)):
            db.add(ServerUseAddress(address=address, name=name, host="", host_at=0.0, counts=counts, first_seen=old, last_seen=old))
        await db.commit()
    await server_use.name_addresses()
    async with use.factory() as db:
        assert set(await server_use.address_book(db)) == {"10.7.1.2", "10.7.1.3"}


async def test_without_user_accounts_there_is_no_ssh_and_no_check(use, monkeypatch):
    monkeypatch.undo()
    use.settings.accounts_enabled = False
    for module in (accounts, ssh, server_use, routes):
        monkeypatch.setattr(module, "get_settings", lambda: use.settings)
    with TestClient(use.app) as client:
        answer_ = client.get("/api/ssh/use").json()
        assert answer_["enabled"] is False and answer_["can_check"] is False and "user accounts" in answer_["why_not"] and answer_["servers"] == {}
        for method, path in (("PUT", ""), ("POST", "/check"), ("POST", "/local/check"), ("GET", "/addresses")):
            assert client.request(method, f"/api/ssh/use{path}", json={"enabled": True} if method == "PUT" else None).status_code == 403


# ── the sign-in, against an SSH server on this computer ─────────────────────────────────────────────────────────────

async def server_and_config(api, **changes):
    async with api.factory() as db:
        known = await ssh_store.known_servers(db)
        networks = await ssh.lab_networks(db)
    return next(s for s in known if s["key"] == "local"), {**ssh_store.read_config(), **changes}, known, networks


@contextmanager
def one_command_server(client, monkeypatch, library, reply, accept, host_key=None):
    """An SSH server on 127.0.0.1 that accepts one key and runs one command, with everything it was asked for."""
    seen = {"exec": [], "stdin": "", "pty": 0, "shell": 0}
    host_key = host_key or library.generate_private_key("ssh-ed25519")

    class Session(library.SSHServerSession):
        def connection_made(self, channel):
            self.channel = channel

        def pty_requested(self, *args):
            seen["pty"] += 1
            return True

        def shell_requested(self):
            seen["shell"] += 1
            return True

        def exec_requested(self, command):
            seen["exec"].append(command)
            return True

        def data_received(self, data, datatype):
            seen["stdin"] += data

        def eof_received(self):
            self.channel.write(reply(seen["stdin"]))
            self.channel.exit(0)
            return False

    class Server(library.SSHServer):
        def begin_auth(self, username):
            return True

        def public_key_auth_supported(self):
            return True

        def validate_public_key(self, username, key):
            return username == "root" and key.get_fingerprint() in {k.get_fingerprint() for k in accept}

        def session_requested(self):
            return Session()

    async def start():
        return await library.create_server(Server, "127.0.0.1", 0, server_host_keys=[host_key], line_editor=False)

    async def here(host):
        return "127.0.0.1"          # the site itself never resolves a server to its own computer
    monkeypatch.setattr(ssh, "resolve_target", here)
    listener, real = client.portal.call(start), library.connect

    async def connect(host, *, port, **options):
        assert (host, port) == ("127.0.0.1", 22)
        return await real("127.0.0.1", listener.get_port(), **options)
    monkeypatch.setattr(library, "connect", connect)
    try:
        yield seen
    finally:
        monkeypatch.setattr(library, "connect", real)

        async def stop():
            listener.close()
            await listener.wait_closed()
        client.portal.call(stop)


def vm_key(api, library):
    key = library.generate_private_key("ssh-ed25519")
    path = api.vm_keys / "id_ed25519"
    key.write_private_key(str(path))
    path.chmod(0o600)
    return key


async def test_the_check_signs_in_like_the_terminal_and_runs_its_one_command(api, monkeypatch, library):  # noqa: F811
    key = vm_key(api, library)
    server, config, known, networks = await server_and_config(api)
    with browser(api) as client:
        with one_command_server(client, monkeypatch, library, lambda script: answer(mark=MARK, **TWO_PEOPLE), [key.convert_to_public()]) as seen:
            text = client.portal.call(server_use.probe, server, config, known, networks, MARK)
            assert parse(text, MARK) == read(**TWO_PEOPLE)
            assert seen == {"exec": ["/bin/sh -s"], "stdin": server_use.SCRIPT.replace("MARK", MARK), "pty": 0, "shell": 0}
        assert ssh_store.known_host("local")          # the server's key is kept, as after a terminal
        with one_command_server(client, monkeypatch, library, lambda script: "", [key.convert_to_public()]) as seen:       # another host key
            with pytest.raises(CheckFailure) as error:
                client.portal.call(server_use.probe, server, config, known, networks, MARK)
            assert error.value.reason == "host_key_changed" and seen["exec"] == []


async def test_a_refused_sign_in_says_so(api, monkeypatch, library):  # noqa: F811
    vm_key(api, library)
    server, config, known, networks = await server_and_config(api)
    with browser(api) as client:
        with one_command_server(client, monkeypatch, library, lambda script: "", []) as seen:
            with pytest.raises(CheckFailure) as error:
                client.portal.call(server_use.probe, server, config, known, networks, MARK)
        assert error.value.reason == "auth_failed" and seen["exec"] == []


async def test_only_servers_the_terminal_may_reach_are_read(api, monkeypatch):  # noqa: F811
    server, config, known, networks = await server_and_config(api)
    never = lambda *args, **kwargs: pytest.fail("a connection was tried")
    monkeypatch.setattr(ssh, "connect_target", never)
    monkeypatch.setattr(server_use, "run_system", never)

    async def reason(server, config, networks=networks):
        with pytest.raises(CheckFailure) as error:
            await server_use.probe(server, config, known, networks, MARK)
        return error.value.reason
    assert await reason({**server, "key": "other", "name": "other", "host": "other"}, config) == "not_allowed"
    assert await reason(server, {**config, "key_source": "system", "denied": ["local"]}) == "not_allowed"

    async def nowhere(host, cached=True):
        return ()
    monkeypatch.setattr(ssh, "host_addresses", nowhere)
    assert await reason(server, config) == "unresolved"


async def test_the_vms_own_ssh_command_gets_the_script_and_a_checked_address(api, monkeypatch):  # noqa: F811
    server, config, known, _ = await server_and_config(api, key_source="system")
    calls, outcome = [], [(b"text", b"", 0)]

    async def run_system(argv, env, script, timeout):
        calls.append((argv, script))
        return outcome[0]
    monkeypatch.setattr(server_use, "run_system", run_system)
    monkeypatch.setattr(server_use, "get_settings", lambda: api.settings)
    monkeypatch.setattr(ssh, "system_ssh_path", lambda: ("/usr/bin/ssh", ""))
    import ipaddress
    inside = [ipaddress.ip_network("127.0.0.0/8")]

    async def target(host):
        return "127.0.0.1"
    monkeypatch.setattr(ssh, "connect_target", target)
    assert await server_use.probe(server, config, known, inside, MARK) == "text"
    argv, script = calls[0]
    assert argv[:2] == ["/usr/bin/ssh", "-T"] and argv[-3:] == ["--", "127.0.0.1", "/bin/sh -s"] and "BatchMode=yes" in argv and "HostName=127.0.0.1" in argv and "RequestTTY=no" in argv
    assert script == server_use.SCRIPT.replace("MARK", MARK).encode()
    with pytest.raises(CheckFailure) as error:
        await server_use.probe(server, config, known, [ipaddress.ip_network("10.0.0.0/8")], MARK)
    assert error.value.reason == "outside" and len(calls) == 1
    for said, reason in ((b"root@127.0.0.1: Permission denied (publickey).", "auth_failed"), (b"@@@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @@@\nHost key verification failed.", "host_key_changed"),
                         (b"ssh: connect to host 127.0.0.1 port 22: Connection refused", "refused")):
        outcome[0] = (b"", said, 255)
        with pytest.raises(CheckFailure) as error:
            await server_use.probe(server, config, known, inside, MARK)
        assert error.value.reason == reason, said


async def test_the_program_is_given_the_script_and_never_outlives_the_check():
    echo = [sys.executable, "-c", "import sys; data = sys.stdin.read(); print(len(data)); print('note', file=sys.stderr); sys.exit(3)"]
    out, err, status = await server_use.run_system(echo, None, b"x" * 200000, 30)
    assert (out.strip(), err.strip(), status) == (b"200000", b"note", 3)
    started = time.monotonic()
    with pytest.raises(asyncio.TimeoutError):
        await server_use.run_system([sys.executable, "-c", "import time; print('go', flush=True); time.sleep(60)"], None, b"", 1.5)
    assert time.monotonic() - started < 20
