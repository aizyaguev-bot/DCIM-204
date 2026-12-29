"""Who uses the lab servers over SSH, and what was left running on them (docs/ssh-terminal.md, "SSH use").

An option, off until an Admin turns it on. Every few minutes the VM signs in to every server SSH is allowed for, exactly
as the SSH terminal does (same approvals, networks, keys and host keys), and runs one fixed command that only reads: the
SSH connections and the address each comes from, the programs of login sessions, the load. People share the root account,
so the address a connection comes from (a person's VM) is what tells them apart; it can be given a name on the site.

A server that was not read is "unknown" with a reason, never "free". Nothing here writes on a server, and a program's
arguments never leave it: only its name, or the file name of the script it runs.
"""
import asyncio
from collections import defaultdict
from contextlib import suppress
from datetime import datetime, timezone
import ipaddress
import json
import logging
import os
import re
import secrets
import signal
import socket
import time
import unicodedata
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import Boolean, Float, Integer, String, delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Mapped, mapped_column

from . import changes, ssh_store
from .config import get_settings
from .database import AsyncSessionLocal, Base
from .ping_monitor import validate_host

log = logging.getLogger(__name__)
INTERVALS = (2, 5, 10, 15, 30, 60)      # minutes between two rounds
IDLE_SECONDS = 3600                     # no key pressed for this long and nothing running: the session is idle
READ_SECONDS = 15                       # for the command itself, after the connection stands
OUTPUT_LIMIT = 1024 * 1024
CONCURRENCY = 6
LEASE_SECONDS = 120
RETRY_SECONDS = 3600                    # after a refused sign-in or a changed host key: a server may lock out who keeps trying
SLOW_RETRY = frozenset({"auth_failed", "host_key_changed"})
NAME_SECONDS = 24 * 3600                # how long a DNS name is believed; an address without one is asked about hourly
ADDRESS_DAYS = 90                       # an address nobody named is forgotten when it was not seen for this long
MAX_NAME = 60
REASONS = frozenset({"waiting", "unreachable", "refused", "auth_failed", "host_key_changed", "connect_timeout", "connection_failed",
                     "not_allowed", "outside", "unresolved", "no_answer"})


class ServerUse(Base):
    """The last check of one server. reading_json: what the last answer said (parse()); the names are looked up when shown."""
    __tablename__ = "server_use"
    server_key: Mapped[str] = mapped_column(String, primary_key=True)
    state: Mapped[str] = mapped_column(String, default="unknown")
    reason: Mapped[str] = mapped_column(String, default="waiting")
    since: Mapped[float | None] = mapped_column(Float, nullable=True)
    checked_at: Mapped[float | None] = mapped_column(Float, nullable=True)
    reading_json: Mapped[str] = mapped_column(String, default="")
    retry_at: Mapped[float] = mapped_column(Float, default=0.0)
    last_used_at: Mapped[float | None] = mapped_column(Float, nullable=True)
    last_used_json: Mapped[str] = mapped_column(String, default="")


class ServerUseAddress(Base):
    """An address people connect from: its DNS name, the name it was given, and whether its connections count as use."""
    __tablename__ = "server_use_addresses"
    address: Mapped[str] = mapped_column(String, primary_key=True)
    name: Mapped[str] = mapped_column(String, default="")
    host: Mapped[str] = mapped_column(String, default="")
    host_at: Mapped[float] = mapped_column(Float, default=0.0)
    counts: Mapped[bool] = mapped_column(Boolean, default=True)
    first_seen: Mapped[float] = mapped_column(Float)
    last_seen: Mapped[float] = mapped_column(Float)


class ServerUseState(Base):
    """The option (one row) and which process runs the round."""
    __tablename__ = "server_use_state"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    interval_minutes: Mapped[int] = mapped_column(Integer, default=5)
    next_run_at: Mapped[float] = mapped_column(Float, default=0.0)
    lease_owner: Mapped[str] = mapped_column(String, default="")
    lease_until: Mapped[float] = mapped_column(Float, default=0.0)
    last_completed_at: Mapped[float | None] = mapped_column(Float, nullable=True)


class CheckFailure(Exception):
    """A server could not be read; reason is one of REASONS and never carries a program's own text."""

    def __init__(self, reason):
        super().__init__(reason)
        self.reason = reason if reason in REASONS else "connection_failed"


