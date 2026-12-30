"""Which PXE image every server has, and burning one (server_images.py): made-up answers, a small TFTP server on 127.0.0.1,
the two scripts run by this computer's shell in a made-up root folder, and servers that exist only here."""
import asyncio
import hashlib
import json
import re
import shutil
import subprocess
import threading
import time
from collections import defaultdict, deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import select, update

from app import accounts, assignments, changes, server_images as images, server_use, ssh_store
from app.models import PingTarget
from app.routers import removed_servers, server_images as routes, server_use as use_routes, ssh
from app.server_images import MAC, BurnFailure, Burning, ImageBurn, ImageState, MenuError, ServerImage, identify, parse, parse_menu
from app.server_use import CheckFailure, ServerUseState
from tests.test_ssh import api, browser, library, no_system_ssh_config  # noqa: F401 (fixtures)

MARK = "0123456789abcdef"
VM, PXE = "10.7.0.5", "192.168.136.101"
OLD_DISK, NEW_DISK = "6f1c9a8e-0000-4000-8000-000000000001", "6f1c9a8e-0000-4000-8000-000000000002"
HARDWARE = "4c4c4544-0043-3010-8051-b4c04f4b4d32 CZC0123ABC"

MENU = r"""
set default=0
set timeout=60
function load_video { insmod efi_gop ; }
menuentry 'Boot from local disk' { exit }

menuentry "Rocky 9.4  lab image" --class gnu-linux {
    linuxefi /images/rocky94/vmlinuz ip=dhcp inst.repo=http://webrepo/rocky/9.4/BaseOS/x86_64/os \
             inst.ks=http://webrepo/ks/rocky94-lab.cfg POSTFILE=http://webrepo/post/lab-post.sh quiet
    initrdefi /images/rocky94/initrd.img
}
submenu 'RHEL' {
  menuentry 'RHEL 8.10 bring-up' { linuxefi (tftp)/images/rhel810/vmlinuz inst.repo="http://webrepo.lab.example/rhel/8.10/BaseOS" inst.ks='http://webrepo/ks/rhel810.cfg'; initrdefi (tftp)/images/rhel810/initrd.img; }
  menuentry 'RHEL 8.10 by hand' { linuxefi /images/rhel810/vmlinuz inst.repo=http://webrepo/rhel/8.10/BaseOS
    initrdefi /images/rhel810/initrd.img }   # no kickstart
  menuentry 'RHEL 9 by card' { linuxefi /images/rhel9/vmlinuz BOOTIF=01-$net_default_mac inst.repo=http://${net_default_server}/rhel/9 inst.ks=http://webrepo/ks/rhel9.cfg
    initrdefi /images/rhel9/initrd.img }
  menuentry 'RHEL 9 for a rack' { linuxefi /images/rhel9/vmlinuz inst.repo=http://webrepo/rhel/9 inst.ks=http://webrepo/ks/$rack.cfg
    initrdefi /images/rhel9/initrd.img }
}
menuentry 'Rescue' { linuxefi /images/rocky94/vmlinuz inst.repo=http://webrepo/rocky/9.4/BaseOS/x86_64/os inst.ks=http://webrepo/ks/r.cfg inst.rescue
  initrdefi /images/rocky94/initrd.img }
menuentry 'Memory test' { linux16 /memtest }
"""


def menu(text=MENU):
    return parse_menu(text, "webrepo", PXE, {"net_default_server": PXE})[0]


def answer(mark=MARK, host="opt12.lab.example", disk=OLD_DISK, installed=1_760_000_000, since=1_790_000_000, hardware=HARDWARE, installer=(), ks=(), cmdline=(),
           os='PRETTY_NAME="Rocky Linux 9.4 (Blue Onyx)"', extra=()):
    """What the reading script prints on a server."""
    return "\n".join([
        f"@@lm-image {mark} begin", f"@self 900 {VM} 52144 10.7.10.12 22", f"@host {host}", "@kernel 5.14.0-427.13.1.el9_4.x86_64", f"@since {since}", f"@hardware {hardware}",
        f"@root 0123abcd {disk or '-'}", "@os", os, *([f"@installed {installed} /root/anaconda-ks.cfg"] if installed else []), "@ks", *ks, "@installer", *installer, "@cmdline", *cmdline,
        "@dmi", "sys_vendor=HP", "product_name=HP Z2 Tower G4 Workstation", "bios_version=Q50 Ver. 01.27.00", "bios_date=07/18/2024",
        "@boot uefi", "BootCurrent: 0001", "BootOrder: 0001,0002", "Boot0001* Rocky Linux", "Boot0002* IPv4 Intel(R) Ethernet Connection (7) I219-LM",
        "@nics", "eno1 f4:39:09:01:02:03 up 1000", "ens1f0np0 b8:ce:f6:aa:bb:01 up 100000", "ens1f1np1 b8:ce:f6:aa:bb:02 down -",
        "@addresses", "2: eno1    inet 10.7.10.12/24 brd 10.7.10.255 scope global dynamic eno1", "3: ens1f0np0    inet 192.168.1.5/24 scope global ens1f0np0",
        "@dhcp", "GENERAL.DEVICE:eno1", "DHCP4.OPTION[3]:next_server = 192.168.136.101", "DHCP4.OPTION[4]:filename = grub.efi", "GENERAL.DEVICE:ens1f0np0",
        "@lldp on", "lldp.eno1.chassis.mac=00:11:22:33:44:55", "lldp.eno1.chassis.name=sw-mgmt-3", "lldp.eno1.port.ifname=ge-0/0/14", "lldp.eno1.port.descr=opt12",
        "lldp.ens1f0np0.chassis.name=optn-sn5600", "lldp.ens1f0np0.port.local=Eth1/7", *extra, f"@@lm-image {mark} end", ""])


