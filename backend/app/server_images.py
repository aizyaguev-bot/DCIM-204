"""Which PXE image every lab server was installed from, the images of the lab's PXE menu, and burning one of them
(docs/pxe-images.md).

By hand an image is burnt like this: the server starts from the network, GRUB shows the menu of the PXE server, and in the
entry that was chosen the old name of the repository server (PXE_OLD_REPO_HOST) is replaced by its address
(PXE_NEW_REPO_HOST) in inst.repo and inst.ks. Here the same entry is read as a text, and the server itself starts the same
installer with the same arguments: over the site's SSH (same approvals, networks, keys and host keys as the terminal) it
fetches the installer's two files, adds one entry to its own boot menu, and is told in the moment it restarts to use that
entry for this one start. Nobody needs the screen or the keys. Before the restart nothing is changed that is not taken back
when a step fails; a server whose installer does not run comes back with the system it had.

Three locks: an Admin names the servers that may be burnt (none at first; a server whose address or name changed since has to
be named again), whoever burns types the server's name and the password, and a server that somebody uses or was given is burnt
only when just that is said too. What is erased is the computer and the system that were shown: the server is read again right
before. A server that cannot be reached when something must be taken back from it is asked again later (ImageBurn.left).

What is read of a server is told by its own files, never guessed: an image it cannot tell is "not known".
"""
import asyncio
import base64
from contextlib import suppress
from functools import partial
import hashlib
import json
import logging
import operator
import posixpath
import re
import secrets
import shlex
import ssl
import time
from types import SimpleNamespace
from uuid import uuid4

import certifi
import httpx
from sqlalchemy import Float, Integer, String, delete, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Mapped, mapped_column

from . import assignments, changes, server_use, ssh_store
from .config import get_settings
from .database import AsyncSessionLocal, Base
from .ping_monitor import server_identity
from .server_use import CheckFailure, clean, number

log = logging.getLogger(__name__)
READ_AGAIN = 24 * 3600          # all servers are read once a day, while the SSH use is checked
CONCURRENCY = 6
LEASE_SECONDS = 90
REFUSED_SECONDS = 150           # a server that refused the sign-in is not asked again so soon: it might shut this VM out
MENU_LIMIT, MENU_FILES, MENU_ENTRIES = 1024 * 1024, 200, 200
MENU_VERSION = 3                # of what parse_menu() says of an image: one that an earlier version read is shown, not burnt
MENU_SECONDS, SUM_SECONDS = 150, 60        # so long the menu is looked for, and then the kickstart files it names
COPY_SECONDS = 1200             # the installer's files to the server
INSTALL_SECONDS = 3 * 3600      # after that nobody can tell from here; an installation takes about 45 minutes
DOWN_SECONDS = 600              # a server that still answers after this long has not restarted
WATCH_SECONDS = 20
LATE_SECONDS = 3600             # a burn that did not restart its server for so long: nobody waits for it any more
QUICKEST_SECONDS = 240          # no installation is done sooner
AGAIN_SECONDS = 600             # a server that something is left on is asked again so often, for a day
MAX_BURNS = 4                   # at the same time
KEEP_BURNS = 200


class ServerImage(Base):
    """What was read of one server last. reading_json: parse(); reason: why the last try failed ("" when it did not)."""
    __tablename__ = "server_images"
    server_key: Mapped[str] = mapped_column(String, primary_key=True)
    read_at: Mapped[float | None] = mapped_column(Float, nullable=True)
    tried_at: Mapped[float | None] = mapped_column(Float, nullable=True)
    reason: Mapped[str] = mapped_column(String, default="")
    reading_json: Mapped[str] = mapped_column(String, default="")


class ImageState(Base):
    """One row: where the PXE menu is, what was read there, and the servers that may be burnt."""
    __tablename__ = "server_images_state"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    pxe_server: Mapped[str] = mapped_column(String, default="")         # empty: PXE_NEW_REPO_HOST
    menu_path: Mapped[str] = mapped_column(String, default="")          # empty: the usual places are tried
    menu_text: Mapped[str] = mapped_column(String, default="")          # a menu an Admin pasted is used instead
    menu_json: Mapped[str] = mapped_column(String, default="")
    menu_from: Mapped[str] = mapped_column(String, default="")
    menu_at: Mapped[float | None] = mapped_column(Float, nullable=True)
    menu_error: Mapped[str] = mapped_column(String, default="")
    menu_tried_at: Mapped[float | None] = mapped_column(Float, nullable=True)
    menu_until: Mapped[float] = mapped_column(Float, default=0.0)       # it is being read, at the latest until then
    burn_json: Mapped[str] = mapped_column(String, default="[]")        # the servers that may be burnt: {key: the address it had then}
    round_at: Mapped[float] = mapped_column(Float, default=0.0)         # when all servers were read last; 0: wanted now
    round_wanted: Mapped[int] = mapped_column(Integer, default=0)
    lease_owner: Mapped[str] = mapped_column(String, default="")
    lease_until: Mapped[float] = mapped_column(Float, default=0.0)


class ImageBurn(Base):
    """One burn. active_key is the server's while it is under way, so that a server is burnt once at a time."""
    __tablename__ = "server_image_burns"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    active_key: Mapped[str | None] = mapped_column(String, nullable=True, unique=True)
    server_key: Mapped[str] = mapped_column(String, index=True)
    name: Mapped[str] = mapped_column(String)
    host: Mapped[str] = mapped_column(String, default="")
    title: Mapped[str] = mapped_column(String)
    entry_json: Mapped[str] = mapped_column(String)
    by: Mapped[str] = mapped_column(String, default="")
    by_name: Mapped[str] = mapped_column(String, default="")
    although: Mapped[str] = mapped_column(String, default="")                  # who may have it all the same: "assigned:<its rev>", "used" or both
    state: Mapped[str] = mapped_column(String, default="checking")
    reason: Mapped[str] = mapped_column(String, default="")
    detail: Mapped[str] = mapped_column(String, default="")
    before_json: Mapped[str] = mapped_column(String, default="{}")             # the system that is replaced
    after_json: Mapped[str] = mapped_column(String, default="{}")              # and the one that came
    started_at: Mapped[float] = mapped_column(Float)
    restart_at: Mapped[float | None] = mapped_column(Float, nullable=True)      # written before the server is told to restart
    ended_at: Mapped[float | None] = mapped_column(Float, nullable=True)
    left: Mapped[int] = mapped_column(Integer, default=0)       # what may lie on the server: 1 an entry more in its boot menu, 2 its next start is that entry
    lease_owner: Mapped[str] = mapped_column(String, default="")
    lease_until: Mapped[float] = mapped_column(Float, default=0.0)


UNDER_WAY = ("checking", "copying", "restarting", "installing")
BEFORE_RESTART = ("checking", "copying")

# ── what a server says about itself ───────────────────────────────────────

# As server_use.SCRIPT: to /bin/sh over standard input, one function, framed by marks, every program ended after five
# seconds. Of a kickstart file only its checksum and the lines that name a repository leave the server, never its passwords.
# What follows a "?" in an address may be one: of an argument of the installer only a checksum of it is told (unasked()).
SCRIPT = r"""exec 2>/dev/null
LC_ALL=C; PATH=/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/bin; export LC_ALL PATH
t() { if command -v timeout >/dev/null; then timeout -s KILL 5 "$@"; else "$@"; fi; }
line() { [ -r "$1" ] && head -n 1 "$1" | cut -c1-200; }
look() {
echo "@@lm-image MARK begin"
echo "@self $$ $SSH_CONNECTION"
echo "@host $(uname -n)"
echo "@kernel $(uname -r)"
echo "@since $(awk '$1 == "btime" { print $2 }' /proc/stat)"
echo "@hardware $(line /sys/class/dmi/id/product_uuid) $(line /sys/class/dmi/id/product_serial | tr -d ' ')"
echo "@root $(line /etc/machine-id) $(t findmnt -no UUID / || echo -)"
echo "@os"; grep -E '^(PRETTY_NAME|ID|VERSION_ID)=' /etc/os-release || line /etc/redhat-release
for f in /root/anaconda-ks.cfg /root/original-ks.cfg /var/log/anaconda/anaconda.log /var/log/anaconda /var/log/installer /lost+found /etc/machine-id; do
  [ -e "$f" ] && { echo "@installed $(stat -c %Y "$f") $f"; break; }; done
echo "@ks"; for f in /root/original-ks.cfg /root/anaconda-ks.cfg; do [ -r "$f" ] || continue
  echo "= ${f##*/} $(sha256sum < "$f" | cut -c1-64)"
  grep -E '^[[:space:]]*(url|repo|nfs|liveimg)[[:space:]]' "$f" | sed 's|//[^/ ]*@|//|g; s/--proxy[= ][^ ]*//g; s/--opts[= ][^ ]*//g; s|[?#][^ ]*||g' | head -n 20 | cut -c1-400; done
echo "@installer"; for f in /var/log/anaconda/syslog /var/log/anaconda/journal.log; do [ -r "$f" ] || continue
  said=$(grep -m 1 -o 'Command line: .*' "$f" | cut -c15-4000); [ -n "$said" ] || continue
  echo "="; printf '%s\n' "$said" | tr ' ' '\n' | grep -E '^(inst\.(repo|ks|method)|ks|repo|method|[A-Z][A-Z0-9_]*)=' |
    grep -viE '^[^=]*(pass|pw|secret|token|key|cred|auth|login)' | sed 's|//[^/ ]*@|//|g' | while IFS= read -r a; do case $a in
      *[?#]*) echo "${a%%[?#]*}?$(printf '%s' "${a#*[?#]}" | sha256sum | cut -c1-12)";; *) printf '%s\n' "$a";; esac; done | cut -c1-400; break; done
echo "@cmdline"; tr ' ' '\n' < /proc/cmdline | grep -oE '^inst\.[a-z0-9.]+' | head -n 20
echo "@dmi"; for f in sys_vendor product_name bios_version bios_date; do echo "$f=$(line /sys/class/dmi/id/$f)"; done
if [ -d /sys/firmware/efi ]; then echo "@boot uefi"; t efibootmgr | head -n 80 | cut -c1-300; else echo "@boot bios"; fi
echo "@nics"; for d in /sys/class/net/*; do [ -e "$d/device" ] || continue
  echo "${d##*/} $(line "$d/address") $(line "$d/operstate") $(line "$d/speed" || echo -)"; done | head -n 40
echo "@addresses"; t ip -o addr show scope global | head -n 60 | cut -c1-200
echo "@dhcp"; t nmcli -t -f GENERAL.DEVICE,DHCP4 device show | grep -E 'GENERAL\.DEVICE|next_server|bootfile_name|filename' | head -n 60 | cut -c1-200
if command -v lldpctl >/dev/null; then echo "@lldp on"
  t lldpctl -f keyvalue | grep -E '\.(chassis\.(name|mgmt-ip|mac)|port\.(ifname|descr|local|mac))=' | head -n 200 | cut -c1-200; else echo "@lldp none"; fi
echo "@@lm-image MARK end"
}
look </dev/null
"""
WHOLE = re.compile(r"[A-Za-z][A-Za-z0-9+.-]*://\S+|nfs(4)?:\S+")
NETWORK_BOOT = re.compile(r"\b(IPv4|IPv6|PXE|Network|NIC|LAN)\b", re.I)


def tidy(value, limit=200):
    """One line of a server or of the menu, in any alphabet and without anything invisible."""
    return " ".join("".join(ch if ch.isprintable() else " " for ch in str(value or "")).split())[:limit]


def address_only(value):
    """An address without a user name, a password or what follows a "?": those may be secrets."""
    found = WHOLE.match(str(value or "").strip().strip("\"'"))
    if not found:
        return ""
    text = re.sub(r"^([A-Za-z][A-Za-z0-9+.-]*://)[^/]*@", r"\1", found[0])        # up to the last "@": a password may hold one
    return clean(re.split(r"[?#]", text)[0], 400)


def plain_mac(value):
    text = str(value or "").strip().lower()
    return text if re.fullmatch(r"([0-9a-f]{2}:){5}[0-9a-f]{2}|([0-9a-f]{2}:){19}[0-9a-f]{2}", text) else ""


