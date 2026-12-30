"""Which PXE image every server has and what the PXE menu holds (server_images.py): made-up answers, a small TFTP server on
127.0.0.1, the reading script run by this computer's shell in a made-up root folder, and servers that exist only here."""
import asyncio
from collections import defaultdict, deque
import json
import re
import shutil
import subprocess
import time
from types import SimpleNamespace

import pytest
from sqlalchemy import select

from app import accounts, server_images as images, server_use, ssh_store
from app.models import PingTarget
from app.routers import removed_servers, server_images as routes, server_use as use_routes
from app.server_images import MAC, MenuError, ServerImage, identify, parse, parse_menu
from app.server_use import CheckFailure, ServerUseState
from tests.test_ssh import api, browser, library, no_system_ssh_config  # noqa: F401 (fixtures)

MARK = "0123456789abcdef"
VM, PXE = "10.7.0.5", "192.168.136.101"
DISK = "6f1c9a8e-0000-4000-8000-000000000001"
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


def answer(mark=MARK, host="opt12.lab.example", disk=DISK, installed=1_760_000_000, since=1_790_000_000, hardware=HARDWARE, installer=(), ks=(), cmdline=(),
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
    assert said["os"] == "Rocky Linux 9.4 (Blue Onyx)" and said["installed"] == 1_760_000_000 and said["disk"] == DISK and said["hardware"] == HARDWARE and not said["installing"]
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


# ── the menu ───────────────────────────────────────────────────────────

def test_the_images_of_a_menu():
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
def test_an_entry_that_is_not_plain_is_shown_all_the_same(arguments, why):
    image, = parse_menu(f"menuentry 'x' {{\n linux /v {arguments}\n initrd /i\n}}", "webrepo", PXE)[0]
    assert image["title"] == "x" and image["why"] == why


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


# ── the reading script, run by this computer's shell in a made-up root folder ─────────────────────────────

needs_shell = pytest.mark.skipif(not shutil.which("sh"), reason="no shell here")
EFI = """BootCurrent: 0001
BootOrder: 0001,0002
Boot0001* Rocky Linux	HD(1,GPT,6f1c9a8e,0x800,0x12c000)/File(\\EFI\\rocky\\shimx64.efi)
Boot0002* IPv4 Intel	PciRoot(0x0)/Pci(0x1f,0x6)/MAC(f43909010203,0)/IPv4(0.0.0.0)
"""


class Machine:
    """A folder that looks like a server to the script, with commands that only pretend."""

    COMMANDS = {
        "uname": 'case "$1" in -n) echo opt12;; *) echo 5.14.0;; esac', "findmnt": "echo root-uuid", "efibootmgr": 'cat "$EFI"', "timeout": 'shift 3; exec "$@"',
        "nmcli": "echo GENERAL.DEVICE:eno1; echo 'DHCP4.OPTION[1]:next_server = 192.168.136.101'", "ip": "echo '2: eno1    inet 10.7.10.12/24 scope global eno1'",
        "lldpctl": "echo lldp.eno1.chassis.name=sw1; echo lldp.eno1.port.ifname=Eth1/1"}

    def __init__(self, folder):
        self.root = folder
        (folder / "bin").mkdir()
        for name, body in self.COMMANDS.items():
            path = folder / "bin" / name
            path.write_text(f"#!/bin/sh\n{body}\n", encoding="ascii", newline="\n")
            path.chmod(0o755)
        self.write("sys/class/dmi/id/product_uuid", HARDWARE.split()[0] + "\n")
        self.write("sys/class/dmi/id/product_serial", HARDWARE.split()[1] + "  \n")
        self.write("sys/firmware/efi/keep", "")
        self.write("proc/cmdline", "BOOT_IMAGE=/vmlinuz root=/dev/sda3 ro\n")
        self.write("proc/stat", "cpu 1\nbtime 1790000000\n")
        self.write("efi", EFI)

    def write(self, path, text):
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, encoding="ascii", newline="\n")

    def run(self, script):
        """What the script prints. Every path of it lies in this folder."""
        assert "\r" not in script
        base = subprocess.run([shutil.which("sh"), "-c", 'cd "$1" && pwd', "sh", self.root.as_posix()], capture_output=True, text=True).stdout.strip()
        script = re.sub(r"(?<![\w:/.}%\\])/(root|sys|proc|etc|var|lost\+found)(?=[/\s;\"'$)]|$)", lambda found: f"{base}/{found[1]}", script, flags=re.M)
        script = script.replace("PATH=/usr/sbin", f"PATH={base}/bin:$PATH:/usr/sbin")
        head = "".join(f"{name}='{value}'; export {name}\n" for name, value in {"EFI": f"{base}/efi", "SSH_CONNECTION": f"{VM} 52144 10.7.10.12 22"}.items())
        ran = subprocess.run([shutil.which("sh"), "-s"], input=(head + script).encode(), capture_output=True, timeout=120)
        return ran.stdout.decode("utf-8", "replace").replace("\r", "")