def reading(**said):
    return parse(answer(**said), MARK)


ROCKY = ("inst.repo=http://192.168.136.101/rocky/9.4/BaseOS/x86_64/os", "inst.ks=http://192.168.136.101/ks/rocky94-lab.cfg", "POSTFILE=http://webrepo/post/lab-post.sh")


# ── what a server says ───────────────────────────────────────────────────────

def test_a_server_tells_its_system_its_cards_and_the_switch_they_are_connected_to():
    said = reading(ks=["= original-ks.cfg " + "a" * 64, "url --url=http://me:hunter2@webrepo/rocky/9.4/BaseOS/x86_64/os?token=hunter2", "= anaconda-ks.cfg " + "b" * 64], installer=ROCKY)
    assert "hunter2" not in json.dumps(said)
    assert said["os"] == "Rocky Linux 9.4 (Blue Onyx)" and said["installed"] == 1_760_000_000 and said["disk"] == OLD_DISK and said["hardware"] == HARDWARE and not said["installing"]
    assert said["model"] == "HP Z2 Tower G4 Workstation" and said["bios"] == "Q50 Ver. 01.27.00 07/18/2024"
    assert said["boot"] == {"mode": "uefi", "current": "0001", "first": "0001", "network": ["IPv4 Intel(R) Ethernet Connection (7) I219-LM"]}
    main, fast, dark = said["nics"]
    assert (main["name"], main["mac"], main["main"], main["address"], main["switch"], main["port"], main["pxe"], main["file"]) == (
        "eno1", "f4:39:09:01:02:03", True, "10.7.10.12", "sw-mgmt-3", "ge-0/0/14", PXE, "grub.efi")
    assert (fast["speed"], fast["switch"], fast["port"], fast["main"]) == (100000, "optn-sn5600", "Eth1/7", False)
    assert (dark["up"], dark["speed"], dark["switch"]) == (False, None, "")
    assert said["kickstarts"][0]["from"] == [{"kind": "url", "url": "http://webrepo/rocky/9.4/BaseOS/x86_64/os"}] and said["installer"] == list(ROCKY)


def test_an_answer_with_little_in_it_is_still_an_answer_and_half_of_one_is_not():
    bare = parse(f"motd\n@@lm-image {MARK} begin\n@self 5\n@host x\n@hardware \n@root  -\n@os\nCentOS Linux release 7.9\n@boot bios\n@lldp none\n@@lm-image {MARK} end\n", MARK)
    assert (bare["os"], bare["installed"], bare["disk"], bare["nics"], bare["lldp"], bare["boot"]["mode"]) == ("CentOS Linux release 7.9", None, "", [], False, "bios")
    for text in ("", answer().replace(" end", ""), answer(mark="ffff")):
        with pytest.raises(CheckFailure):
            parse(text, MARK)
    assert reading(installed=4_000_000_000)["installed"] is None        # a clock that is wrong tells no date
    assert reading(cmdline=["inst.ks"])["installing"]


# ── which image it is ─────────────────────────────────────────────────────────

def test_the_installers_own_arguments_tell_the_image_whatever_the_host_was_called():
    found = identify(reading(installer=ROCKY), menu())
    assert found == {"image": "Rocky 9.4 lab image", "how": "installer", "several": []}
    other = [word.replace("lab-post", "other-post") for word in ROCKY]       # the same kickstart with another POSTFILE is another image
    assert identify(reading(installer=other), menu())["how"] == "kickstart"
    two = menu(MENU + "menuentry 'Rocky 9.4 with drivers' { linuxefi /v inst.repo=http://webrepo/rocky/9.4/BaseOS/x86_64/os inst.ks=http://webrepo/ks/rocky94-lab.cfg POSTFILE=http://webrepo/post/b.sh\ninitrdefi /i }")
    assert identify(reading(installer=ROCKY), two)["image"] == "Rocky 9.4 lab image"
    unsure = identify(reading(installer=other), two)
    assert (unsure["how"], unsure["image"], unsure["several"]) == ("system", "Rocky Linux 9.4 (Blue Onyx)", ["Rocky 9.4 lab image", "Rocky 9.4 with drivers"])