def parse(text, mark):
    """The answer of SCRIPT as plain data; CheckFailure("no_answer") when it did not come to its end."""
    part = server_use.sections(text, mark, "lm-image")
    first = lambda name: (part[name] or [""])[0]
    own = first("self").split()
    here = server_use.canonical(own[3]) if len(own) > 3 else ""
    said = dict(line.split("=", 1) for line in part["os"] if "=" in line)
    released = [line for line in part["os"] if "=" not in line]
    hardware, root, installed = first("hardware").split(), first("root").split(), first("installed").split(None, 1)
    kickstarts = []
    for line in part["ks"]:
        if line.startswith("= "):
            name, _, digest = line[2:].partition(" ")
            kickstarts.append({"file": clean(name), "sha": digest if re.fullmatch(r"[0-9a-f]{64}", digest) else "", "from": []})
        elif kickstarts:
            found = re.search(r"--(?:url|baseurl)[= ]+(\S+)", line)
            if found and (address := address_only(found[1])):
                kickstarts[-1]["from"].append({"kind": line.split()[0], "url": address})
    dmi = {key: tidy(value, 80) for key, _, value in (line.partition("=") for line in part["dmi"])}
    boot = {"mode": "uefi" if "uefi" in part["boot"] else "bios", "current": "", "first": "", "network": []}
    for line in part["boot"]:
        key, _, value = line.partition(":")
        if key == "BootCurrent":
            boot["current"] = clean(value)
        elif key == "BootOrder":
            boot["first"] = clean(value.split(",")[0])
        elif (found := re.match(r"Boot([0-9A-Fa-f]{4})(\*?)\s+(.*)", line)) and NETWORK_BOOT.search(found[3]) and len(boot["network"]) < 12:
            boot["network"].append(tidy(found[3].split("\t")[0], 100))
    nics = {}
    for line in part["nics"]:
        name, mac, state, speed = (line.split() + ["", "", "", ""])[:4]
        megabits = number(speed, int)
        nics[clean(name)] = {"name": clean(name), "mac": plain_mac(mac), "up": state == "up", "speed": megabits if megabits and megabits > 0 else None,
                             "address": "", "main": False, "switch": "", "port": "", "pxe": "", "file": ""}
    for line in part["addresses"]:
        words = line.split()
        if len(words) > 3 and words[2] in ("inet", "inet6") and (nic := nics.get(words[1].split("@")[0])):
            address = server_use.canonical(words[3].split("/")[0])
            if address and (not nic["address"] or address == here):
                nic["address"] = address
            nic["main"] = nic["main"] or bool(address) and address == here
    device = None
    for line in part["dhcp"]:
        key, _, value = line.partition(":")
        if key == "GENERAL.DEVICE":
            device = nics.get(clean(value))
        elif device is not None and " = " in value:
            name, _, value = value.partition(" = ")
            field = "pxe" if name.strip() == "next_server" else "file"
            if value.strip() not in ("", "0.0.0.0"):
                device[field] = clean(value, 120)
    for line in part["lldp"]:
        found = re.fullmatch(r"lldp\.(.+?)\.(chassis\.name|chassis\.mgmt-ip|chassis\.mac|port\.ifname|port\.local|port\.descr|port\.mac)=(.*)", line)
        nic = nics.get(clean(found[1])) if found else None
        if nic is not None:
            field = "switch" if found[2].startswith("chassis") else "port"
            best = found[2] in ("chassis.name", "port.ifname")
            if best or not nic[field]:
                nic[field] = tidy(found[3], 80)
    at = number(installed[0], int) if installed else None
    maker, model = dmi.get("sys_vendor", ""), dmi.get("product_name", "")       # "HP" and "HP Z2 Tower": the maker once
    return {"address": here, "host": clean(first("host"), 120), "kernel": clean(first("kernel"), 80), "since": number(first("since"), int),
            "hardware": clean(" ".join(hardware), 120), "machine": clean(root[0], 64) if root else "", "disk": clean(root[1], 64) if len(root) > 1 and root[1] != "-" else "",
            "os": tidy(said.get("PRETTY_NAME", "").strip("\"'") or (released[0] if released else ""), 120),
            "installed": at if at and 0 < at < time.time() + server_use.CLOCK_SLACK else None,
            "kickstarts": kickstarts[:2], "told": "=" in part["installer"], "installer": [clean(line, 400) for line in part["installer"] if line != "="][:20], "installing": bool(part["cmdline"]),
            "model": model if model.casefold().startswith(maker.casefold()) and model else " ".join(filter(None, (maker, model))), "bios": " ".join(filter(None, (dmi.get("bios_version"), dmi.get("bios_date")))),
            "boot": boot, "nics": sorted(nics.values(), key=lambda nic: (not nic["main"], not nic["up"], nic["name"]))[:16], "lldp": "on" in part["lldp"][:1]}


def seen_of(reading):
    """What a burn would erase, in twelve letters for the pages: this computer with the disk its system is on. "" when it does
    not say which computer it is (only root reads that)."""
    return hashlib.sha256(f"{reading['hardware'].casefold()}|{reading['disk']}".encode()).hexdigest()[:12] if reading and reading["hardware"] else ""


def another_computer(before, reading):
    """Whether it is certain that another computer answers now. An older kernel writes the same id in capitals."""
    return bool(before.get("hardware") and reading["hardware"]) and before["hardware"].casefold() != reading["hardware"].casefold()


def new_system(before, reading):
    """Whether another system answers now than before: its disk was made anew, or its own files are younger. Both times are
    the server's own, so its clock does not matter."""
    if before.get("disk") and reading["disk"]:
        return before["disk"] != reading["disk"]
    return bool(before.get("installed") and reading["installed"] and reading["installed"] > before["installed"] + 60)


def older_system(before, reading):
    """Whether what answers now was there long before the burn: the computer started from another disk of its own."""
    return bool(before.get("since") and reading["installed"] and reading["installed"] < before["since"] - 24 * 3600)


# ── the PXE menu ───────────────────────────────────────────────────────

class MenuError(Exception):
    """The menu could not be read there; code: one of the words api/serverImages.js knows."""

    def __init__(self, code):
        super().__init__(code)
        self.code = code


async def tftp_get(host, path, *, port=69, timeout=2.0, tries=3, limit=MENU_LIMIT):
    """A small file over TFTP (RFC 1350), the way the server's own boot program gets it. MenuError: "no_file" when the server
    says so, "no_answer" when it says nothing."""
    inbox = asyncio.Queue(256)

    class Receiver(asyncio.DatagramProtocol):
        def datagram_received(self, data, sender):
            if sender[0] == host and not inbox.full():
                inbox.put_nowait((data, sender))

    try:
        transport, _ = await asyncio.get_running_loop().create_datagram_endpoint(Receiver, local_addr=("0.0.0.0", 0))
    except OSError:
        raise MenuError("no_answer") from None
    peer, block, parts, size = None, 1, [], 0
    packet = b"\0\1" + path.encode("utf-8") + b"\0octet\0"

    async def reply():
        """The next block, or None when the server says that there is no such file."""
        nonlocal peer
        while True:
            data, sender = await inbox.get()
            if peer is not None and sender != peer or len(data) < 4:
                continue
            kind, value = int.from_bytes(data[:2], "big"), int.from_bytes(data[2:4], "big")
            if kind == 5:
                return None
            if kind == 3 and value == block & 0xffff:
                peer = sender               # it answers from a port of its own
                return data[4:]
    try:
        while True:
            for _ in range(tries):
                transport.sendto(packet, peer or (host, port))
                with suppress(asyncio.TimeoutError):
                    data = await asyncio.wait_for(reply(), timeout)
                    break
            else:
                raise MenuError("no_answer")
            if data is None:
                raise MenuError("no_file")
            parts.append(data)
            size += len(data)
            packet = b"\0\4" + (block & 0xffff).to_bytes(2, "big")
            if len(data) < 512:
                transport.sendto(packet, peer)
                return b"".join(parts)
            if size > limit:
                raise MenuError("too_large")
            block += 1
    except OSError:
        raise MenuError("no_answer") from None
    finally:
        transport.close()


VARIABLE = re.compile("\0(\"?)([A-Za-z0-9_?#*@]+)\0")   # how words_of() leaves a variable in a word, with the quote it stands in
PLAIN = re.compile(r"[^\\'\"$\r\n; \t#{}]+")
QUOTED = re.compile(r'[^\\"$]+')
GOES_ON = re.compile(r"\\\r?\n")
COMMENT = re.compile(r"^#.*\n?", re.M)      # GRUB leaves such a line out while it reads the file, also in the middle of a command


def words_of(text):
    """The commands of a GRUB script, each a list of words; a brace outside quotes and "else" are commands of their own. The
    condition of an "if" stands behind it in one command, which begins with "eval" when it is more than one: that is not followed."""
    text = COMMENT.sub("", text)
    commands, command, word, asks, i, size = [], [], None, None, 0, len(text)          # asks: the "if" whose "then" has not come yet

    def end_word():
        nonlocal word
        if word is not None:
            command.append(word)
        word = None

    def keep():
        nonlocal command, asks
        while command and command[0] in ("then", "else", "do"):         # "if ...; then linuxefi ..."
            if command[0] == "else":
                commands.append(["else"])
            command, asks = command[1:], None
        if command and asks:
            asks[1:] = ["eval", *asks[1:], *command] if len(asks) > 1 else command
        elif command:
            commands.append(command)
            asks = command if command[0] in ("if", "elif", "while", "until") else None
        command = []

    def end_command():
        end_word()
        keep()

    def add(value):
        nonlocal word
        word = (word or "") + value

    def variable(at, quote=""):
        """(the mark of the variable that begins after the "$" at this place, where the text goes on)."""
        found = re.compile(r"\{([A-Za-z0-9_?#*@]+)\}|([A-Za-z_][A-Za-z0-9_]*|[0-9]+|[?#*@])").match(text, at + 1)        # "$2": a word of the entry's own line
        return (f"\0{quote}{found[1] or found[2]}\0", found.end()) if found else ("$", at + 1)

    while i < size:
        ch = text[i]
        if ch == "\\":
            if gone := GOES_ON.match(text, i):
                i = gone.end()
                continue
            add(text[i + 1:i + 2])
            i += 2
        elif ch == "'":
            stop = text.find("'", i + 1)
            stop = size if stop < 0 else stop
            add(text[i + 1:stop].replace("\0", ""))
            i = stop + 1
        elif ch == '"':
            i += 1
            add("")
            while i < size and text[i] != '"':
                if gone := GOES_ON.match(text, i):
                    i = gone.end()
                elif text[i] == "\\" and text[i + 1:i + 2] in ('"', "\\", "$"):
                    add(text[i + 1])
                    i += 2
                elif text[i] == "$":
                    mark, i = variable(i, '"')
                    add(mark)
                else:
                    run = QUOTED.match(text, i)
                    add(run[0] if run else text[i])
                    i = run.end() if run else i + 1
            i += 1
        elif ch == "$":
            mark, i = variable(i)
            add(mark)
        elif ch in "\r\n;":
            end_command()
            i += 1
        elif ch in " \t":
            end_word()
            i += 1
        elif ch in "{}":
            end_command()
            commands.append([ch])
            i += 1
        elif ch == "#" and word is None:
            stop = text.find("\n", i)
            i = size if stop < 0 else stop
        else:
            run = PLAIN.match(text, i)
            add(run[0] if run else ch)
            i = run.end() if run else i + 1
    end_command()
    return commands


LINUX, INITRD = ("linux", "linuxefi", "linux16"), ("initrd", "initrdefi", "initrd16")
OPENS, CLOSES, READS, STOPS = ("if", "while", "until", "for"), ("fi", "done"), ("configfile", "source", "."), ("exit", "halt", "reboot")
REPO, KICKSTART = ("inst.repo", "repo", "method", "inst.method"), ("inst.ks", "ks")
ASSIGNS = re.compile(r"[A-Za-z_][A-Za-z0-9_]*=")
GRUBS = ("net_default_mac", "net_default_server", "pxe_default_server", "net_default_next_server", "prefix", "config_directory", "root", "grub_platform", "grub_cpu")
SERVERS = ("net_default_server", "pxe_default_server", "net_default_next_server")
SAME = {"net_default_server": "pxe_default_server", "pxe_default_server": "net_default_server"}         # one variable with two names
FILES = ("-d", "-e", "-f", "-s", "-nt", "-ot")
NUMBERS = {"-eq": operator.eq, "-ne": operator.ne, "-lt": operator.lt, "-le": operator.le, "-gt": operator.gt, "-ge": operator.ge}
KINDS = {"uefi": {"grub_platform": "efi", "grub_cpu": "x86_64"}, "bios": {"grub_platform": "pc", "grub_cpu": "i386"}}       # of servers, and what GRUB calls them
SAFE = re.compile(r"(?:[A-Za-z0-9_.,:;/=@%+~\[\]()?&*^!#-]|\{mac\})+")
MAC = "{mac}"               # stands for the address of the network card a server starts with, which GRUB knows
WEB = re.compile(r"(https?)://([A-Za-z0-9.-]+)(:\d{1,5})?(/[A-Za-z0-9_.,:;/=@%+~()?&-]*)?")


def other_host(value, old, new):
    """The address with the old name of the repository server replaced, and whether it was."""
    found = re.fullmatch(r"((?:https?|ftp)://|nfs4?:(?:[^:/]*:)?)([^:/]+)(.*)", value, re.S)
    if found and old and found[2].casefold().split(".")[0] == old.casefold().split(".")[0] and not server_use.canonical(found[2]):
        return found[1] + new + found[3], True
    return value, False


