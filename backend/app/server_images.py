"""Which PXE image every lab server was installed from, and the images of the lab's PXE menu (docs/pxe-images.md).

A server is asked over the site's SSH, with the same approvals, networks, keys and host keys as the terminal: its installer
left its own arguments, its kickstart file and the repository behind. The menu is the grub.cfg of the PXE server, read as a
text the way a server gets it when it starts from the network. The old name of the repository server (PXE_OLD_REPO_HOST) is
read as its address (PXE_NEW_REPO_HOST), as it is typed by hand in the menu. Nothing is changed anywhere: not on a server,
not on the PXE server.

What is read of a server is told by its own files, never guessed: an image it cannot tell is "not known".
"""
import asyncio
import base64
from contextlib import suppress
import hashlib
import json
import logging
import posixpath
import re
import secrets
import shlex
import ssl
import time
from uuid import uuid4

import certifi
import httpx
from sqlalchemy import Float, Integer, String, delete, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Mapped, mapped_column

from . import changes, server_use, ssh_store
from .config import get_settings
from .database import AsyncSessionLocal, Base
from .server_use import CheckFailure, clean, number

log = logging.getLogger(__name__)
READ_AGAIN = 24 * 3600          # all servers are read once a day, while the SSH use is checked
CONCURRENCY = 6
LEASE_SECONDS = 90
REFUSED_SECONDS = 150           # a server that refused the sign-in is not asked again so soon: it might shut this VM out
MENU_LIMIT, MENU_FILES, MENU_ENTRIES = 1024 * 1024, 200, 200
MENU_SECONDS, SUM_SECONDS = 150, 60        # so long the menu is looked for, and then the kickstart files it names


class ServerImage(Base):
    """What was read of one server last. reading_json: parse(); reason: why the last try failed ("" when it did not)."""
    __tablename__ = "server_images"
    server_key: Mapped[str] = mapped_column(String, primary_key=True)
    read_at: Mapped[float | None] = mapped_column(Float, nullable=True)
    tried_at: Mapped[float | None] = mapped_column(Float, nullable=True)
    reason: Mapped[str] = mapped_column(String, default="")
    reading_json: Mapped[str] = mapped_column(String, default="")


class ImageState(Base):
    """One row: where the PXE menu is, and what was read there."""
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
    burn_json: Mapped[str] = mapped_column(String, default="[]")        # not used yet: the servers an image may be installed on from here
    round_at: Mapped[float] = mapped_column(Float, default=0.0)         # when all servers were read last; 0: wanted now
    round_wanted: Mapped[int] = mapped_column(Integer, default=0)
    lease_owner: Mapped[str] = mapped_column(String, default="")
    lease_until: Mapped[float] = mapped_column(Float, default=0.0)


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


VARIABLE = re.compile("\0([A-Za-z0-9_?]+)\0")        # how words_of() leaves a variable in a word
PLAIN = re.compile(r"[^\\'\"$\r\n; \t#]+")
QUOTED = re.compile(r'[^\\"$]+')