@pytest.fixture
def machine(tmp_path):
    return Machine(tmp_path)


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
    assert abs(said["installed"] - time.time()) < 60 and not said["installing"]
    assert said["installer"] == ["BOOT_IMAGE=/images/v", "inst.repo=http://webrepo/rocky", "inst.ks=http://webrepo/a.cfg", "POSTFILE=http://webrepo/p.sh"]
    assert said["kickstarts"][0]["from"] == [{"kind": "url", "url": "http://webrepo/rocky"}] and said["boot"]["mode"] == "uefi" and said["boot"]["first"] == "0001"
    machine.write("proc/cmdline", "BOOT_IMAGE=x inst.ks=http://webrepo/hunter2\n")
    text = machine.run(images.SCRIPT.replace("MARK", MARK))
    assert parse(text, MARK)["installing"] and "hunter2" not in text


def test_the_reading_script_only_reads():
    code = re.sub(r"'[^']*'", "''", images.SCRIPT)
    assert not re.search(r"\b(rm|mv|cp|tee|touch|mkdir|kill|pkill|chmod|chown|dd|systemctl|reboot|shutdown|sudo|curl|wget|sh|bash|eval)\b", code)
    assert set(re.findall(r">+\s*(\S+)", code)) <= {"/dev/null;", "/dev/null"} and images.SCRIPT.isascii()


# ── through the site ──────────────────────────────────────────────────────────────────

@pytest.fixture
async def lab(api, monkeypatch):  # noqa: F811
    """The site with four servers; what each of them answers stands in lab.answers (what answer() takes, or the reason of a
    failure). lab.files: the PXE server's own files, None while it does not answer this VM."""
    monkeypatch.setattr(images, "AsyncSessionLocal", api.factory)
    for module in (images, server_use, routes):
        monkeypatch.setattr(module, "get_settings", lambda: SimpleNamespace(pxe_old_repo_host="webrepo", pxe_new_repo_host=PXE, **vars(api.settings)))
    monkeypatch.setattr(images, "_reads", {})
    monkeypatch.setattr(images, "_wake", None)
    monkeypatch.setattr(server_use, "unavailable", lambda: "")
    monkeypatch.setattr(use_routes, "_asked", defaultdict(deque))
    recorded, hidden, asked = [], set(), []

    async def record(domains):
        recorded.append(domains)

    async def hidden_keys(db):
        return hidden
    monkeypatch.setattr(images.changes, "record", record)
    monkeypatch.setattr(removed_servers, "hidden_keys", hidden_keys)
    answers, files = {"local": dict(installer=ROCKY), "opt12": dict(os='PRETTY_NAME="Ubuntu 24.04 LTS"'), "opt13": "auth_failed", "opt14": "unreachable"}, {"grub/grub.cfg": MENU.encode()}

    async def ask(server, config, known, networks, script, seconds):
        asked.append(server["key"])
        await asyncio.sleep(0.01)
        said, look = answers[server["key"]], re.search(r"@@lm-image (\w+) begin", script)
        if isinstance(said, str) or not look:           # no way to the PXE server leads over these servers
            raise CheckFailure(said if isinstance(said, str) else "no_answer")
        return answer(mark=look[1], **said)

    async def tftp_get(host, path, **options):
        assert host == PXE
        if path not in files:
            raise MenuError("no_file" if files else "no_answer")
        return files[path]

    async def web_get(url, *args, **options):
        raise MenuError("no_answer")
    monkeypatch.setattr(server_use, "ask", ask)
    monkeypatch.setattr(images, "tftp_get", tftp_get)
    monkeypatch.setattr(images, "web_get", web_get)
    async with api.factory() as db:
        for name in ("OPT12", "OPT13", "OPT14"):
            db.add(PingTarget(id=name, source_key=f"server:{name.lower()}", name=name, host=name.lower(), source="manual"))
        await db.commit()
    api.app.include_router(routes.router)
    return SimpleNamespace(**vars(api), answers=answers, files=files, asked=asked, recorded=recorded, hidden=hidden)


