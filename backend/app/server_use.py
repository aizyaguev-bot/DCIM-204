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
from concurrent.futures import ThreadPoolExecutor
from contextlib import suppress
from datetime import datetime, timezone
import ipaddress
import json
import logging
import math
import os
import re
import secrets
import signal
import socket
import time
import unicodedata
from uuid import uuid4
import weakref

from fastapi import HTTPException
from sqlalchemy import Boolean, Float, Integer, String, delete, func, or_, select, update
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
CONCURRENCY = 6                         # the servers a round reads at the same moment
SIGN_INS = 10                           # and all sign-ins together, also the ones somebody asks for
LEASE_SECONDS = 120
RETRY_SECONDS = 3600                    # after a refused sign-in or a changed host key: a server may lock out who keeps trying
SLOW_RETRY = frozenset({"auth_failed", "host_key_changed"})
FAILING_SECONDS = 600                   # a connection that has been failing for this long is tried again after that time too
NAME_SECONDS = 24 * 3600                # how long a DNS name is believed; an address without one is asked about hourly
ADDRESS_DAYS = 90                       # an address nobody named is forgotten when it was not seen for this long
MAX_ADDRESSES, NEW_ADDRESSES = 3000, 20     # kept in all, and written down after one check
MAX_NAME = 60
CLOCK_SLACK = 60                        # a time that lies further ahead was written while the VM's clock was wrong
REASONS = frozenset({"waiting", "unreachable", "refused", "auth_failed", "no_key", "host_key_changed", "connect_timeout", "connection_failed",
                     "not_allowed", "outside", "unresolved", "no_answer"})
# The names of a check are looked up in threads of their own: a DNS that does not answer blocks these, not the site's.
LOOKUPS = ThreadPoolExecutor(4, thread_name_prefix="server-use")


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
    """A server could not be read; reason is one of REASONS and never carries a program's own text. pause: it is sick, a
    command on it hangs, and every further check would leave one more process there."""

    def __init__(self, reason, pause=False):
        super().__init__(reason)
        self.reason, self.pause = reason if reason in REASONS else "connection_failed", pause


# ── the command ─────────────────────────────────────────────────────────────────────────────────────────────────────
# Given to /bin/sh over standard input, so the account's own shell does not matter; as one function, so that no command in
# it can read the rest of the script. Marks with a number of this one check frame the answer: what the account's start files
# print around it is not read. ps runs three times, because only the last column of its output may hold spaces. Of a
# program's arguments only the file name of a script leaves the server, never a command given as text, a value or a secret:
# an option nobody knows here ends the search. A program that hangs is ended after five seconds, and the answer with it.
SCRIPT = r"""exec 2>/dev/null
LC_ALL=C; PATH=/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/bin; export LC_ALL PATH
t() { if command -v timeout >/dev/null; then timeout -s KILL 5 "$@"; else "$@"; fi; }
p() { t ps --ppid 2 -p 2 --deselect -ww "$@"; }
whole() { [ "$1" != 137 ] || { printf '\n%s\n' "@@lm-use MARK stuck"; exit; }; }
use() {
port=${SSH_CONNECTION##* }; port=${port:-22}
echo "@@lm-use MARK begin"
echo "@self $$ $SSH_CONNECTION"
echo "@now $(date +%s)"
echo "@load $(cat /proc/loadavg)"
echo "@cores $(grep -c '^processor' /proc/cpuinfo)"
echo "@net"; t ss -tnp state established "( sport = :$port )"; said=$?; whole $said
[ $said = 0 ] || { t netstat -tnp; whole $?; }
echo "@tty"; stat -c '%n %X' /dev/pts/[0-9]* /dev/tty[1-9]* /dev/tty[A-Z]*[0-9] /dev/hvc[0-9]*
echo "@ps"; p -o pid= -o ppid= -o etime= -o pcpu= -o tty= -o user:32= -o comm=; whole $?
groups=$(p -o pid= -o cgroup=); whole $?
echo "@group"; printf '%s\n' "$groups" | grep -e session- -e tmux-spawn- -e '/sshd*[.@]' -e '/atd[.]' -e '/run-[ru]*[0-9a-f]*[.]s' -e machine-qemu \
  -e 'docker[-/][0-9a-f]' -e libpod- -e kubepods -e '/lxc[/.]'
args=$(p -o pid= -o args=); whole $?
echo "@script"; printf '%s\n' "$args" | awk '
  /##Moba##/ { print $1, "/watch"; next }
  /\/debugpy[\/ ]/ { print $1, "debugpy"; next }
  /\/\.(vscode|vscodium|cursor|windsurf)[a-z-]*-server[a-z-]*\// { print $1, (/\/\.cursor/ ? "/ide Cursor" : /\/\.windsurf/ ? "/ide Windsurf" : "/ide"); next }
  /\/JetBrains\/RemoteDev|\/remote-dev-server/ { print $1, "/ide JetBrains"; next }
  { cmd = $2; sub(/^-/, "", cmd); n = split(cmd, part, "/"); cmd = part[n]
    none = "^$"; code = none; value = none; plain = none; main = none; shell = 0
    if (cmd ~ /^python[0-9.]*$/) { flags = "^-[bBdEhiIOPqsSuvVx]*"; code = flags "c"; main = flags "m"; value = flags "[WX]$" }
    else if (cmd ~ /^(a|ba|da|k|mk|z|c|tc)?sh$/) { shell = cmd !~ /csh$/; code = "^-[A-Za-z]*[cs]"; value = "^--?(rcfile|init-file)$"
      plain = "^--?(login|norc|noprofile|posix|restricted|verbose|noediting|debugger)$" }
    else if (cmd == "perl") { code = "^-[A-Za-z0-9]*[eE]"; value = "^-[acflnpsStTuUwWX0-9]*I$" }
    else if (cmd == "ruby") { code = "^-[A-Za-z0-9]*[eE]"; value = "^-[acdhlnpsSUvwy0-9]*[CIrX]$" }
    else if (cmd == "node") { code = "^-(e|p|pe|ep)$|^--(eval|print)"; value = "^(-r|-C|--require|--import|--loader|--conditions)$"
      plain = "^--(inspect|inspect-brk|expose[-_]gc|no-warnings|no-deprecation|trace-warnings|enable-source-maps|watch)$" }
    else if (cmd == "java") { main = "^(-jar|-m|--module)$"; plain = "^--(enable-preview|show-version)$"
      value = "^(-cp|-classpath|--class-path|-p|--module-path|--upgrade-module-path|--patch-module|--limit-modules|--add-(modules|exports|opens|reads)|--enable-native-access|--source)$" }
    else if (cmd == "expect") { code = "^-[dinN]*c"; main = "^-[dinN]*[fb]"; value = "^-[dinN]*D$" }
    else if (cmd ~ /^tclsh[0-9.]*$/) { code = "^-([^e]|e[^n])"; value = "^-encoding$" }
    else next
    for (i = 3; i <= NF; i++) {
      a = $i
      if (a ~ plain) continue
      if (a ~ value) { i++; continue }
      if (a == "-" || a ~ code) next
      if (a == "--") a = $(i + 1)
      else if (a ~ main) { sub(main, "", a); if (a == "") a = $(i + 1) }
      else if (shell && a ~ /^[-+][A-Za-z]+$/) { i += gsub(/[oO]/, "", a); continue }
      else if (a ~ /^--/ && a !~ /=/) next
      else if (a ~ /^-/) continue
      n = split(a, part, "/"); if (part[n] ~ /^[A-Za-z0-9_][A-Za-z0-9_.,+@%:-]*$/) print $1, part[n]
      next } }'
ids=$(printf '%s\n' "$groups" | sed -n 's/.*session-\([A-Za-z0-9]*\)\.scope.*/\1/p' | sort -u | head -n 100)
login() { t loginctl --no-pager show-session "$@" -p Id -p Name -p RemoteHost -p Service -p Class; }
echo "@sessions"; [ -z "$ids" ] || login $ids || for id in $ids; do login $id; [ $? != 137 ] || break; done
echo "@@lm-use MARK end"
}
use </dev/null
"""

