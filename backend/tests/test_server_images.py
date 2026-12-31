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
from app.assignments import ServerAssignment, assignment_map
from app.models import PingTarget
from app.routers import removed_servers, server_images as routes, server_use as use_routes
from app.server_images import MAC, MenuError, ServerImage, compared, parse, parse_menu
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


def answer(mark=MARK, host="opt12.lab.example", disk=DISK, installed=1_760_000_000, since=1_790_000_000, hardware=HARDWARE, installer=None, ks=(), cmdline=(),
           os='PRETTY_NAME="Rocky Linux 9.4 (Blue Onyx)"', extra=()):
    """What the reading script prints on a server. installer: None when the installer's log is gone."""
    return "\n".join([
        f"@@lm-image {mark} begin", f"@self 900 {VM} 52144 10.7.10.12 22", f"@host {host}", "@kernel 5.14.0-427.13.1.el9_4.x86_64", f"@since {since}", f"@hardware {hardware}",
        f"@root 0123abcd {disk or '-'}", "@os", os, *([f"@installed {installed} /root/anaconda-ks.cfg"] if installed else []), "@ks", *ks, "@installer", *(["=", *installer] if installer is not None else []), "@cmdline", *cmdline,
        "@dmi", "sys_vendor=HP", "product_name=HP Z2 Tower G4 Workstation", "bios_version=Q50 Ver. 01.27.00", "bios_date=07/18/2024",
        "@boot uefi", "BootCurrent: 0001", "BootOrder: 0001,0002", "Boot0001* Rocky Linux", "Boot0002* IPv4 Intel(R) Ethernet Connection (7) I219-LM",
        "@nics", "eno1 f4:39:09:01:02:03 up 1000", "ens1f0np0 b8:ce:f6:aa:bb:01 up 100000", "ens1f1np1 b8:ce:f6:aa:bb:02 down -",
        "@addresses", "2: eno1    inet 10.7.10.12/24 brd 10.7.10.255 scope global dynamic eno1", "3: ens1f0np0    inet 192.168.1.5/24 scope global ens1f0np0",
        "@dhcp", "GENERAL.DEVICE:eno1", "DHCP4.OPTION[3]:next_server = 192.168.136.101", "DHCP4.OPTION[4]:filename = grub.efi", "GENERAL.DEVICE:ens1f0np0",
        "@lldp on", "lldp.eno1.chassis.mac=00:11:22:33:44:55", "lldp.eno1.chassis.name=sw-mgmt-3", "lldp.eno1.port.ifname=ge-0/0/14", "lldp.eno1.port.descr=opt12",
        "lldp.ens1f0np0.chassis.name=optn-sn5600", "lldp.ens1f0np0.port.local=Eth1/7", *extra, f"@@lm-image {mark} end", ""])


def reading(**said):
    return parse(answer(**said), MARK)


def identify(said, entries):
    return images.identify(said, compared(entries))


def known(image, how):
    return {"image": image, "how": how, "several": [], "more": 0}


def entry(title, repo, ks="", more="", group=""):
    """One entry of a made-up menu, as text."""
    text = f"menuentry '{title}' {{ linuxefi /v inst.repo=http://webrepo/{repo} {f'inst.ks=http://webrepo/{ks}' if ks else ''} {more}\ninitrdefi /i }}\n"
    return f"submenu '{group}' {{\n{text}}}\n" if group else text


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
    assert said["kickstarts"][0]["from"] == [{"kind": "url", "url": "http://webrepo/rocky/9.4/BaseOS/x86_64/os"}] and said["installer"] == list(ROCKY) and said["told"]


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
    assert found == known("Rocky 9.4 lab image", "installer")
    two = menu(MENU + entry("Rocky 9.4 with drivers", "rocky/9.4/BaseOS/x86_64/os", "ks/rocky94-lab.cfg", "POSTFILE=http://webrepo/post/b.sh"))
    assert identify(reading(installer=ROCKY), two)["image"] == "Rocky 9.4 lab image"
    alike = menu(MENU + entry("The same once more", "rocky/9.4/BaseOS/x86_64/os", "ks/rocky94-lab.cfg", "POSTFILE=http://webrepo/post/lab-post.sh"))
    unsure = identify(reading(installer=ROCKY), alike)
    assert (unsure["how"], unsure["image"], unsure["several"]) == ("system", "Rocky Linux 9.4 (Blue Onyx)", ["Rocky 9.4 lab image", "The same once more"])


SYSTEM = known("Rocky Linux 9.4 (Blue Onyx)", "system")


def test_an_entry_that_differs_from_what_the_server_wrote_down_is_not_its_image():
    other_post = [word.replace("lab-post", "other-post") for word in ROCKY]
    assert identify(reading(installer=other_post), menu()) == SYSTEM            # the same kickstart file with another POSTFILE is another image
    now = menu(entry("RHEL 9.4 lab", "rhel/9.4", "ks/rhel9-lab.cfg"))           # it was RHEL 9.0 when the server was installed
    assert identify(reading(installer=["inst.repo=http://10.0.0.1/rhel/9.0", "inst.ks=http://10.0.0.1/ks/rhel9-lab.cfg"]), now) == SYSTEM
    assert identify(reading(installer=["inst.repo=http://10.0.0.1/rhel/9.4", "inst.ks=http://10.0.0.1/ks/rhel9-dev.cfg"]), now) == SYSTEM         # its own entry is gone
    now[0]["ks_sha"] = "c" * 64
    kept = "= original-ks.cfg " + "c" * 64
    assert identify(reading(ks=[kept, "url --url=http://10.0.0.1/rhel/9.4/BaseOS"]), now) == known("RHEL 9.4 lab", "kickstart")       # the very file: what it names, it names in the menu too
    assert identify(reading(ks=["= original-ks.cfg " + "d" * 64, "url --url=http://10.0.0.1/rhel/9.4"]), now) == SYSTEM       # another kickstart file
    # from a USB stick, with the lab's repository typed in: the installer's log names no kickstart file
    assert identify(reading(installer=["BOOT_IMAGE=/images/v"], ks=["= anaconda-ks.cfg " + "e" * 64, "url --url=http://10.0.0.1/rhel/9.4"]), now) == SYSTEM
    typed = ["inst.repo=http://10.0.0.1/rhel/9.4", "inst.ks=http://10.0.0.1/ks/rhel9-lab.cfg", "HOSTNAME=opt12"]
    assert identify(reading(installer=typed), now) == known("RHEL 9.4 lab", "installer")            # no entry has such an argument, so it tells nothing
    by_hand = menu(entry("With a file", "rhel/9.4", "ks/a.cfg") + entry("By hand", "rhel/9.4"))
    assert identify(reading(installer=["inst.repo=http://10.0.0.1/rhel/9.4"]), by_hand) == known("By hand", "repo")
    # the menu names the same file by another path now
    assert identify(reading(installer=["inst.repo=http://10.0.0.1/rhel/9.4", "inst.ks=http://10.0.0.1/old/rhel9.cfg"], ks=[kept]), now) == known("RHEL 9.4 lab", "kickstart")


def test_a_password_in_the_menu_that_a_server_keeps_to_itself_is_not_compared_and_what_follows_a_question_mark_is():
    entries = menu(entry("A", "a", "ks.cgi?image=a", "ROOT_PASSWORD=x") + entry("B", "a", "ks.cgi?image=b"))
    said = lambda query: reading(installer=["inst.repo=http://10.0.0.1/a", images.unasked(f"inst.ks=http://10.0.0.1/ks.cgi?image={query}")])
    assert [identify(said(query), entries)["image"] for query in ("a", "b", "c")] == ["A", "B", "Rocky Linux 9.4 (Blue Onyx)"]


def test_every_image_has_a_name_of_its_own():       # for which servers it is: test_a_menu_that_asks_for_uefi_or_bios_is_read_for_both
    entries = menu(entry("Development", "a", "a.cfg", group="RHEL 9.4") + entry("Development", "b", "b.cfg", group="RHEL 8.10") + entry("Development", "c", "c.cfg", group="RHEL 8.10") + entry("Alone", "d", "d.cfg", group="RHEL 8.10")
                   + entry("Twice", "e", "e.cfg", group="New") + entry("Twice", "e", "e.cfg", group="All"))
    assert images.names_of(entries) == ["RHEL 9.4, Development", "RHEL 8.10, Development", "RHEL 8.10, Development (2)", "Alone", "Twice", "Twice"]
    said = lambda name: identify(reading(installer=[f"inst.repo=http://webrepo/{name}", f"inst.ks=http://webrepo/{name}.cfg"]), entries)["image"]
    assert [said(name) for name in "abce"] == ["RHEL 9.4, Development", "RHEL 8.10, Development", "RHEL 8.10, Development (2)", "Twice"]


def test_of_many_images_that_fit_it_is_said_how_many_are_not_named():
    entries = menu("".join(entry(f"DOCA 2.{n}", "rhel/9.4", f"ks/{n}.cfg") for n in range(9)))
    found = identify(reading(ks=["= anaconda-ks.cfg " + "d" * 64, "url --url=http://webrepo/rhel/9.4"]), entries)
    assert found["several"] == [f"DOCA 2.{n}" for n in range(6)] and found["more"] == 3