def words_of(text):
    """The commands of a GRUB script, each a list of words; a brace that stands alone is a command of its own."""
    commands, command, word, i, size = [], [], None, 0, len(text)

    def end_word():
        nonlocal word, command
        if word is None:
            return
        quoted, value = word
        word = None
        if value in ("{", "}") and not quoted:
            if command:
                commands.append(command)
                command = []
            commands.append([value])
        else:
            command.append(value)

    def end_command():
        nonlocal command
        end_word()
        while command and command[0] in ("then", "else", "do"):         # "if ...; then linuxefi ..."
            command = command[1:]
        if command:
            commands.append(command)
        command = []

    def add(value, quoted=False):
        nonlocal word
        word = (quoted or bool(word and word[0]), (word[1] if word else "") + value)

    def variable(at):
        """(the mark of the variable that begins after the "$" at this place, where the text goes on)."""
        found = re.compile(r"\{([A-Za-z0-9_?]+)\}|([A-Za-z_][A-Za-z0-9_]*|\?)").match(text, at + 1)
        return (f"\0{found[1] or found[2]}\0", found.end()) if found else ("$", at + 1)

    while i < size:
        ch = text[i]
        if ch == "\\":
            follows = text[i + 1:i + 3]
            if follows[:1] == "\n" or follows == "\r\n":
                i += 2 if follows[:1] == "\n" else 3
                continue
            add(text[i + 1:i + 2], quoted=True)
            i += 2
        elif ch == "'":
            stop = text.find("'", i + 1)
            stop = size if stop < 0 else stop
            add(text[i + 1:stop].replace("\0", ""), quoted=True)
            i = stop + 1
        elif ch == '"':
            i += 1
            add("", quoted=True)
            while i < size and text[i] != '"':
                if text[i] == "\\" and text[i + 1:i + 2] in ('"', "\\", "$"):
                    add(text[i + 1])
                    i += 2
                elif text[i] == "$":
                    mark, i = variable(i)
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
REPO, KICKSTART = ("inst.repo", "repo", "method", "inst.method"), ("inst.ks", "ks")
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
        if found[1] in known:
            return known[found[1]]
        missing.append(found[1])
        return f"${found[1]}"
    return VARIABLE.sub(value, word), missing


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
    names neither a repository nor a kickstart file). The local disk, a memory test and a rescue system install nothing."""
    known, linux, initrd, missing = dict(known), None, [], []
    for command in body:
        verb = expand(command[0], known)[0]             # some menus keep the command in a variable
        if verb == "set" and len(command) > 1 and "=" in command[1]:
            name, _, value = command[1].partition("=")
            known[name] = expand(value, known)[0]
        elif verb in LINUX and len(command) > 1:
            found = [expand(word, known) for word in command[1:]]
            missing += [name for _, names in found for name in names]
            if linux is not None:
                missing.append("two")
            if linux is None or not any(word.partition("=")[0] in REPO + KICKSTART for word in linux):       # of two, the one that installs
                linux = [word for word, _ in found]
        elif verb in INITRD:
            initrd = [expand(word, known)[0] for word in command[1:]]
    if linux is None:
        return None, False
    values, arguments, changed, left = {}, [], 0, []
    for argument in linux[1:]:
        key, sign, value = argument.partition("=")
        if sign and key in REPO + KICKSTART:
            value, replaced = other_host(value.strip("\"'"), old, new)
            changed += replaced
            argument = f"{key}={value}"
            values["ks" if key in KICKSTART else "repo"] = value
        elif sign and other_host(value, old, new)[1]:
            left.append(clean(key))             # as by hand: only the two addresses of the installer are changed
        arguments.append(argument)
    if not values or any(word in ("rescue", "inst.rescue") for word in arguments):
        return None, not values and "memtest" not in linux[0].casefold()
    why = ("variables" if missing else "no_kickstart" if "ks" not in values else "unsafe" if not all(SAFE.fullmatch(word) for word in arguments)
           else "address" if not WEB.fullmatch(values["ks"]) or not WEB.fullmatch(values.get("repo", ""))
           else "")
    digest = hashlib.sha256("\n".join([group, title, linux[0], *arguments]).encode()).hexdigest()[:12]
    return {"id": digest, "title": title, "group": group, "kernel": linux[0], "initrd": initrd[:4], "args": arguments, "repo": values.get("repo", ""),
            "ks": values.get("ks", ""), "changed": changed, "left": left[:5], "why": why, "ks_sha": ""}, True


def parse_menu(text, old, new, known=None, group=""):
    """(the images of a grub.cfg, the other files it names: [(path, group)], the titles of the entries that are left out)."""
    commands, known, images, files, others = words_of(text), {"net_default_mac": MAC, **(known or {})}, [], [], []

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

    def walk(at, group, nested):
        while at < len(commands):
            command, follows = commands[at], commands[at + 1] if at + 1 < len(commands) else None
            if command == ["}"]:
                if nested:
                    return at + 1
                at += 1
            elif command[0] in ("menuentry", "submenu") and len(command) > 1 and follows == ["{"]:
                title = tidy(expand(title_of(command), known)[0], 160) or "Without a name"
                if command[0] == "submenu":
                    at = walk(at + 2, f"{group}, {title}" if group else title, True)
                    continue
                body, at = block(at + 1)
                image, left_out = entry_of(title, group, body, known, old, new)
                named = [expand(line[1], known)[0] for line in body if line[0] in ("configfile", "source", ".") and len(line) > 1]
                if image is not None:
                    if image["id"] not in {other["id"] for other in images}:
                        images.append(image)
                elif named:
                    files.extend((path, f"{group}, {title}" if group else title) for path in named)
                elif left_out:
                    others.append(title)
            elif command[0] == "function":
                _, at = block(at + 1)
            elif command == ["{"]:
                at = walk(at + 1, group, True)
            else:
                if command[0] == "set" and len(command) > 1 and "=" in command[1]:
                    name, _, value = command[1].partition("=")
                    known[name] = expand(value, known)[0]
                elif command[0] in ("configfile", "source", ".") and len(command) > 1:
                    path, missing = expand(command[1], known)
                    if not missing:
                        files.append((path, group))
                at += 1
        return at
    walk(0, group, False)
    return images[:MENU_ENTRIES], files[:MENU_FILES], others[:MENU_ENTRIES]


async def parsed(text, known=None, group=""):
    """parse_menu() beside the other work of the site. A text whose braces never end is no menu."""
    try:
        return await asyncio.to_thread(parse_menu, text, *repo_hosts(), known, group)
    except RecursionError:
        return [], [], []


PLACES = ("grub.cfg", "grub/grub.cfg", "grub2/grub.cfg", "boot/grub/grub.cfg", "boot/grub2/grub.cfg", "EFI/BOOT/grub.cfg", "uefi/grub.cfg", "efi/grub.cfg")


def place(path, beside=""):
    """A path of the menu below the PXE server's own folder: "(tftp)/images/x", "$prefix/x" and "x" mean the same here."""
    text = re.sub(r"^\([^)]*\)", "", str(path or "").strip())
    text = re.sub(r"^\$(prefix|config_directory|cmdpath)\b", posixpath.dirname(beside), text) if beside or text.startswith("$") else text
    text = posixpath.normpath("/" + text.lstrip("/")).lstrip("/")
    return text if re.fullmatch(r"[A-Za-z0-9_.+@%=,/-]{1,300}", text) and ".." not in text.split("/") else ""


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
            images, others = {}, []
            known = {"net_default_server": server, "pxe_default_server": server, "net_default_next_server": server, "prefix": f"/{posixpath.dirname(candidate)}".rstrip("/")}
            todo, seen = [(candidate, "", text)], {candidate}
            try:
                while todo:
                    at, group, text = todo.pop(0)
                    more, files, rest = await parsed(text, known, group)
                    images = {image["id"]: image for image in more} | images
                    others += rest
                    parts = []
                    for file, under in files:
                        file = place(file, at)
                        if file and file not in seen and len(seen) < MENU_FILES:
                            seen.add(file)
                            parts.append((file, under))
                    for n, (file, under) in enumerate(parts):
                        try:
                            todo.append((file, under, (await fetch(file, [part for part, _ in parts[n + 1:]])).decode("utf-8", "replace")))
                        except MenuError as error:
                            if error.code != "no_file":     # that is a file which only some computers have
                                raise
            except MenuError:
                why = max(why, "no_part", key=REASONS.index)
                break
            if images:
                return list(images.values())[:MENU_ENTRIES], f"{name}:{candidate}", others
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