def test_without_them_the_kickstart_or_the_repository_tells_it_and_else_only_the_system_is_known():
    entries = menu()
    entries[1]["ks_sha"] = "c" * 64
    assert identify(reading(ks=["= original-ks.cfg " + "c" * 64]), entries) == {"image": "RHEL 8.10 bring-up", "how": "kickstart", "several": []}
    assert identify(reading(ks=["= anaconda-ks.cfg " + "d" * 64, 'url --url="http://10.0.0.9/rocky/9.4/BaseOS/x86_64/os/"']), entries) == {"image": "Rocky 9.4 lab image", "how": "repo", "several": []}
    assert identify(reading(), entries) == {"image": "Rocky Linux 9.4 (Blue Onyx)", "how": "system", "several": []}


def test_a_burn_of_this_site_is_known_until_somebody_installs_the_server_again():
    burn = SimpleNamespace(state="done", title="RHEL 8.10 bring-up", restart_at=1_770_000_000, after_json=json.dumps({"disk": NEW_DISK, "installed": 1_770_002_000}))
    assert identify(reading(disk=NEW_DISK), menu(), [burn])["how"] == "burnt"
    assert identify(reading(installer=ROCKY), menu(), [burn])["how"] == "installer"
    burn.after_json = "{}"                      # the new system could not be read: its own date tells
    assert identify(reading(installed=1_770_002_000), menu(), [burn])["how"] == "burnt"
    assert identify(reading(), menu(), [burn])["how"] == "system"


# ── the menu ───────────────────────────────────────────────────────────

def test_the_images_of_a_menu_and_the_ones_that_cannot_be_burnt():
    found = menu()
    assert [(image["group"], image["title"], image["why"]) for image in found] == [
        ("", "Rocky 9.4 lab image", ""), ("RHEL", "RHEL 8.10 bring-up", ""), ("RHEL", "RHEL 8.10 by hand", "no_kickstart"), ("RHEL", "RHEL 9 by card", ""), ("RHEL", "RHEL 9 for a rack", "variables")]
    rocky, rhel, _, card, _ = found
    assert rocky["args"] == ["ip=dhcp", f"inst.repo=http://{PXE}/rocky/9.4/BaseOS/x86_64/os", f"inst.ks=http://{PXE}/ks/rocky94-lab.cfg", "POSTFILE=http://webrepo/post/lab-post.sh", "quiet"]
    assert rocky["changed"] == 2 and rocky["left"] == ["POSTFILE"] and rocky["kernel"] == "/images/rocky94/vmlinuz" and rocky["initrd"] == ["/images/rocky94/initrd.img"]
    assert rhel["repo"] == f"http://{PXE}/rhel/8.10/BaseOS" and rhel["changed"] == 2        # webrepo with its domain is the same server
    assert card["args"][0] == f"BOOTIF=01-{MAC}" and card["repo"] == f"http://{PXE}/rhel/9"
    assert len({image["id"] for image in found}) == 5 and [image["id"] for image in menu()] == [image["id"] for image in found]
    assert parse_menu(MENU, "webrepo", PXE)[2] == 3     # the local disk, the rescue system, the memory test


@pytest.mark.parametrize("arguments,why", [
    ("inst.repo=http://webrepo/a inst.ks=http://webrepo/k `reboot`", "unsafe"), ("inst.repo=http://webrepo/a inst.ks=http://webrepo/k \"a'b\"", "unsafe"),
    ("inst.repo=http://webrepo/a inst.ks=http://webrepo/k 'a b'", "unsafe"), ("inst.repo=nfs:webrepo:/a inst.ks=http://webrepo/k", "address"), ("inst.repo=http://webrepo/a inst.ks=nfs:webrepo:/k", "address"),
    ("inst.ks=http://webrepo/k", "address"), ("inst.repo=http://webrepo/a inst.ks=http://webrepo/k x=$secret", "variables"), ("inst.repo=http://webrepo/a inst.ks=http://user:pw@webrepo/k", "address")])
def test_an_entry_that_is_not_plain_is_shown_and_not_burnt(arguments, why):
    image, = parse_menu(f"menuentry 'x' {{\n linux /v {arguments}\n initrd /i\n}}", "webrepo", PXE)[0]
    assert image["why"] == why
    with pytest.raises(ValueError):
        images.burn_script("copy", MARK, image, server=PXE)