# ── the command ─────────────────────────────────────────────────────────────────────────────────────────────────────
# Given to /bin/sh over standard input, so the account's own shell does not matter; as one function, so that no command in
# it can read the rest of the script. Marks with a number of this one check frame the answer: what the account's start files
# print around it is not read. ps runs several times, because only the last column of its output may hold spaces. Of a
# program's arguments only the file name of a script leaves the server, never a command given as text, a value or a secret.
SCRIPT = r"""exec 2>/dev/null
LC_ALL=C; PATH=/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/bin; export LC_ALL PATH
t() { if command -v timeout >/dev/null; then timeout 5 "$@"; else "$@"; fi; }
p() { ps --ppid 2 -p 2 --deselect -ww "$@"; }
use() {
port=${SSH_CONNECTION##* }; port=${port:-22}
echo "@@lm-use MARK begin"
echo "@self $$ $SSH_CONNECTION"
echo "@now $(date +%s)"
echo "@load $(cat /proc/loadavg)"
echo "@cores $(grep -c '^processor' /proc/cpuinfo)"
echo "@net"; t ss -tnp state established "( sport = :$port )" || t netstat -tnp
echo "@tty"; stat -c '%n %X' /dev/pts/[0-9]* /dev/tty[1-9] /dev/ttyS[0-3]
echo "@ps"; p -o pid= -o ppid= -o etime= -o pcpu= -o tty= -o user:32= -o comm=
echo "@group"; p -o pid= -o cgroup= | grep -e session- -e tmux-spawn- -e '/sshd*[.@]'
echo "@script"; p -o pid= -o args= | awk '
  /\/\.(vscode|cursor|windsurf)[a-z-]*-server\// { print $1, "/ide"; next }
  { cmd = $2; sub(/^-/, "", cmd); n = split(cmd, part, "/"); cmd = part[n]
    if (cmd !~ /^(python[0-9.]*|perl|ruby|bash|sh|dash|ksh|zsh|java|node|expect|tclsh[0-9.]*)$/) next
    code = "^-[A-Za-z]*c"; value = "^-[WX]$"
    if (cmd ~ /^(ba|da|k|z)?sh$/) { code = "^-[a-z]*[cs]"; value = "^[-+][a-z]*[oO]$|^--(rcfile|init-file)$" }
    if (cmd ~ /^(perl|ruby)$/) { code = "^-[A-Za-z0-9]*[eE]"; value = "^-[Ir]$" }
    if (cmd == "node") { code = "^(-e|-p|-pe|--eval|--print)"; value = "^(-r|--require)$" }
    if (cmd == "java") { code = "^$"; value = "^(-cp|-classpath|--class-path|-p|--module-path)$" }
    for (i = 3; i <= NF; i++) {
      a = $i
      if (a ~ code || a == "-") next
      if (a ~ value) { i++; continue }
      if (a == "-m" || a == "-jar") a = $(i + 1); else if (a ~ /^[-+]/) continue
      n = split(a, part, "/"); if (part[n] ~ /^[A-Za-z0-9_][A-Za-z0-9_.,+@%:-]*$/) print $1, part[n]
      next } }'
ids=$(p -o cgroup= | sed -n 's/.*session-\([A-Za-z0-9]*\)\.scope.*/\1/p' | sort -u | head -n 100)
echo "@sessions"; [ -n "$ids" ] && t loginctl --no-pager show-session $ids -p Id -p Name -p RemoteHost -p Service -p Class
echo "@@lm-use MARK end"
}
use </dev/null
"""

SHELLS = frozenset("sh bash dash ash zsh ksh mksh csh tcsh fish".split())
# Programs of a session that are no work of their own: shells, what carries a session, multiplexers, viewers and editors.
TOOLS = SHELLS | frozenset((
    "login", "agetty", "su", "sudo", "doas", "sshd", "sshd-session", "sshd-auth", "sftp-server", "systemd", "(sd-pam)",
    "ssh-agent", "gpg-agent", "dbus-daemon", "dbus-broker", "dbus-broker-lau", "dbus-launch", "dbus-run-sessio", "pulseaudio", "pipewire", "wireplumber",
    "gvfsd", "gvfsd-fuse", "dconf-service", "gnome-keyring-d", "xdg-document-po", "xdg-permission-",
    "tmux", "tmux: server", "tmux: client", "screen", "SCREEN", "byobu", "zellij", "dtach", "abduco",
    "less", "more", "most", "man", "tail", "watch", "top", "htop", "atop", "btop", "iotop", "iftop", "nload", "glances", "journalctl",
    "vi", "vim", "nvim", "view", "nano", "emacs", "mc", "ranger"))
# A desktop, also one that a VNC server shows, is no work either: what somebody started in its terminal is.
DESKTOP = re.compile(r"Xvnc|Xtigervnc|Xorg$|Xwayland|x11vnc|vnc(config|server|session)|gnome-|gsd-|gvfs|gjs|mutter|ibus|evolution-|at-spi|tracker-|goa-|gcr-|"
                     r"xfce4|xfconfd|xfwm4|xfdesktop|xfsettingsd|Thunar|mate-|marco$|caja$|polkit-|nm-applet|colord|notify-osd|openbox|fluxbox|twm$|xterm$|xclock$|kwin|kded|plasma|"
                     r"kactivity|konsole$|abrt-applet|seapplet|tumblerd|obexd|xinit$|startx$|xstartup$|dbus-|xdg-")
# Sessions the system opens by itself, or a desktop: what runs in them was not left there over SSH.
OTHER_SERVICES = re.compile(r"(crond?|atd|anacron|systemd-user|gdm|lightdm|sddm|xdm|kdm)\b|gdm-|lightdm-")
IDE, IDE_NAME = "/ide", "VS Code"
PROCESS = re.compile(r"\s*(\d+)\s+(\d+)\s+(\S+)\s+([\d.]+)\s+(\S+)\s+(\S+)\s+(.+?)\s*")
AGE = re.compile(r"(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)")
SESSION = re.compile(r"session-([A-Za-z0-9]+)\.scope")