def test_without_them_the_kickstart_or_the_repository_tells_it_and_else_only_the_system_is_known():
    entries = menu()
    entries[1]["ks_sha"] = "c" * 64
    assert identify(reading(ks=["= original-ks.cfg " + "c" * 64]), entries) == known("RHEL 8.10 bring-up", "kickstart")
    assert identify(reading(ks=["= anaconda-ks.cfg " + "d" * 64, 'url --url="http://10.0.0.9/rocky/9.4/BaseOS/x86_64/os/"']), entries) == known("Rocky 9.4 lab image", "repo")
    assert identify(reading(), entries) == SYSTEM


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
    assert parse_menu(MENU, "webrepo", PXE)[2] == []        # the local disk, the rescue system and the memory test install nothing


def test_entries_that_are_written_in_other_ways():
    text = '''
set linuxcmd=linuxefi
export linuxcmd
menuentry --class rhel --unrestricted --id one 'First' { linuxefi /v inst.repo=http://webrepo/a inst.ks=http://webrepo/a.cfg
 initrdefi /i }
menuentry --class=rhel "Second" --hotkey 2 { if [ "$grub_platform" = efi ]; then linuxefi /v inst.repo=http://webrepo/b inst.ks=http://webrepo/b.cfg; else linux16 /v; fi; initrdefi /i }
submenu --class x 'Group' {
  menuentry 'Third' { $linuxcmd /v inst.repo=http://webrepo/c inst.ks=http://webrepo/c.cfg ; initrdefi /i }
}
menuentry 'Ubuntu 24.04 autoinstall' { linux /casper/vmlinuz autoinstall ds=nocloud-net ; initrd /casper/initrd }
'''
    found, _, left_out = parse_menu(text, "webrepo", PXE)
    assert [(image["group"], image["title"]) for image in found] == [("", "First"), ("", "Second"), ("Group", "Third")] and left_out == ["Ubuntu 24.04 autoinstall"]
    assert parse_menu(text.replace("export linuxcmd\n", ""), "webrepo", PXE)[2] == ["Third", "Ubuntu 24.04 autoinstall"]          # the submenu does not see it then


def one(body, head=""):
    """The only image of a made-up menu."""
    image, = parse_menu(f"{head}\nmenuentry 'x' {{\n{body}\n}}", "webrepo", PXE, {"net_default_server": PXE})[0]
    return image


TREE = "linuxefi /v inst.repo=http://webrepo/$tree inst.ks=http://webrepo/k.cfg\n initrdefi /i"


def trees(text, **more):
    """{title: the repository after the host, or why it is not known} of the entries of a menu that name $tree."""
    return {image["title"]: image["why"] or image["repo"].removeprefix(f"http://{PXE}/") for image in parse_menu(text, "webrepo", PXE, images.grubs(PXE) | {"prefix": "/grub"}, **more)[0]}


def test_the_words_of_a_variable_are_taken_apart_as_grub_does():
    plain = "inst.repo=http://webrepo/a inst.ks=http://webrepo/k"
    several = one(f"linuxefi /v {plain} $common\ninitrdefi /i", 'set common="ip=dhcp inst.sshd  inst.text"')
    assert several["args"][2:] == ["ip=dhcp", "inst.sshd", "inst.text"] and several["why"] == ""
    assert one(f"linuxefi /v {plain} $extra quiet\ninitrdefi /i", "set extra=")["args"][2:] == ["quiet"]
    assert one(f'linuxefi /v {plain} "$common"\ninitrdefi /i', 'set common="ip=dhcp inst.sshd"')["why"] == "unsafe"          # one word with a blank in it
    whole = one("linuxefi $all\ninitrdefi $files", f'set all="/images/a/vmlinuz {plain}"\nset files="/i /drivers.img"')
    assert (whole["kernel"], whole["ks"], whole["why"], whole["initrd"]) == ("/images/a/vmlinuz", f"http://{PXE}/k", "two_disks", ["/i", "/drivers.img"])
    assert one(f"linuxefi /v {plain} b=$b\ninitrdefi /i", 'set a="1 2"\nset b=$a')["args"][2:] == ["b=1"]          # "set" takes the first of them
    assert one(f"linuxefi /v {plain} $quoted\ninitrdefi /i", "set quoted='$HOME'")["why"] == "variables"
    for blank in ('set tree="a "', 'set tree=" a"', "set tree='a\t'"):               # what stands behind the blank is a word of its own
        assert trees(f"{blank}\nmenuentry 'x' {{ {TREE} }}") == {"x": "variables"}, blank
    # the command itself may stand in a variable, also with the words behind it
    image = one(f"$load {plain}\n$nothing initrdefi /i", 'set load="linuxefi /images/a/vmlinuz"\nset nothing=')
    assert (image["kernel"], image["initrd"], image["why"]) == ("/images/a/vmlinuz", ["/i"], "")


def test_a_brace_ends_a_word_and_a_line_goes_on_inside_quotes_too():
    entry = lambda title, tree, head=" {", tail="}": f"menuentry '{title}'{head} {TREE.replace('$tree', tree)} {tail}\n"
    assert trees(entry("one", "a", "{") + entry("two", "b")) == {"one": "a", "two": "b"}
    assert trees("menuentry 'Boot from the local disk' { exit}\n" + entry("one", "a") + entry("two", "b")) == {"one": "a", "two": "b"}
    found = parse_menu("submenu 'S' {\n" + entry("one", "a", tail="}}") + entry("two", "b"), "webrepo", PXE)[0]
    assert [(image["group"], image["title"], image["why"]) for image in found] == [("S", "one", ""), ("", "two", "")]
    plain = "inst.repo=http://webrepo/a inst.ks=http://webrepo/k"
    for end in ("\n", "\r\n"):
        assert one(f"linuxefi /v {plain} $opts\ninitrdefi /i", f'set opts="ip=dhcp inst.sshd \\{end}   console=ttyS0"')["args"][2:] == ["ip=dhcp", "inst.sshd", "console=ttyS0"]
    assert one(f"linuxefi /v {plain} '{{a}}' \"${{b}}\"\ninitrdefi /i", "set b=c")["args"][2:] == ["{a}", "c"]


def test_a_variable_has_the_value_it_has_at_the_end_of_the_menu():
    """GRUB runs an entry when somebody chooses it, not where it stands."""
    entry = lambda title="x": f"menuentry '{title}' {{ {TREE} }}\n"
    assert trees(f"set tree=9.4\n{entry('one')}set tree=8.10\n{entry('two')}") == {"one": "8.10", "two": "8.10"}
    assert trees(f"set tree=9.4\nmenuentry \"Rocky $tree\" {{ {TREE} }}\nset tree=8.10") == {"Rocky 9.4": "8.10"}          # but its title is made where it stands
    assert trees(f"{entry()}set tree=a") == {"x": "a"}
    assert trees(f"set tree=a\n{entry()}source $prefix/custom.cfg", at="grub/grub.cfg", parts={"grub/custom.cfg": "set tree=b"}) == {"x": "b"}
    assert trees(f"set tree=a\n{entry()}if [ -s /b ]; then set tree=b; fi") == trees(f"set tree=a\n{entry()}load_env") == {"x": "variables"}
    inside = f"set tree=a\nexport tree\nsubmenu 'S' {{\n{entry()}}}\n"
    assert trees(inside) == {"x": "a"} and trees(f"{inside}set tree=b") == {"x": "b"}                 # a submenu is made when it is opened
    assert trees(inside.replace("}\n}", "}\nset tree=c\n}") + "set tree=b") == {"x": "c"}
    assert trees(f"set tree=a\nmenuentry 'More' {{ source /more.cfg }}\nset tree=b", parts={"more.cfg": entry()}) == {"x": "b"}


def test_a_variable_has_the_value_it_has_where_the_entry_stands():
    entry = f"menuentry 'x' {{ {TREE} }}"
    assert trees(f"set tree=a\ntree=b\n{entry}") == {"x": "b"}                    # "set" can be left out
    for lost in ("read tree", "for tree in b c; do echo; done", "regexp --set 1:tree (.*) b", "regexp --set=tree b b", "load_env", "function f { set tree=b; }\nf", "source /other.cfg", "if tree=b; then echo; fi",
                 "if [ -s /b ]; then unset tree; fi", "search --set=tree --file /b", "search.file /b tree"):
        assert trees(f"set tree=a\n{lost}\n{entry}") == {"x": "variables"}, lost
        assert trees(f"{lost}\nset tree=a\n{entry}") == {"x": "a"}, lost          # set anew after it
    for harmless in ("[ -s tree ]", "function f { set tree=b; }", "load_video", "search --set=root --file /b", "if [ -s /b ]; then set other=b; fi", "export tree"):
        assert trees(f"set tree=a\n{harmless}\n{entry}") == {"x": "a"}, harmless
    assert trees(f"set tree=a\nmenuentry 'other' {{ set tree=b; exit }}\n{entry}") == {"x": "a"}
    assert trees("set tree=a\nmenuentry 'x' { source /common.cfg; " + TREE + " }") == {"x": "variables"}