def test_a_menu_that_is_split_over_files_and_one_that_is_nonsense():
    text = "source $prefix/more.cfg\nmenuentry 'Rocky' { configfile /rocky/grub.cfg }\nsubmenu 'All' { source ${config_directory}/all.cfg\n }"
    assert parse_menu(text, "webrepo", PXE, {"prefix": "/grub"})[1] == [("/grub/more.cfg", ""), ("/rocky/grub.cfg", "Rocky")]
    for nonsense in ("", "}" * 50, "{" * 50, "menuentry", "menuentry 'x' {", "menuentry 'x' { linux", "'" * 9, '"' * 9, "\\", "$", "${", "menuentry 'a' { linux /v inst.ks=", "\0x\0 \0", "set a=\nset =b\nset"):
        parse_menu(nonsense, "webrepo", PXE)
    big = "menuentry 'x' { linux /v inst.repo=http://a/b inst.ks=http://a/c }\n" * 9000
    start = time.monotonic()
    assert len(parse_menu(big, "webrepo", PXE)[0]) == 1 and time.monotonic() - start < 10


def test_a_path_never_leaves_the_folder_of_the_pxe_server():
    assert [images.place(path, "grub/grub.cfg") for path in ("(tftp)/a/b", "$prefix/x.cfg", "a//b", "/", "../../etc/passwd", "/a/../../b", "a b", "a;b")] == ["a/b", "grub/x.cfg", "a/b", "", "etc/passwd", "b", "", ""]


# ── fetching the menu ─────────────────────────────────────────────────────────

class Tftp(asyncio.DatagramProtocol):
    """A TFTP server that answers every reader from a port of its own, and loses a packet now and then."""

    def __init__(self, files, lose=0):
        self.files, self.lose, self.asked = files, lose, []

    def connection_made(self, transport):
        self.transport = transport

    def datagram_received(self, data, reader):
        path = data[2:].split(b"\0")[0].decode()
        self.asked.append(path)
        asyncio.get_running_loop().create_task(self.serve(path, reader))

    async def serve(self, path, reader):
        outer, inbox = self, asyncio.Queue()

        class Side(asyncio.DatagramProtocol):
            def datagram_received(self, data, sender):
                inbox.put_nowait(data)
        side, _ = await asyncio.get_running_loop().create_datagram_endpoint(Side, local_addr=("127.0.0.1", 0))
        if path not in self.files:
            side.sendto(b"\0\5\0\1not here\0", reader)
            return side.close()
        body, block = self.files[path], 1
        while True:
            piece = body[(block - 1) * 512:block * 512]
            if outer.lose:
                outer.lose -= 1
            else:
                side.sendto(b"\0\3" + (block & 0xffff).to_bytes(2, "big") + piece, reader)
            try:
                got = await asyncio.wait_for(inbox.get(), 0.3)
            except asyncio.TimeoutError:
                continue
            if got == b"\0\4" + (block & 0xffff).to_bytes(2, "big"):
                if len(piece) < 512:
                    return side.close()
                block += 1


async def tftp(files, lose=0):
    transport, server = await asyncio.get_running_loop().create_datagram_endpoint(lambda: Tftp(files, lose), local_addr=("127.0.0.1", 0))
    return transport, server, transport.get_extra_info("sockname")[1]


async def test_a_file_comes_whole_over_tftp():
    files = {"grub.cfg": MENU.encode() * 3, "exact": b"x" * 1024, "empty": b"", "large": b"y" * 40_000}
    transport, server, port = await tftp(files, lose=1)
    try:
        for name, body in files.items():
            assert await images.tftp_get("127.0.0.1", name, port=port, timeout=0.5) == body
        with pytest.raises(MenuError) as error:
            await images.tftp_get("127.0.0.1", "missing", port=port, timeout=0.5)
        assert error.value.code == "no_file"
        with pytest.raises(MenuError) as error:
            await images.tftp_get("127.0.0.1", "large", port=port, timeout=0.5, limit=10_000)
        assert error.value.code == "too_large"
    finally:
        transport.close()
    with pytest.raises(MenuError) as error:
        await images.tftp_get("127.0.0.1", "grub.cfg", port=port, timeout=0.05)
    assert error.value.code == "no_answer"


async def test_the_menu_is_looked_for_in_the_usual_places_and_its_parts_are_read(monkeypatch):
    files = {"grub/grub.cfg": b"source /grub/rhel.cfg\nsource /missing.cfg\nmenuentry 'Local disk' { exit }", "grub/rhel.cfg": MENU.encode()}
    asked = []

    async def fetch(path):
        asked.append(path)
        if path not in files:
            raise MenuError("no_file")
        return files[path]
    monkeypatch.setattr(images, "ways", lambda server, through=None: [("tftp", fetch)])
    monkeypatch.setattr(images, "repo_hosts", lambda: ("webrepo", PXE))
    found, where, others = await images.load_menu(PXE)
    assert [image["title"] for image in found][0] == "Rocky 9.4 lab image" and where == "tftp:grub/grub.cfg" and others == 4
    assert asked == ["grub.cfg", "grub/grub.cfg", "grub/rhel.cfg", "missing.cfg"]
    with pytest.raises(MenuError) as error:
        await images.load_menu(PXE, "other.cfg")
    assert error.value.code == "no_file"