SHELLS = frozenset("sh bash dash ash zsh ksh mksh csh tcsh fish".split())
# What keeps a terminal while nobody is connected to it: a key pressed in one of its panes came through a client's own terminal.
MULTIPLEXERS = frozenset(("tmux", "tmux: server", "screen", "SCREEN", "byobu", "zellij", "dtach", "abduco"))
# Programs of a session that are no work of their own: shells, what carries a session or somebody else's work, viewers and editors.
TOOLS = SHELLS | MULTIPLEXERS | frozenset((
    "login", "agetty", "su", "sudo", "doas", "sshd", "sshd-session", "sshd-auth", "mosh-server", "systemd", "(sd-pam)", "atd", "ps",
    "ssh-agent", "gpg-agent", "dirmngr", "keyboxd", "scdaemon", "dbus-daemon", "dbus-broker", "dbus-broker-lau", "dbus-launch", "dbus-run-sessio", "pulseaudio", "pipewire", "wireplumber",
    "gvfsd", "gvfsd-fuse", "dconf-service", "gnome-keyring-d", "xdg-document-po", "xdg-permission-", "tmux: client",
    "conmon", "containerd-shim", "docker-init", "docker-proxy", "tini", "dumb-init", "remoting.jar", "agent.jar", "slave.jar", "swarm-client.jar",
    "less", "more", "most", "man", "tail", "watch", "top", "htop", "atop", "btop", "iotop", "iftop", "nload", "glances", "journalctl",
    "vi", "vim", "nvim", "view", "nano", "emacs", "mc", "ranger"))
REMOTE = frozenset(("ssh", "telnet", "minicom", "picocom", "ipmitool"))     # a terminal to another machine: the keys pressed in it tell
# A desktop, also one that a VNC server shows, is no work either, nor is a browser that stayed open in it: what somebody
# started in its terminal is.
DESKTOP = re.compile(r"Xvnc|Xtigervnc|x0vncserver|Xorg$|Xwayland|x11vnc|vnc(config|server|session)|xrdp|gnome-|gsd-|gvfs|gjs|mutter|ibus|fcitx|evolution-|at-spi|tracker-|goa-|gcr-|"
                     r"xfce4|xfconfd|xfwm4|xfdesktop|xfsettingsd|startxfce4|panel-\d|Thunar|mate-|marco$|caja$|polkit-|nm-applet|colord|notify-osd|openbox|fluxbox|twm$|xterm$|xclock$|kwin|kded|plasma|"
                     r"kactivity|kwalletd|ksmserver|krunner|baloo|startplasma|konsole$|lxpanel|lxsession|pcmanfm|abrt-applet|seapplet|imsettings|tumblerd|obexd|gconfd|mission-control|zeitgeist|"
                     r"update-notifier|blueman|xscreensaver|light-locker|xinit$|xinitrc$|startx$|xstartup$|dbus-|xdg-|nautilus|evince|eog$|gedit|soffice|oosplash|firefox|thunderbird|chrome|chromium|Web Content|WebExtensions|"
                     r"Isolated |Privileged Cont|RDD Process|Socket Process|Utility Process")