def expand(word, known):
    """(the word with the variables that are known, the names of the others)."""
    missing = []

    def value(found):
        if found[2] in known:
            return known[found[2]]
        missing.append(found[2])
        return f"${found[2]}"
    return VARIABLE.sub(value, word), missing


def split(word, known):
    """The words GRUB makes of one: what a variable outside quotes holds is taken apart at its blanks. An empty one is none."""
    value = lambda found: known.get(found[2], f"${found[2]}")
    return [part for part in VARIABLE.sub(lambda found: value(found) if found[1] else re.sub(r"\s+", "\0", value(found)), word).split("\0") if part]


def parted(words, at):
    """The words between those that are this one."""
    found = [[]]
    for word in words:
        if word == at:
            found.append([])
        else:
            found[-1].append(word)
    return found


def bare(command):
    """What a command runs, without the words that ask for its result."""
    while len(command) > 1 and command[0] in ("if", "elif", "while", "until", "!"):
        command = command[1:]
    return command


class Values(dict):
    """The variables of a menu as they are where a command stands. unsure: those that nobody can tell here, because they depend
    on a condition or on a command that is not followed. exported: those that a menu inside this one sees too; the ones GRUB
    itself sets are. functions: {name: its commands}. later: the entries and submenus of this menu, which GRUB only runs when
    somebody chooses them: with the values of its end. for_some: the whole menu is opened only on some servers."""

    def __init__(self, known=()):
        super().__init__(known)
        self.unsure, self.exported, self.functions = (set(getattr(known, "unsure", ())), set(getattr(known, "exported", self)), dict(getattr(known, "functions", {})))
        # Of every "if" and loop around the command. before: as it was in front of it, None when one of the branches that were
        # read is run for certain; ends: as it is at the end of each branch; void: the branch that is read now is never run,
        # outer: nor is the whole "if"; some: a condition asks for something that is not the same on every server; touched: what
        # is set in it.
        # over: a command ended it all.
        self.ways, self.later, self.over, self.for_some = [], [], False, bool(getattr(known, "some", False))

    @property
    def void(self):
        """Whether a command that stands here is never run on this kind of server."""
        return self.ways[-1].void if self.ways else self.over

    @property
    def some(self):
        """Whether a command that stands here is only run on some servers, and nobody can tell on which."""
        return self.for_some or any(way.some for way in self.ways)

    def inner(self):
        """What a submenu begins with, and a menu that "configfile" opens: what it sets stays there. A variable that was not
        exported is empty in it, which no author of a menu wants: its value is shown, and is not sure."""
        found = Values(self)
        found.unsure |= self.keys() - self.exported
        return found

    def open(self, word):
        """The variables of a word that nobody can tell here. One with a blank at its end counts too, outside of quotes."""
        return [name for quote, name in VARIABLE.findall(word) if name not in self or name in self.unsure or not quote and self[name] != self[name].strip()]

    def filled(self, words, blind=False):
        """The words GRUB makes of these. A variable that nobody can tell leaves its "$"; with blind every one does."""
        return [part for word in words for part in split(word, {} if blind or self.open(word) else self)]

    def called(self, command):
        """A command by the name GRUB finds it with: some menus keep that in a variable, alone or with the words behind it."""
        command = list(command)
        while command and "\0" in command[0]:
            command[:1] = self.filled(command[:1])
        return command or [""]

    def holds(self, words):
        """Whether the condition of an "if" is met. None: the menu alone does not tell."""
        if words[:1] == ["!"]:
            met = self.holds(words[1:])
            return None if met is None else not met
        if words in (["true"], ["false"]):
            return words == ["true"]
        said = words[1:-1] if words[:1] == ["["] and words[-1:] == ["]"] else words[1:] if words[:1] == ["test"] else []
        # a word that disappears, or becomes several, makes another condition of it
        if {"(", ")"} & set(said) or any(len(split(word, self)) != 1 for word in said if not self.open(word) and any(not quote for quote, _ in VARIABLE.findall(word))):
            return None

        def one(term):
            if not term or any(self.open(word) or MAC in expand(word, self)[0] for word in term):
                return None
            no = term[0] == "!"
            term = [expand(word, self)[0] for word in term[no:]]
            if len(term) == 1:
                met = term[0] != ""
            elif len(term) == 2 and term[0] in ("-n", "-z"):
                met = (term[1] != "") == (term[0] == "-n")
            elif len(term) == 3 and term[1] in ("=", "==", "!="):
                met = (term[0] == term[2]) == (term[1] != "!=")
            elif len(term) == 3 and term[1] in NUMBERS and all(re.fullmatch(r"-?(0|[1-9]\d{0,8})", number) for number in term[::2]):
                met = NUMBERS[term[1]](int(term[0]), int(term[2]))
            else:
                return None
            return met != no
        found = [[one(term) for term in parted(every, "-a")] for every in parted(said, "-o")]
        found = [False if False in every else None if None in every else True for every in found]            # one that is not met settles the others
        return True if True in found else None if None in found else False

    def asks(self, words):
        """Whether a condition asks for something that is not the same on every server, such as the address of its card, or in a
        way that is not followed here although all of it is known."""
        differs = lambda name: (name not in GRUBS or name in self.unsure) and not re.fullmatch(r"feature_\w+|[0-9#*@]+", name)
        if words[:1] == ["eval"] or any(MAC in expand(word, self)[0] or any(map(differs, self.open(word))) for word in words):
            return True
        return bare(words)[:1] in (["["], ["test"]) and not any(word in FILES or self.open(word) for word in words)

    def lost(self, file=False):
        """A command that is not followed: it may have set any of them, and a file of the menu also the address of the server."""
        names = self.keys() - (set(GRUBS) - set(SERVERS if file else ()))
        self.unsure |= names
        self.touch(names)

    def doubt(self):
        self.unsure |= self.keys() - set(GRUBS)

    def stop(self):
        """Nothing more is run, up to the end of the branch in which this stands."""
        if self.ways:
            self.ways[-1].void = True
        else:
            self.over = True

    def touch(self, names):
        for way in self.ways:
            way.touched.update(names)

    def runs(self, name):
        """The commands of a function, with those of the functions it calls."""
        found, names = [], [name]
        for name in names:                          # it grows on the way
            body = self.functions.get(name, [])
            found += body
            names += [called for called in dict.fromkeys(bare(line)[0] for line in body) if called in self.functions and called not in names]
        return found

    def loads(self, command):
        """Whether a command may load a kernel or a first disk, itself or in a function."""
        name = self.called(bare(command))[0]
        return any(verb in LINUX + INITRD or "$" in verb or "\0" in verb for verb in [name, *(bare(line)[0] for line in self.runs(name))])

    def sets(self, command, blind=False):
        """(the variables a command sets, what they are then, or None when that is not said here). A name with a "$": nobody can
        tell which; "$" alone: those that GRUB saved. blind: a command of a function, which is run later than it is read."""
        verb, *rest = self.filled(command, blind) or [""]
        if verb in ("eval", "load_env") or "$" in verb.partition("=")[0]:
            return ["$" if verb == "load_env" else "$?"], None
        if verb == "set" or ASSIGNS.match(verb):
            name, sign, value = (verb if verb != "set" else rest[0] if rest else "").partition("=")
            return [name] if sign or "$" in name else [], None if "$" in value else value
        if verb == "unset":
            return rest, ""
        if verb in self.functions:
            return sorted({name for line in map(bare, self.runs(verb)) if line[0] not in self.functions for name in self.sets(line, True)[0]}), None
        if verb in ("for", "read", "net_get_dhcp_option", "increment", "decrement"):
            return rest[:1], None
        if verb in ("[", "test"):
            return [], None
        found = ["root", *(rest[1:2] if "." in verb else [])] if verb.startswith("search") else []         # "search.fs_uuid 1234 root" too
        for word, follows in zip(rest, [*rest[1:], ""]):            # "search --set=root ...", "regexp --set 1:version ..."
            option, sign, name = word.partition("=")
            if option in ("--set", "-s"):
                found.append((name if sign else follows).rpartition(":")[2])
        return found, None

    def take(self, command):
        """Follow one command: what it sets, and the branches of an "if". One that is never run changes nothing."""
        verb, now = command[0], lambda: (dict(self), set(self.unsure), set(self.exported))
        way = self.ways[-1] if self.ways else None
        if verb in OPENS:
            way = SimpleNamespace(before=now(), ends=[], void=self.void, outer=self.void, some=False, touched=set())
            self.ways.append(way)
            if verb != "if":                        # it is read once and run several times: with what the time before left
                self.doubt()
        elif verb in ("else", "elif") and way:
            if not way.void:
                way.ends.append(now())
            if way.before:
                self.be(*way.before)
            way.void = way.outer or not way.before
        elif verb in CLOSES and way:
            self.ways.pop()
            if verb == "done" and way.before:       # what is not set in a loop is after it as it was
                self.unsure -= way.before[0].keys() - way.before[1] - way.touched
            ends = [*([way.before] if way.before else []), *way.ends, *([] if way.void else [now()])]
            if ends:
                self.meet(ends)
            elif not way.outer:                     # every way through it stops
                self.stop()
        if verb in ("if", "elif") and way and not way.void:
            met = self.holds(command[1:])
            way.void, way.some = met is False, way.some or met is None and self.asks(command[1:])
            way.before = None if met else way.before
        elif verb == "else" and way:                # with an "else" one of the branches is run
            way.before = None
        if self.void:
            return
        does = self.called(bare(command))
        inside = [bare(line) for line in self.runs(does[0])]
        if verb == "export":
            self.exported.update(self.filled(command[1:]))
        elif verb in (*STOPS, "return"):            # what follows is for the servers that do not come here
            self.for_some = self.some
            self.stop()
        self.for_some = self.for_some or any(line[0] in STOPS for line in inside)
        for line in (does, *inside):
            if line[0] == "unset":                  # it is not exported any more either
                self.exported.difference_update(self.filled(line[1:]))
        names, value = self.sets(does)
        file = does[0] in READS and verb not in READS or any(line[0] in READS for line in inside)          # one that is not followed
        unsaid = [name for name in names if "$" in name]
        if file or unsaid:
            self.lost(file or unsaid != ["$"])
        names = [name for name in (*names, *(SAME[name] for name in names if name in SAME)) if "$" not in name and name != "net_default_mac"]        # GRUB does not let go of that one
        self.touch(names)
        for name in names:
            self.unsure.discard(name)
            if value is None:
                self.unsure.add(name)
            else:
                self[name] = value

    def be(self, values, unsure, exported):
        self.clear()
        self.update(values)
        self.unsure, self.exported = set(unsure), set(exported)

    def meet(self, ends):
        """After a condition: sure is what every way through it leaves alike."""
        every, unsure, exported = zip(*ends)
        said = {name: [values.get(name) for values in every] for name in set().union(*every)}
        self.be({name: [value for value in found if value is not None][-1] for name, found in said.items()},
                set().union(*unsure) | {name for name, found in said.items() if len(set(found)) > 1}, set.intersection(*exported))


def title_of(command):
    """The title of a "menuentry" or a "submenu": its first word that is neither an option nor the value of one."""
    words = iter(command[1:])
    for word in words:
        if word in ("--class", "--users", "--hotkey", "--id"):
            next(words, "")
        elif not word.startswith("--"):
            return word
    return ""