async def test_a_vm_without_a_way_to_the_pxe_server_reads_the_menu_over_a_server(monkeypatch):
    monkeypatch.setattr(images, "repo_hosts", lambda: ("webrepo", PXE))
    sent, up = [], {"b"}

    async def ask(server, config, known, networks, script, seconds, seen=None):
        import base64
        sent.append(server["key"])
        if server["key"] not in up:
            raise CheckFailure("unreachable")
        mark = re.search(r"@@lm-fetch (\w+) begin", script)[1]
        paths = re.search(r"PATHS='?([^'\n]+)'?\n", script)[1].split()
        body = {"grub.cfg": MENU.encode()}
        return "\n".join([f"@@lm-fetch {mark} begin", *(f"@file {path}\n{base64.encodebytes(body.get(path, b'')).decode()}" for path in paths), f"@@lm-fetch {mark} end", ""])
    monkeypatch.setattr(server_use, "ask", ask)

    async def silent(path):
        raise MenuError("no_answer")
    through = images.over_servers(PXE, [{"key": "a"}, {"key": "b"}], {}, [], [])
    monkeypatch.setattr(images, "ways", lambda server, through=None: [("tftp", silent), ("server", through)])
    found, where, _ = await images.load_menu(PXE, "", through)
    assert len(found) == 5 and where == "server:grub.cfg" and sent == ["a", "b"]
    with pytest.raises(MenuError):
        await images.over_servers(PXE, [{"key": "a"}], {}, [], [])("grub.cfg")


# ── the two scripts, run by this computer's shell in a made-up root folder ───────────────────────

needs_shell = pytest.mark.skipif(not (shutil.which("sh") and shutil.which("curl")), reason="no shell and curl here")
KERNEL = b"\0" * 514 + b"HdrS" + b"k" * 1_200_000
INITRD = b"i" * 1_500_000
GRUB = 'if [ "${next_entry}" ] ; then\n  set default="${next_entry}"\nfi\nif [ -f  ${config_directory}/custom.cfg ]; then\n  source ${config_directory}/custom.cfg\nfi\n'
EFI = """BootCurrent: 0001
BootOrder: 0001,0002
Boot0001* Rocky Linux	HD(1,GPT,6f1c9a8e,0x800,0x12c000)/File(\\EFI\\rocky\\shimx64.efi)
Boot0002* IPv4 Intel	PciRoot(0x0)/Pci(0x1f,0x6)/MAC(f43909010203,0)/IPv4(0.0.0.0)
"""


@pytest.fixture(scope="module")
def repository():
    """An http server with one installation tree and its kickstart file."""
    sums = "".join(f"images/pxeboot/{name} = sha256:{hashlib.sha256(body).hexdigest()}\n" for name, body in (("vmlinuz", KERNEL), ("initrd.img", INITRD)))
    files = {"/rocky/images/pxeboot/vmlinuz": KERNEL, "/rocky/images/pxeboot/initrd.img": INITRD, "/rocky/.treeinfo": b"[checksums]\n" + sums.encode(), "/ks/a.cfg": b"# kickstart\nreboot\nautopart\n",
             "/tftp/vmlinuz": KERNEL, "/tftp/initrd.img": INITRD}

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self, head=False):
            body = files.get(self.path)
            self.send_response(200 if body is not None else 404)
            self.send_header("Content-Length", str(len(body or b"")))
            self.end_headers()
            if not head and body:
                self.wfile.write(body)

        def do_HEAD(self):
            self.do_GET(head=True)

        def log_message(self, *args):
            pass
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield SimpleNamespace(files=files, url=f"http://127.0.0.1:{server.server_port}")
    server.shutdown()
    server.server_close()