def get(client):
    response = client.get("/api/server-images")
    assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
    return response.json()


async def test_every_server_is_read_and_compared_with_the_menu(lab):
    with browser(lab, "operator") as client:
        before = get(client)
        assert before["can_read"] and before["read_at"] is None and {entry["reason"] for entry in before["servers"].values()} == {"waiting"} and before["menu"]["images"] == []
    await images.read_all()
    assert sorted(lab.asked) == ["local", "opt12", "opt13", "opt14"]
    with browser(lab, "operator") as client:
        said = get(client)
    local, other = said["servers"]["local"], said["servers"]["opt12"]
    assert (local["image"], local["how"], local["os"], local["installed_at"], local["reason"]) == ("Rocky 9.4 lab image", "installer", "Rocky Linux 9.4 (Blue Onyx)", "2025-10-09T08:53:20+00:00", "")
    assert (local["repo"], local["kickstart"], local["serial"], local["model"], local["boot"]) == ("rocky/9.4/baseos/x86_64/os", "ks/rocky94-lab.cfg", "CZC0123ABC", "HP Z2 Tower G4 Workstation", "uefi")
    assert [(nic["name"], nic["mac"], nic["switch"], nic["port"]) for nic in local["nics"]][0] == ("eno1", "f4:39:09:01:02:03", "sw-mgmt-3", "ge-0/0/14")
    assert (other["image"], other["how"], other["several"]) == ("Ubuntu 24.04 LTS", "system", [])
    assert {key: said["servers"][key]["reason"] for key in ("opt13", "opt14")} == {"opt13": "auth_failed", "opt14": "unreachable"}
    assert [image["title"] for image in said["menu"]["images"]][:2] == ["Rocky 9.4 lab image", "RHEL 8.10 bring-up"] and said["menu"]["from"] == "tftp:grub/grub.cfg" and said["menu"]["error"] == ""
    assert not {"args", "kernel", "initrd", "ks_sha", "why"} & set(said["menu"]["images"][0])


async def test_what_was_known_stays_when_a_server_or_the_menu_does_not_answer_any_more(lab):
    await images.read_all()
    lab.answers["local"] = "unreachable"
    lab.files.clear()
    await images.read_all()
    with browser(lab, "operator") as client:
        said = get(client)
    local = said["servers"]["local"]
    assert (local["image"], local["reason"]) == ("Rocky 9.4 lab image", "unreachable") and local["read_at"] < local["tried_at"]
    assert len(said["menu"]["images"]) == 5 and said["menu"]["error"] == "no_answer" and said["menu"]["read_at"] < said["menu"]["tried_at"]


async def test_a_viewer_learns_the_image_and_no_address(lab):
    await images.read_all()
    with browser(lab, "viewer") as client:
        text = client.get("/api/server-images").text
        for path, method, body in (("/read", "POST", None), ("/local/read", "POST", None), ("/menu", "POST", None), ("/settings", "GET", None), ("/settings", "PUT", {"menu_path": "x"})):
            assert client.request(method, f"/api/server-images{path}", json=body).status_code == 403, path
    said = json.loads(text)
    assert set(said["servers"]["local"]) == {"name", "read_at", "tried_at", "reason", "image", "how", "several", "installed_at", "os"} and said["servers"]["local"]["image"] == "Rocky 9.4 lab image"
    assert set(said["menu"]["images"][0]) == {"id", "title", "group"}
    for secret in ("10.7.", "192.168.", "webrepo", "f4:39", "sw-mgmt", "CZC", "lab-post"):
        assert secret not in text, secret


async def test_an_operator_reads_one_server_now_and_an_admin_alone_sees_the_settings(lab):
    with browser(lab, "operator") as client:
        said = client.post("/api/server-images/local/read")
        assert said.status_code == 200 and said.json()["servers"]["local"]["read_at"] and lab.asked == ["local"]
        assert client.post("/api/server-images/nobody/read").status_code == 404
        assert client.get("/api/server-images/settings").status_code == 403 and client.put("/api/server-images/settings", json={"menu_path": "x"}).status_code == 403