def entry_of(title, group, body, known, old, new):
    """(an image of the menu or None, whether it is left out although it may install something: another kind of installer, which
    names neither a repository nor a kickstart file, or one that is started by a function or a command nobody can tell). The local
    disk, a memory test and a rescue system install nothing."""
    known, linux, initrd, mine, missing, several, some, hidden = Values(known), None, None, False, False, False, False, False
    for command in body:
        known.take(command)
        if known.void:
            continue
        command = known.called(bare(command))
        verb = command[0]
        if verb in READS:
            known.lost(True)
            missing = missing or linux is not None                  # it may name another one
        hidden = hidden or verb == "eval" or "$" in verb or verb in known.functions and known.loads(command)
        if verb in LINUX and len(command) > 1:
            words, first = [part for word in command[1:] for part in split(word, known)] or [""], split(command[1], known)
            unknown = any(known.open(word) for word in command[1 if len(first) > 1 else 2:])
            installs = lambda line: any(word.partition("=")[0] in REPO + KICKSTART for word in line)
            missing = missing or unknown or linux is not None and linux[1:] != words[1:]        # two that differ: GRUB takes one of them
            mine = linux is None or installs(words) and not installs(linux)
            if mine:
                some, linux = known.some, ["" if known.open(command[1]) else words[0], *words[1:]]          # its place is only a second way to it
        elif verb in INITRD and (mine or initrd is None):           # of two kernel lines, that of the one that was taken
            files = [(part, known.open(word)) for word in command[1:] if not word.startswith("--") for part in split(word, known)]
            now = [part for part, unknown in files if not unknown]
            missing, initrd, several = missing or initrd is not None and initrd != now, now, several or len(files) > 1
    if linux is None:
        return None, hidden
    values, arguments, changed, left = {}, [], 0, []
    named = re.compile(rf"(?<![\w.-]){re.escape(old.split('.')[0])}(?![\w-])", re.I) if old else None
    for argument in linux[1:]:
        key, sign, value = argument.partition("=")
        if sign and key in REPO + KICKSTART:
            value, replaced = other_host(value.strip("\"'"), old, new)
            changed += replaced
            argument = f"{key}={value}"
            values["ks" if key in KICKSTART else "repo"] = value
        if named and named.search(argument):
            left.append(clean(key))             # as by hand: only the two addresses of the installer are changed
        arguments.append(argument)
    if not values or any(word in ("rescue", "inst.rescue") for word in arguments):
        return None, not values and "memtest" not in linux[0].casefold()
    missing = missing or hidden or any(MAC in value for value in values.values())             # a kickstart file for every card
    why = ("variables" if missing else "no_kickstart" if "ks" not in values else "unsafe" if not all(SAFE.fullmatch(word) for word in arguments)
           else "address" if not WEB.fullmatch(values["ks"]) or not WEB.fullmatch(values.get("repo", ""))
           else "two_disks" if several else "some" if some else "")
    digest = hashlib.sha256("\n".join([group, title, linux[0], *arguments]).encode()).hexdigest()[:12]
    return {"id": digest, "title": title, "group": group, "kernel": linux[0], "initrd": (initrd or [])[:4], "args": arguments, "repo": values.get("repo", ""),
            "ks": values.get("ks", ""), "changed": changed, "left": left[:5], "why": why, "ks_sha": ""}, True


def follow_menu(text, old, new, known=None, parts=None, at=""):
    """(the images of a grub.cfg, the other files it names, (submenu, title) of the entries that are left out), as GRUB makes them of it
    with these variables. parts: {path: text} of the files that are there: each is read where a command names it. at: the place
    of the menu itself."""
    images, files, others, parts, opened, left, loose = {}, [], [], {**(parts or {}), at: text}, set(), [], []          # loose: kernels outside of any entry

    def other(command, known, group, inside):
        """The file a command names. "source" goes on in it with the same variables; "configfile" opens a menu of its own, which
        is read after this one, and once with the same variables. inside: the files that led here; a menu leads back to them."""
        path = "" if known.open(command[1]) else place(expand(command[1], known)[0], inside[-1])
        if path:
            files.append(path)
        if command[0] == "configfile":
            left.extend([(path, known.inner(), group, inside)] if path and path not in inside else [])
        elif path in parts and path not in inside and len(files) <= MENU_FILES:
            follow(parts[path], known, group, (*inside, path))
        else:
            known.lost(True)

    def settle(known):
        """What is run when somebody chooses it has the values of the end of its menu, which must come up for that."""
        for run in [] if known.over else known.later:
            run()

    def follow(text, known, group, inside):
        commands, came_from = words_of(text), known.get("config_directory")
        known.exported.add("config_directory")
        if inside[-1]:
            known["config_directory"] = f"/{posixpath.dirname(inside[-1])}".rstrip("/")

        def block(at):
            """The commands of the block that begins at this "{" and where it ends."""
            depth, body = 0, []
            while at < len(commands):
                command = commands[at]
                depth += (command == ["{"]) - (command == ["}"])
                if depth <= 0:
                    return body, at + 1
                if command not in (["{"], ["}"]):
                    body.append(command)
                at += 1
            return body, at

        def entry(title, group, under, body, known, some):
            image, left_out = entry_of(title, group, body, known, old, new)
            if image is not None:
                image["why"] = image["why"] or ("some" if some else "")
                if images.get(image["id"], {"why": "some"})["why"] == "some":           # it may stand elsewhere too, for every server
                    images[image["id"]] = image
            elif any(line[0] in READS and len(line) > 1 for line in body):
                own, before = Values(known), len(loose)
                own.for_some = some
                for line in body:
                    own.take(line)
                    if line[0] in READS and len(line) > 1 and not own.void:
                        other(line, own, under, inside)
                settle(own)
                if left_out or len(loose) > before:             # the file that it reads starts one
                    others.append((group, title))
            elif left_out:
                others.append((group, title))

        def submenu(at, under, known, some):
            inner = known.inner()
            inner.for_some = some
            walk(at, under, inner, True)
            settle(inner)

        def walk(at, group, known, nested):
            while at < len(commands):
                command, follows = commands[at], commands[at + 1] if at + 1 < len(commands) else None
                if command[0] == "return" or known.void and command[0] not in (*OPENS, "elif", "else", *CLOSES):               # only an entry and a function return
                    at += 1
                elif command == ["}"]:
                    if nested:
                        return at + 1
                    at += 1
                elif command[0] in ("menuentry", "submenu") and len(command) > 1 and follows == ["{"]:
                    title = tidy(expand(title_of(command), known)[0], 160) or "Without a name"
                    under, (body, after) = f"{group}, {title}" if group else title, block(at + 1)
                    known.later.append(partial(submenu, at + 2, under, known, known.some) if command[0] == "submenu" else partial(entry, title, group, under, body, known, known.some))
                    at = after
                elif command[0] == "function" and len(command) > 1:
                    body, at = block(at + 1)
                    known.functions[command[1]] = [*known.functions.get(command[1], []), *body]
                elif command == ["{"]:
                    at = walk(at + 1, group, known, True)
                else:
                    does = known.called(bare(command))
                    known.take(command)
                    if command[0] in READS and len(command) > 1:
                        other(command, known, group, inside)
                    elif any(line[0] in ("menuentry", "submenu") for line in known.runs(does[0])):                  # a function that makes entries
                        others.append((group, tidy(" ".join(expand(word, known)[0] for word in does), 160)))
                    elif known.loads(command):
                        loose.append(command)
                    at += 1
            return at
        walk(0, group, known, False)
        if came_from is not None:
            known["config_directory"] = came_from
    left.append((at, Values({"net_default_mac": MAC, **(known or {})}), "", ()))
    while left and len(opened) < MENU_FILES:
        path, known, group, inside = left.pop(0)
        same = (path, known.for_some, *sorted((name, value) for name, value in known.items() if name != "config_directory" and name not in known.unsure))
        if path in parts and same not in opened:
            opened.add(same)
            before = len(loose)
            follow(parts[path], known, group, (*inside, path))
            settle(known)
            if group and len(loose) > before:
                others.append(("", group))
    return list(images.values())[:MENU_ENTRIES], list(dict.fromkeys(files))[:MENU_FILES], others[:MENU_ENTRIES]


def parse_menu(text, old, new, known=None, parts=None, at=""):
    """follow_menu() for servers of both kinds. An image that the menu has only for one of them says so (on: "uefi" or "bios",
    else ""): most menus ask GRUB which it is."""
    found = {on: follow_menu(text, old, new, {**(known or {}), **own}, parts, at) for on, own in KINDS.items()}
    what = lambda image: (image["group"], image["title"], image["why"], *image["args"])
    both = set(map(what, found["uefi"][0])) & set(map(what, found["bios"][0]))
    images = [{**image, "on": ""} if what(image) in both else {**image, "id": f"{image['id']}-{on}", "on": on}
              for on in KINDS for image in found[on][0] if on == "uefi" or what(image) not in both]
    files, others = (list(dict.fromkeys([*found["uefi"][n], *found["bios"][n]])) for n in (1, 2))
    there = {(image["group"], image["title"]) for image in images}
    return images[:MENU_ENTRIES], files[:MENU_FILES], list(dict.fromkeys(title for group, title in others if (group, title) not in there))


async def parsed(text, known=None, parts=None, at=""):
    """parse_menu() beside the other work of the site. A text whose braces never end is no menu."""
    try:
        return await asyncio.to_thread(parse_menu, text, *repo_hosts(), known, parts, at)
    except RecursionError:
        return [], [], []


PLACES = ("grub.cfg", "grub/grub.cfg", "grub2/grub.cfg", "boot/grub/grub.cfg", "boot/grub2/grub.cfg", "EFI/BOOT/grub.cfg", "uefi/grub.cfg", "efi/grub.cfg")


def place(path, beside=""):
    """A path of the menu below the PXE server's own folder: "(tftp)/images/x", "$prefix/x" and "x" mean the same here."""
    text = re.sub(r"^\([^)]*\)", "", str(path or "").strip())
    text = re.sub(r"^\$(prefix|config_directory|cmdpath)\b", posixpath.dirname(beside), text) if beside or text.startswith("$") else text
    text = posixpath.normpath("/" + text.lstrip("/")).lstrip("/")
    return text if re.fullmatch(r"[A-Za-z0-9_.+@%=,/-]{1,300}", text) and ".." not in text.split("/") else ""


def grubs(server):
    """The variables GRUB itself sets when it came from this PXE server."""
    return {"net_default_server": server, "pxe_default_server": server, "net_default_next_server": server, "root": f"tftp,{server}"}


def repo_hosts():
    settings = get_settings()
    return settings.pxe_old_repo_host, settings.pxe_new_repo_host


_certificates = None


async def certificates():
    """What an https address is checked with. A client that reads them itself keeps the whole site waiting, for each file."""
    global _certificates
    if _certificates is None:
        _certificates = await asyncio.to_thread(ssl.create_default_context, cafile=certifi.where())
    return _certificates


async def web_get(url, limit=MENU_LIMIT, timeout=5.0):
    """A small file over HTTP, from exactly that address; MenuError as tftp_get()."""
    trusted = await certificates()
    try:
        async with httpx.AsyncClient(verify=trusted, timeout=timeout, follow_redirects=False, trust_env=False) as client, client.stream("GET", url) as response:
            if response.status_code != 200:
                raise MenuError("no_file")
            parts, size = [], 0
            async for chunk in response.aiter_bytes():
                parts.append(chunk)
                size += len(chunk)
                if size > limit:
                    raise MenuError("too_large")
            return b"".join(parts)
    except (httpx.HTTPError, httpx.InvalidURL, OSError):
        raise MenuError("no_answer") from None


def ways(server, through=None):
    """How a file of the PXE server can be got, the first that works is used: [(name, fetch(path, also))]. through: over one
    of the lab's servers, which stand in the PXE server's own network when this VM does not. also: the files that are asked
    for next."""
    found = [("tftp", lambda path, also=(): tftp_get(server, path)), ("http", lambda path, also=(): web_get(f"http://{server}/{path}"))]
    return found + ([("server", through)] if through else [])


# Of several reasons the one that says most of where the menu is.
REASONS = ("no_answer", "no_file", "too_large", "no_part", "no_images")


async def load_menu(server, path="", through=None):
    """(images, where the menu was read, the titles of the entries that are left out). MenuError when no way led to a whole
    menu: one with a part missing must not take the place of what is known."""
    from .routers.ssh import resolve_target
    if not server_use.canonical(server):
        try:
            server = str(await resolve_target(server))
        except Exception:
            raise MenuError("no_address") from None
    why = "no_answer"
    for name, fetch in ways(server, through):
        for candidate in [place(path)] if path else PLACES:
            try:
                text = (await fetch(candidate)).decode("utf-8", "replace") if candidate else ""
            except MenuError as error:
                if error.code == "no_answer":
                    break                       # the other places are on the same server
                if name != "http" or error.code != "no_file":       # any web server says that: it does not mean that a menu can be got here
                    why = max(why, error.code, key=REASONS.index)
                continue
            known, parts = {**grubs(server), "prefix": f"/{posixpath.dirname(candidate)}".rstrip("/")}, {}
            try:
                while True:                     # what a file names is known when the file is there: so once more with those that came
                    images, files, others = await parsed(text, known, parts, candidate)
                    missing = [file for file in files if file not in parts and file != candidate][:MENU_FILES - len(parts)]
                    if not missing:
                        break
                    for n, file in enumerate(missing):
                        try:
                            parts[file] = (await fetch(file, missing[n + 1:])).decode("utf-8", "replace")
                        except MenuError as error:
                            if error.code != "no_file":
                                raise
                            parts[file] = ""    # a file which only some computers have
            except MenuError:
                why = max(why, "no_part", key=REASONS.index)
                break
            if images:
                return images, f"{name}:{candidate}", others
            why = "no_images"                   # perhaps the menu the servers get lies in another place
    raise MenuError(why)


async def sign_kickstarts(images):
    """The checksum of every kickstart file: a server keeps the file it was installed with, so it tells the image exactly.
    A file this VM cannot get leaves the image without one."""
    silent = set()

    async def one(image):
        found = WEB.fullmatch(image["ks"])
        if not found or found[2] in silent:
            return
        try:
            image["ks_sha"] = hashlib.sha256(await web_get(image["ks"])).hexdigest()
        except MenuError as error:
            if error.code == "no_answer":
                silent.add(found[2])
    for image in images:                        # one after the other: a server that is away is asked once
        await one(image)