# Sessions the system opens by itself, or a desktop: what runs in them was not left there over SSH. (at: a person's.)
OTHER_SERVICES = re.compile(r"(crond?|anacron|systemd-user|gdm|lightdm|sddm|xdm|kdm)\b|gdm-|lightdm-")
CONTAINER = re.compile(r"docker[-/][0-9a-f]|libpod-|kubepods|/lxc[/.]")
CONSOLE = re.compile(r"(tty|hvc)[A-Za-z]*[0-9]+")
IDE, IDE_NAME, WATCH = "/ide", "VS Code", "/watch"      # what SCRIPT says instead of a file name
PROCESS = re.compile(r"\s*(\d+)\s+(\d+)\s+(\S+)\s+([\d.]+)\s+(\S+)\s+(\S+)\s+(\S.*)")
AGE = re.compile(r"(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)")
SESSION = re.compile(r"session-([A-Za-z0-9]+)\.scope")
LINE_LIMIT = 4096
AGE_LIMIT = 100 * 366 * 86400           # nothing is older: an old ps, or a container, counts below zero
SIGN_IN = 120                           # a connection younger than this may have come after ss was asked
MAX_CONNECTIONS = 60


def clean(value, limit=40):
    return re.sub(r"[^\x20-\x7e]", "?", str(value or "")).strip()[:limit]


def canonical(value):
    """The one spelling of an address ("::ffff:10.0.0.5" is 10.0.0.5), or "" for anything else."""
    try:
        address = ipaddress.ip_address(str(value).strip().strip("[]").split("%")[0])
    except ValueError:
        return ""
    return str(getattr(address, "ipv4_mapped", None) or address)


def number(value, kind=float):
    try:
        found = kind(value)
        return found if math.isfinite(found) else None
    except (TypeError, ValueError, OverflowError):
        return None


def endpoint(token):
    host, _, port = token.rpartition(":")
    address, port = canonical(host), number(port, int)
    return (address, port) if address and port is not None else None


def seconds_of(etime):
    """How long a process runs, from the [[days-]hours:]minutes:seconds of ps."""
    match = AGE.fullmatch(etime)
    days, hours, minutes, seconds = (int(x or 0) for x in match.groups()) if match else (0, 0, 0, 0)
    age = ((days * 24 + hours) * 60 + minutes) * 60 + seconds
    return age if age < AGE_LIMIT else 0


def sections(text, mark, tool="lm-use"):
    """The lines of the answer by their section, or CheckFailure when it did not come to its end."""
    lines, head = text.replace("\r", "").split("\n"), f"@@{tool} {mark} "
    start = next((n for n, line in enumerate(lines) if line == head + "begin"), len(lines))
    end = next((n for n in range(start, len(lines)) if lines[n] in (head + "end", head + "stuck")), None)
    if end is None or lines[end] != head + "end":
        raise CheckFailure("no_answer", pause=end is not None)
    found, current = defaultdict(list), "none"
    for line in lines[start + 1:end]:
        line = line[:LINE_LIMIT].rstrip()       # one endless line must not keep the site busy
        if line.startswith("@"):
            current, _, rest = line[1:].partition(" ")
            if rest:
                found[current].append(rest)
        elif line:
            found[current].append(line)
    return found