async def test_a_server_that_refused_the_sign_in_is_not_asked_again_at_once(lab, monkeypatch):
    await images.read_all()
    lab.asked.clear()
    await images.read_all()
    assert sorted(lab.asked) == ["local", "opt12", "opt14"]
    with browser(lab, "operator") as client:
        refused = client.post("/api/server-images/opt13/read")
        assert refused.status_code == 409 and "a moment ago" in refused.json()["detail"] and lab.asked.count("opt13") == 0
        monkeypatch.setattr(images, "REFUSED_SECONDS", 0)
        lab.answers["opt13"] = {}
        assert client.post("/api/server-images/opt13/read").json()["servers"]["opt13"]["reason"] == ""


async def test_one_person_reads_only_so_many_servers_a_minute(lab, monkeypatch):
    monkeypatch.setattr(use_routes, "CHECKS_A_MINUTE", 2)
    with browser(lab, "operator") as client:
        assert [client.post("/api/server-images/local/read").status_code for _ in range(3)] == [200, 200, 429]


async def test_two_who_ask_at_once_share_one_sign_in(lab):
    server = {"key": "local", "name": "Local", "host": "127.0.0.1"}
    await asyncio.gather(*(images.read(server, {}, [], []) for _ in range(3)))
    assert lab.asked == ["local"]


async def test_where_the_menu_is_and_a_menu_that_is_pasted(lab):
    async with lab.factory() as db:
        assert (await images.state(db)).pxe_server == ""
    with browser(lab) as client:
        settings = client.get("/api/server-images/settings").json()
        assert settings == {"pxe_server": "", "default_server": PXE, "old_host": "webrepo", "new_host": PXE, "menu_path": "", "menu_text": ""}
        for body, words in (({"pxe_server": "a b"}, "address or a host name"), ({"pxe_server": 5}, "text"), ({"menu_path": "a b"}, "must be a path"), ({"menu_text": "set timeout=5"}, "No image was found"),
                            ({"menu_text": "x" * 300_001}, "too long"), ({"burn_servers": []}, "Supply"), ({}, "Supply"), ([], "Supply")):
            refused = client.put("/api/server-images/settings", json=body)
            assert refused.status_code == 400 and words in refused.json()["detail"], body
        lab.files["other/menu.cfg"] = b"menuentry 'Other' { linuxefi /v inst.repo=http://webrepo/o inst.ks=http://webrepo/o.ks\ninitrdefi /i }"
        saved = client.put("/api/server-images/settings", json={"menu_path": "/other/menu.cfg"}).json()
        assert saved["menu_path"] == "other/menu.cfg" and saved["menu_error"] == "" and [image["title"] for image in get(client)["menu"]["images"]] == ["Other"]
        saved = client.put("/api/server-images/settings", json={"menu_path": "/nowhere.cfg"}).json()
        assert saved["menu_error"] == "no_file" and [image["title"] for image in get(client)["menu"]["images"]] == ["Other"]        # what was known stays
        saved = client.put("/api/server-images/settings", json={"menu_text": MENU, "menu_path": ""}).json()
        said = get(client)["menu"]
        assert saved["menu_error"] == "" and said["pasted"] and said["from"] == "pasted" and len(said["images"]) == 5
        events = len(lab.recorded)
        assert client.put("/api/server-images/settings", json={"menu_text": MENU}).status_code == 200 and len(lab.recorded) == events      # nothing is different
    async with lab.factory() as db:
        kept = (await db.execute(select(ssh_store.SshSession.event).where(ssh_store.SshSession.event.like("image_%")))).scalars().all()
    assert kept == ["image_menu_changed"] * 3