def unasked(argument):
    """An argument of the menu as SCRIPT tells it: a checksum in the place of what follows a "?"."""
    plain, *rest = re.split(r"[?#]", re.sub(r"//[^/ ]*@", "//", argument), maxsplit=1)
    return f"{plain}?{hashlib.sha256(rest[0].encode()).hexdigest()[:12]}" if rest else plain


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
    else, its submenu stands before it, and a number behind it when that is not enough."""
    what, alike, taken, names = lambda image: (image["kernel"], *image["args"]), {}, {}, []
    for image in images:
        alike.setdefault(image["title"], set()).add(what(image))
    for image in images:
        name = base = f"{image['group']}, {image['title']}" if image["group"] and len(alike[image["title"]]) > 1 else image["title"]
        n = 1
        while taken.setdefault(name, what(image)) != what(image):
            n += 1
            name = f"{base} ({n})"
        names.append(name)
    return names


def compared(images):
    """What a server is compared with, worked out once for all of them: [{name, sum, own}]."""
    return [{"name": name, "sum": image["ks_sha"], "own": setup_of(map(unasked, image["args"]))} for image, name in zip(images, names_of(images))]


def identify(reading, entries):
    """{image, how, several, more}; entries: compared(). how it is known: "installer" the installer's own arguments,
    "kickstart" the very file, "repo" the only image of that repository; "system": only the system's own name is known.
    several: the images it can be when more than one fits, more: how many of them are not named.

    An entry that differs from what the server itself wrote down is not its image, however well the rest of it fits: it was
    changed since, or another one takes the system from the same place. An argument that no entry has (HOSTNAME=opt12, typed
    at the start) tells nothing."""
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
    left, near = [entry for entry in entries if not differs(entry)], {}
    for how, fits in (("installer", lambda own, digest: bool(used.get("ks")) and own == used),
                      ("kickstart", lambda own, digest: digest in sums or bool(used.get("ks")) and own.get("ks") == used["ks"]),
                      ("repo", lambda own, digest: bool(place_of(own)) and place_of(own) in repos | {place_of(used)})):
        near[how] = list(dict.fromkeys(entry["name"] for entry in left if fits(entry["own"], entry["sum"])))
        if len(near[how]) == 1:
            return {"image": near[how][0], "how": how, "several": [], "more": 0}
    several = next((names for names in near.values() if names), [])
    return {"image": reading["os"], "how": "system", "several": several[:SEVERAL], "more": len(several[SEVERAL:])}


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
    return found.get(part, []) if isinstance(found, dict) else []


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
            (images, _, others), where = await parsed(pasted, {"net_default_server": host, "pxe_default_server": host}), "pasted"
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
        values = {"menu_json": json.dumps({"images": images, "others": others}, separators=(",", ":")), "menu_from": where, "menu_at": now, "menu_error": ""}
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


# ── the loop ────────────────────────────────────────────────────────

_wake = None


def wake():
    if _wake is not None:
        _wake.set()


def free(until, now):
    """A lease nobody holds; one that lies further ahead than it can was written while the VM's clock was wrong."""
    return or_(until <= now, until > now + LEASE_SECONDS + server_use.CLOCK_SLACK)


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