# ── which image it is ─────────────────────────────────────────────────

def same_place(url):
    """An address without its host: the menu names the repository server otherwise than a server's own files do."""
    return re.sub(r"^[a-z0-9+.-]+://[^/]*|^nfs4?:([^:/]*:)?[^:/]*:", "", url.casefold()).strip("/")


PRIVATE = re.compile(r"pass|pw|secret|token|key|cred|auth|login", re.I)         # as in SCRIPT: a server keeps these to itself
OPEN = re.compile(r"\$|\{mac\}")          # a value that only GRUB knows
SEVERAL = 6                             # so many images are named when more than one fits


def told_argument(argument):
    """An argument of an image as an Operator reads it before it is burnt: without what may be a password."""
    key, sign, _ = argument.partition("=")
    if sign and PRIVATE.search(key) and not key.endswith("keymap"):
        return f"{key}=(hidden)"
    plain, *rest = re.split(r"[?#]", re.sub(r"//[^/ ]*@", "//", argument), maxsplit=1)
    return clean(plain, 400) + ("?(hidden)" if rest else "")


def unasked(argument):
    """An argument of the menu as SCRIPT tells it: a checksum in the place of what follows a "?". Of what only GRUB completes
    there is none: the sign that it does stays (OPEN)."""
    plain, *rest = re.split(r"[?#]", re.sub(r"//[^/ ]*@", "//", argument), maxsplit=1)
    if not rest:
        return plain
    unknown = OPEN.search(rest[0])
    return f"{plain}?{unknown[0] if unknown else hashlib.sha256(rest[0].encode()).hexdigest()[:12]}"


def setup_of(arguments):
    """What tells one image from another: where the installer takes the system and its answers from, and the lab's own values
    (POSTFILE), whatever the hosts are called."""
    found = {}
    for argument in arguments:
        key, sign, value = argument[:400].partition("=")
        own = re.fullmatch(r"(?!BOOT)[A-Z][A-Z0-9_]*", key) and not PRIVATE.search(key)
        name = "ks" if key in KICKSTART else "repo" if key in REPO else key if own else ""
        if sign and name:
            found[name] = same_place(value) if WHOLE.match(value) else value.casefold()
    return found


def names_of(images):
    """What the pages call every image of the menu: its title. Where another entry has the same title and installs something
    else, its submenu stands before it, and behind it for which servers it is, or a number when that is not enough."""
    what, alike, taken, names = lambda image: (image["kernel"], *image["args"]), {}, {}, []
    for image in images:
        alike.setdefault(image["title"], set()).add(what(image))
    for image in images:
        several = len(alike[image["title"]]) > 1
        name = base = (f"{image['group']}, " if image["group"] and several else "") + image["title"] + (f" ({image['on'].upper()})" if image["on"] and several else "")
        n = 1
        while taken.setdefault(name, what(image)) != what(image):
            n += 1
            name = f"{base} ({n})"
        names.append(name)
    return names


def compared(images):
    """What a server is compared with, worked out once for all of them: [{name, on, sum, own}]."""
    return [{"name": name, "on": image["on"], "sum": image["ks_sha"], "own": setup_of(map(unasked, image["args"]))} for image, name in zip(images, names_of(images))]


def while_it_ran(burn, reading):
    """Whether the system that was read was installed while this burn ran."""
    return (burn.restart_at or 0) - 300 < (reading["installed"] or 0) < (burn.ended_at or 0) + 300


def other_image(burn, reading):
    """Whether the installer's own log names another kickstart file, repository or POSTFILE than the image of this burn, or lacks
    one of them: its installer had stopped, and somebody installed the server otherwise."""
    arguments = (server_use.loads(burn.entry_json) or {}).get("args", [])
    ran, own = setup_of(reading["installer"]), setup_of(map(unasked, arguments))
    if own and reading["told"] and len(" ".join(arguments)) < 800 and len(reading["installer"]) < 20:       # what a burn starts with has all of its own, and no more
        return any(own.get(name, "") != ran.get(name, "") and not OPEN.search(own.get(name, "")) for name in own.keys() | ran.keys())
    # That log cuts a line of 1000 letters short: what it has is the beginning, and a checksum of what is left of a "?" says nothing.
    return any(not own[name].startswith(ran[name].split("?")[0]) and not OPEN.search(own[name]) for name in own.keys() & ran.keys())


def said_by(burns, reading):
    """The burn that made the system that was read, when one of this site did. burns: of this server, the newest first. Without
    the disk it had then, the system must have been installed while that burn ran: a later one was installed otherwise."""
    for burn in burns:
        after = server_use.loads(burn.after_json) or {}
        if burn.state == "done" and not other_image(burn, reading) and (after["disk"] == reading["disk"] if after.get("disk") and reading["disk"] else while_it_ran(burn, reading)):
            return burn
    return None


def identify(reading, entries, burns=()):
    """{image, how, several, more}; entries: compared(). how it is known: "burnt" from this site, "installer" the installer's
    own arguments, "kickstart" the very file, "repo" the only image of that repository; "system": only the system's own name is
    known. several: the images it can be when more than one fits, more: how many of them are not named.

    An entry that differs from what the server itself wrote down is not its image, however well the rest of it fits: it was
    changed since, or another one takes the system from the same place. An argument that no entry has (HOSTNAME=opt12, typed
    at the start) tells nothing."""
    burn = said_by(burns, reading)
    if burn is not None:
        return {"image": burn.title, "how": "burnt", "several": [], "more": 0}
    names = {"ks", "repo"}.union(*(entry["own"] for entry in entries))
    used = {name: value for name, value in setup_of(reading["installer"]).items() if name in names}
    sums = {ks["sha"] for ks in reading["kickstarts"] if ks["sha"]}
    repos = {same_place(source["url"]) for ks in reading["kickstarts"] for source in ks["from"] if source["kind"] in ("url", "nfs", "liveimg")} - {""}
    given = {ks["sha"] for ks in reading["kickstarts"] if ks["sha"] and ks["file"] == "original-ks.cfg"}         # the other one the installer writes itself
    place_of = lambda setup: setup.get("repo", "").split("?")[0]

    def differs(entry):
        own, same_file, repo = entry["own"], entry["sum"] in sums, place_of(entry["own"])
        if reading["told"]:
            return any(own.get(name, "") != used.get(name, "") and not OPEN.search(own.get(name, "")) and not (name == "ks" and same_file) for name in names)
        return not same_file and (bool(repos and repo) and repo not in repos and not OPEN.search(repo) or bool(given and entry["sum"]))
    left, near = [entry for entry in entries if entry["on"] in ("", reading["boot"]["mode"]) and not differs(entry)], {}
    for how, fits in (("installer", lambda own, digest: bool(used.get("ks")) and own == used),
                      ("kickstart", lambda own, digest: digest in sums or bool(used.get("ks")) and own.get("ks") == used["ks"]),
                      ("repo", lambda own, digest: bool(place_of(own)) and place_of(own) in repos | {place_of(used)})):
        near[how] = list(dict.fromkeys(entry["name"] for entry in left if fits(entry["own"], entry["sum"])))
        if len(near[how]) == 1:
            return {"image": near[how][0], "how": how, "several": [], "more": 0}
    several = next((names for names in near.values() if names), [])
    return {"image": reading["os"], "how": "system", "several": several[:SEVERAL], "more": len(several[SEVERAL:])}


# ── burning: what is run on the server ─────────────────────────────────────

# One start of the installer, prepared on the server itself. Its values are set in front of it (burn_script). It stops at the
# first thing that is not as it must be and takes back what it made. DO: check (only reads), copy, restart, undo. Between copy
# and restart there is one more entry in the server's boot menu, which nobody starts by accident: only "restart" makes it
# the next start, in the moment the server goes down.
BURN = r"""exec 2>/dev/null
LC_ALL=C; PATH=/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/bin; export LC_ALL PATH; umask 077
ID=lab-manager-burn; DIR=/boot/$ID; NOTE="# $ID: written by Lab Manager for one start of the installer"; MADE=; G=; NEXT=
say() { printf '%s\n' "$*"; }
end() { say "@@lm-burn MARK end"; exit 0; }
fail() { [ -z "$MADE" ] || undo || say "@left"; say "@fail $*"; end; }
either() { command -v "grub2-$1" || command -v "grub-$1"; }
web() { curl -sS -L -f --connect-timeout 10 "$@"; }
alone() {           # what an earlier try left behind may still be copying here
  [ "$(id -u)" = 0 ] || fail not_root
  exec 9>/run/$ID.lock; if command -v flock >/dev/null; then flock -n 9 || fail busy; fi
}
hardware() { set -- $(head -n 1 /sys/class/dmi/id/product_uuid) $(head -n 1 /sys/class/dmi/id/product_serial | tr -d ' '); echo "$*"; }

loader() {          # G: the folder of the menu this server starts with, E: the file with the entry of the next start
  EDIT=$(either editenv) && LOOK=$(either probe) && PLACE=$(either mkrelpath) || fail no_grub
  if [ -d /sys/firmware/efi ]; then       # a whole menu, or a few lines that lead to the one in this /boot. Both: another system is there too
    n=0; s=0; here=$("$LOOK" -t fs_uuid /boot)
    for f in /boot/efi/EFI/*/grub.cfg; do
      if grep -q next_entry "$f"; then G=${f%/grub.cfg}; n=$((n + 1)); elif [ -n "$here" ] && grep -qiF "$here" "$f"; then s=1; fi; done
    [ $n = 0 ] || [ $((n + s)) = 1 ] || { G=; fail two_loaders; }
  fi
  if [ -z "$G" ]; then for f in /boot/grub2 /boot/grub; do if grep -q next_entry "$f/grub.cfg"; then G=$f; break; fi; done; fi
  [ -n "$G" ] || fail no_grub
  E=$(readlink -f "$G/grubenv"); [ -s "$E" ] || fail no_grub
}
ours() { head -n 1 "$G/custom.cfg" | grep -qxF "$NOTE"; }
chosen() { "$EDIT" "$E" list | grep -qx "next_entry=$ID"; }
undo() {            # false when the installer is still in the server's menu, or its next start
  if [ -n "$G" ]; then
    if chosen; then "$EDIT" "$E" unset next_entry; fi
    if ours; then rm -f "$G/custom.cfg"; fi
  fi
  if [ -n "$NEXT" ] && efibootmgr | grep -qix "BootNext: $NEXT"; then efibootmgr -q -N; fi
  rm -rf "$DIR"; sync
  if [ -n "$G" ]; then ! chosen && ! ours; fi
}
sum() { cat "$DIR/vmlinuz" "$DIR/initrd.img" "$G/custom.cfg" | sha256sum | cut -c1-64; }
start() { say "  if $1 $P/vmlinuz $ARGS; then if $2 $P/initrd.img; then boot; fi; fi"; }      # for GRUB: load both and go
size_of() { web -m 20 -I "$1" | tr -d '\r' | awk 'tolower($1) == "content-length:" { n = $2 } END { print n + 0 }'; }
pair() {            # KERNEL and INITRD, of A and B bytes: the first two that belong together and are both there
  set -- $INITRDS
  for k in $KERNELS; do
    A=$(size_of "$k"); B=$(size_of "$1")
    if [ "${A:-0}" -gt 1000000 ] && [ "${B:-0}" -gt 1000000 ]; then KERNEL=$k; INITRD=$1; return 0; fi
    shift
  done
  return 1
}
own() { say "$ALL" | grep -i "^Boot$1" | grep -i "${ESP:-HD}" | grep -qi '\\EFI\\.*\.efi'; }
disk_first() {      # UEFI: the next start must be from the server's own disk, also where the network comes first. NEXT: its entry
  [ -d /sys/firmware/efi ] && command -v efibootmgr >/dev/null || return 0
  ESP=$(findmnt -no PARTUUID /boot/efi | tail -n 1); ESP=${ESP%-??}         # an entry of another disk is not its own. MBR: a1b2c3d4-01
  ALL=$(efibootmgr -v); now=$(say "$ALL" | sed -n 's/^BootCurrent: *//p'); order=$(say "$ALL" | sed -n 's/^BootOrder: *//p' | tr ',' ' ')
  if [ -z "$now" ] || ! own "$now"; then
    now=; for b in $order; do if own "$b"; then now=$b; break; fi; done
    [ -n "$now" ] || fail starts_from_network
  fi
  [ "$now" = "${order%% *}" ] || NEXT=$now
}
whole_disk() { case " $("$LOOK" -t abstraction "$1") " in *lvm*|*raid*|*crypt*|*luks*) return 1;; esac; case "$("$LOOK" -t fs "$1")" in ext2|xfs|fat) ;; *) return 1;; esac; }

check() {
  [ "$HARDWARE" = "$(hardware)" ] || fail other_hardware
  [ "$(uname -m)" = x86_64 ] || fail not_x86
  if tr ' ' '\n' < /proc/cmdline | grep -q '^inst\.'; then fail installer_runs; fi
  command -v curl >/dev/null || fail no_curl
  loader
  grep -q 'custom\.cfg' "$G/grub.cfg" || fail no_custom
  [ ! -s "$G/custom.cfg" ] || ours || fail custom_used
  [ "$(od -An -tu1 /sys/firmware/efi/efivars/SecureBoot-8be4df61-93ca-11d2-aa0d-00e098032b8c | awk '{ print $NF }')" != 1 ] || fail secure_boot
  whole_disk /boot && whole_disk "${E%/*}" || fail boot_disk
  UUID=$("$LOOK" -t fs_uuid /boot); [ -n "$UUID" ] || fail boot_disk
  disk_first
  [ "$(web -m 30 "$KS" | wc -c)" -gt 20 ] || fail no_kickstart
  pair || fail no_kernel
  have=$(df -Pk /boot | awk 'NR == 2 { print $4 }'); if [ -d "$DIR" ]; then have=$((have + $(du -sk "$DIR" | cut -f1))); fi
  need=$(((A + B) / 1024 + 20480)); [ "${have:-0}" -gt "$need" ] || fail no_space "$((need / 1024)) $((have / 1024))"
  say "@size $((A + B))"
}

copy() {
  MADE=1; check
  undo && mkdir "$DIR" || fail no_write         # what an earlier burn left goes first
  web -m 1000 -o "$DIR/vmlinuz" "$KERNEL" && web -m 1000 -o "$DIR/initrd.img" "$INITRD" || fail damaged
  [ "$(wc -c < "$DIR/vmlinuz")" -eq "$A" ] && [ "$(wc -c < "$DIR/initrd.img")" -eq "$B" ] || fail damaged
  [ "$(od -An -tx1 -j514 -N4 "$DIR/vmlinuz" | tr -d ' \n')" = 48647253 ] || fail damaged
  case "$KERNEL" in */images/pxeboot/vmlinuz) tree=$(web -m 30 "${KERNEL%/images/pxeboot/vmlinuz}/.treeinfo");; *) tree=;; esac
  for f in vmlinuz initrd.img; do
    want=$(say "$tree" | sed -n "s|^images/pxeboot/$f *= *sha256:\([0-9a-f]\{64\}\).*|\1|p" | head -n 1)
    [ -z "$want" ] || [ "$want" = "$(sha256sum < "$DIR/$f" | cut -c1-64)" ] || fail damaged
  done
  P=$("$PLACE" "$DIR"); [ -n "$P" ] || fail no_grub
  { say "$NOTE"; say "menuentry 'Lab Manager: burn an image' --unrestricted --id $ID {"; say "  search --no-floppy --fs-uuid --set=root $UUID"
    [ ! -d /sys/firmware/efi ] || start linuxefi initrdefi; start linux initrd          # some GRUBs know only one of the two pairs
    say "  echo 'The installer could not be loaded. The server starts again.'"; say "  sleep 10"
    # Its own menu once more, or it might wait at the network's. One of blscfg (RHEL) is without its kernels the second time.
    grep -q '^[[:space:]]*blscfg' "$G/grub.cfg" || say '  if [ -z "$lab_manager" ]; then set lab_manager=1; export lab_manager; configfile $prefix/grub.cfg; fi'
    say "  reboot"; say "}"
  } > "$G/custom.cfg" || fail no_write
  test=$(either script-check); [ -z "$test" ] || "$test" "$G/custom.cfg" || fail bad_entry
  sync; say "@ready $(sum)"
}

restart() {
  trap '' HUP PIPE; MADE=1
  [ "$HARDWARE" = "$(hardware)" ] || fail other_hardware
  loader; disk_first
  ours && [ -s "$DIR/vmlinuz" ] && [ "$SUM" = "$(sum)" ] || fail changed
  "$EDIT" "$E" set "next_entry=$ID"; chosen || fail no_write
  [ -z "$NEXT" ] || efibootmgr -q -n "$NEXT" || fail starts_from_network
  sync; say "@restarting"
  systemctl reboot || shutdown -r now || reboot || fail not_restarted
}

main() {
  say "@@lm-burn MARK begin"
  case "$DO" in check|copy|undo) alone;; esac
  case "$DO" in check) check;; copy) copy;; restart) restart;; undo) loader; if undo; then say "@undone"; else fail no_write; fi;; esac
  end
}
main </dev/null
"""