async def test_the_loop_reads_when_somebody_asks_and_once_a_day_while_the_use_is_checked(lab):
    async def state(**values):
        async with lab.factory() as db:
            row = await images.state(db)
            for name, value in values.items():
                setattr(row, name, value)
            await db.commit()
            return row

    async def until(ready):
        for _ in range(300):
            if ready():
                return True
            await asyncio.sleep(0.02)
        return False
    loops = [asyncio.create_task(images.images_loop()) for _ in range(2)]
    try:
        await asyncio.sleep(0.2)
        assert lab.asked == []                                      # nobody asked, and the use is not checked
        with browser(lab, "operator") as client:
            assert client.post("/api/server-images/read").json() == {"started": True} and get(client)["reading"]
        images.wake()
        assert await until(lambda: len(lab.recorded) >= 2)          # the servers, then the menu
        await until(lambda: False if len(lab.asked) < 4 else True)
        row = await state()
        assert sorted(lab.asked) == ["local", "opt12", "opt13", "opt14"] and row.round_wanted == 0 and row.lease_owner == "" and row.round_at > time.time() - 60 and row.menu_from == "tftp:grub/grub.cfg"
        async with lab.factory() as db:
            assert not await images.claim_round(db, "other")
            db.add(ServerUseState(id=1, enabled=True, interval_minutes=5, next_run_at=0.0, lease_owner="", lease_until=0.0))
            await db.commit()
            assert not await images.claim_round(db, "other")        # read today
        lab.asked.clear()
        await state(round_at=time.time() - images.READ_AGAIN - 1)
        images.wake()
        assert await until(lambda: len(lab.asked) >= 3)
    finally:
        for task in loops:
            task.cancel()
        await asyncio.gather(*loops, return_exceptions=True)


async def test_a_site_that_restarts_reads_again_and_one_that_cannot_sign_in_rests(lab, monkeypatch):
    began = asyncio.Event()

    async def slow(factory):
        began.set()
        await asyncio.sleep(60)
    monkeypatch.setattr(images, "read_all", slow)
    async with lab.factory() as db:
        (await images.state(db)).round_wanted = 1
        await db.commit()
    task = asyncio.create_task(images.images_loop())
    await asyncio.wait_for(began.wait(), 10)
    task.cancel()
    await asyncio.gather(task, return_exceptions=True)
    async with lab.factory() as db:
        row = await images.state(db)
        assert (row.round_wanted, row.round_at, row.lease_owner) == (1, 0.0, "")
    began.clear()
    monkeypatch.setattr(server_use, "unavailable", lambda: "No ssh here.")
    task = asyncio.create_task(images.images_loop())
    await asyncio.sleep(0.2)
    task.cancel()
    await asyncio.gather(task, return_exceptions=True)
    assert not began.is_set()
    with browser(lab, "operator") as client:
        said = get(client)
        assert (said["can_read"], said["why_not"], said["reading"]) == (False, "No ssh here.", False)
        for path in ("/read", "/local/read"):
            refused = client.post(f"/api/server-images{path}")
            assert refused.status_code == 409 and refused.json()["detail"] == "No ssh here."


async def test_what_is_known_goes_with_a_new_name_and_a_server_that_is_gone_is_forgotten(lab):
    await images.read_all()
    async with lab.factory() as db:
        await images.renamed(db, "local", "opt12")
        await images.renamed(db, "nobody", "opt14")
        await db.commit()
        assert json.loads((await db.get(ServerImage, "opt12")).reading_json)["installer"] == list(ROCKY)
        assert await db.get(ServerImage, "local") is None and (await db.get(ServerImage, "opt14")).reason == "unreachable"
    lab.hidden.add("opt12")
    await images.read_all()
    async with lab.factory() as db:
        assert await db.get(ServerImage, "opt12") is None
    with browser(lab, "operator") as client:
        assert "opt12" not in get(client)["servers"] and client.post("/api/server-images/opt12/read").status_code == 404


async def test_a_reading_that_cannot_be_shown_hides_no_other_server(lab):
    await images.read_all()
    async with lab.factory() as db:
        (await db.get(ServerImage, "opt12")).reading_json = '{"os": 5}'
        await db.commit()
    with browser(lab, "operator") as client:
        said = get(client)["servers"]
    assert said["opt12"]["reason"] == "no_answer" and said["opt12"]["image"] == "" and said["local"]["image"] == "Rocky 9.4 lab image"


async def test_a_site_without_accounts_reads_nothing(lab):
    lab.settings.accounts_enabled = False
    response = await routes.get_images(SimpleNamespace(state=SimpleNamespace()), SimpleNamespace(headers={}), None)
    assert response["servers"] == {} and response["can_read"] is False and response["menu"]["images"] == []


@pytest.mark.parametrize("path,method,role", [("/api/server-images", "GET", "Viewer"), ("/api/server-images/read", "POST", "Operator"), ("/api/server-images/opt12/read", "POST", "Operator"),
                                              ("/api/server-images/menu", "POST", "Operator"), ("/api/server-images/settings", "GET", "Admin"), ("/api/server-images/settings", "PUT", "Admin")])
def test_the_roles_of_the_requests(path, method, role):
    assert accounts.required_role(path, method) == role