def clean(value, limit=40):
    return re.sub(r"[^\x20-\x7e]", "?", str(value or "")).strip()[:limit]


def canonical(value):
    """The one spelling of an address ("::ffff:10.0.0.5" is 10.0.0.5), or "" for anything else."""
    try:
        address = ipaddress.ip_address(str(value).strip().strip("[]").split("%")[0])
    except ValueError:
        return ""
    return str(getattr(address, "ipv4_mapped", None) or address)


def endpoint(token):
    host, _, port = token.rpartition(":")
    address = canonical(host)
    return (address, int(port)) if address and port.isdigit() else None


def number(value, kind=float):
    try:
        return kind(value)
    except (TypeError, ValueError):
        return None


def sections(text, mark):
    """The lines of the answer by their section, or CheckFailure when it did not come to its end."""
    lines = text.replace("\r", "").split("\n")
    try:
        start = lines.index(f"@@lm-use {mark} begin")
        end = lines.index(f"@@lm-use {mark} end", start)
    except ValueError:
        raise CheckFailure("no_answer") from None
    found, current = defaultdict(list), "none"
    for line in lines[start + 1:end]:
        if line.startswith("@"):
            current, _, rest = line[1:].partition(" ")
            if rest:
                found[current].append(rest)
        elif line.strip():
            found[current].append(line)
    return found