def test_a_condition_leaves_sure_what_every_way_through_it_sets_alike():
    entry = lambda title: f"menuentry '{title}' {{ {TREE} }}\n"
    both = f"if [ -s /x ]; then set tree=a; {entry('there')} else set tree=b; {entry('not there')} fi\n{entry('after')}"
    assert trees(both) == {"there": "variables", "not there": "variables", "after": "variables"}
    assert trees(both.replace("tree=b", "tree=a")) == {"there": "a", "not there": "a", "after": "a"}
    assert trees(f"set tree=a\nif x; then set tree=a; elif y; then {entry('elif')} else {entry('else')} fi") == {"elif": "a", "else": "a"}
    assert trees(f"if x; then set tree=a; elif y; then set tree=a; fi\n{entry('after')}") == {"after": "variables"}            # and neither of them
    server = "if [ -z \"$net_default_server\" ]; then set net_default_server=$pxe_default_server; fi\n"
    image, = parse_menu(server + "menuentry 'x' { linuxefi /v inst.repo=http://$net_default_server/a inst.ks=http://$net_default_server/k; initrdefi /i }", "webrepo", PXE, images.grubs(PXE))[0]
    assert image["why"] == "" and image["repo"] == f"http://{PXE}/a"
    assert trees(f"if x; then menuentry 'one line' {{ set tree=a; {TREE} }}; fi") == {"one line": "a"}


def test_a_menu_that_asks_for_uefi_or_bios_is_read_for_both():
    entry = lambda title, tree="$tree", kernel="/v": f"menuentry '{title}' {{ {TREE.replace('$tree', tree).replace('/v', kernel)} }}\n"

    def kinds(text, **more):
        found = parse_menu(text, "webrepo", PXE, images.grubs(PXE) | {"prefix": "/grub"}, **more)[0]
        assert len({image["id"] for image in found}) == len(found)
        return [(name, image["on"], image["why"] or image["repo"].removeprefix(f"http://{PXE}/")) for image, name in zip(found, images.names_of(found))]
    for asks in ('[ "$grub_platform" = "efi" ]', "[ ${grub_platform} == efi ]", "test x$grub_platform = xefi", "[ ! $grub_platform = pc ]", '[ "$grub_cpu" = x86_64 -a "$grub_platform" = efi ]',
                 "[ $grub_platform = efi -o $grub_platform = other ]", "! [ $grub_platform = pc ]", "! test ! $grub_platform = efi"):
        text = f"if {asks}; then set tree=a; {entry('efi')} else set tree=b; {entry('bios')} fi\n{entry('after')}"
        assert kinds(text) == [("efi", "uefi", "a"), ("after (UEFI)", "uefi", "a"), ("bios", "bios", "b"), ("after (BIOS)", "bios", "b")], asks
    assert kinds("if [ $grub_platform = pc ]; then set tree=b; elif [ $grub_platform = efi ]; then set tree=a; else set tree=c; fi\n" + entry("x")) == [("x (UEFI)", "uefi", "a"), ("x (BIOS)", "bios", "b")]
    # the same image, started in two ways or from two folders of the PXE server, is one
    assert kinds(f"if [ $grub_platform = efi ]; then {entry('x', 'a', '/uefi/v')} else {entry('x', 'a', '/bios/v').replace('linuxefi', 'linux16')} fi") == [("x", "", "a")]
    inside = one("if [ $grub_platform = efi ]; then linuxefi /uefi/v inst.repo=http://webrepo/a inst.ks=http://webrepo/k; initrdefi /uefi/i; else linux16 /bios/v inst.repo=http://webrepo/a inst.ks=http://webrepo/k; initrd16 /bios/i; fi")
    assert (inside["kernel"], inside["initrd"], inside["on"], inside["why"]) == ("/uefi/v", ["/uefi/i"], "", "")
    parts = {"uefi.cfg": f"set tree=a\n{entry('x')}", "bios.cfg": f"set tree=b\n{entry('x')}"}
    text = "if [ $grub_platform = efi ]; then source /uefi.cfg; else source /bios.cfg; fi"
    assert kinds(text, parts=parts) == [("x (UEFI)", "uefi", "a"), ("x (BIOS)", "bios", "b")] and parse_menu(text, "webrepo", PXE)[1] == ["uefi.cfg", "bios.cfg"]
    # a second question changes nothing for those that the first one leaves out
    parts = {"uefi.cfg": entry("x", "a"), "bios.cfg": entry("x", "b")}
    for asks in ("[ $grub_platform = efi -a -f $prefix/uefi.cfg ]", "[ -s /x -a $grub_platform = efi ]", "! [ $grub_platform = pc -o -s /x ]"):
        assert kinds(text.replace("[ $grub_platform = efi ]", asks), parts=parts) == [("x (UEFI)", "uefi", "a"), ("x", "", "b")], asks
    assert kinds(text.replace("[ $grub_platform = efi ]", "[ $grub_platform = efi -o -s /x ]"), parts=parts) == [("x", "", "a"), ("x (BIOS)", "bios", "b")]
    for asks in ("[ ! ( -s /x -a $grub_platform = efi -a -s /y ) ]", "[ $empty $grub_platform = efi ]"):              # not taken apart here
        assert {on for _, on, _ in kinds(text.replace("[ $grub_platform = efi ]", asks), parts=parts)} == {""}, asks
    # what stands behind the end of an entry is not run
    for stop in ("exit", "return", "halt", "if -s /x; then exit; else reboot; fi"):
        assert kinds(f"menuentry 'x' {{ if [ $grub_platform != efi ]; then echo 'only for UEFI'; {stop}; fi; {TREE.replace('$tree', 'a')} }}") == [("x", "uefi", "a")], stop
        assert kinds(f"menuentry 'x' {{ set tree=a; if [ ! -s /x ]; then set tree=b; {stop}; fi; {TREE} }}") == [("x", "", "a")], stop
    assert kinds(f"if [ $grub_platform = pc ]; then exit; fi\n{entry('x', 'a')}") == [("x", "uefi", "a")] and kinds(f"return\n{entry('x', 'a')}") == [("x", "", "a")]
    assert kinds(f"menuentry 'x' {{ if [ $grub_platform = efi ]; then {TREE.replace('$tree', 'a')}; return; fi; {TREE.replace('$tree', 'b')} }}") == [("x (UEFI)", "uefi", "a"), ("x (BIOS)", "bios", "b")]
    # what is never run changes nothing, however deep it lies
    never = "if [ $grub_platform = other ]; then set tree=b; if x; then set tree=c; else set tree=d; fi; submenu 'S' { " + entry("never") + "}; function f { set tree=e; }; fi\n"
    assert kinds(f"set tree=a\n{never}{entry('x')}") == [("x", "", "a")]
    server = compared(parse_menu(f"if [ $grub_platform = efi ]; then {entry('x', 'a')} else {entry('y', 'a')} fi", "webrepo", PXE)[0])
    assert images.identify(reading(installer=["inst.repo=http://webrepo/a", "inst.ks=http://webrepo/k.cfg"]), server)["image"] == "x"          # it starts with UEFI


def test_an_entry_that_only_some_servers_get_is_not_burnt():
    entry = lambda title, tree: f"menuentry '{title}' {{ {TREE.replace('$tree', tree)} }}\n"
    for asks in ('[ "$net_default_mac" = "0c:42:a1:11:22:33" ]', "[ $net_default_ip = 10.0.0.1 ]", "regexp --set=1:n '^opt(.*)' $net_default_hostname", '[ "$grub_platform" = efi -a "$product" = "HP Z2" ]'):
        text = f"if {asks}; then {entry('special', 'b')} else {entry('usual', 'a')} fi\n{entry('all', 'c')}"
        assert trees(text) == {"special": "some", "usual": "a" if "platform" in asks else "some", "all": "c"}, asks         # every BIOS server gets the usual one
        load, other = TREE.replace("$tree", "a"), "echo 'not for this server'"
        why = lambda body, head="": parse_menu(f"{head}\nmenuentry 'x' {{\n{body}\n}}", "webrepo", PXE)[0][0]["why"]               # for a server with UEFI
        assert why(f"if {asks}; then {load}; else {other}; fi") == "some", asks                 # the entry itself asks
        assert why(f"if {asks}; then {other}; fi\n{load}") == why(f"{load}\nif {asks}; then {other}; fi") == "", asks
        for stop in ("exit", "return", "reboot", "if [ -s /x ]; then exit; fi"):
            assert why(f"if {asks}; then {other}; {stop}; fi\n{load}") == "some", (asks, stop)
        assert trees(f"if {asks}; then exit; fi\n{entry('x', 'a')}") == {"x": "a" if "platform" in asks else "some"}, asks
        assert why(f"only\n{load}", f"function only {{ if {asks}; then exit; fi; }}") == "some", asks
        assert trees(f"if {asks}; then submenu 'S' {{ {entry('x', 'a')} }}; source /more.cfg; configfile /menu.cfg; fi", parts={"more.cfg": entry("y", "a"), "menu.cfg": entry("z", "a")}) == {"x": "some", "y": "some", "z": "some"}
        assert trees(f"if {asks}; then {entry('x', 'a')} else {entry('x', 'a')} fi") == {"x": "a" if "platform" in asks else "some"}
        assert trees(f"if {asks}; then {entry('x', 'a')} fi\n{entry('x', 'a')}") == {"x": "a"}
    for asks in ("[ -s /x ]", "loadfont unicode", "[ x$feature_menuentry_id = xy ]", "[ -f $prefix/x ]"):         # the same on every server, whatever it is
        assert trees(f"if {asks}; then {entry('x', 'a')} fi") == {"x": "a"}, asks