class Machine:
    """A folder that looks like a server to the scripts, with commands that only pretend."""

    COMMANDS = {
        "id": "echo 0", "uname": 'case "$1" in -m) echo x86_64;; -n) echo opt12;; *) echo 5.14.0;; esac', "sync": ":", "setsid": '"$@"',
        "grub2-editenv": 'f=$1; case $2 in list) grep -v "^#" "$f" | grep .;; set) grep -v "^${3%%=*}=" "$f" > "$f.new"; echo "$3" >> "$f.new"; cat "$f.new" > "$f"; rm "$f.new";;'
                         ' unset) grep -v "^$3=" "$f" > "$f.new"; cat "$f.new" > "$f"; rm "$f.new";; esac',
        "grub2-probe": 'case "$2" in fs) echo ${FS:-xfs};; fs_uuid) echo 1111-2222;; abstraction) echo $ABSTRACTION;; esac', "grub2-mkrelpath": 'echo "/${1##*/}"', "grub2-script-check": "exit ${BAD:-0}",
        "systemctl": 'echo "systemctl $*" >> "$LOG"', "shutdown": 'echo "shutdown $*" >> "$LOG"', "reboot": 'echo "reboot $*" >> "$LOG"', "flock": "exit ${BUSY:-0}", "findmnt": "echo root-uuid",
        "df": 'echo head; echo "/dev/sda2 1000000 1 ${FREE:-900000} 1% /boot"',
        "efibootmgr": 'if [ $# = 0 ] || [ "$1" = -v ]; then cat "$EFI"; else echo "efibootmgr $*" >> "$LOG"; fi',
        "nmcli": "echo GENERAL.DEVICE:eno1; echo 'DHCP4.OPTION[1]:next_server = 192.168.136.101'", "ip": "echo '2: eno1    inet 10.7.10.12/24 scope global eno1'",
        "lldpctl": "echo lldp.eno1.chassis.name=sw1; echo lldp.eno1.port.ifname=Eth1/1", "timeout": 'shift 3; exec "$@"'}

    def __init__(self, folder, uefi=True):
        self.root, self.log = folder, folder / "log"
        self.log.write_text("")
        (folder / "bin").mkdir()
        for name, body in self.COMMANDS.items():
            path = folder / "bin" / name
            path.write_text(f"#!/bin/sh\n{body}\n", encoding="ascii", newline="\n")
            path.chmod(0o755)
        self.grub = "boot/efi/EFI/rocky" if uefi else "boot/grub2"
        self.write(f"{self.grub}/grub.cfg", GRUB + "\tlinuxefi /vmlinuz-5.14 root=/dev/sda3\n" if uefi else GRUB)
        self.write(f"{self.grub}/grubenv", "# GRUB Environment Block\nsaved_entry=0\n" + "#" * 900 + "\n")
        self.write("boot/grub2/keep", "")
        self.write("sys/class/dmi/id/product_uuid", HARDWARE.split()[0] + "\n")
        self.write("sys/class/dmi/id/product_serial", HARDWARE.split()[1] + "  \n")
        self.write("proc/cmdline", "BOOT_IMAGE=/vmlinuz root=/dev/sda3 ro\n")
        self.write("proc/stat", "cpu 1\nbtime 1790000000\n")
        self.write("run/keep", "")
        self.write("efi", EFI)
        if uefi:
            self.write("sys/firmware/efi/keep", "")

    def write(self, path, text):
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, encoding="ascii", newline="\n")

    def run(self, script, **given):
        """What the script prints. Every path of it lies in this folder."""
        assert "\r" not in script
        base = subprocess.run([shutil.which("sh"), "-c", 'cd "$1" && pwd', "sh", self.root.as_posix()], capture_output=True, text=True).stdout.strip()
        script = re.sub(r"(?<![\w:/.}%\\])/(root|boot|sys|proc|run|etc|var|lost\+found)(?=[/\s;\"'$)]|$)", lambda found: f"{base}/{found[1]}", script, flags=re.M)
        script = script.replace("PATH=/usr/sbin", f"PATH={base}/bin:$PATH:/usr/sbin")
        head = "".join(f"{name}='{value}'; export {name}\n" for name, value in {"LOG": f"{base}/log", "EFI": f"{base}/efi", "SSH_CONNECTION": f"{VM} 52144 10.7.10.12 22", **given}.items())
        ran = subprocess.run([shutil.which("sh"), "-s"], input=(head + script).encode(), capture_output=True, timeout=120)
        return ran.stdout.decode("utf-8", "replace").replace("\r", "")

    def burn(self, do, image=None, total="", hardware=HARDWARE, **given):
        return images.burn_answer(self.run(images.burn_script(do, MARK, image, server="127.0.0.1", hardware=hardware, total=total, mac="f4:39:09:01:02:03"), **given), MARK)

    def files(self):
        return {path.relative_to(self.root).as_posix() for path in (self.root / "boot").rglob("*") if path.is_file()}

    def env(self):
        return [line for line in (self.root / self.grub / "grubenv").read_text().splitlines() if line and not line.startswith("#")]


@pytest.fixture
def machine(tmp_path):
    return Machine(tmp_path)


def image_at(url, more=""):
    image, = parse_menu(f"menuentry 'Rocky' {{\n linuxefi /tftp/vmlinuz ip=dhcp BOOTIF=01-$net_default_mac inst.repo={url}/rocky inst.ks={url}/ks/a.cfg {more}\n initrdefi /tftp/initrd.img\n}}", "webrepo", PXE)[0]
    return image