def parse(text, mark):
    """The answer of SCRIPT as plain data, ages in seconds:
    {"address": the VM's own address there, "connections": [{address, age, idle, user, seen, running: [{name, age}]}],
     "console": [{user, idle, running}], "jobs": [{name, age, user, from, count}], "load", "cores", "busiest": [name]}.
    seen: its processes could be told (a check that does not sign in as root sees only the addresses)."""
    part = sections(text, mark)
    if not part["ps"]:
        raise CheckFailure("no_answer")
    now = number((part["now"] or [""])[0], int) or int(time.time())
    own = (part["self"] or [""])[0].split()
    own_pid, own_end = number(own[0], int) if own else None, (canonical(own[1]), number(own[2], int)) if len(own) > 2 else None
    own_port = number(own[4], int) if len(own) > 4 else 22

    processes, children = {}, defaultdict(list)
    for line in part["ps"]:
        match = PROCESS.fullmatch(line)
        if not match:
            continue
        pid, parent, age, busy, tty, user, name = match.groups()
        if name.endswith("<defunct>"):
            continue                            # it ended; only its number is left
        days, hours, minutes, seconds = (int(x or 0) for x in (AGE.fullmatch(age) or AGE.fullmatch("0:0")).groups())
        processes[int(pid)] = {"pid": int(pid), "parent": int(parent), "age": ((days * 24 + hours) * 60 + minutes) * 60 + seconds, "busy": number(busy) or 0.0,
                               "tty": tty, "user": clean(user, 32), "name": clean(name)}
        children[int(parent)].append(int(pid))
    groups = {number(line.split(None, 1)[0], int): line for line in part["group"]}
    for line in part["script"]:
        pid, _, name = line.strip().partition(" ")
        process = processes.get(number(pid, int))
        if process and name:
            process["ide" if name == IDE else "script"] = clean(name)
    logins, login = {}, {}
    for line in part["sessions"]:
        key, _, value = line.partition("=")
        if key == "Id":
            login = logins.setdefault(value.strip(), {})
        login[key] = value.strip()

    def tree(roots):
        found, todo = [], [pid for pid in roots if pid in processes]
        while todo:
            pid = todo.pop(0)
            if pid not in found:
                found.append(pid)
                todo += children.get(pid, [])
        return found

    def works(pid, ide=True):
        process = processes[pid]
        if process.get("ide"):
            return ide
        return not DESKTOP.match(called(pid)) and (bool(process.get("script")) or process["name"] not in TOOLS)

    def called(pid):
        process = processes[pid]
        return IDE_NAME if process.get("ide") else process.get("script") or process["name"]

    def tops(pids, **kind):
        """The outermost programs of these processes: a script, not the forty workers it started."""
        busy, inside = {pid for pid in pids if works(pid, **kind)}, []
        for pid in pids:
            up, seen = processes[pid]["parent"], set()
            while up in processes and up not in busy and up not in seen:
                seen.add(up)
                up = processes[up]["parent"]
            if pid in busy and up not in busy:
                inside.append(pid)
        return inside

    def named(pids):
        ages = {}
        for pid in pids:
            ages[called(pid)] = max(ages.get(called(pid), 0), processes[pid]["age"])
        return [{"name": name, "age": age} for name, age in sorted(ages.items(), key=lambda item: -item[1])][:8]

    touched = {}
    for line in part["tty"]:
        name, _, at = line.strip().rpartition(" ")
        if number(at, int) is not None:
            touched[name.removeprefix("/dev/")] = max(0, now - int(at))

    above, up = set(), own_pid
    while up in processes and up not in above:
        above.add(up)
        up = processes[up]["parent"]
    # A login session of its own keeps the whole check apart, also when a process of it was started by another one.
    own_login = SESSION.search(groups.get(own_pid, ""))
    mine = {pid for pid, line in groups.items() if own_login and own_login[0] in line} | set(tree([own_pid]))

    connections, live = [], set()
    for line in part["net"]:
        ends = [end for end in map(endpoint, line.split()) if end]
        if len(ends) < 2 or ends[0][1] != own_port or ("ESTAB" not in line and line.lstrip().startswith("tcp")):
            continue
        pids = {int(pid) for pid in re.findall(r"pid=(\d+)", line) or re.findall(r"\s(\d+)/", line)}
        if ends[1] == own_end or pids & above:
            mine |= set(tree(pids))
            continue
        here = [pid for pid in tree(pids) if pid not in mine]
        live.update(here)
        age = max((processes[pid]["age"] for pid in pids if pid in processes), default=0)
        inner = [pid for pid in here if not processes[pid]["name"].startswith("sshd")]
        if pids and not inner and age < 120:
            continue                            # nobody is signed in yet: the server is still asking who it is
        idle = [touched[tty] for tty in {processes[pid]["tty"] for pid in here} if tty in touched]
        connections.append({"address": ends[1][0], "age": age, "idle": min(idle) if idle else None, "seen": bool(here),
                            "user": processes[inner[0]]["user"] if inner else "", "running": named(tops(inner))})

    console = []
    for tty in sorted({process["tty"] for process in processes.values() if re.fullmatch(r"tty(S?[0-9])", process["tty"])}):
        here = [pid for pid, process in processes.items() if process["tty"] == tty and pid not in mine and pid not in live]
        shell = next((pid for pid in here if processes[pid]["name"] in SHELLS), None)
        if shell is not None:                   # a login on the screen itself; a desktop has no shell there
            live.update(here)
            console.append({"user": processes[shell]["user"], "age": processes[shell]["age"], "idle": touched.get(tty), "running": named(tops(here))})

    def left(pid):
        """Whether a process belongs to a login session: started by a person, not by the system."""
        if pid in mine or pid in live:
            return False
        if not groups:                          # no systemd: only a terminal tells
            return processes[pid]["tty"].startswith("pts/")
        login = SESSION.search(groups.get(pid, ""))
        if login:
            said = logins.get(login[1], {})
            return said.get("Class", "user") == "user" and not OTHER_SERVICES.match(said.get("Service", ""))
        return pid in groups                    # a pane of a newer tmux has a scope of its own; without pam_systemd all is in sshd's

    jobs = {}
    for pid in tops([pid for pid in processes if left(pid)], ide=False):
        login = SESSION.search(groups.get(pid, ""))
        source = clean(logins.get(login[1], {}).get("RemoteHost"), 253) if login else ""
        job = jobs.setdefault((called(pid), source), {"name": called(pid), "age": 0, "user": processes[pid]["user"], "from": source, "count": 0})
        job["age"], job["count"] = max(job["age"], processes[pid]["age"]), job["count"] + 1

    load = [number(x) for x in (part["load"] or [""])[0].split()[:3]]
    ranked = sorted((process for pid, process in processes.items() if pid not in mine and process["busy"] >= 20), key=lambda p: -p["busy"])
    return {"address": own_end[0] if own_end else "", "connections": connections[:60], "console": console, "load": load[1] if len(load) > 1 else None,
            "jobs": sorted(jobs.values(), key=lambda job: -job["age"])[:20], "cores": number((part["cores"] or [""])[0], int) or None,
            "busiest": list(dict.fromkeys(called(process["pid"]) for process in ranked))[:3]}


# ── what a reading means ────────────────────────────────────────────────────────────────────────────────────────────

def busy(reading):
    """The processor had work for the last five minutes: at least one whole core, and a twentieth of a large machine."""
    return (reading.get("load") or 0) >= max(1.0, (reading.get("cores") or 1) * 0.05)


def active(session):
    """Somebody works in it: a program runs, a key was pressed within the hour, or nothing more than its address is known."""
    return bool(session["running"]) or (session["idle"] is not None and session["idle"] < IDLE_SECONDS) or not session.get("seen", True)


def lasting(session):
    return [item for item in session["running"] if item["age"] >= 120]


def state_of(reading, ignored=()):
    """in_use, running, idle or free. ignored: addresses whose connections are a tool's. What such a tool has been running
    for more than two minutes is work like any other; the short questions of a dashboard are not."""
    sessions = [c for c in reading["connections"] if c["address"] not in ignored] + reading["console"]
    if any(map(active, sessions)):
        return "in_use"
    if reading["jobs"] or busy(reading) or any(lasting(c) for c in reading["connections"] if c["address"] in ignored):
        return "running"
    return "idle" if sessions else "free"


def iso(value):
    return datetime.fromtimestamp(value, timezone.utc).isoformat() if value is not None else None