def test_a_condition_is_not_decided_with_a_value_that_grub_changes():
    ks = "linuxefi /v inst.repo=http://webrepo/a inst.ks=http://webrepo/$ks\ninitrdefi /i"
    entry, which = f"\nmenuentry 'x' {{ {ks} }}", 'if [ "$new" = 1 ]; then set ks=new; else set ks=old; fi'

    def said(text, **more):
        return {image["why"] or image["ks"].rpartition("/")[2] for image in parse_menu(text, "webrepo", PXE, images.grubs(PXE) | {"prefix": "/grub"}, **more)[0]}
    # the words that stand behind the title of an entry, and those a function is called with
    for value in ('"$2"', "$2", "${2}", '"$#"', "$@"):
        assert said(f"menuentry 'x' '9.4' {{ if [ {value} = 9.4 ]; then set ks=new; else set ks=old; fi; {ks} }}") == {"variables"}, value
        assert said(f"menuentry 'x' '9.4' {{ set v={value}; if [ \"$v\" = 9.4 ]; then set ks=new; else set ks=old; fi; {ks} }}") == {"variables"}, value
    # a loop runs several times, each with what the time before left
    for loop in ("for v in 1 2; do {}; done", "while x; do {}; done", "until [ $grub_platform = efi ]; do {}; done"):
        state = 'if [ "$first" = 1 ]; then set first=0; else set ks=b; fi'
        assert said("set ks=a\nset first=1\n" + loop.format(state) + entry) == {"variables"}, loop
        assert said("set ks=a\nset next=a\n" + loop.format("set ks=$next; set next=b") + entry) == {"variables"}, loop
        assert said("set ks=a\nset next=a\n" + loop.format(f"echo $next; {state.replace('ks=b', 'c=b')}") + entry) == {"a"}, loop         # and leaves alone what it does not set
        assert said("set ks=a\n" + loop.format("load_env") + entry) == said("set ks=a\n" + loop.format("set ks=b; set ks=a") + entry.replace("$ks", "$ks$other")) == {"variables"}, loop
        assert said("set ks=a\n" + loop.format("set ks=b; set ks=a") + entry) == {"a"}, loop
    assert said(f"menuentry 'x' {{ set ks=a; for v in 1 2; do {ks}; set ks=b; done }}") == {"variables"}
    # what a function runs, also one that is only made known after it, and what is asked after "if"
    for text in ("function f { source /new.cfg; }\nf", "function f { g; }\nfunction g { load_env; }\nf", "function f { if source /new.cfg; then echo; fi; }\nf", "function f { eval $x; f; }\nf", "if source /new.cfg; then echo; fi",
                 "if ! load_env; then echo; fi", "function f { g; }\nfunction g { set new=1; f; }\nf", "function f { if read new; then echo; fi; }\nf", "increment new"):
        assert said(f"set new=0\n{text}\n{which}{entry}", parts={"new.cfg": "set new=1"}) == {"variables"}, text
    assert said(f"set new=0\nfunction f {{ set other=1; g; }}\nfunction g {{ echo; }}\nf\n{which}{entry}") == {"old"}


def test_a_condition_is_read_as_grub_reads_it():
    entry = lambda title: f"menuentry '{title}' {{ {TREE.replace('$tree', 'a')} }}\n"
    asked = lambda asks, head="set new=\nset v=8\nset two='a b'": trees(f"{head}\n{asks} {entry('then')} else {entry('else')} fi")
    for asks in ("true", "[ x$new = x ]", '[ -z "$new" ]', '[ ! "$new" ]', '[ "$v" ]', "[ $v -ge 8 ]", "[ 10 -gt 9 ]", "[ $v -ne 9 -a $v -lt 9 ]", "! false", "test $v -le 8"):
        assert asked(f"if {asks}; then") == {"then": "a"} and asked(f"if ! {asks}; then" if asks[0] != "!" else "if false; then") == {"else": "a"}, asks
    # all of it is known, and yet it is not a condition that is read here
    for asks in ("[ $new = 1 ]", "[ $two = a ]", "[ $v -ge 9x ]", "[ 010 -eq 8 ]", "[ $v -pgt 7 ]", "[ ( x = x ) ]", "[ ]"):
        assert asked(f"if {asks}; then") == {"then": "some", "else": "some"}, asks
    # it may stand on lines of its own, and be more than one command: the last one counts
    assert asked("if\n  [ x$new = x1 ]\nthen") == asked("if # which one\n\n  [ x$new = x1 ]; then") == {"else": "a"}
    for asks in ("if\n  [ $net_default_mac = aa ]\nthen", "if insmod test; [ $net_default_mac = aa ]; then", "if true\nfalse\nthen", "if false; then echo; elif true; [ $net_default_mac = aa ]; then"):
        assert asked(asks) == {"then": "some", "else": "some"}, asks


def test_a_name_that_is_made_on_the_way_may_be_any_variable():
    entry = f"\nmenuentry 'x' {{ {TREE} }}"
    for sets in ('function choose { set $1="$2"; }\nchoose tree b', 'function choose { set "$1=$2"; }\nfunction g { choose tree b; }\ng', "for v in ee x; do set tr$v=b; done", "for v in tree x; do set $v=b; done",
                 "read v\n$v=b", "read v\nset $v", 'eval "set tree=b"', "function f { eval $1; }\nf tree=b", "$unknown tree=b", "if [ -s /x ]; then set v=tree; else set v=x; fi\n$v=b"):
        assert trees(f"set tree=a\n{sets}{entry}") == {"x": "variables"}, sets
        assert trees(f"{sets}\nset tree=a{entry}") == {"x": "a"}, sets                  # set anew after it
    for sets in ("$v=b", "set $v=b", 'set "${v}=b"', "$does tree=b", "$whole"):
        assert trees(f"set tree=a\nset v=tree\nset does=set\nset whole='set tree=b'\n{sets}{entry}") == {"x": "b"}, sets


def test_what_is_not_followed_may_name_another_server_too():
    entry = "\nmenuentry 'x' { linuxefi /v inst.repo=http://$net_default_server/a inst.ks=http://${net_default_server}/k; initrdefi /i }"

    def said(text, **more):
        image, = parse_menu(text + entry, "webrepo", PXE, images.grubs(PXE) | {"prefix": "/grub"}, **more)[0]
        return image["why"] or image["repo"]
    for text in ("source /new.cfg", "function f { source /new.cfg; }\nf", "if source /new.cfg; then echo; fi", "set does=source\n$does /new.cfg", "function choose { set $1=$2; }\nchoose net_default_server 10.0.0.5"):
        assert said(text) == "variables", text
    assert said("source /new.cfg", parts={"new.cfg": "set net_default_server=10.0.0.5"}) == said("pxe_default_server=10.0.0.5") == "http://10.0.0.5/a"            # one variable with two names
    for text in ("", "source /new.cfg", "load_env", "function f { set other=b; }\nf", "set net_default_mac=aa"):
        assert said(text, parts={"new.cfg": "set other=b"}) == f"http://{PXE}/a", text


def test_a_line_that_is_commented_out_belongs_to_no_command():
    plain = "linuxefi /v inst.repo=http://webrepo/a inst.ks=http://webrepo/k"
    for end in ("\n", "\r\n"):
        image = one(f"{plain} \\{end}# console=ttyS1 \\{end}#{end}  POSTFILE=p.sh{end}initrdefi /i")
        assert (image["args"][2:], image["initrd"], image["why"]) == (["POSTFILE=p.sh"], ["/i"], "")
    assert one(f"{plain} \\\n # console=ttyS1 \\\n  POSTFILE=p.sh\ninitrdefi /i")["args"][2:] == []                       # an indented one ends it


def test_an_entry_that_starts_its_installer_in_a_way_that_is_not_followed_is_named():
    load = "linuxefi /v/$1 inst.repo=http://webrepo/$1 inst.ks=http://webrepo/$2\ninitrdefi /i"
    left = lambda text, **more: [[image["title"] for image in found] if n == 0 else found for n, found in enumerate(parse_menu(text, "webrepo", PXE, **more)) if n != 1]
    start = f"function start {{ {load} }}\n"
    assert left(f"{start}menuentry 'Rocky' {{ start r94 r94.cfg }}") == left(f"{start}function go {{ start $1 $1; }}\nmenuentry 'Rocky' {{ if go r94; then boot; fi }}") == [[], ["Rocky"]]
    assert left(f"{start}function add {{ menuentry \"$1\" {{ start $2 $3 }}; }}\nadd 'Rocky 9.4' r94 r94.cfg\nadd RHEL r9 r9.cfg") == [[], ["add Rocky 9.4 r94 r94.cfg", "add RHEL r9 r9.cfg"]]
    plain = load.replace("$1", "a").replace("$2", "k")
    for command in ("source", "configfile"):
        assert left(f"menuentry 'Rocky' {{ {command} /r94.cfg }}", parts={"r94.cfg": plain}) == [[], ["Rocky"]], command
        assert left(f"menuentry 'More' {{ {command} /more.cfg }}", parts={"more.cfg": f"menuentry 'Rocky' {{ {plain} }}"}) == [["Rocky"], []], command
    assert one(f"if {plain.replace(chr(10), '; then ')}; fi")["why"] == ""
    arguments = plain.partition(" ")[2].replace("initrdefi", "$second")
    for first in ("read suffix\nset second=initrd", "set second=initrd"):                 # a command that nobody can tell, or none at all
        assert left(f"{first}\nmenuentry 'Rocky' {{ linux$suffix {arguments} }}".replace("linux$suffix", "$suffix" if "read" not in first else "linux$suffix")) == [[], ["Rocky"]], first
    assert left(f"read all\nmenuentry 'Rocky' {{ eval \"$all\" }}") == left("read all\nmenuentry 'Rocky' { $all }") == [[], ["Rocky"]]
    both = f"submenu 'A' {{ menuentry 'Rocky' {{ {plain} }} }}\nsubmenu 'B' {{ menuentry 'Rocky' {{ start r94 r94.cfg }} }}"
    assert left(start + both) == [["Rocky"], ["Rocky"]] and left(start + both.replace("'B'", "'A'")) == [["Rocky"], []]             # one of this name is there
    for more in ("start b k", "eval $x", "source /b.cfg"):         # whatever it starts comes after the entry's own
        assert one(f"{plain}\n{more}", start)["why"] == "variables", more
    assert one(f"load_video\n{plain}", "function load_video { insmod all_video; }")["why"] == one(f"source /b.cfg\n{plain}")["why"] == ""