@needs_shell
def test_the_reading_script_tells_what_is_installed_and_no_secret(machine):
    machine.write("etc/os-release", 'NAME="Rocky Linux"\nID="rocky"\nVERSION_ID="9.4"\nPRETTY_NAME="Rocky Linux 9.4"\n')
    machine.write("etc/machine-id", "0123abcd\n")
    machine.write("root/anaconda-ks.cfg", "rootpw --plaintext hunter2\nurl --url=http://me:hunter2@webrepo/rocky\nuser --name=x --password=hunter2\n")
    machine.write("var/log/anaconda/syslog", "00:00:01 NOTICE kernel:Command line: BOOT_IMAGE=/images/v inst.repo=http://me:hunter2@webrepo/rocky inst.ks=http://webrepo/a.cfg POSTFILE=http://webrepo/p.sh "
                                             "ROOT_PASSWORD=hunter2 inst.vncpassword=hunter2 quiet\n00:00:02 Command line: second\n")
    text = machine.run(images.SCRIPT.replace("MARK", MARK))
    assert "hunter2" not in text
    said = parse(text, MARK)
    assert (said["os"], said["disk"], said["machine"], said["hardware"], said["since"], said["host"]) == ("Rocky Linux 9.4", "root-uuid", "0123abcd", HARDWARE, 1790000000, "opt12")
    assert abs(said["installed"] - time.time()) < 60 and said["told_by"].endswith("anaconda-ks.cfg") and not said["installing"]
    assert said["installer"] == ["BOOT_IMAGE=/images/v", "inst.repo=http://webrepo/rocky", "inst.ks=http://webrepo/a.cfg", "POSTFILE=http://webrepo/p.sh"]
    assert said["kickstarts"][0]["from"] == [{"kind": "url", "url": "http://webrepo/rocky"}] and said["boot"]["mode"] == "uefi" and said["boot"]["first"] == "0001"
    machine.write("proc/cmdline", "BOOT_IMAGE=x inst.ks=http://webrepo/hunter2\n")
    text = machine.run(images.SCRIPT.replace("MARK", MARK))
    assert parse(text, MARK)["installing"] and "hunter2" not in text


def test_the_reading_script_only_reads():
    code = re.sub(r"'[^']*'", "''", images.SCRIPT)
    assert not re.search(r"\b(rm|mv|cp|tee|touch|mkdir|kill|pkill|chmod|chown|dd|systemctl|reboot|shutdown|sudo|curl|wget|sh|bash|eval)\b", code)
    assert set(re.findall(r">+\s*(\S+)", code)) <= {"/dev/null;", "/dev/null"} and images.SCRIPT.isascii()


@needs_shell
@pytest.mark.parametrize("uefi", [True, False])
def test_a_burn_is_prepared_and_the_next_start_is_the_installer_only_when_the_server_restarts(tmp_path, repository, uefi):
    machine = Machine(tmp_path, uefi)
    before, image = machine.files(), image_at(repository.url)
    assert "size" in machine.burn("check", image) and machine.files() == before and machine.env() == ["saved_entry=0"]
    total = machine.burn("copy", image)["ready"]
    assert machine.files() - before == {"boot/lab-manager-burn/vmlinuz", "boot/lab-manager-burn/initrd.img", f"{machine.grub}/custom.cfg"}
    assert machine.env() == ["saved_entry=0"] and machine.log.read_text() == ""       # whoever restarts it now gets the old system
    entry = (tmp_path / machine.grub / "custom.cfg").read_text()
    word = "linuxefi" if uefi else "linux"
    assert f"  {word} /lab-manager-burn/vmlinuz 'ip=dhcp' 'BOOTIF=01-f4:39:09:01:02:03' 'inst.repo={repository.url}/rocky' 'inst.ks={repository.url}/ks/a.cfg'\n" in entry
    assert "--unrestricted --id lab-manager-burn {" in entry and "--set=root 1111-2222" in entry
    assert machine.burn("copy", image)["ready"] == total           # once more, as after a restart of the site
    assert "restarting" in machine.burn("restart", total=total)
    assert machine.env() == ["saved_entry=0", "next_entry=lab-manager-burn"] and machine.log.read_text() == "systemctl reboot\n"
    assert "undone" in machine.burn("undo") and machine.files() == before and machine.env() == ["saved_entry=0"]


@needs_shell
def test_a_server_that_starts_from_the_network_first_is_sent_to_its_own_disk_once(machine, repository):
    machine.write("efi", EFI.replace("0001,0002", "0002,0001"))
    total = machine.burn("copy", image_at(repository.url))["ready"]
    machine.burn("restart", total=total)
    assert machine.log.read_text() == "efibootmgr -q -n 0001\nsystemctl reboot\n"
    machine.write("efi", EFI.replace("0001,0002", "0002").replace("BootCurrent: 0001", "BootCurrent: 0002"))
    with pytest.raises(BurnFailure) as error:
        machine.burn("check", image_at(repository.url))
    assert error.value.code == "starts_from_network"