def installer_files(image, server):
    """Where the installer's kernel and first disk are, [(kernel, initrd)]: the entry's own two when the PXE server gives them
    over HTTP too, else those of the repository, where every installation tree has them. Never one of each."""
    own, repo = [f"http://{server}/{path}" for path in (place(image["kernel"]), place((image["initrd"] or [""])[0])) if path], image["repo"].rstrip("/")
    return [*([tuple(own)] if len(own) == 2 else []), (f"{repo}/images/pxeboot/vmlinuz", f"{repo}/images/pxeboot/initrd.img")]


def needs_card(image):
    """Whether its arguments name the network card the server starts with."""
    return any(MAC in word for word in image["args"])


def burn_script(do, mark, image=None, *, server="", hardware="", total="", mac=""):
    """BURN with its values. This runs as root: every value went through SAFE or WEB when the menu was read, and does again."""
    values = {"DO": do, "HARDWARE": hardware, "SUM": total}
    if image is not None:
        kernels, initrds = zip(*installer_files(image, server))
        arguments = [word.replace(MAC, mac) for word in image["args"]]
        if (image["why"] or not all(SAFE.fullmatch(word) for word in arguments) or needs_card(image) and not mac
                or not all(WEB.fullmatch(url) for url in (image["ks"], image["repo"], *kernels, *initrds))):
            raise ValueError("This image cannot be burnt")
        values |= {"KERNELS": " ".join(kernels), "INITRDS": " ".join(initrds), "KS": image["ks"], "ARGS": " ".join(f"'{word}'" for word in arguments)}
    return "".join(f"{name}={shlex.quote(value)}\n" for name, value in values.items()) + BURN.replace("MARK", mark)


class BurnFailure(Exception):
    """A step that did not work; code: one of the words api/serverImages.js knows. How far it came: "undone", the server said
    so itself and took back what it had made; "not_sent", the step was not begun; "unknown", it may have been done."""

    def __init__(self, code, detail="", came="not_sent"):
        super().__init__(code)
        self.code, self.detail, self.came = code, detail, came


def burn_answer(text, mark):
    """What BURN said: {word: the rest of its line}. BurnFailure when a step failed or the answer has no end."""
    lines, head = text.replace("\r", "").split("\n"), f"@@lm-burn {mark} "
    if head + "begin" not in lines or head + "end" not in lines:
        raise BurnFailure("no_answer", came="unknown")
    said = {}
    for line in lines[lines.index(head + "begin") + 1:lines.index(head + "end")]:
        if line.startswith("@"):
            word, _, rest = line[1:].partition(" ")
            said[word] = clean(rest, 300)
    if "fail" in said:
        code, _, detail = said["fail"].partition(" ")
        raise BurnFailure(code if re.fullmatch(r"[a-z_0-9]{2,40}", code) else "failed", detail, "unknown" if "left" in said else "undone")
    return said


# ── reading the servers and the menu ───────────────────────────────────────

async def state(db):
    """The one row of ImageState, made when it is asked for the first time."""
    row = await db.get(ImageState, 1)
    if row is None:
        db.add(ImageState(id=1, pxe_server="", menu_path="", menu_text="", menu_json="", menu_from="", menu_error="", menu_until=0.0, burn_json="[]", round_at=0.0,
                          round_wanted=0, lease_owner="", lease_until=0.0))
        try:
            await db.commit()
        except IntegrityError:                  # another process made it
            await db.rollback()
        row = await db.get(ImageState, 1, populate_existing=True)
    return row


def images_of(row, part="images"):
    """The images of the menu; part "others": the titles of the entries that are left out."""
    found = server_use.loads(row.menu_json) if row is not None else None
    if not isinstance(found, dict):
        return []
    if part == "images" and found.get("version") != MENU_VERSION:          # what that one could not read, this one may
        return [{"on": "", **image, "why": "older"} for image in found.get(part, [])]
    return found.get(part, [])


def permitted(row):
    """The servers an Admin named for burning, each with the address it had then; none when that cannot be read."""
    found = None
    with suppress(TypeError, ValueError):
        found = json.loads(row.burn_json) if row is not None else None
    return found if isinstance(found, dict) else {}


def burnable(row, servers):
    """The keys of those that may be burnt now. An Operator may change the address of a server, and another computer would
    answer there: it is not the one that an Admin named."""
    found = permitted(row)
    return {server["key"] for server in servers if found.get(server["key"]) == server["host"]}


async def forbid(db, *keys):
    """What an Admin named under these keys is not there any more, or is another server now. Never commits."""
    row = await db.get(ImageState, 1)
    found = permitted(row)
    if any(key in found for key in keys):
        row.burn_json = json.dumps({key: host for key, host in found.items() if key not in keys})


def given_to(rows, server):
    """The assignment of a server among all of them (assignments.assignment_map), or None. It is kept under the name the server
    had then: an Operator may write that otherwise in the Ping monitor, and its key stays."""
    return rows.get(server["name"].casefold()) or next((row for name, row in rows.items() if ssh_store.slug(name) == server["key"]), None)


async def ask(server, config, known, networks):
    """What a server says about itself now; CheckFailure when it cannot be read."""
    mark = secrets.token_hex(8)
    text = await server_use.ask(server, config, known, networks, SCRIPT.replace("MARK", mark), 40)
    try:
        return await ssh_store.run_file_op(parse, text, mark)
    except CheckFailure:
        raise
    except Exception:                           # an answer nobody thought of
        log.exception("PXE images: a server's answer could not be read")
        raise CheckFailure("no_answer") from None


async def keep(key, reading, reason, session_factory):
    """Keep what was read, or why it could not be: then the last answer stays."""
    now = time.time()
    values = {"tried_at": now, "reason": reason} | ({"read_at": now, "reading_json": json.dumps(reading, separators=(",", ":"))} if reading is not None else {})
    async with session_factory() as db:
        for attempt in range(2):
            if (await db.execute(update(ServerImage).where(ServerImage.server_key == key).values(**values))).rowcount:
                break
            db.add(ServerImage(server_key=key, **{"reading_json": "", **values}))
            try:
                await db.flush()
                break
            except IntegrityError:              # somebody else read it for the first time in the same moment
                await db.rollback()
        await db.commit()


def refused_now(row):
    """It refused the sign-in a moment ago."""
    return row is not None and row.reason in server_use.SLOW_RETRY and 0 <= time.time() - (row.tried_at or 0) < REFUSED_SECONDS


_reads: dict = {}           # server key -> the reading that is under way in this process


async def read(server, config, known, networks, session_factory=None):
    """Read one server and keep what came out. Two callers at once share one sign-in."""
    factory = session_factory or AsyncSessionLocal

    async def once():
        from .routers import ssh
        ssh.lookup_threads.set(server_use.LOOKUPS)      # for this task only, as the checks of the SSH use do
        reading, reason = None, ""
        try:
            async with server_use.room():
                reading = await ask(server, config, known, networks)
        except CheckFailure as failure:
            reason = failure.reason
        await keep(server["key"], reading, reason, factory)
        if reading is not None:
            await take_back(server["key"], reading, factory, server["host"])
            await look_back(server["key"], reading, factory)
        return reading
    task = _reads.get(server["key"])
    if task is None:
        task = _reads[server["key"]] = asyncio.create_task(once())
        task.add_done_callback(lambda done: _reads.pop(server["key"], None))
    return await asyncio.shield(task)


# Only fetches: files of the PXE server over a server of the lab, for a VM that has no way of its own to it. First it is seen
# which way the PXE server answers at all (curl's own numbers), so that one that is silent costs seconds and not minutes.
FETCH = r"""exec 2>/dev/null
LC_ALL=C; PATH=/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/bin; export LC_ALL PATH
fetch() {
  ways=
  for w in tftp http; do
    curl -s -f -m 8 -o /dev/null "$w://$HOST/${PATHS%% *}"; c=$?; echo "@curl $w $c"
    case $c in 0|22|68|69|78) ways="$ways $w";; esac; done
  for p in $PATHS; do echo "@file $p"
    for w in $ways; do body=$(curl -s -f -m 10 "$w://$HOST/$p" | head -c 300001 | base64); [ -z "$body" ] || { printf '%s\n' "$body"; break; }; done; done
}
main() { echo "@@lm-fetch MARK begin"; fetch; echo "@@lm-fetch MARK end"; }
main </dev/null
"""
ANSWERED = {"tftp 0", "tftp 68", "tftp 69"}         # curl: here it is, or the PXE server itself said that there is no such file