async def _round(owner, session_factory):
    """read_all() while the lease is held, which is given back after."""
    ending = {"round_at": time.time(), "round_wanted": 0}

    async def write(**values):
        async with session_factory() as db:
            await db.execute(update(ImageState).where(ImageState.id == 1, ImageState.lease_owner == owner).values(**values))
            await db.commit()

    async def hold():
        while True:
            await asyncio.sleep(20)
            with suppress(Exception):           # the database is busy: again in 20 seconds, the lease holds for longer
                await write(lease_until=time.time() + LEASE_SECONDS)
    holding = asyncio.create_task(hold())
    try:
        await read_all(session_factory)
    except asyncio.CancelledError:              # the site restarts: it is done as soon as it is back
        ending = {}
        raise
    except Exception:
        log.exception("PXE images: the servers could not be read")
    finally:
        holding.cancel()
        with suppress(Exception):
            await asyncio.shield(write(lease_owner="", lease_until=0.0, **ending))
        await changes.record(("use",))


async def images_loop(session_factory=None):
    """Reads the servers and the menu when it is time to; one process at a time does it."""
    global _wake
    factory, owner, task = session_factory or AsyncSessionLocal, uuid4().hex, None
    _wake = asyncio.Event()
    try:
        while True:
            try:
                if (task is None or task.done()) and not await ssh_store.run_file_op(server_use.unavailable):
                    async with factory() as db:
                        if await claim_round(db, owner):
                            task = asyncio.create_task(_round(owner, factory))
            except Exception:
                log.exception("PXE images: the loop failed")
            _wake.clear()
            with suppress(asyncio.TimeoutError):
                await asyncio.wait_for(_wake.wait(), 5)
    finally:
        if task is not None:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)


async def renamed(db, old, new):
    """A server got another name (keys of the inventory): what is known of it goes with it."""
    old, new = ssh_store.slug(old), ssh_store.slug(new)
    if old != new and await db.get(ServerImage, old) is not None:
        await db.execute(delete(ServerImage).where(ServerImage.server_key == new))
        await db.execute(update(ServerImage).where(ServerImage.server_key == old).values(server_key=new))