def parse(text, mark):
    """The answer of SCRIPT as plain data, ages in seconds:
    {"address": the VM's own address there, "connections": [{address, age, idle, user, seen, moving, running: [{name, age}]}],
     "console": [{user, idle, running}], "jobs": [{name, age, user, from, count}], "load", "cores", "busiest": [name]}.
    seen: its processes could be told (a check that does not sign in as root sees only the addresses, and no ages). moving:
    data goes through it, a copy or a tunnel. A server's answer is anybody's text: every step here takes a time that grows with its
    length and no faster, because the whole site waits for it."""
    part = sections(text, mark)
    now = number((part["now"] or [""])[0], int) or int(time.time())
    own = (part["self"] or [""])[0].split()
    own_pid, own_end = number(own[0], int) if own else None, (canonical(own[1]), number(own[2], int)) if len(own) > 2 else None
    own_port = number(own[4], int) if len(own) > 4 else 22

    processes, children, on_tty = {}, defaultdict(list), defaultdict(list)
    for line in part["ps"]:
        match = PROCESS.fullmatch(line)
        if not match or match[7].endswith("<defunct>"):     # it ended; only its number is left
            continue
        pid, parent, tty = int(match[1]), int(match[2]), match[5]
        processes[pid] = {"parent": parent, "age": seconds_of(match[3]), "busy": number(match[4]) or 0.0, "tty": tty, "user": clean(match[6], 32), "name": clean(match[7])}
        children[parent].append(pid)
    if own_pid not in processes:
        raise CheckFailure("no_answer")
    groups = {number(line.split(None, 1)[0], int): line for line in part["group"]}
    session = {pid: found[1] for pid, line in groups.items() if (found := SESSION.search(line))}
    contained = {pid for pid, line in groups.items() if CONTAINER.search(line)}
    for line in part["script"]:
        pid, _, name = line.strip().partition(" ")
        process = processes.get(number(pid, int))
        if process and name:
            process["watch" if name == WATCH else "ide" if name.startswith(IDE) else "script"] = clean(name.removeprefix(IDE)) or IDE_NAME
    for pid, process in processes.items():
        if pid not in contained:                # its terminals have the same names as the server's
            on_tty[process["tty"]].append(pid)
    logins, login = {}, {}
    for line in part["sessions"]:
        key, _, value = line.partition("=")
        if key == "Id":
            login = logins.setdefault(value.strip(), {})
        login[key] = value.strip()
    touched = {}
    for line in part["tty"]:
        name, _, at = line.strip().rpartition(" ")
        if number(at, int) is not None:
            touched[name.removeprefix("/dev/")] = min(max(0, now - int(at)), AGE_LIMIT)

    def tree(roots, taken=frozenset()):
        """These processes and what they started, each once, without the ones that are taken."""
        found = dict.fromkeys(pid for pid in roots if pid in processes and pid not in taken)
        todo = list(found)
        for pid in todo:                        # it grows while it is walked
            for child in children.get(pid, ()):
                if child not in found and child not in taken:
                    found[child] = None
                    todo.append(child)
        return todo

    def called(pid):
        process = processes[pid]
        return process.get("ide") or process.get("script") or process["name"]

    watched = set(tree(pid for pid, process in processes.items() if process.get("watch")))      # MobaXterm's own monitoring

    def works(pid, live):
        """Whether it is somebody's work; live: in the session of somebody who is there."""
        process, name = processes[pid], called(pid)
        if process.get("ide"):                  # an open editor is use; what stays of it afterwards is no job
            return live
        if name == "sftp-server":               # an open window of WinSCP rests, a copy needs the processor
            return process["busy"] >= 1
        if name in REMOTE and live and process["tty"] != "?":
            return False
        return pid not in watched and name not in TOOLS and not DESKTOP.match(name)

    def tops(pids, live=True):
        """The outermost programs of these processes: a script, not the forty workers it started."""
        busy = [pid for pid in pids if works(pid, live)]
        below = set(tree(child for pid in busy for child in children.get(pid, ())))
        return [pid for pid in busy if pid not in below]

    def named(pids):
        ages = {}
        for pid in pids:
            ages[called(pid)] = max(ages.get(called(pid), 0), processes[pid]["age"])
        return [{"name": name, "age": age} for name, age in sorted(ages.items(), key=lambda item: -item[1])][:8]

    def running(pids):
        """What these processes run; in an editor also what runs in its terminal."""
        own = [pid for pid in pids if not processes[pid].get("ide")]
        return named([*tops(pids), *(tops(own) if len(own) < len(pids) else [])])

    def idle_of(pids):
        return min((touched[tty] for tty in {processes[pid]["tty"] for pid in pids} if tty in touched), default=None)

    # Who is connected: every connection to this sshd by the address and port it comes from. The check's own one is always
    # among them; where it is not, neither ss nor netstat told who is.
    peers = {}
    for line in part["net"]:
        ends = [end for end in map(endpoint, line.split()) if end]
        if len(ends) > 1 and ends[0][1] == own_port and ("ESTAB" in line or not line.lstrip().startswith("tcp")):
            # Where systemd listens for sshd, it holds every connection too: it is above everything and says nothing.
            peers.setdefault(ends[1], set()).update({int(pid) for pid in re.findall(r"pid=(\d+)", line) or re.findall(r"\s(\d+)/", line)} - {1})
    if own_end not in peers:
        raise CheckFailure("no_answer")
    above, up = set(), own_pid
    while up in processes and up not in above and up != 1:
        above.add(up)
        up = processes[up]["parent"]
    del peers[own_end]
    # A login session of its own keeps the whole check apart, also when a process of it was started by another one. (One that
    # others share is none: somebody started sshd by hand in a login.)
    own_login = session.get(own_pid)
    if own_login in {session.get(pid) for pids in peers.values() for pid in pids}:
        own_login = None
    mine = above | set(tree([own_pid])) | {pid for pid, login in session.items() if own_login and login == own_login}
    taken = set(mine)

    connections, editors = [], []
    for (address, _), pids in peers.items():
        here = tree(pids, taken)
        if pids and not here:
            continue                            # it ended meanwhile, or has just begun
        taken.update(here)
        inner, carrying = [], []
        for pid in here:
            (carrying if processes[pid]["name"].startswith("sshd") else inner).append(pid)
        age = max((processes[pid]["age"] for pid in here), default=None)
        # Nobody is signed in yet: until then a process of the user sshd speaks for the server.
        if any(processes[pid]["user"] == "sshd" or processes[pid]["name"] == "sshd-auth" for pid in carrying) or (here and not inner and age < 5):
            continue
        if address == own_end[0] and here and age < 60 and all(processes[pid]["tty"] == "?" for pid in here):
            mine.update(here)                   # another check of this site, at the same moment
            continue
        entry = {"address": address, "age": age, "idle": idle_of(here), "seen": bool(here), "moving": bool(here) and age >= 60 and any(processes[pid]["busy"] >= 1 for pid in carrying),
                 "user": processes[inner[0]]["user"] if inner else "", "running": running(inner)}
        connections.append(entry)
        if inner and entry["idle"] is None and all(processes[pid]["name"] in SHELLS for pid in inner):
            editors.append(entry)
    # The server of an editor may run beside the connection it belongs to: a shell without a terminal.
    beside = tree((pid for pid, process in processes.items() if process.get("ide")), taken) if editors else []
    if beside:
        taken.update(beside)
        for entry in editors:
            entry.update(idle=idle_of(beside), running=running(beside))

    console = []
    for tty in sorted(tty for tty in on_tty if CONSOLE.fullmatch(tty)):
        here = [pid for pid in on_tty[tty] if pid not in taken]
        shell = next((pid for pid in here if processes[pid]["name"] in SHELLS), None)
        if shell is not None:                   # a login on the screen itself; a desktop has no shell there
            taken.update(here)
            console.append({"user": processes[shell]["user"], "age": processes[shell]["age"], "idle": touched.get(tty), "running": running(here)})
    if not any(map(active, connections + console)):
        # A key was pressed lately in a terminal that no connection explains: of a VNC desktop, of the screen's, of another sshd.
        panes = set(tree(pid for pid, process in processes.items() if process["name"] in MULTIPLEXERS))
        for tty, idle in sorted(touched.items(), key=lambda item: item[1]):
            here = [pid for pid in on_tty.get(tty, ()) if pid not in taken and pid not in panes]
            if tty.startswith("pts/") and idle < IDLE_SECONDS and here:
                taken.update(here)
                console.append({"user": processes[here[0]]["user"], "age": max(processes[pid]["age"] for pid in here), "idle": idle, "running": running(here)})

    # Its connection came after ss was asked: the next check sees who it is.
    young = set(tree(pid for pid, process in processes.items() if process["name"].startswith("sshd") and process["age"] < SIGN_IN))

    def left(pid):
        """Whether a person started this process, and not the system."""
        if pid in taken or pid in young:
            return False
        if pid in contained:                    # most containers are services of the server: one that works all the time is not
            return processes[pid]["busy"] >= 50
        if processes[pid]["tty"].startswith("pts/"):
            return True
        if pid in session:
            said = logins.get(session[pid], {})
            service = said.get("Service", "")
            return service.startswith("atd") or said.get("Class", "user").startswith("user") and not OTHER_SERVICES.match(service)
        # A pane of a newer tmux has a scope of its own, so has what systemd-run started; a virtual machine; and without
        # pam_systemd all is in sshd's. Without systemd there are no groups, and only a terminal tells.
        return pid in groups

    jobs, theirs, unseen = {}, defaultdict(list), {entry["address"]: entry for entry in connections if not entry["seen"]}
    for pid in tops([pid for pid in processes if left(pid)], live=False):
        source = clean(logins.get(session.get(pid), {}).get("RemoteHost"), 253)
        if canonical(source) in unseen:         # whose session it runs in is not told, but somebody from there is connected
            theirs[canonical(source)].append(pid)
            continue
        job = jobs.setdefault((called(pid), source), {"name": called(pid), "age": 0, "user": processes[pid]["user"], "from": source, "count": 0})
        job["age"], job["count"] = max(job["age"], processes[pid]["age"]), job["count"] + 1
    for address, pids in theirs.items():
        unseen[address]["running"] = named(pids)

    load = [number(x) for x in (part["load"] or [""])[0].split()[:3]]
    cores = number((part["cores"] or [""])[0], int)
    ranked = sorted((pid for pid, process in processes.items() if pid not in mine and process["busy"] >= 20), key=lambda pid: -processes[pid]["busy"])
    return {"address": own_end[0], "connections": telling(connections), "console": console[:20], "load": load[1] if len(load) > 1 else None,
            "jobs": sorted(jobs.values(), key=lambda job: -job["age"])[:20], "cores": cores if cores and 0 < cores < 100000 else None,
            "busiest": list(dict.fromkeys(map(called, ranked)))[:3]}