def source_of(address, book, vm=""):
    """(what to call an address, how it is known, its DNS name)."""
    entry = book.get(address)
    host = entry.host if entry else ""
    if entry and entry.name:
        return entry.name, "named", host
    if address and address == vm:
        return "Lab Manager VM", "vm", host
    return (host.split(".")[0], "host", host) if host else (address, "address", "")


def people_of(reading, at, book, ignored=()):
    """Who is connected, one entry per person or address, the active ones first."""
    found = {}
    for session in [*reading["connections"], *reading["console"]]:
        address = session.get("address", "")
        if address and address in ignored:
            continue
        if session.get("site_user"):
            name, kind, host = session["site_user"], "site", ""
        elif address:
            name, kind, host = source_of(address, book, reading["address"])
        else:
            name, kind, host = "At its console", "console", ""
        entry = found.setdefault((kind, name, address), {"name": name, "kind": kind, "address": address, "host": host, "user": session["user"],
                                                         "since": 0, "idle": None, "connections": 0, "running": [], "active": False})
        entry["connections"] += 1
        entry["since"] = max(entry["since"], session["age"])
        if session["idle"] is not None:
            entry["idle"] = session["idle"] if entry["idle"] is None else min(entry["idle"], session["idle"])
        entry["running"] += [item["name"] for item in session["running"] if item["name"] not in entry["running"]]
        entry["active"] = entry["active"] or active(session)
    rows = sorted(found.values(), key=lambda entry: (not entry["active"], entry["idle"] or 0))
    return [{"name": e["name"], "kind": e["kind"], "address": e["address"], "host": e["host"], "user": e["user"], "since": iso(at - e["since"]),
             "idle_minutes": None if e["idle"] is None else e["idle"] // 60, "connections": e["connections"], "running": e["running"][:5]} for e in rows]


def jobs_of(reading, at, book, ignored=()):
    rows = [{**job, "address": canonical(job["from"])} for job in reading["jobs"]]
    for session in reading["connections"]:
        if session["address"] in ignored:
            rows += [{"name": item["name"], "age": item["age"], "user": session["user"], "from": session["address"], "address": session["address"], "count": 1}
                     for item in lasting(session)]
    return [{"name": job["name"], "count": job["count"], "since": iso(at - job["age"]), "user": job["user"], "address": job["address"],
             "from": source_of(job["address"], book, reading["address"])[0] if job["address"] else job["from"].split(".")[0]} for job in rows]


def loads(value):
    with suppress(TypeError, ValueError):
        data = json.loads(value)
        if isinstance(data, dict):
            return data
    return None


def public(row, book, operator, oldest=0.0):
    """One server as GET /api/ssh/use answers it. A Viewer learns the state and the given names, no address and no program.
    oldest: a server that was read before this is not known any more, whatever it said then."""
    ignored = {address for address, entry in book.items() if not entry.counts}
    read = row is not None and row.state != "unknown"
    late = read and (row.checked_at or 0) < oldest
    reading = loads(row.reading_json) if read and not late else None
    last = loads(row.last_used_json) if row is not None else None
    entry = {"state": row.state if reading else "unknown", "reason": "" if reading else "late" if late else row and row.reason or "waiting",
             "checked_at": iso(row.checked_at) if row is not None else None, "since": iso(row.since) if row is not None and not late else None,
             "people": people_of(reading, row.checked_at, book, ignored) if reading else [], "jobs_total": 0, "last_used": None}
    jobs = jobs_of(reading, row.checked_at, book, ignored) if reading else []
    entry["jobs_total"] = sum(job["count"] for job in jobs)
    if last:
        name, kind = (last["name"], last["kind"]) if last.get("kind") in ("site", "console") else source_of(last.get("address", ""), book, last.get("vm", ""))[:2]
        entry["last_used"] = {"at": iso(row.last_used_at), "by": name if operator or kind in ("named", "site") else ""}
    if operator:
        entry.update(jobs=jobs, load=reading["load"] if reading else None, cores=reading["cores"] if reading else None,
                     busy=busy(reading) if reading else False, busiest=reading["busiest"] if reading else [])
        return entry
    entry["people"] = [{"name": p["name"] if p["kind"] in ("named", "site") else "", "kind": p["kind"] if p["kind"] in ("named", "site", "console") else "other",
                        "since": p["since"], "idle_minutes": p["idle_minutes"]} for p in entry["people"]]
    return entry


# ── one server ──────────────────────────────────────────────────────────────────────────────────────────────────────

async def limited_read(stream, limit=OUTPUT_LIMIT):
    chunks, size = [], 0
    while size < limit:
        chunk = await stream.read(65536)
        if not chunk:
            break
        chunks.append(chunk)
        size += len(chunk)
    return b"".join(chunks) if not chunks or isinstance(chunks[0], bytes) else "".join(chunks).encode("utf-8", "replace")


async def run_system(argv, env, script, timeout):
    """(standard output, ssh's own messages, exit status) of one ssh that is given the script; always ended and reaped."""
    process = await asyncio.create_subprocess_exec(*argv, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                                                   stderr=asyncio.subprocess.PIPE, env=env, start_new_session=True)

    async def talk():
        with suppress(BrokenPipeError, ConnectionResetError):
            process.stdin.write(script)
            await process.stdin.drain()
        with suppress(OSError):
            process.stdin.close()
        out, err = await asyncio.gather(limited_read(process.stdout), limited_read(process.stderr, 65536))
        return out, err, await process.wait()
    try:
        return await asyncio.wait_for(talk(), timeout)
    finally:
        if process.returncode is None:
            with suppress(ProcessLookupError, PermissionError):
                if hasattr(os, "killpg"):
                    os.killpg(process.pid, signal.SIGKILL)
                else:
                    process.kill()
            with suppress(asyncio.TimeoutError):
                await asyncio.wait_for(process.wait(), 5)


async def probe(server, config, known, networks, mark):
    """The answer of SCRIPT from one server as text, through the same doors as the SSH terminal; or CheckFailure."""
    from .routers import ssh
    state, host, _ = ssh.approval(server, config, ssh.blocked_hosts(config, known))
    if state not in ssh.ALLOWED_STATES:
        raise CheckFailure("not_allowed")
    if not await ssh.host_addresses(host, cached=False):
        raise CheckFailure("unresolved")
    timeout, script = getattr(get_settings(), "ssh_connect_timeout_seconds", 10), SCRIPT.replace("MARK", mark)
    try:
        host, user, address = await ssh.connection_target(server, config, known, networks)
    except HTTPException as error:
        raise CheckFailure("outside" if error.detail == ssh.OUTSIDE_REASON else "not_allowed") from None
    except ssh.ConnectFailure as error:
        raise CheckFailure(error.reason) from None
    if config["key_source"] == "system":
        path, _ = ssh.system_ssh_path()
        if not path:
            raise CheckFailure("connection_failed")
        argv = ssh.system_argv(path, user, host, timeout, ssh.canonical_ip(address), command="/bin/sh -s")
        try:
            out, err, status = await run_system(argv, ssh.system_env(), script.encode(), timeout + READ_SECONDS)
        except asyncio.TimeoutError:
            raise CheckFailure("connect_timeout") from None
        except OSError:
            raise CheckFailure("connection_failed") from None
        if status == 255:
            raise CheckFailure(ssh.system_failure(err))
        return out.decode("utf-8", "replace")
    library = await ssh_store.run_file_op(ssh_store.load_asyncssh)
    connection = None
    shake = ssh.Handshake()
    try:
        offers = await ssh_store.run_file_op(ssh.client_keys_for, config["key_source"], ssh.vm_key_dir(),
                                             {"host": host, "name": server["name"], "user": user})
        try:
            connection = await asyncio.wait_for(ssh.site_connection(library, server["key"], host, address, user, offers, timeout, shake), timeout)
        except Exception as error:
            if shake.storage_errors:
                raise CheckFailure("connection_failed") from None
            raise CheckFailure("host_key_changed" if shake.changed else ssh.connect_failure(library, error, bool(shake.reached))) from None

        async def talk():
            process = await connection.create_process("/bin/sh -s", encoding=None)
            process.stdin.write(script.encode())
            process.stdin.write_eof()
            return await limited_read(process.stdout)
        return (await asyncio.wait_for(talk(), READ_SECONDS)).decode("utf-8", "replace")
    except asyncio.TimeoutError:
        raise CheckFailure("connect_timeout") from None
    except HTTPException:                       # no key to sign in with
        raise CheckFailure("auth_failed") from None
    except CheckFailure:
        raise
    except Exception:
        raise CheckFailure("connection_failed") from None
    finally:
        if connection is not None:
            connection.close()
            with suppress(Exception):
                await asyncio.wait_for(connection.wait_closed(), 5)


async def through_site(db, server_key):
    """Who has a terminal of this site open on the server: [(name, since when)], the oldest first."""
    rows = (await db.execute(select(ssh_store.SshSession.user_name, ssh_store.SshSession.user, ssh_store.SshSession.started_at).where(
        ssh_store.SshSession.event == "terminal", ssh_store.SshSession.ended_at.is_(None), ssh_store.SshSession.server_key == server_key,
    ).order_by(ssh_store.SshSession.started_at))).all()
    return [(row.user_name or row.user, row.started_at) for row in rows]


def tell_site_users(reading, at, terminals):
    """The site's own terminals come from the VM's address, as anybody does who works on the VM: the ones that began when a
    terminal did are that person's."""
    from_vm = [c for c in reading["connections"] if c["address"] and c["address"] == reading["address"]]
    for name, started in terminals:
        near = min((c for c in from_vm if "site_user" not in c), key=lambda c: abs(at - c["age"] - started), default=None)
        if near is not None and abs(at - near["age"] - started) <= 60:
            near["site_user"] = name


async def address_book(db):
    return {row.address: row for row in (await db.execute(select(ServerUseAddress))).scalars()}


async def save(db, server_key, at, reading, reason=""):
    """Keep one check. The addresses it saw are written down, and the state is worked out with the ones that do not count."""
    row = await db.get(ServerUse, server_key) or ServerUse(server_key=server_key, state="unknown", reason="waiting", last_used_json="")
    db.add(row)
    if reading is not None:
        for address in {c["address"] for c in reading["connections"]} | {canonical(job["from"]) for job in reading["jobs"]} - {""}:
            seen = await db.get(ServerUseAddress, address)
            if seen is None:
                db.add(ServerUseAddress(address=address, name="", host="", host_at=0.0, counts=True, first_seen=at, last_seen=at))
            else:
                seen.last_seen = max(seen.last_seen, at)
        row.reading_json = json.dumps(reading, separators=(",", ":"))
        await db.flush()
    row.checked_at, row.retry_at = at, at + RETRY_SECONDS if reason in SLOW_RETRY else 0.0
    settle(row, reading, reason, await address_book(db), at)
    await db.commit()


def settle(row, reading, reason, book, at):
    """The state of a reading, since when it holds, and who was on the server last."""
    ignored = {address for address, entry in book.items() if not entry.counts}
    state = state_of(reading, ignored) if reading is not None else "unknown"
    if row.since is None or (state, reason) != (row.state, row.reason):
        row.since = at
    row.state, row.reason = state, reason
    if state not in ("in_use", "running"):
        return
    people = [p for p in people_of(reading, at, book, ignored)]
    source = next((canonical(job["from"]) for job in reading["jobs"] if canonical(job["from"])), "")
    row.last_used_at = at
    row.last_used_json = json.dumps({"name": people[0]["name"], "kind": people[0]["kind"], "address": people[0]["address"], "vm": reading["address"]}
                                    if people else {"address": source, "vm": reading["address"]})


_checks: dict = {}          # server key -> the check that is under way in this process


async def check(server, config, known, networks, session_factory=None):
    """Read one server and keep what came out. Two callers at once share one sign-in."""
    task = _checks.get(server["key"])
    if task is None:
        task = _checks[server["key"]] = asyncio.create_task(_check(server, config, known, networks, session_factory or AsyncSessionLocal))
        task.add_done_callback(lambda done: _checks.pop(server["key"], None))
    return await asyncio.shield(task)


async def _check(server, config, known, networks, session_factory):
    mark, reading, reason = secrets.token_hex(8), None, ""
    try:
        reading = parse(await probe(server, config, known, networks, mark), mark)
    except CheckFailure as failure:
        reason = failure.reason
    except Exception:                           # an answer nobody thought of must not end the round
        log.exception("SSH use: a server's answer could not be read")
        reason = "no_answer"
    at = time.time()
    async with session_factory() as db:
        if reading is not None:
            tell_site_users(reading, at, await through_site(db, server["key"]))
            await db.rollback()
        for attempt in range(3):
            try:
                await save(db, server["key"], at, reading, reason)
                return
            except IntegrityError:              # another check wrote the same address first
                await db.rollback()
                if attempt == 2:
                    raise


# ── the round ───────────────────────────────────────────────────────────────────────────────────────────────────────

def unavailable():
    """Why this VM cannot check at all ("" when it can)."""
    from .routers import ssh
    if not getattr(get_settings(), "accounts_enabled", False):
        return "The site has no user accounts, so SSH is not used."
    if not getattr(get_settings(), "ssh_terminal_enabled", True):
        return "SSH is switched off for this site."
    try:
        source = ssh_store.read_config()["key_source"]
    except HTTPException as error:
        return str(error.detail)
    if source == "system":
        return "" if ssh.system_ssh_path()[0] else "This VM cannot run the ssh command."
    return "" if ssh_store.installed() else "SSH support is not installed on this VM."


async def option(db):
    """The option's row, made when it is asked for the first time."""
    row = await db.get(ServerUseState, 1)
    if row is None:
        db.add(ServerUseState(id=1, enabled=False, interval_minutes=5, next_run_at=0.0, lease_owner="", lease_until=0.0))
        try:
            await db.commit()
        except IntegrityError:                  # another process made it
            await db.rollback()
        row = await db.get(ServerUseState, 1, populate_existing=True)
    return row


async def lab_servers(db):
    """The servers of the lab, without the ones that were taken out of it."""
    from .routers.removed_servers import hidden_keys
    known, hidden = await ssh_store.known_servers(db), {ssh_store.slug(key) for key in await hidden_keys(db)}
    return known, [server for server in known if server["key"] not in hidden]


async def run_round(session_factory=None):
    from .routers import ssh
    session_factory = session_factory or AsyncSessionLocal
    async with session_factory() as db:
        known, servers = await lab_servers(db)
        networks = await ssh.lab_networks(db)
        waiting = {row.server_key for row in (await db.execute(select(ServerUse).where(ServerUse.retry_at > time.time()))).scalars()}
        await db.execute(delete(ServerUse).where(ServerUse.server_key.not_in([server["key"] for server in servers])))
        await db.commit()
    config = await ssh_store.run_file_op(ssh_store.read_config)
    room = asyncio.Semaphore(CONCURRENCY)

    async def one(server):
        async with room:
            await check(server, config, known, networks, session_factory)
    results = await asyncio.gather(*(one(server) for server in servers if server["key"] not in waiting), return_exceptions=True)
    for error in results:
        if isinstance(error, Exception):
            log.error("SSH use: a check could not be kept (%s)", type(error).__name__)
    await name_addresses(session_factory)


def reverse_name(address):
    try:
        name = validate_host(socket.gethostbyaddr(address)[0])
    except (OSError, ValueError, UnicodeError):
        return ""
    return "" if canonical(name) else name


async def name_addresses(session_factory=None):
    """The DNS names of the addresses that were seen lately, asked for again after a day; and forget old strangers."""
    session_factory, now = session_factory or AsyncSessionLocal, time.time()
    async with session_factory() as db:
        rows = (await db.execute(select(ServerUseAddress).where(ServerUseAddress.last_seen > now - 3600).order_by(ServerUseAddress.host_at))).scalars().all()
        due = [row.address for row in rows if row.host_at < now - (NAME_SECONDS if row.host else 3600)][:30]
        await db.execute(delete(ServerUseAddress).where(ServerUseAddress.name == "", ServerUseAddress.counts.is_(True),
                                                        ServerUseAddress.last_seen < now - ADDRESS_DAYS * 86400))
        await db.commit()

    async def ask(address):
        try:
            return address, await asyncio.wait_for(asyncio.to_thread(reverse_name, address), 5)
        except asyncio.TimeoutError:
            return address, ""
    from .routers import ssh
    for address, host in await ssh.limited(due, ask):
        async with session_factory() as db:
            keep = {"host_at": now} if not host else {"host_at": now, "host": host}
            await db.execute(update(ServerUseAddress).where(ServerUseAddress.address == address).values(**keep))
            await db.commit()


_wake = None                # set when a round is wanted now (this process does not wait for its next look then)


async def claim(db, owner, now):
    result = await db.execute(update(ServerUseState).where(
        ServerUseState.id == 1, ServerUseState.enabled.is_(True), ServerUseState.next_run_at <= now, ServerUseState.lease_until <= now,
    ).values(lease_owner=owner, lease_until=now + LEASE_SECONDS, next_run_at=now + 60 * ServerUseState.interval_minutes))
    await db.commit()
    return result.rowcount == 1


async def _hold(owner, session_factory):
    while True:
        await asyncio.sleep(20)
        async with session_factory() as db:
            await db.execute(update(ServerUseState).where(ServerUseState.id == 1, ServerUseState.lease_owner == owner)
                             .values(lease_until=time.time() + LEASE_SECONDS))
            await db.commit()


async def use_loop(session_factory=None):
    """One process at a time runs the rounds while the option is on."""
    global _wake
    session_factory = session_factory or AsyncSessionLocal
    _wake, owner = asyncio.Event(), uuid4().hex
    while True:
        claimed, holding = False, None
        try:
            async with session_factory() as db:
                on = (await option(db)).enabled
                claimed = on and not await ssh_store.run_file_op(unavailable) and await claim(db, owner, time.time())
            if claimed:
                holding = asyncio.create_task(_hold(owner, session_factory))
                await run_round(session_factory)
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("SSH use: a round failed")
        finally:
            if holding:
                holding.cancel()
            if claimed:
                with suppress(Exception):
                    async with session_factory() as db:
                        await db.execute(update(ServerUseState).where(ServerUseState.id == 1, ServerUseState.lease_owner == owner)
                                         .values(lease_owner="", lease_until=0.0, last_completed_at=time.time()))
                        await db.commit()
                await changes.record(("use",))
        _wake.clear()
        with suppress(asyncio.TimeoutError):
            await asyncio.wait_for(_wake.wait(), 5)


def wake():
    if _wake is not None:
        _wake.set()


async def rework(db):
    """The states again, after an address began or stopped to count."""
    book, now = await address_book(db), time.time()
    for row in (await db.execute(select(ServerUse).where(ServerUse.state != "unknown"))).scalars():
        reading, kept = loads(row.reading_json), (row.last_used_at, row.last_used_json)
        if reading:
            settle(row, reading, "", book, now)
            if row.state in ("in_use", "running"):
                row.last_used_at = row.checked_at
            else:
                row.last_used_at, row.last_used_json = kept
    await db.commit()


async def suggestions(db, addresses):
    """Who used this site's SSH terminal from an address: a likely name for it."""
    session = ssh_store.SshSession
    rows = (await db.execute(select(session.client_ip, session.user_name, func.max(session.started_at)).where(
        session.client_ip.in_(addresses), session.user_name != "", session.event != "denied").group_by(session.client_ip, session.user_name)
        .order_by(func.max(session.started_at)))).all()
    return {row[0]: row[1] for row in rows}


def clean_name(value):
    if not isinstance(value, str):
        raise HTTPException(400, "The name must be text")
    name = " ".join("".join(" " if unicodedata.category(ch).startswith(("C", "Z")) else ch for ch in value).split())
    if len(name) > MAX_NAME:
        raise HTTPException(400, f"Use at most {MAX_NAME} characters")
    return name