def test_what_a_submenu_sets_stays_there_and_it_sees_what_was_exported():
    text = f"set tree=a\nexport tree\nsubmenu 'Nightly' {{ set tree=nightly; menuentry 'inside' {{ {TREE} }} }}\nmenuentry 'after' {{ {TREE} }}"
    assert trees(text) == {"inside": "nightly", "after": "a"}
    assert trees(text.replace("set tree=nightly; ", "")) == {"inside": "a", "after": "a"}
    assert trees(text.replace("set tree=nightly; ", "").replace("export tree", "")) == {"inside": "variables", "after": "a"}
    for lost in ("export tree\nunset tree\nset tree=a", "export tree\nfunction f { unset tree; }\nf\nset tree=a", "if [ -s /b ]; then export tree; fi", "export tree\nif [ -s /b ]; then unset tree; set tree=a; fi"):              # exported no more, or perhaps not
        assert trees(text.replace("set tree=nightly; ", "").replace("export tree", lost)) == {"inside": "variables", "after": "a"}, lost


def test_the_files_of_a_menu_are_read_where_they_are_named():
    entry = lambda title: f"menuentry '{title}' {{ {TREE} }}\n"
    text = (f"set tree=a\nsource $prefix/values.cfg\n{entry('main')}menuentry 'More' {{ set tree=c; export tree; configfile $prefix/more.cfg }}\n"
            f"menuentry 'Hidden' {{ configfile /more.cfg }}\nsubmenu 'Sub' {{ source ${{config_directory}}/sub.cfg }}")
    parts = {"grub/values.cfg": "set tree=$tree/9", "grub/more.cfg": f"{entry('more')}menuentry 'Back' {{ configfile $prefix/grub.cfg }}", "more.cfg": entry("hidden"), "grub/sub.cfg": f"set tree=d\n{entry('sub')}"}
    assert parse_menu(text, "webrepo", PXE, {"prefix": "/grub"}, None, "grub/grub.cfg")[1] == ["grub/values.cfg", "grub/more.cfg", "more.cfg", "grub/sub.cfg"]
    assert trees(text, at="grub/grub.cfg") == {"main": "variables"}                 # until the file is there nobody knows what it sets
    assert trees(text, at="grub/grub.cfg", parts=parts) == {"main": "a/9", "sub": "d", "more": "c", "hidden": "variables"}
    found = parse_menu(text, "webrepo", PXE, {"prefix": "/grub"}, parts, "grub/grub.cfg")
    assert [(image["group"], image["title"]) for image in found[0]] == [("", "main"), ("Sub", "sub"), ("More", "more"), ("Hidden", "hidden")] and found[1][-1] == "grub/grub.cfg"
    # menus that all lead to each other, and a file that names itself
    round_about = {f"{n}.cfg": f"{entry(f'in {n}')}" + "".join(f"menuentry 'To {m}' {{ configfile /{m}.cfg }}\n" for m in range(12)) for n in range(12)}
    start = time.monotonic()
    assert len(trees("set tree=a\nexport tree\nconfigfile /0.cfg", parts=round_about)) == 12 and time.monotonic() - start < 5
    assert trees(f"source /self.cfg\n{entry('x')}", parts={"self.cfg": "set tree=a\nsource /self.cfg"}) == {"x": "variables"}


def test_what_a_menu_sets_under_a_condition_is_not_known_here():
    linux = "linuxefi $root/vmlinuz inst.repo=http://webrepo/$tree inst.ks=http://webrepo/k.cfg\ninitrdefi $root/initrd.img"
    plain = one(linux, "set root=/images/a\nset tree=a")
    assert plain["why"] == "" and plain["repo"] == f"http://{PXE}/a" and plain["kernel"] == "/images/a/vmlinuz" and plain["initrd"] == ["/images/a/initrd.img"]
    for head in ("set tree=a\nif [ $net_default_mac = aa ]; then set tree=b; fi", "set tree=a\nfor n in 1 2; do set tree=b; done", "if [ -s /x ]; then set other=b; fi\nset tree=$other"):
        assert one(linux, head)["why"] == "variables", head
    assert one(linux, "if [ -s /x ]; then set tree=b; fi\nset tree=a")["why"] == ""           # set anew after it
    assert one(f"if [ $net_default_mac = aa ]; then set tree=b; fi\n{linux}", "set tree=a")["why"] == "variables"
    # where the installer's files lie on the PXE server is only the second way to them: the repository has them too
    moved = one(linux, "set tree=a\nif [ -s /x ]; then set root=/images/b; fi")
    assert (moved["why"], moved["kernel"], moved["initrd"]) == ("", "", [])


def test_an_entry_with_two_kernels_or_two_first_disks_is_not_burnt():
    same = "inst.repo=http://webrepo/a inst.ks=http://webrepo/k"
    assert one(f"if [ -s /x ]; then linuxefi /v {same}; else linux /w {same}; fi\ninitrd /i")["why"] == ""       # the same installer, started in two ways
    assert one(f"if [ -s /x ]; then linuxefi /v {same}; else linux /v {same} text; fi\ninitrd /i")["why"] == "variables"
    two = one(f"linuxefi /v {same}\ninitrdefi /i /drivers.img")
    assert two["why"] == "two_disks" and two["initrd"] == ["/i", "/drivers.img"]
    by_card = one(f"linuxefi /v {same}\nif [ $net_default_mac = aa ]; then initrdefi /new.img; else initrdefi /i; fi")
    assert by_card["why"] == "variables"
    pair = one(f"if [ -s /x ]; then linuxefi /a/v {same}; initrdefi /a/i; else linux /b/v {same}; initrd /b/i; fi")
    assert (pair["why"], pair["kernel"], pair["initrd"]) == ("", "/a/v", ["/a/i"])                   # never one of each
    whole = f'set all="/v {same} a=1"\nif [ -s /x ]; then set all="/v {same} a=2"; fi'
    assert one("linuxefi $all\ninitrdefi /i", whole)["why"] == "variables"
    assert one("linuxefi /v inst.repo=http://webrepo/a inst.ks=http://webrepo/ks/$net_default_mac.cfg\ninitrdefi /i")["why"] == "variables"


def test_the_old_name_is_found_wherever_it_stands_and_only_that_name():
    image = one("linuxefi /v inst.repo=http://webrepo/a inst.ks=http://webrepo.lab.example/k POSTFILE=http://webrepo/p inst.updates=nfs:webrepo:/u inst.syslog=WEBREPO:514 "
                "a=http://webrepo2/x b=http://my-webrepo/x c=http://webrepo-old/x\ninitrdefi /i")
    assert image["changed"] == 2 and image["left"] == ["POSTFILE", "inst.updates", "inst.syslog"]


def test_an_argument_is_shown_without_what_may_be_a_password():
    said = lambda argument: images.told_argument(argument)
    assert [said(word) for word in ("quiet", "ip=dhcp", "inst.lang=en_US", "inst.keymap=us", "POSTFILE=http://me:hunter2@webrepo/p.sh?token=hunter2")] == [
        "quiet", "ip=dhcp", "inst.lang=en_US", "inst.keymap=us", "POSTFILE=http://webrepo/p.sh?(hidden)"]
    assert [said(word) for word in ("inst.vncpassword=hunter2", "ROOT_PW=hunter2", "API_TOKEN=hunter2", "SSHKEY=hunter2")] == [
        "inst.vncpassword=(hidden)", "ROOT_PW=(hidden)", "API_TOKEN=(hidden)", "SSHKEY=(hidden)"]


def test_a_menu_that_an_earlier_version_read_is_shown_and_not_burnt():
    kept = [{**image, "why": ""} for image in menu()[:1]] + menu()[2:3]
    row = lambda **more: SimpleNamespace(menu_json=json.dumps({"images": kept, "others": ["Ubuntu"], **more}))
    assert [image["why"] for image in images.images_of(row())] == ["older", "older"] and images.images_of(row(), "others") == ["Ubuntu"]
    assert [image["why"] for image in images.images_of(row(version=images.MENU_VERSION))] == ["", "no_kickstart"]
    assert images.images_of(SimpleNamespace(menu_json="")) == images.images_of(None) == []