def telling(connections):
    """At most MAX_CONNECTIONS of them: of every address its most active first, so that no tool with a hundred connections
    crowds out a person."""
    if len(connections) <= MAX_CONNECTIONS:
        return connections
    turns, order = defaultdict(int), []
    for entry in sorted(connections, key=lambda c: (not active(c), c["idle"] is None, c["idle"] or 0)):
        order.append((turns[entry["address"]], len(order), entry))
        turns[entry["address"]] += 1
    return [entry for *_, entry in sorted(order, key=lambda item: item[:2])[:MAX_CONNECTIONS]]


# ── what a reading means ────────────────────────────────────────────────────────────────────────────────────────────

def busy(reading):
    """The processor had work for the last five minutes: at least one whole core, and a twentieth of a large machine."""
    return (reading.get("load") or 0) >= max(1.0, (reading.get("cores") or 1) * 0.05)


def active(session):
    """Somebody works in it: a program runs, a key was pressed within the hour, data goes through it, or nothing more than
    its address is known."""
    return bool(session["running"]) or (session["idle"] is not None and session["idle"] < IDLE_SECONDS) or bool(session.get("moving")) or not session.get("seen", True)


def is_tool(session, ignored):
    """Its address is a tool's. Who opened a terminal of this site is a person, whatever the VM's own address is."""
    return session.get("address", "") in ignored and not session.get("site_user")


def lasting(reading, ignored):
    """What the tools have been running for more than two minutes: [(session, program)]. The short questions of a dashboard
    are not work, that is."""
    return [(c, item) for c in reading["connections"] if is_tool(c, ignored) for item in c["running"] if item["age"] >= 120]


def sessions_of(reading, ignored=()):
    return [c for c in reading["connections"] if not is_tool(c, ignored)] + reading["console"]


def state_of(reading, ignored=()):
    """in_use, running, idle or free. ignored: addresses whose connections are a tool's."""
    sessions = sessions_of(reading, ignored)
    if any(map(active, sessions)):
        return "in_use"
    if reading["jobs"] or busy(reading) or lasting(reading, ignored):
        return "running"
    return "idle" if sessions else "free"


def began(state, reading, at, ignored=()):
    """Since when somebody uses it or a job runs, as the server itself tells: the oldest session somebody works in, the oldest
    program. None where it tells no time (the check is not root, only the processor is busy), and for an idle or free one:
    then only the check that saw it first is known (ServerUse.since)."""
    if state == "in_use":
        ages = [c["age"] for c in sessions_of(reading, ignored) if active(c) and c["age"] is not None]
    else:
        ages = [item["age"] for item in [*reading["jobs"], *(item for _, item in lasting(reading, ignored))]] if state == "running" else []
    return at - max(ages) if ages else None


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


def address_of(source, book):
    """The address a login session came from. A server that looks names up itself (UseDNS) tells the DNS name instead."""
    return canonical(source) or next((entry.address for entry in book.values() if source and entry.host.casefold() == source.casefold()), "")