@needs_shell
@pytest.mark.parametrize("change,given,code", [
    (None, {"FREE": 10_000}, "no_space"), (None, {"ABSTRACTION": "lvm"}, "boot_disk"), (None, {"FS": "btrfs"}, "boot_disk"), (None, {"BAD": 1}, "bad_entry"), (None, {"BUSY": 1}, "busy"),
    (("proc/cmdline", "inst.ks=http://x/y\n"), {}, "installer_runs"), (("boot/efi/EFI/rocky/custom.cfg", "menuentry 'mine' { }\n"), {}, "custom_used"), (("boot/efi/EFI/rocky/grub.cfg", "next_entry\n"), {}, "no_custom"),
    (("boot/efi/EFI/rocky/grub.cfg", "menu\n"), {}, "no_grub"), (("boot/efi/EFI/redhat/grub.cfg", GRUB), {}, "two_loaders"), (("bin/id", "#!/bin/sh\necho 1000\n"), {}, "not_root"),
    (("bin/uname", "#!/bin/sh\necho aarch64\n"), {}, "not_x86"), (("sys/class/dmi/id/product_serial", "OTHER\n"), {}, "other_hardware")])
def test_what_is_not_as_it_must_be_stops_the_burn_and_leaves_the_server_as_it_was(machine, repository, change, given, code):
    if change:
        machine.write(*change)
    before = machine.files()
    with pytest.raises(BurnFailure) as error:
        machine.burn("copy", image_at(repository.url), **given)
    assert error.value.code == code and error.value.came == "undone"
    assert machine.files() == before and machine.log.read_text() == "" and not any("next_entry" in line for line in (machine.env() if "grubenv" in " ".join(before) else []))


@needs_shell
def test_files_that_are_missing_or_damaged_are_not_started(machine, repository):
    before, url = machine.files(), repository.url
    for path, body, code in (("/ks/a.cfg", None, "no_kickstart"), ("/rocky/images/pxeboot/vmlinuz", b"x" * 1_100_000, "damaged"), ("/rocky/.treeinfo", repository.files["/rocky/.treeinfo"].replace(b"= sha256:", b"= sha256:0"), "")):
        kept = repository.files[path]
        try:
            if body is None:
                del repository.files[path]
            else:
                repository.files[path] = body
            if code:
                with pytest.raises(BurnFailure) as error:
                    machine.burn("copy", image_at(url))
                assert error.value.code == code and machine.files() == before
        finally:
            repository.files[path] = kept
    other = hashlib.sha256(b"other").hexdigest().encode()
    kept = repository.files["/rocky/.treeinfo"]
    repository.files["/rocky/.treeinfo"] = re.sub(rb"[0-9a-f]{64}", other, kept)
    try:
        with pytest.raises(BurnFailure) as error:
            machine.burn("copy", image_at(url))
        assert error.value.code == "damaged" and machine.files() == before
    finally:
        repository.files["/rocky/.treeinfo"] = kept


@needs_shell
def test_a_server_that_changed_since_or_does_not_restart_is_as_it_was(machine, repository):
    before, image = machine.files(), image_at(repository.url)
    total = machine.burn("copy", image)["ready"]
    (machine.root / "boot/lab-manager-burn/initrd.img").write_bytes(b"other")
    with pytest.raises(BurnFailure) as error:
        machine.burn("restart", total=total)
    assert error.value.code == "changed" and machine.files() == before and machine.log.read_text() == "" and machine.env() == ["saved_entry=0"]
    total = machine.burn("copy", image)["ready"]
    for name in ("systemctl", "shutdown", "reboot"):
        machine.write(f"bin/{name}", "#!/bin/sh\nexit 1\n")
    with pytest.raises(BurnFailure) as error:
        machine.burn("restart", total=total)
    assert error.value.code == "not_restarted" and machine.files() == before and machine.env() == ["saved_entry=0"]


def test_the_values_of_the_burn_script_cannot_end_their_quotes():
    image = image_at("http://127.0.0.1")
    script = images.burn_script("copy", MARK, image, server=PXE, hardware="a'; reboot; '", mac="f4:39:09:01:02:03")
    head = script[:script.index("exec 2>")]
    ran = subprocess.run([shutil.which("sh") or "sh", "-c", head + 'printf "%s|" "$DO" "$HARDWARE" "$KS" "$ARGS"'], capture_output=True, text=True) if shutil.which("sh") else None
    if ran:
        assert ran.stdout == "copy|a'; reboot; '|http://127.0.0.1/ks/a.cfg|'ip=dhcp' 'BOOTIF=01-f4:39:09:01:02:03' 'inst.repo=http://127.0.0.1/rocky' 'inst.ks=http://127.0.0.1/ks/a.cfg'|"
    with pytest.raises(ValueError):             # the card is not known, and the image asks for it
        images.burn_script("copy", MARK, image, server=PXE)
    with pytest.raises(ValueError):
        images.burn_script("copy", MARK, {**image, "args": ["x'; reboot"]}, server=PXE, mac="f4:39:09:01:02:03")