def over_servers(host, servers, config, known, networks):
    """fetch(path, also) for load_menu(): over the first of these servers that has a way to the PXE server. The usual places,
    and the files that are asked for next, come with one sign-in."""
    found, left, answered = {}, list(servers), False

    async def fetch(path, also=()):
        nonlocal answered
        wanted = [*(PLACES if path in PLACES else [path]), *(name for name in also if name not in found)][:20]
        while path not in found:
            if not left:                        # when something came before, a file that does not is not simply missing
                raise MenuError("no_file" if answered and not any(found.values()) else "no_answer")
            mark = secrets.token_hex(8)
            script = f"HOST={shlex.quote(host)}\nPATHS={shlex.quote(' '.join(wanted))}\n" + FETCH.replace("MARK", mark)
            try:
                async with server_use.room():
                    text = await server_use.ask(left[0], config, known, networks, script, 60)
                part = server_use.sections(text, mark, "lm-fetch")
            except CheckFailure:
                left.pop(0)
                continue
            answered = answered or bool(ANSWERED & set(part["curl"]))
            files, lines, got = {}, [], {}
            for line in part["file"]:           # the lines of all files, each file after its name
                if line in wanted:
                    lines = files.setdefault(line, [])
                else:
                    lines.append(line)
            for name in wanted:
                try:
                    got[name] = base64.b64decode("".join(files.get(name, [])), validate=True)
                except ValueError:
                    got[name] = b""
            if any(got.values()) or any(found.values()):
                found.update(got)
            else:
                left.pop(0)                     # perhaps another server stands nearer
        if not found[path]:
            raise MenuError("no_file")
        if len(found[path]) > 300_000:
            raise MenuError("too_large")
        return found[path]
    return fetch


async def refresh_menu(session_factory=None):
    """Read the PXE menu again. What was known stays when that does not work, with the reason beside it. What was read with
    settings that an Admin has changed meanwhile is dropped."""
    from .routers import ssh
    factory = session_factory or AsyncSessionLocal
    async with factory() as db:
        row = await state(db)
        pasted, path, host = row.menu_text, row.menu_path, row.pxe_server or repo_hosts()[1]
        same = (ImageState.id == 1, ImageState.pxe_server == row.pxe_server, ImageState.menu_path == path, ImageState.menu_text == pasted)
        sums = {image["ks"]: image["ks_sha"] for image in images_of(row) if image["ks_sha"]}
        known, servers = await server_use.lab_servers(db)
        read_well = {image.server_key for image in (await db.execute(select(ServerImage).where(ServerImage.reason == "", ServerImage.read_at.is_not(None)))).scalars()}
        networks = await ssh.lab_networks(db)

    async def write(**values):
        async with factory() as db:
            await db.execute(update(ImageState).where(*same).values(**values))
            await db.commit()
    now = time.time()
    await write(menu_until=now + MENU_SECONDS + SUM_SECONDS)
    values = {}
    try:
        if pasted:
            (images, _, others), where = await parsed(pasted, grubs(host)), "pasted"
            if not images:
                raise MenuError("no_images")
        else:
            near = [server for server in servers if server["key"] in read_well][:3]
            through = over_servers(host, near, await ssh_store.run_file_op(ssh_store.read_config), known, networks) if near else None
            images, where, others = await asyncio.wait_for(load_menu(host, path, through), MENU_SECONDS)
        with suppress(asyncio.TimeoutError):
            await asyncio.wait_for(sign_kickstarts(images), SUM_SECONDS)
        for image in images:                    # a web server that is away for a moment takes nothing of what is known
            image["ks_sha"] = image["ks_sha"] or sums.get(image["ks"], "")
        values = {"menu_json": json.dumps({"version": MENU_VERSION, "images": images, "others": others}, separators=(",", ":")), "menu_from": where, "menu_at": now, "menu_error": ""}
    except asyncio.TimeoutError:
        values = {"menu_error": "no_answer"}
    except MenuError as error:
        values = {"menu_error": error.code}
    except Exception:
        log.exception("PXE images: the menu could not be read")
        values = {"menu_error": "failed"}
    finally:                                    # also when the site restarts: then nothing else is written
        await asyncio.shield(write(menu_until=0.0, **({"menu_tried_at": now, **values} if values else {})))
    return values["menu_error"]


_menu_reading = None


def read_menu_soon():
    """Read the menu while the site goes on; the pages are told when it is done. One that is under way ends: it was asked for
    with other settings."""
    global _menu_reading

    async def once():
        await refresh_menu()
        await changes.record(("use",))
    if _menu_reading is not None:
        _menu_reading.cancel()
    _menu_reading = asyncio.create_task(once())


async def read_all(session_factory=None):
    """Every server SSH is allowed for, then the menu: a VM without a way of its own to the PXE server reads it over one of
    the servers that just answered. What was read is compared with the menu when it is shown."""
    from .routers import ssh
    factory = session_factory or AsyncSessionLocal
    async with factory() as db:
        known, servers = await server_use.lab_servers(db)
        networks = await ssh.lab_networks(db)
        await db.execute(delete(ServerImage).where(ServerImage.server_key.not_in([server["key"] for server in servers])))
        await db.commit()
        refused = {row.server_key for row in (await db.execute(select(ServerImage))).scalars() if refused_now(row)}
    room = asyncio.Semaphore(CONCURRENCY)

    async def one(server):
        async with room:
            await read(server, await ssh_store.run_file_op(ssh_store.read_config), known, networks, factory)
    for error in await asyncio.gather(*(one(server) for server in servers if server["key"] not in refused), return_exceptions=True):
        if isinstance(error, Exception):
            log.error("PXE images: a reading could not be kept (%s)", type(error).__name__)
    await changes.record(("use",))              # the servers are there, the menu follows
    await refresh_menu(factory)


# ── a burn from its start to its end ───────────────────────────────────────

async def change(session_factory, burn_id, states, **values):
    """Write to a burn that still is in one of these states: False when it is not any more (somebody cancelled it)."""
    async with session_factory() as db:
        done = (await db.execute(update(ImageBurn).where(ImageBurn.id == burn_id, ImageBurn.state.in_(states)).values(**values))).rowcount == 1
        await db.commit()
    await changes.record(("use",))
    return done


async def end_burn(session_factory, burn, outcome, reason="", detail="", **values):
    """The end of a burn, in the log of SSH too."""
    if await change(session_factory, burn.id, UNDER_WAY, state=outcome, reason=reason, detail=detail, ended_at=time.time(), active_key=None, left=burn.left, **values):
        async with session_factory() as db:
            await ssh_store.audit_event(db, {"username": burn.by, "name": burn.by_name}, f"burn_{outcome}", burn.server_key, burn.host)
            old = select(ImageBurn.id).where(ImageBurn.active_key.is_(None), ImageBurn.left == 0).order_by(ImageBurn.started_at.desc()).offset(KEEP_BURNS)
            await db.execute(delete(ImageBurn).where(ImageBurn.id.in_(old)))
            await db.commit()


def who_is_on(use, book, ignored):
    """Whom a fresh look finds on a server, by name or address, and what was left running."""
    now = time.time()
    people = [person["name"] or person["address"] for person in server_use.people_of(use, now, book, ignored)]
    return ", ".join(dict.fromkeys(filter(None, [*people, *(job["name"] for job in server_use.jobs_of(use, now, book, ignored))])))[:200]


class Burning:
    """One burn, from where it stands. A restart of the site takes it up again: nothing that may be done once is done twice."""

    def __init__(self, burn, session_factory):
        self.burn, self.factory, self.image = burn, session_factory, json.loads(burn.entry_json)
        self.before = server_use.loads(burn.before_json) or {}

    async def way(self, allowed=True):
        """What a sign-in needs, as it is now: an Admin may have taken something back meanwhile."""
        from .routers import ssh
        async with self.factory() as db:
            known, servers = await server_use.lab_servers(db)
            networks, row = await ssh.lab_networks(db), await state(db)
        server = next((server for server in servers if server["key"] == self.burn.server_key), None)
        if server is None or server["host"] != self.burn.host:
            raise BurnFailure("not_in_lab")
        if allowed and self.burn.server_key not in burnable(row, servers):
            raise BurnFailure("not_allowed_here")
        self.pxe_server = row.pxe_server or repo_hosts()[1]
        return server, await ssh_store.run_file_op(ssh_store.read_config), known, networks

    async def run(self, do, seconds, *, total="", allowed=True, tries=15):
        mark, way = secrets.token_hex(8), await self.way(allowed)
        script = burn_script(do, mark, self.image if do in ("check", "copy") else None, server=self.pxe_server, hardware=self.before.get("hardware", ""), total=total,
                             mac=self.before.get("mac", ""))
        for n in range(tries):
            await asyncio.sleep(WATCH_SECONDS if n else 0)
            try:
                return burn_answer(await server_use.ask(*way, script, seconds), mark)
            except CheckFailure as failure:     # it did not sign in; or it did, and the answer never came
                raise BurnFailure(failure.reason, came="unknown" if failure.reason in ("no_answer", "connection_failed", "connect_timeout") else "not_sent") from None
            except BurnFailure as failure:
                if failure.code != "busy":      # what an earlier try left behind still copies there
                    raise
        raise BurnFailure("busy")

    async def clean(self):
        """Nothing lies on the server any more, of this burn or of one before it: there is one place for it."""
        self.burn.left = 0
        async with self.factory() as db:
            await db.execute(update(ImageBurn).where(ImageBurn.server_key == self.burn.server_key).values(left=0))
            await db.commit()

    async def undo(self, pauses=(0, 10, 30), tries=15):
        """Take back what is on the server. False when it could not be reached: burn.left still says what may lie there."""
        for pause in pauses:
            await asyncio.sleep(pause)
            try:
                await self.run("undo", 60, allowed=False, tries=tries)
                await self.clean()
                return True
            except BurnFailure:
                continue
        return False

    async def nobody_has_it(self):
        """BurnFailure when somebody has the server or works on it, and whoever burns it did not say that they were told so."""
        way, said = await self.way(), self.burn.although.split()
        async with self.factory() as db:
            book, given = await server_use.address_book(db), given_to(await assignments.assignment_map(db), way[0])
        if given and f"assigned:{given['rev']}" not in said:
            raise BurnFailure("assigned", given["name"])
        if "used" in said:
            return
        mark = secrets.token_hex(8)
        try:
            use, at = await ssh_store.run_file_op(server_use.parse, await server_use.probe(*way, mark), mark), time.time()
        except CheckFailure as failure:
            raise BurnFailure(failure.reason) from None
        async with self.factory() as db:        # who works in a terminal of this site counts, also where this VM's address does not
            server_use.tell_site_users(use, at, await server_use.through_site(db, self.burn.server_key, use, at))
        ignored = {address for address, entry in book.items() if not entry.counts}
        if server_use.state_of(use, ignored) in ("in_use", "running"):
            raise BurnFailure("in_use", who_is_on(use, book, ignored))

    def in_time(self):
        """BurnFailure when nobody waits for this burn any more. A clock that was set back counts too."""
        if not -60 < time.time() - self.burn.started_at < LATE_SECONDS:
            raise BurnFailure("too_late")

    async def look_first(self):
        """The server as it is now: is it what the page showed, could the image be burnt there, and does nobody have it?"""
        way = await self.way()
        try:
            reading = await ask(*way)
        except CheckFailure as failure:
            raise BurnFailure(failure.reason) from None
        await keep(self.burn.server_key, reading, "", self.factory)
        if seen_of(reading) != self.before.get("seen"):
            raise BurnFailure("not_seen")
        if reading["installing"]:
            raise BurnFailure("installer_runs")
        called = server_identity(reading["host"].split(".")[0])
        if called and ssh_store.slug(called[0]) != self.burn.server_key and any(ssh_store.slug(called[0]) == other["key"] for other in way[2]):
            raise BurnFailure("other_name", reading["host"])        # its name in the network leads to another server
        main = next((nic for nic in reading["nics"] if nic["main"]), {})
        if needs_card(self.image) and not main.get("mac"):
            raise BurnFailure("no_card")
        self.before |= {"hardware": reading["hardware"], "disk": reading["disk"], "installed": reading["installed"], "since": reading["since"],
                        "os": reading["os"], "mac": main.get("mac", "")}
        try:                                        # this waits until what an earlier try left behind has ended: it is nobody's work
            await self.run("check", 150)
        except BurnFailure as failure:              # it only looked: what an earlier try left on the server is still there
            raise BurnFailure(failure.code, failure.detail) from None
        await self.nobody_has_it()

    async def carry_on(self):
        burn = self.burn
        try:
            if burn.state in BEFORE_RESTART:
                self.in_time()
                await self.look_first()             # again when the site was away: somebody may have come meanwhile
                if not await change(self.factory, burn.id, BEFORE_RESTART, state="copying", left=1, before_json=json.dumps(self.before)):
                    return await self.cancelled()
                burn.state, burn.left = "copying", 1
                total = (await self.run("copy", COPY_SECONDS)).get("ready", "")
                await self.nobody_has_it()          # once more: the copy takes minutes
                self.in_time()
                burn.restart_at = time.time()       # written down first: whatever happens now, it is told to restart only once
                if not await change(self.factory, burn.id, ("copying",), state="restarting", left=2, restart_at=burn.restart_at):
                    return await self.cancelled()
                burn.state, burn.left = "restarting", 2
                try:
                    await self.run("restart", 60, total=total)
                except BurnFailure as failure:
                    if failure.came == "not_sent":
                        burn.left = 1
                    if failure.came != "unknown":
                        raise
            if burn.state == "cancelled":
                return await self.cancelled()
        except BurnFailure as failure:
            if burn.left and failure.came == "undone":
                await self.clean()
            elif burn.left:
                await self.undo()
            return await end_burn(self.factory, burn, "failed", failure.code, failure.detail)
        await self.watch()

    async def cancelled(self):
        """Somebody cancelled it. A burn that ended in another way meanwhile is left as it is."""
        async with self.factory() as db:
            if await db.scalar(select(ImageBurn.state).where(ImageBurn.id == self.burn.id)) != "cancelled":
                return
        if self.burn.left:
            await self.undo()
        async with self.factory() as db:
            await db.execute(update(ImageBurn).where(ImageBurn.id == self.burn.id, ImageBurn.state == "cancelled").values(active_key=None, left=self.burn.left))
            await db.commit()
        await changes.record(("use",))

    async def watch(self):
        """The server restarted, or is about to. The burn ended when a system answers: another one than before, or the old."""
        burn, installer_answers = self.burn, any(word.partition("=")[0] in ("inst.sshd", "sshd") for word in self.image["args"])
        while True:
            reading, reason = None, ""
            try:
                reading = await ask(*await self.way(allowed=False))
            except CheckFailure as failure:
                reason = failure.reason
            except BurnFailure:                 # it was taken out of the lab, or renamed, while the installer ran
                return await end_burn(self.factory, burn, "unknown", "not_in_lab")
            now = time.time()
            if reading is not None and another_computer(self.before, reading):
                return await end_burn(self.factory, burn, "unknown", "other_hardware")      # another computer has its address now
            if reading is not None and reading["installing"]:
                await self.clean()              # the start it was prepared for is over
            elif reading is not None:
                if new_system(self.before, reading):
                    await keep(burn.server_key, reading, "", self.factory)
                    if older_system(self.before, reading):          # the installer may still be the next start of the disk it had
                        return await end_burn(self.factory, burn, "unknown", "other_system")
                    await self.clean()
                    if other_image(burn, reading):
                        return await end_burn(self.factory, burn, "failed", "other_image")
                    return await end_burn(self.factory, burn, "done", after_json=json.dumps({"disk": reading["disk"], "installed": reading["installed"]}))
                again = (reading["since"] or 0) > (self.before.get("since") or 0) + 60
                # Only a server that forgot the installer is said to be as it was: else its next start would erase it.
                if (again or now > burn.restart_at + DOWN_SECONDS) and await self.undo():
                    return await end_burn(self.factory, burn, "failed", "old_system" if again else "not_restarted")
                reason = "not_restarted"
            elif reason == "host_key_changed" and not installer_answers:
                # Another system answers, with a key of its own. Whether to trust it is an Admin's decision, as it always is.
                await keep(burn.server_key, None, reason, self.factory)
                if now < burn.restart_at + QUICKEST_SECONDS:
                    return await end_burn(self.factory, burn, "unknown", "other_system")
                await self.clean()
                return await end_burn(self.factory, burn, "done", "new_host_key")
            if burn.state == "restarting" and (reading["installing"] if reading is not None else reason in ("unreachable", "refused", "connect_timeout", "connection_failed", "host_key_changed")):
                if await change(self.factory, burn.id, ("restarting",), state="installing"):
                    burn.state = "installing"
            if now > burn.restart_at + INSTALL_SECONDS:
                return await end_burn(self.factory, burn, "unknown", reason or "installer_runs")
            await asyncio.sleep(WATCH_SECONDS)