@pytest.mark.parametrize("arguments,why", [
    ("inst.repo=http://webrepo/a inst.ks=http://webrepo/k `reboot`", "unsafe"), ("inst.repo=http://webrepo/a inst.ks=http://webrepo/k \"a'b\"", "unsafe"),
    ("inst.repo=http://webrepo/a inst.ks=http://webrepo/k 'a b'", "unsafe"), ("inst.repo=nfs:webrepo:/a inst.ks=http://webrepo/k", "address"), ("inst.repo=http://webrepo/a inst.ks=nfs:webrepo:/k", "address"),
    ("inst.ks=http://webrepo/k", "address"), ("inst.repo=http://webrepo/a inst.ks=http://webrepo/k x=$secret", "variables"), ("inst.repo=http://webrepo/a inst.ks=http://user:pw@webrepo/k", "address")])
def test_an_entry_that_is_not_plain_is_shown_all_the_same(arguments, why):
    image, = parse_menu(f"menuentry 'x' {{\n linux /v {arguments}\n initrd /i\n}}", "webrepo", PXE)[0]
    assert image["title"] == "x" and image["why"] == why


def test_a_menu_that_is_split_over_files_and_one_that_is_nonsense():
    text = "source $prefix/more.cfg\nmenuentry 'Rocky' { configfile /rocky/grub.cfg }\nsubmenu 'All' { source ${config_directory}/all.cfg\n }"
    assert parse_menu(text, "webrepo", PXE, {"prefix": "/grub"})[1] == ["grub/more.cfg", "rocky/grub.cfg"]           # a pasted one lies nowhere
    for nonsense in ("", "}" * 50, "{" * 50, "menuentry", "menuentry 'x' {", "menuentry 'x' { linux", "'" * 9, '"' * 9, "\\", "$", "${", "menuentry 'a' { linux /v inst.ks=", "\0x\0 \0", "set a=\nset =b\nset",
                     "if a; then b; else c; done", "for a in b; do c; fi; done; fi", "if; then; fi", "if", "while true; do", "elif a; then b", "then else do", "set v=\n$v", "function f { $v; }\nf"):
        parse_menu(nonsense, "webrepo", PXE)
    big = "menuentry 'x' { linux /v inst.repo=http://a/b inst.ks=http://a/c }\n" * 9000
    start = time.monotonic()
    assert len(parse_menu(big, "webrepo", PXE)[0]) == 1 and time.monotonic() - start < 10
    start = time.monotonic()
    for endless in ("x" * 300_000, "'" + "x" * 300_000, '"' + "x" * 300_000):
        assert parse_menu(endless, "webrepo", PXE)[0] == []
    assert time.monotonic() - start < 2


async def test_a_text_whose_braces_never_end_is_no_menu():
    assert await images.parsed("submenu 'a' {\n" * 5000) == ([], [], [])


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
    asked, silent = [], set()

    async def fetch(path, also=()):
        asked.append(path)
        if path in silent or path not in files:
            raise MenuError("no_answer" if path in silent else "no_file")
        return files[path]
    monkeypatch.setattr(images, "ways", lambda server, through=None: [("tftp", fetch)])
    monkeypatch.setattr(images, "repo_hosts", lambda: ("webrepo", PXE))

    async def why(path=""):
        with pytest.raises(MenuError) as error:
            await images.load_menu(PXE, path)
        return error.value.code
    found, where, others = await images.load_menu(PXE)
    assert [image["title"] for image in found][0] == "Rocky 9.4 lab image" and where == "tftp:grub/grub.cfg" and others == []
    assert asked == ["grub.cfg", "grub/grub.cfg", "grub/rhel.cfg", "missing.cfg"]
    assert await why("other.cfg") == "no_file"
    files["grub.cfg"] = b"menuentry 'Ubuntu' { linux /casper/vmlinuz autoinstall }"          # a menu without an image lies in the first place
    assert (await images.load_menu(PXE))[1] == "tftp:grub/grub.cfg" and await why("grub.cfg") == "no_images"
    silent.add("grub/rhel.cfg")
    assert await why() == "no_images" and await why("grub/grub.cfg") == "no_part"       # never a part of a menu in the place of the whole
    files.clear()
    assert await why() == "no_file"


async def test_a_web_server_that_has_no_menu_does_not_mean_that_the_pxe_server_answered(monkeypatch):
    async def tftp(path, also=()):
        raise MenuError("no_answer")

    async def http(path, also=()):
        raise MenuError("no_file")
    monkeypatch.setattr(images, "ways", lambda server, through=None: [("tftp", tftp), ("http", http)])
    with pytest.raises(MenuError) as error:
        await images.load_menu(PXE)
    assert error.value.code == "no_answer"


async def test_a_vm_without_a_way_to_the_pxe_server_reads_the_menu_over_a_server(monkeypatch):
    import base64
    monkeypatch.setattr(images, "repo_hosts", lambda: ("webrepo", PXE))
    parts = b"".join(b"source /parts/%d.cfg\n" % n for n in range(12))
    has = {"b": {"grub.cfg": MENU.encode() + parts, "menus/lab.cfg": MENU.encode(), **{f"parts/{n}.cfg": entry(f"Part {n}", f"p{n}", f"p{n}.cfg").encode() for n in range(12)}}, "far": {}, "none": {}}
    codes, sent = {"b": ("0", "7"), "far": ("28", "28"), "none": ("68", "22")}, []

    async def ask(server, config, known, networks, script, seconds):
        key = server["key"]
        sent.append(key)
        if key not in has:
            raise CheckFailure("unreachable")
        mark = re.search(r"@@lm-fetch (\w+) begin", script)[1]
        paths = re.search(r"PATHS='?([^'\n]+)'?\n", script)[1].split()
        return "\n".join([f"@@lm-fetch {mark} begin", *(f"@curl {way} {code}" for way, code in zip(("tftp", "http"), codes[key])),
                          *(f"@file {path}\n{base64.encodebytes(has[key].get(path, b'')).decode()}" for path in paths), f"@@lm-fetch {mark} end", ""])
    monkeypatch.setattr(server_use, "ask", ask)

    async def silent(path, also=()):
        raise MenuError("no_answer")

    async def menu_over(*keys, path=""):
        through = images.over_servers(PXE, [{"key": key} for key in keys], {}, [], [])
        monkeypatch.setattr(images, "ways", lambda server, _=None: [("tftp", silent), ("server", through)])
        return await images.load_menu(PXE, path, through)

    async def why(*keys, path=""):
        with pytest.raises(MenuError) as error:
            await menu_over(*keys, path=path)
        return error.value.code
    found, where, _ = await menu_over("a", "far", "none", "b")
    assert len(found) == 17 and where == "server:grub.cfg" and sent == ["a", "far", "none", "b", "b"]        # the twelve parts with one sign-in
    sent.clear()
    assert (await menu_over("far", "b", path="menus/lab.cfg"))[1] == "server:menus/lab.cfg" and sent == ["far", "b"]        # an Admin's own place too
    assert [await why("a"), await why("far"), await why("far", "none"), await why("far", path="x.cfg"), await why("b", path="x.cfg")] == ["no_answer", "no_answer", "no_file", "no_answer", "no_file"]


async def test_the_certificates_are_read_once_and_not_for_every_file(monkeypatch):
    read, real = [], images.ssl.create_default_context
    monkeypatch.setattr(images, "_certificates", None)
    monkeypatch.setattr(images.ssl, "create_default_context", lambda **options: read.append(options) or real(**options))
    for _ in range(3):
        with pytest.raises(MenuError):
            await images.web_get("http://127.0.0.1:9/ks/a.cfg", timeout=0.2)
    assert len(read) == 1


async def test_a_file_comes_over_http_from_exactly_that_address():
    async def serve(reader, writer):
        path = (await reader.readuntil(b"\r\n\r\n")).split()[1].decode()
        status, more, body = {"/grub/grub.cfg": ("200 OK", "", MENU.encode()), "/moved": ("302 Found", "Location: /grub/grub.cfg\r\n", b""), "/big": ("200 OK", "", b"x" * 5000)}.get(path, ("404 Not Found", "", b"no such page"))
        writer.write(f"HTTP/1.1 {status}\r\n{more}Content-Length: {len(body)}\r\nConnection: close\r\n\r\n".encode() + body)
        await writer.drain()
        writer.close()
    server = await asyncio.start_server(serve, "127.0.0.1", 0)
    at = f"http://127.0.0.1:{server.sockets[0].getsockname()[1]}"

    async def why(path, **options):
        with pytest.raises(MenuError) as error:
            await images.web_get(at + path, **options)
        return error.value.code
    try:
        assert await images.web_get(f"{at}/grub/grub.cfg") == MENU.encode()
        assert [await why("/other.cfg"), await why("/moved"), await why("/big", limit=4000)] == ["no_file", "no_file", "too_large"]
    finally:
        server.close()
    await server.wait_closed()
    assert await why("/grub/grub.cfg") == "no_answer"