def people_of(reading, at, book, ignored=()):
    """Who is connected, one entry per person or address, the active ones first."""
    found = {}
    for session in [*reading["connections"], *reading["console"]]:
        address = session.get("address", "")
        if is_tool(session, ignored):
            continue
        if session.get("site_user"):
            name, kind, host = session["site_user"], "site", ""
        elif address:
            name, kind, host = source_of(address, book, reading["address"])
        else:
            name, kind, host = "At its console", "console", ""
        entry = found.setdefault((kind, name, address), {"name": name, "kind": kind, "address": address, "host": host, "user": session["user"],
                                                         "since": None, "idle": None, "connections": 0, "running": [], "active": False})
        entry["connections"] += 1
        if session["age"] is not None:          # a check that is not root sees no times
            entry["since"] = max(entry["since"] or 0, session["age"])
        if session["idle"] is not None:
            entry["idle"] = session["idle"] if entry["idle"] is None else min(entry["idle"], session["idle"])
        entry["running"] += [item["name"] for item in session["running"] if item["name"] not in entry["running"]]
        entry["active"] = entry["active"] or active(session)
    rows = sorted(found.values(), key=lambda entry: (not entry["active"], entry["idle"] or 0))
    return [{"name": e["name"], "kind": e["kind"], "address": e["address"], "host": e["host"], "user": e["user"], "since": None if e["since"] is None else iso(at - e["since"]),
             "idle_minutes": None if e["idle"] is None else e["idle"] // 60, "connections": e["connections"], "running": e["running"][:5]} for e in rows]


def jobs_of(reading, at, book, ignored=()):
    rows = [{**job, "address": address_of(job["from"], book)} for job in reading["jobs"]]
    rows += [{**item, "user": session["user"], "from": session["address"], "address": session["address"], "count": 1} for session, item in lasting(reading, ignored)]
    return [{"name": job["name"], "count": job["count"], "since": iso(at - job["age"]), "user": job["user"], "address": job["address"],
             "from": job.get("site_user") or (source_of(job["address"], book, reading["address"])[0] if job["address"] else job["from"].split(".")[0])} for job in rows]


def oldest_reading(option, now=None):
    """What was read before this does not say how a server is now: a quarter of an hour, or two rounds that did not come."""
    return (time.time() if now is None else now) - max(15 * 60, 150 * (option.interval_minutes if option else 5))


def loads(value):
    with suppress(TypeError, ValueError):
        data = json.loads(value)
        if isinstance(data, dict):
            return data
    return None


def public(row, book, operator, oldest=0.0, now=None):
    """One server as GET /api/ssh/use answers it. A Viewer learns the state and the given names, no address and no program.
    oldest: a server that was read before this is not known any more, whatever it said then."""
    newest = (time.time() if now is None else now) + CLOCK_SLACK
    try:
        return shown(row, book, operator, oldest, newest)
    except Exception:                           # one answer nobody thought of must not hide the other servers
        log.exception("SSH use: what was read of a server could not be shown")
        return shown(None, book, operator, oldest, newest) | {"reason": "no_answer"}


def shown(row, book, operator, oldest, newest):
    ignored = {address for address, entry in book.items() if not entry.counts}
    read = row is not None and row.state != "unknown"
    late = read and not oldest <= (row.checked_at or 0) <= newest
    reading = loads(row.reading_json) if read and not late else None
    last = loads(row.last_used_json) if row is not None else None
    told = began(row.state, reading, row.checked_at, ignored) if reading else None
    entry = {"state": row.state if reading else "unknown", "reason": "" if reading else "late" if late else row and row.reason or "waiting",
             "checked_at": iso(row.checked_at) if row is not None else None, "since": iso(told or row.since) if row is not None and not late else None,
             "since_seen": reading is not None and told is None,        # not since then: a check saw it then for the first time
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

async def limited_read(stream, limit=OUTPUT_LIMIT, chunks=None):
    chunks, size = [] if chunks is None else chunks, 0
    while size < limit:
        chunk = await stream.read(65536)
        if not chunk:
            break
        chunks.append(chunk)
        size += len(chunk)
    return b"".join(chunks) if not chunks or isinstance(chunks[0], bytes) else "".join(chunks).encode("utf-8", "replace")


async def run_system(argv, env, script, timeout):
    """(standard output, ssh's own messages, exit status) of one ssh that is given the script; always ended and reaped.
    CheckFailure when the server began to answer and did not end, TimeoutError when it said nothing at all."""
    process = await asyncio.create_subprocess_exec(*argv, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                                                   stderr=asyncio.subprocess.PIPE, env=env, start_new_session=True)
    said = []

    async def talk():
        with suppress(BrokenPipeError, ConnectionResetError):
            process.stdin.write(script)
            await process.stdin.drain()
        with suppress(OSError):
            process.stdin.close()
        out, err = await asyncio.gather(limited_read(process.stdout, chunks=said), limited_read(process.stderr, 65536))
        return out, err, await process.wait()
    try:
        return await asyncio.wait_for(talk(), timeout)
    except asyncio.TimeoutError:
        if said:
            raise CheckFailure("no_answer", pause=True) from None
        raise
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
    """The answer of SCRIPT from one server as text."""
    return await ask(server, config, known, networks, SCRIPT.replace("MARK", mark))


_asked = weakref.WeakValueDictionary()          # server key -> the lock of the one who is asking it now


async def ask(server, config, known, networks, script, seconds=READ_SECONDS):
    """What one server says to a script that is given to /bin/sh, as text, through the same doors as the SSH terminal; or
    CheckFailure. seconds: for the script itself. One script at a time on each server: where Lab Manager does not sign in as
    root, a check would take the reading of the PXE image (server_images.py) for a person who works there."""
    lock = _asked.setdefault(server["key"], asyncio.Lock())
    async with lock:
        return await _ask(server, config, known, networks, script, seconds)


async def _ask(server, config, known, networks, script, seconds):
    from .routers import ssh
    state, host, _ = ssh.approval(server, config, ssh.blocked_hosts(config, known))
    if state not in ssh.ALLOWED_STATES:
        raise CheckFailure("not_allowed")
    if not await ssh.host_addresses(host, cached=False):
        raise CheckFailure("unresolved")
    timeout = getattr(get_settings(), "ssh_connect_timeout_seconds", 10)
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
            out, err, status = await run_system(argv, ssh.system_env(), script.encode(), timeout + seconds)
        except asyncio.TimeoutError:
            raise CheckFailure("connect_timeout") from None
        except OSError:
            raise CheckFailure("connection_failed") from None
        if status == 255:                       # once the server answered it was signed in, whatever ssh says of the end: a server that
            raise CheckFailure("connection_failed" if out.strip() else ssh.system_failure(err))        # restarts cuts the connection
        return out.decode("utf-8", "replace")
    library = await ssh_store.run_file_op(ssh_store.load_asyncssh)
    connection = None
    shake = ssh.Handshake()
    try:
        offers = await ssh_store.run_file_op(ssh.client_keys_for, config["key_source"], ssh.vm_key_dir(),
                                             {"host": host, "name": server["name"], "user": user})
    except HTTPException as error:              # 409: the VM has no key to sign in with; else its key files are busy or damaged
        raise CheckFailure("no_key" if error.status_code == 409 else "connection_failed") from None
    try:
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
        return (await asyncio.wait_for(talk(), seconds)).decode("utf-8", "replace")
    except asyncio.TimeoutError:                # it signed in, and the command does not end
        raise CheckFailure("no_answer", pause=True) from None
    except CheckFailure:
        raise
    except Exception:
        raise CheckFailure("connection_failed") from None
    finally:
        if connection is not None:
            connection.close()
            with suppress(Exception):
                await asyncio.wait_for(connection.wait_closed(), 5)


def from_vm(reading):
    """The jobs that were left running in a session from this VM."""
    return [job for job in reading["jobs"] if canonical(job["from"]) == reading["address"]]


async def through_site(db, server_key, reading, at):
    """The terminals of this site on the server: [(name, since when, until when or None)], the oldest first. The ones that are
    open, and those in which something that still runs may have been started."""
    session, began = ssh_store.SshSession, min((at - job["age"] for job in from_vm(reading)), default=at)
    rows = (await db.execute(select(session.user_name, session.user, session.started_at, session.ended_at).where(
        session.event == "terminal", session.server_key == server_key, or_(session.ended_at.is_(None), session.ended_at >= began),
    ).order_by(session.started_at.desc()).limit(500))).all()
    return [(row.user_name or row.user, row.started_at, row.ended_at) for row in reversed(rows)]


def tell_site_users(reading, at, terminals):
    """The site's own terminals come from the VM's address, as anybody does who works on the VM: the ones that began when a
    terminal did are that person's, and so is what was left running in one."""
    here = [c for c in reading["connections"] if c["address"] == reading["address"]]
    for name, started, ended in terminals:
        if ended is not None:
            continue
        near = min((c for c in here if c["seen"] and "site_user" not in c), key=lambda c: abs(at - c["age"] - started), default=None)
        if near is None or abs(at - near["age"] - started) > 60:        # a check that is not root sees no times
            near = next((c for c in here if not c["seen"] and "site_user" not in c), None)
        if near is not None:
            near["site_user"] = name
    for job in from_vm(reading):
        names = {name for name, started, ended in terminals if started - 60 <= at - job["age"] <= (at if ended is None else ended)}
        if len(names) == 1:
            job["site_user"] = names.pop()


async def address_book(db):
    return {row.address: row for row in (await db.execute(select(ServerUseAddress))).scalars()}


async def save(db, server_key, at, reading, reason="", pause=False):
    """Keep one check. The addresses it saw are written down, and the state is worked out with the ones that do not count."""
    row = await db.get(ServerUse, server_key) or ServerUse(server_key=server_key, state="unknown", reason="waiting", reading_json="", retry_at=0.0, last_used_json="")
    db.add(row)
    book, oldest = await address_book(db), oldest_reading(await db.get(ServerUseState, 1), at)
    if reading is not None:
        seen = {c["address"] for c in reading["connections"]} | {canonical(job["from"]) for job in reading["jobs"]} - {""}
        for address in sorted(seen - book.keys())[:NEW_ADDRESSES if len(book) < MAX_ADDRESSES else 0]:
            book[address] = ServerUseAddress(address=address, name="", host="", host_at=0.0, counts=True, first_seen=at, last_seen=at)
            db.add(book[address])
        for address in seen & book.keys():
            book[address].last_seen = max(book[address].last_seen, at)
    # What it said when it was read last: one check that fails between two that agree does not start "since" again.
    known = {"state": row.state, "since": row.since, "at": row.checked_at} if row.state != "unknown" else (loads(row.reading_json) or {}).get("known")
    if max(row.checked_at or 0, row.retry_at) < oldest:
        row.since = None                        # nobody looked for a while
    settle(row, reading, reason, book, at)
    if known and known["state"] == row.state and (known["at"] or 0) >= oldest:
        row.since = known["since"]
    row.reading_json = json.dumps(reading if reading is not None else {"known": known}, separators=(",", ":"))
    slow = pause or reason in SLOW_RETRY or reason == "connection_failed" and at - row.since >= FAILING_SECONDS
    row.checked_at, row.retry_at = at, at + RETRY_SECONDS if slow else 0.0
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
    who = next(iter(people_of(reading, at, book, ignored)), None)
    if who is None:
        who = next(({"name": job.get("site_user", ""), "kind": "site" if job.get("site_user") else "", "address": address_of(job["from"], book)}
                    for job in reading["jobs"] if job.get("site_user") or address_of(job["from"], book)), None)
    if who is None and row.last_used_json:      # only the processor is busy: who was there last stays known
        return
    row.last_used_at = at
    row.last_used_json = json.dumps({"vm": reading["address"], **({key: who[key] for key in ("name", "kind", "address")} if who else {"address": ""})})


_checks: dict = {}          # server key -> the check that is under way in this process
_rooms = weakref.WeakKeyDictionary()        # event loop -> the room for all sign-ins of this process


def room():
    """All sign-ins of this process that nobody waits for at a terminal go through here, a few at a time."""
    return _rooms.setdefault(asyncio.get_running_loop(), asyncio.Semaphore(SIGN_INS))


async def check(server, config, known, networks, session_factory=None):
    """Read one server and keep what came out. Two callers at once share one sign-in."""
    task = _checks.get(server["key"])
    if task is None:
        task = _checks[server["key"]] = asyncio.create_task(_check(server, config, known, networks, session_factory or AsyncSessionLocal))
        task.add_done_callback(lambda done: _checks.pop(server["key"], None))
    return await asyncio.shield(task)


async def _check(server, config, known, networks, session_factory):
    from .routers import ssh
    ssh.lookup_threads.set(LOOKUPS)             # for this task only
    mark, reading, reason, pause = secrets.token_hex(8), None, "", False
    try:
        async with room():
            text = await probe(server, config, known, networks, mark)
        reading = await ssh_store.run_file_op(parse, text, mark)
    except CheckFailure as failure:
        reason, pause = failure.reason, failure.pause
    except Exception:                           # an answer nobody thought of must not end the round
        log.exception("SSH use: a server's answer could not be read")
        reason = "no_answer"
    at = time.time()
    async with session_factory() as db:
        if reading is not None:
            tell_site_users(reading, at, await through_site(db, server["key"], reading, at))
            await db.rollback()
        for attempt in range(3):
            try:
                await save(db, server["key"], at, reading, reason, pause)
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
    """The servers of the lab, without the ones that were taken out of it. "Optn114 (VM)" on an outlet and in the Ping
    monitor are two records of one server: it is read, counted and named once, under the key the pages ask for."""
    from .routers.removed_servers import hidden_keys
    known, hidden = await ssh_store.known_servers(db), {ssh_store.slug(key) for key in await hidden_keys(db)}
    servers = {}
    for server in known:
        same = (server["name"].casefold(), server["host"])
        if server["key"] not in hidden and (same not in servers or server["key"] == ssh_store.slug(same[0])):
            servers[same] = server
    return known, list(servers.values())


async def run_round(session_factory=None):
    from .routers import ssh
    session_factory = session_factory or AsyncSessionLocal
    async with session_factory() as db:
        known, servers = await lab_servers(db)
        networks = await ssh.lab_networks(db)
        now = time.time()
        waiting = {row.server_key for row in (await db.execute(select(ServerUse).where(ServerUse.retry_at > now, ServerUse.retry_at <= now + RETRY_SECONDS + CLOCK_SLACK))).scalars()}
        await db.execute(delete(ServerUse).where(ServerUse.server_key.not_in([server["key"] for server in servers])))
        await db.commit()
    room = asyncio.Semaphore(CONCURRENCY)

    async def one(server):
        async with room:
            async with session_factory() as db:     # what an Admin allows at the moment of the sign-in, as for the terminal
                row = await db.get(ServerUseState, 1)
                if row is not None and not row.enabled:
                    return
            await check(server, await ssh_store.run_file_op(ssh_store.read_config), known, networks, session_factory)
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
            return address, await asyncio.wait_for(asyncio.get_running_loop().run_in_executor(LOOKUPS, reverse_name, address), 5)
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
    due, lease = ServerUseState.next_run_at, ServerUseState.lease_until
    result = await db.execute(update(ServerUseState).where(     # a time further ahead than it can be: the VM's clock was wrong
        ServerUseState.id == 1, ServerUseState.enabled.is_(True),
        or_(due <= now, due > now + 60 * ServerUseState.interval_minutes + CLOCK_SLACK), or_(lease <= now, lease > now + LEASE_SECONDS + CLOCK_SLACK),
    ).values(lease_owner=owner, lease_until=now + LEASE_SECONDS, next_run_at=now + 60 * ServerUseState.interval_minutes))
    await db.commit()
    return result.rowcount == 1


async def _hold(owner, session_factory):
    while True:
        await asyncio.sleep(20)
        with suppress(Exception):               # the database is busy: again in 20 seconds, the lease holds for longer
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
        claimed, holding, ending = False, None, {}
        try:
            async with session_factory() as db:
                on = (await option(db)).enabled
                claimed = on and not await ssh_store.run_file_op(unavailable) and await claim(db, owner, time.time())
            if claimed:
                holding = asyncio.create_task(_hold(owner, session_factory))
                await run_round(session_factory)
                ending = {"last_completed_at": time.time()}
        except asyncio.CancelledError:
            ending = {"next_run_at": 0.0}       # the site restarts: the rest is read as soon as it is back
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
                                         .values(lease_owner="", lease_until=0.0, **ending))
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


async def renamed(db, old, new):
    """A server got another name (keys of the inventory): what was read of it goes with it."""
    old, new = ssh_store.slug(old), ssh_store.slug(new)
    if old != new and await db.get(ServerUse, old) is not None:
        await db.execute(delete(ServerUse).where(ServerUse.server_key == new))
        await db.execute(update(ServerUse).where(ServerUse.server_key == old).values(server_key=new))


async def suggestions(db, addresses):
    """Who used this site's SSH terminal from an address: a likely name for it."""
    session, found = ssh_store.SshSession, {}
    for start in range(0, len(addresses), 500):         # a statement holds only so many values
        rows = (await db.execute(select(session.client_ip, session.user_name, func.max(session.started_at)).where(
            session.client_ip.in_(addresses[start:start + 500]), session.user_name != "", session.event != "denied").group_by(session.client_ip, session.user_name)
            .order_by(func.max(session.started_at)))).all()
        found |= {row[0]: row[1] for row in rows}
    return found


def clean_name(value):
    if not isinstance(value, str):
        raise HTTPException(400, "The name must be text")
    name = " ".join("".join(" " if unicodedata.category(ch).startswith(("C", "Z")) else ch for ch in value).split())
    if len(name) > MAX_NAME:
        raise HTTPException(400, f"Use at most {MAX_NAME} characters")
    return name