async def take_back(key, reading, session_factory, host=None):
    """A server answers again, at this address. When a burn has left something on it, and it has the system it had, that is
    taken back now."""
    async with session_factory() as db:
        burn = await db.scalar(select(ImageBurn).where(ImageBurn.server_key == key, ImageBurn.left > 0).order_by(ImageBurn.started_at.desc()).limit(1))
        if burn is None or await burning(db, key):      # one that is under way does it itself
            return
        db.expunge(burn)
    before = server_use.loads(burn.before_json) or {}
    new, again = new_system(before, reading), bool(reading["disk"]) and before.get("disk") == reading["disk"]
    if reading["installing"] or another_computer(before, reading) or (new and older_system(before, reading)):
        return
    if host and before.get("hardware") and before["hardware"].casefold() == reading["hardware"].casefold():
        burn.host = host                            # this very computer, whatever its address was then
    earlier = Burning(burn, session_factory)
    if new:                                         # it has nothing of it
        await earlier.clean()
    elif not await earlier.undo((0,), 1):           # never waits: a copy that is under way there is another burn's
        return
    if again:
        await change(session_factory, burn.id, ("unknown",), state="failed", reason="old_system", detail="")
    await changes.record(("use",))


async def look_back(key, reading, session_factory):
    """The first answer after a burn that was called done without a look at the new system, whose host key was new. When that
    system came from another image, the burn did not make it."""
    async with session_factory() as db:
        burn = await db.scalar(select(ImageBurn).where(ImageBurn.server_key == key, ImageBurn.state == "done").order_by(ImageBurn.started_at.desc()).limit(1))
    if burn is not None and burn.reason == "new_host_key" and while_it_ran(burn, reading) and other_image(burn, reading):
        await change(session_factory, burn.id, ("done",), state="failed", reason="other_image")


async def ask_again(session_factory):
    """Read the servers once more that something was left on, for a day after the burn: whoever switches one on later may not
    know that its next start is the installer."""
    from .routers import ssh
    now = time.time()
    async with session_factory() as db:
        keys = set((await db.execute(select(ImageBurn.server_key).where(ImageBurn.left > 0, ImageBurn.active_key.is_(None), ImageBurn.ended_at > now - 24 * 3600))).scalars())
        if not keys:
            return
        known, servers = await server_use.lab_servers(db)
        networks = await ssh.lab_networks(db)
        refused = {row.server_key for row in (await db.execute(select(ServerImage))).scalars() if row.reason in server_use.SLOW_RETRY and 0 <= now - (row.tried_at or 0) < server_use.RETRY_SECONDS}
    config = await ssh_store.run_file_op(ssh_store.read_config)
    for server in servers:
        if server["key"] in keys - refused:
            await read(server, config, known, networks, session_factory)


# ── the loop ────────────────────────────────────────────────────────

_wake = None


def wake():
    if _wake is not None:
        _wake.set()


def free(until, now):
    """A lease nobody holds; one that lies further ahead than it can was written while the VM's clock was wrong."""
    return or_(until <= now, until > now + LEASE_SECONDS + server_use.CLOCK_SLACK)


async def claim_burns(db, owner, running=()):
    """The burns nobody carries on. running: those that this process still does. Their lease may have ended all the same, when the
    VM stood still or its clock was set: a second run would call the first one's restart a failure."""
    now, mine = time.time(), []
    waiting = (await db.execute(select(ImageBurn.id).where(ImageBurn.active_key.is_not(None), ImageBurn.id.not_in(running), free(ImageBurn.lease_until, now)))).scalars().all()
    for burn_id in waiting:
        if (await db.execute(update(ImageBurn).where(ImageBurn.id == burn_id, ImageBurn.active_key.is_not(None), free(ImageBurn.lease_until, now))
                             .values(lease_owner=owner, lease_until=now + LEASE_SECONDS))).rowcount == 1:
            mine.append(burn_id)
    await db.commit()
    return mine


async def claim_round(db, owner):
    """Whether this process reads all servers now: somebody asked for it, or a day went by while the SSH use is checked."""
    now, row = time.time(), await state(db)
    option = await db.get(server_use.ServerUseState, 1)
    if not row.round_wanted and not (option is not None and option.enabled and not 0 <= now - row.round_at < READ_AGAIN):
        return False
    done = (await db.execute(update(ImageState).where(ImageState.id == 1, free(ImageState.lease_until, now))
                             .values(lease_owner=owner, lease_until=now + LEASE_SECONDS))).rowcount == 1
    await db.commit()
    return done


async def _leased(table, row_id, owner, session_factory, work, **ending):
    """Do the work while the lease on that row is held, and give it back after."""
    mine = (table.id == row_id, table.lease_owner == owner)

    async def write(**values):
        async with session_factory() as db:
            await db.execute(update(table).where(*mine).values(**values))
            await db.commit()

    async def hold():
        while True:
            await asyncio.sleep(20)
            with suppress(Exception):           # the database is busy: again in 20 seconds, the lease holds for longer
                await write(lease_until=time.time() + LEASE_SECONDS)
    holding = asyncio.create_task(hold())
    try:
        await work()
    except asyncio.CancelledError:              # the site restarts: the rest is done as soon as it is back
        ending = {}
        raise
    except Exception:
        log.exception("PXE images: the work on %s failed", table.__tablename__)
    finally:
        holding.cancel()
        with suppress(Exception):
            await asyncio.shield(write(lease_owner="", lease_until=0.0, **ending))
        await changes.record(("use",))


async def images_loop(session_factory=None):
    """Reads the servers when it is time to, and carries every burn to its end; one process at a time does each."""
    global _wake
    factory, owner, tasks, first, look_at = session_factory or AsyncSessionLocal, uuid4().hex, {}, True, 0.0
    _wake = asyncio.Event()

    async def burn(burn_id):
        async with factory() as db:
            row = await db.get(ImageBurn, burn_id)
            db.expunge(row)
        burning = Burning(row, factory)
        try:
            await burning.carry_on()
        except Exception:                       # nobody thought of this: it must not begin again and again
            log.exception("PXE images: a burn failed")
            if row.state in BEFORE_RESTART:
                await burning.undo()
                await end_burn(factory, row, "failed", "failed")
            else:
                await asyncio.sleep(WATCH_SECONDS)
    try:
        while True:
            try:
                if not await ssh_store.run_file_op(server_use.unavailable):
                    async with factory() as db:
                        if first and any(image["why"] == "older" for image in images_of(await state(db))):
                            read_menu_soon()        # the site was updated since, and a burn needs more of the menu than was kept
                        first = False
                        for burn_id in await claim_burns(db, owner, [name for name, task in tasks.items() if not task.done()]):
                            tasks[burn_id] = asyncio.create_task(_leased(ImageBurn, burn_id, owner, factory, lambda burn_id=burn_id: burn(burn_id)))
                        if "round" not in tasks and await claim_round(db, owner):
                            tasks["round"] = asyncio.create_task(_leased(ImageState, 1, owner, factory, lambda: read_all(factory), round_at=time.time(), round_wanted=0))
                    if "again" not in tasks and time.monotonic() >= look_at:
                        look_at, tasks["again"] = time.monotonic() + AGAIN_SECONDS, asyncio.create_task(ask_again(factory))
            except Exception:
                log.exception("PXE images: the loop failed")
            for name in [name for name, task in tasks.items() if task.done()]:
                ended = tasks.pop(name)
                if not ended.cancelled() and ended.exception() is not None:
                    log.error("PXE images: the loop's work on %s failed (%s)", name, type(ended.exception()).__name__)
            _wake.clear()
            with suppress(asyncio.TimeoutError):
                await asyncio.wait_for(_wake.wait(), 5)
    finally:
        for task in tasks.values():
            task.cancel()
        await asyncio.gather(*tasks.values(), return_exceptions=True)


async def burning(db, key):
    """Whether an image is being burnt on this server (its key of the inventory) now."""
    return await db.scalar(select(ImageBurn.id).where(ImageBurn.active_key == ssh_store.slug(key))) is not None


async def ended(db, key):
    """The server was taken out of the lab (its key of the inventory): when it comes back, or another one with its name does,
    an Admin names it again, and what was read of this one is not said of that one. Never commits."""
    await forbid(db, ssh_store.slug(key))
    await db.execute(delete(ServerImage).where(ServerImage.server_key == ssh_store.slug(key)))


async def renamed(db, old, new):
    """A server got another name (keys of the inventory): what is known of it goes with it. Whether it may be burnt does not:
    an Admin names it again, and the next server with the old name has to be named too."""
    old, new = ssh_store.slug(old), ssh_store.slug(new)
    if old != new:
        await forbid(db, old, new)
    if old != new and await db.get(ServerImage, old) is not None:
        await db.execute(delete(ServerImage).where(ServerImage.server_key == new))
        await db.execute(update(ServerImage).where(ServerImage.server_key == old).values(server_key=new))
    if old != new:
        await db.execute(update(ImageBurn).where(ImageBurn.server_key == old).values(server_key=new))