async def test_the_checksum_of_a_kickstart_file_stays_while_the_web_server_is_away(lab, monkeypatch):
    files = {"/ks/rocky94-lab.cfg": b"one"}

    async def web_get(url, *args, **options):
        if not files:
            raise MenuError("no_answer")
        return files.get(url.removeprefix(f"http://{PXE}"), b"other")
    monkeypatch.setattr(images, "web_get", web_get)
    await images.refresh_menu()
    files.clear()
    await images.refresh_menu()
    async with lab.factory() as db:
        assert images.images_of(await images.state(db))[0]["ks_sha"] == images.hashlib.sha256(b"one").hexdigest()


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
                                             "ROOT_PASSWORD=hunter2 AUTH=hunter2 inst.vncpassword=hunter2 NOTE=http://webrepo/n?token=hunter2 quiet\n00:00:02 Command line: second\n")
    text = machine.run(images.SCRIPT.replace("MARK", MARK))
    assert "hunter2" not in text
    said = parse(text, MARK)
    assert (said["os"], said["disk"], said["machine"], said["hardware"], said["since"], said["host"]) == ("Rocky Linux 9.4", "root-uuid", "0123abcd", HARDWARE, 1790000000, "opt12")
    assert abs(said["installed"] - time.time()) < 60 and not said["installing"]
    assert said["told"] and said["installer"] == ["BOOT_IMAGE=/images/v", "inst.repo=http://webrepo/rocky", "inst.ks=http://webrepo/a.cfg", "POSTFILE=http://webrepo/p.sh", images.unasked("NOTE=http://webrepo/n?token=hunter2")]
    assert said["kickstarts"][0]["from"] == [{"kind": "url", "url": "http://webrepo/rocky"}] and said["boot"]["mode"] == "uefi" and said["boot"]["first"] == "0001"
    machine.write("root/anaconda-ks.cfg", "url --url=http://me:p@hunter2@webrepo/rocky\n")          # a password with an "@" in it
    machine.write("var/log/anaconda/syslog", "00:00:01 kernel:Command line: BOOT_IMAGE=/images/v inst.ks=http://me:p@hunter2@webrepo/a.cfg quiet\n")
    text = machine.run(images.SCRIPT.replace("MARK", MARK))
    said = parse(text, MARK)
    assert "hunter2" not in text and said["installer"][1] == "inst.ks=http://webrepo/a.cfg" == images.unasked("inst.ks=http://me:p@hunter2@webrepo/a.cfg")
    assert said["kickstarts"][0]["from"][0]["url"] == "http://webrepo/rocky" == images.address_only("http://me:p@hunter2@webrepo/rocky")
    machine.write("proc/cmdline", "BOOT_IMAGE=x inst.ks=http://webrepo/hunter2\n")
    machine.write("root/anaconda-ks.cfg", "url --url=http://webrepo/rocky?token=hunter2 --proxy=me:hunter2@proxy:3128\nnfs --server=webrepo --dir=/x --opts=password=hunter2\n")
    machine.write("var/log/anaconda/syslog", "00:00:01 kernel:Command line: BOOT_IMAGE=/images/v quiet\n")
    text = machine.run(images.SCRIPT.replace("MARK", MARK))
    said = parse(text, MARK)
    assert said["installing"] and "hunter2" not in text and said["told"] and said["installer"] == ["BOOT_IMAGE=/images/v"] and said["kickstarts"][0]["from"][0]["url"] == "http://webrepo/rocky"
    machine.write("var/log/anaconda/syslog", "nothing of a start\n")
    assert not parse(machine.run(images.SCRIPT.replace("MARK", MARK)), MARK)["told"]


@pytest.mark.parametrize("script, more", [(images.SCRIPT, "|curl"), (images.FETCH, "")])
def test_the_scripts_only_read(script, more):
    code = re.sub(r"'[^']*'", "''", script)
    assert not re.search(rf"\b(rm|mv|cp|tee|touch|mkdir|kill|pkill|chmod|chown|dd|systemctl|reboot|shutdown|sudo|wget|sh|bash|eval{more})\b", code)
    assert set(re.findall(r">+\s*(\S+)", code)) <= {"/dev/null;", "/dev/null"} and script.isascii()
    assert set(re.findall(r"-(?:o|T|d|F|X)\b *(\S*)", " ".join(re.findall(r"curl [^|;)]*", code)))) <= {"/dev/null"}          # it fetches, and keeps nothing


@needs_shell
@pytest.mark.parametrize("tftp, http, code, asked", [
    ("exit 28", "cat", None, 1),                # a firewall drops the answers of TFTP: that is waited for once, not for every place
    ("cat", "exit 7", None, 5),
    ("exit 68", "exit 22", "no_file", 5),       # TFTP itself says that there is no such file
    ("exit 28", "exit 22", "no_answer", 1),     # any web server says that it has no such page
    ("exit 127", "exit 127", "no_answer", 1),   # no curl there
])
async def test_a_server_fetches_the_menu_the_way_that_answers(machine, monkeypatch, tftp, http, code, asked):
    machine.write("menu", MENU)
    here = subprocess.run([shutil.which("sh"), "-c", 'cd "$1" && pwd', "sh", machine.root.as_posix()], capture_output=True, text=True).stdout.strip()
    curl = 'echo "$*" >> "%s/log"\ncase "$*" in *grub/grub.cfg) has=1;; *) has=;; esac\nway() { if [ "$1" != cat ]; then "$@"; elif [ -n "$has" ]; then cat "%s/menu"; else exit 22; fi; }\ncase "$*" in *tftp://*) way %s;; *) way %s;; esac' % (here, here, tftp, http)
    machine.write("bin/curl", f"#!/bin/sh\n{curl}\n")
    (machine.root / "bin" / "curl").chmod(0o755)
    monkeypatch.setattr(images, "PLACES", ("grub.cfg", "grub/grub.cfg", "boot/grub/grub.cfg", "uefi/grub.cfg"))

    async def ask(server, config, known, networks, script, seconds):
        return await asyncio.to_thread(machine.run, script)
    monkeypatch.setattr(server_use, "ask", ask)
    fetch = images.over_servers(PXE, [{"key": "opt12"}], {}, [], [])
    if code:
        with pytest.raises(MenuError) as error:
            await fetch("grub.cfg")
        assert error.value.code == code
    else:
        assert await fetch("grub/grub.cfg") == MENU.encode()
    sent = (machine.root / "log").read_text(encoding="ascii").splitlines()
    assert len([line for line in sent if "tftp://" in line]) == asked and all(f"//{PXE}/" in line for line in sent)


# ── through the site ──────────────────────────────────────────────────────────────────

@pytest.fixture
async def lab(api, monkeypatch):  # noqa: F811
    """The site with four servers; what each of them answers stands in lab.answers (what answer() takes, or the reason of a
    failure). lab.files: the PXE server's own files, None while it does not answer this VM."""
    monkeypatch.setattr(images, "AsyncSessionLocal", api.factory)
    for module in (images, server_use, routes):
        monkeypatch.setattr(module, "get_settings", lambda: SimpleNamespace(pxe_old_repo_host="webrepo", pxe_new_repo_host=PXE, **vars(api.settings)))
    monkeypatch.setattr(images, "_reads", {})
    monkeypatch.setattr(images, "_menu_reading", None)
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
    yield SimpleNamespace(**vars(api), answers=answers, files=files, asked=asked, recorded=recorded, hidden=hidden)
    # A reading that goes on after its loop was stopped ends here: one that is thrown away half done breaks the test that runs then.
    left = [task for task in (*images._reads.values(), images._menu_reading) if task is not None and task.get_loop() is asyncio.get_running_loop()]
    await asyncio.gather(*left, return_exceptions=True)


def get(client):
    response = client.get("/api/server-images")
    assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
    return response.json()


def menu_of(client):
    """The menu as the pages see it once it was read."""
    for _ in range(200):
        found = get(client)["menu"]
        if not found["reading"]:
            return found
        time.sleep(0.02)
    raise AssertionError("the menu is still being read")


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
    assert (local["repo"], local["kickstart"], local["serial"], local["model"], local["boot"]) == (f"http://{PXE}/rocky/9.4/BaseOS/x86_64/os", f"http://{PXE}/ks/rocky94-lab.cfg", "CZC0123ABC", "HP Z2 Tower G4 Workstation", "uefi")
    assert [(nic["name"], nic["mac"], nic["switch"], nic["port"]) for nic in local["nics"]][0] == ("eno1", "f4:39:09:01:02:03", "sw-mgmt-3", "ge-0/0/14")
    assert (other["image"], other["how"], other["several"]) == ("Ubuntu 24.04 LTS", "system", [])
    assert {key: said["servers"][key]["reason"] for key in ("opt13", "opt14")} == {"opt13": "auth_failed", "opt14": "unreachable"}
    assert [image["title"] for image in said["menu"]["images"]][:2] == ["Rocky 9.4 lab image", "RHEL 8.10 bring-up"] and said["menu"]["from"] == "tftp:grub/grub.cfg" and said["menu"]["error"] == ""
    assert not {"kernel", "initrd", "ks_sha"} & set(said["menu"]["images"][0]) and said["menu"]["images"][0]["files"] == ["images/rocky94/vmlinuz", "images/rocky94/initrd.img"]
    assert said["menu"]["images"][0]["args"] == ["ip=dhcp", f"inst.repo=http://{PXE}/rocky/9.4/BaseOS/x86_64/os", f"inst.ks=http://{PXE}/ks/rocky94-lab.cfg", "POSTFILE=http://webrepo/post/lab-post.sh", "quiet"]
    assert local["seen"] == images.seen_of(reading()) and re.fullmatch(r"[0-9a-f]{12}", local["seen"]) and local["assigned"] is None


async def test_an_operator_is_told_to_whom_a_server_is_assigned_as_a_burn_will_see_it(lab):
    async with lab.factory() as db:
        db.add(ServerAssignment(server_key="opt12", name="Dana Levi", since="2026-12-29"))
        await db.commit()
        rev = (await assignment_map(db))["opt12"]["rev"]
    with browser(lab, "operator") as client:
        said = get(client)["servers"]
    assert said["opt12"]["assigned"] == {"name": "Dana Levi", "rev": rev} and said["opt13"]["assigned"] is None
    with browser(lab, "viewer") as client:
        assert "assigned" not in get(client)["servers"]["opt12"]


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
    assert set(said["servers"]["local"]) == {"name", "read_at", "tried_at", "reason", "image", "how", "several", "more", "installed_at", "os", "burnable"} and said["servers"]["local"]["image"] == "Rocky 9.4 lab image"
    assert set(said["menu"]["images"][0]) == {"id", "name", "title", "group", "why", "on"} and said["burns"] == [] and not {"from", "server"} & set(said["menu"])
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
        assert settings == {"pxe_server": "", "default_server": PXE, "old_host": "webrepo", "new_host": PXE, "menu_path": "", "menu_text": "", "burn_servers": {}, "addresses": settings["addresses"]}
        assert sorted(settings["addresses"]) == ["local", "opt12", "opt13", "opt14"] and settings["addresses"]["opt12"] == "opt12"
        for body, words in (({"pxe_server": "a b"}, "address or a host name"), ({"pxe_server": 5}, "text"), ({"menu_path": "a b"}, "must be a path"), ({"menu_text": "set timeout=5"}, "No image was found"),
                            ({"menu_text": "x" * 300_001}, "too long"), ({"burn_servers": {"nobody": "nobody"}}, "servers of the lab"), ({"burn_servers": {"opt12": 5}}, "servers of the lab"), ({"burn_servers": ["opt12"]}, "servers of the lab"), ({"burn": []}, "Supply"), ({}, "Supply"), ([], "Supply")):
            refused = client.put("/api/server-images/settings", json=body)
            assert refused.status_code == 400 and words in refused.json()["detail"], body
        lab.files["other/menu.cfg"] = b"menuentry 'Other' { linuxefi /v inst.repo=http://me:hunter2@webrepo/o?token=hunter2 inst.ks=http://webrepo/o.ks\ninitrdefi /i }"
        saved = client.put("/api/server-images/settings", json={"menu_path": "/other/menu.cfg"}).json()
        assert saved["menu_path"] == "other/menu.cfg" and [image["title"] for image in menu_of(client)["images"]] == ["Other"] and "hunter2" not in client.get("/api/server-images").text
        client.put("/api/server-images/settings", json={"menu_path": "/nowhere.cfg"})
        said = menu_of(client)
        assert said["error"] == "no_file" and [image["title"] for image in said["images"]] == ["Other"]        # what was known stays
        client.put("/api/server-images/settings", json={"menu_text": MENU, "menu_path": ""})
        said = menu_of(client)
        assert said["error"] == "" and said["pasted"] and said["from"] == "pasted" and len(said["images"]) == 5
        events = len(lab.recorded)
        assert client.put("/api/server-images/settings", json={"menu_text": MENU}).status_code == 200 and not get(client)["menu"]["reading"] and len(lab.recorded) == events      # nothing is different
    async with lab.factory() as db:
        kept = (await db.execute(select(ssh_store.SshSession.event).where(ssh_store.SshSession.event.like("image_%")))).scalars().all()
    assert kept == ["image_menu_changed"] * 3


def test_what_would_be_erased_is_this_computer_with_this_system():
    now = images.seen_of(reading())
    assert now == images.seen_of(reading(installer=ROCKY, host="other")) and len({now, images.seen_of(reading(disk="other")), images.seen_of(reading(hardware="other 1"))}) == 3
    assert images.seen_of(reading(hardware="")) == images.seen_of(None) == ""           # its SSH user is not root


async def test_an_admin_names_the_servers_that_may_be_burnt_and_a_word_counts_for_the_address_it_was_given_for(lab):
    def allowed():
        with browser(lab, "operator") as client:
            return sorted(key for key, server in get(client)["servers"].items() if server["burnable"])

    async def address(name, host):
        async with lab.factory() as db:
            (await db.get(PingTarget, name)).host = host
            await db.commit()

    def name_them(*keys, **seen):
        """seen: the addresses the Admin's page showed; without them those of now."""
        with browser(lab) as client:
            now = client.get("/api/server-images/settings").json()["addresses"]
            return client.put("/api/server-images/settings", json={"burn_servers": {key: seen.get(key, now.get(key, key)) for key in keys}})
    assert allowed() == [] and name_them("opt12", "opt13").json()["burn_servers"] == {"opt12": "opt12", "opt13": "opt13"} and allowed() == ["opt12", "opt13"]
    await address("OPT12", "10.7.10.99")                # an Operator may do that, and another computer may answer there
    assert allowed() == ["opt13"]
    with browser(lab) as client:
        settings = client.get("/api/server-images/settings").json()
        assert settings["burn_servers"] == {"opt13": "opt13"} and settings["addresses"]["opt12"] == "10.7.10.99"
    refused = name_them("opt12", "opt13", opt12="opt12")        # a window that was opened before shows the old one
    assert refused.status_code == 409 and "address of OPT12 changed" in refused.json()["detail"] and allowed() == ["opt13"]
    assert name_them("opt12", "opt13").status_code == 200 and allowed() == ["opt12", "opt13"]
    await address("OPT13", "a b")                       # no address at all: it is not among the servers of the site's SSH
    assert name_them("opt12", "opt13").status_code == 400 and allowed() == ["opt12"]
    async with lab.factory() as db:                     # a name or a place in the lab that ends takes it along
        await images.renamed(db, "opt12", "opt99")
        await db.commit()
        assert images.permitted(await images.state(db)) == {"opt13": "opt13"}
        await images.ended(db, "opt13")
        await images.ended(db, "nobody")
        await db.commit()
        row = await images.state(db)
        assert images.permitted(row) == {}
        row.burn_json = '["opt12"]'                     # a list says nothing of an address
        assert images.permitted(row) == {} and images.burnable(row, [{"key": "opt12", "host": "opt12"}]) == set()


async def test_nobody_waits_for_a_pxe_server_that_is_silent_and_what_it_says_too_late_is_dropped(lab, monkeypatch):
    quick, late = images.tftp_get, []

    async def slow(host, path, **options):
        late.append(path)
        await asyncio.sleep(30)
    monkeypatch.setattr(images, "tftp_get", slow)
    with browser(lab) as client:
        start = time.monotonic()
        assert client.put("/api/server-images/settings", json={"menu_path": "old.cfg"}).status_code == 200 and get(client)["menu"]["reading"]
        assert client.post("/api/server-images/menu").json() == {"started": True} and time.monotonic() - start < 5
        assert late == ["old.cfg"]              # it is being read already
        client.put("/api/server-images/settings", json={"menu_text": MENU})             # the older reading is of no use any more
        assert len(menu_of(client)["images"]) == 5
    # and a reading that another process began with the older settings writes nothing over the new ones
    async def old(host, path, through):
        async with lab.factory() as db:
            await db.execute(images.update(images.ImageState).values(menu_text="", menu_path="new.cfg"))
            await db.commit()
        return [], "tftp:old.cfg", []
    async with lab.factory() as db:
        await db.execute(images.update(images.ImageState).values(menu_text=""))
        await db.commit()
    monkeypatch.setattr(images, "load_menu", old)
    await images.refresh_menu()
    async with lab.factory() as db:
        row = await images.state(db)
        assert (row.menu_path, row.menu_from, len(images.images_of(row))) == ("new.cfg", "pasted", 5)


async def test_an_operator_reads_the_menu_again(lab):
    with browser(lab, "operator") as client:
        assert client.post("/api/server-images/menu").json() == {"started": True}
        said = menu_of(client)
        assert len(said["images"]) == 5 and said["from"] == "tftp:grub/grub.cfg" and said["others"] == [] and lab.recorded == [("use",)]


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


async def test_after_an_update_a_menu_that_an_earlier_version_read_is_read_again_once(lab, monkeypatch):
    asked = []
    monkeypatch.setattr(images, "read_menu_soon", lambda: asked.append(1))

    async def started(seconds=0.3):
        task = asyncio.create_task(images.images_loop())
        for _ in range(3):
            await asyncio.sleep(seconds / 3)
            images.wake()
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        return len(asked)
    assert await started() == 0                                      # nobody read a menu yet
    await images.refresh_menu()
    assert await started() == 0
    async with lab.factory() as db:
        row = await images.state(db)
        row.menu_json = json.dumps({name: value for name, value in json.loads(row.menu_json).items() if name != "version"})
        await db.commit()
    assert await started() == 1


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
                                              ("/api/server-images/opt12/burn", "POST", "Operator"), ("/api/server-images/opt12/burn/cancel", "POST", "Operator"),
                                              ("/api/server-images/menu", "POST", "Operator"), ("/api/server-images/settings", "GET", "Admin"), ("/api/server-images/settings", "PUT", "Admin")])
def test_the_roles_of_the_requests(path, method, role):
    assert accounts.required_role(path, method) == role
