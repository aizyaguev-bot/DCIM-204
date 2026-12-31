"""Burning a PXE image on a server (server_images.py): its script is run by this computer's shell in a made-up root folder with
commands that only pretend, against a small web server on 127.0.0.1. No server and no PXE server is contacted."""
import hashlib
import json
import re
import shutil
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from types import SimpleNamespace

import pytest

from app import server_images as images, ssh_store
from app.assignments import ServerAssignment, assignment_map
from app.routers import server_images as routes
from app.server_images import BurnFailure, ImageBurn, ServerImage, compared, parse_menu
from tests.test_server_images import DISK, HARDWARE, MARK, PXE, ROCKY, VM, browser, get, lab, menu, reading                     # noqa: F401 (lab: a fixture)
from tests.test_ssh import api, library, no_system_ssh_config                                       # noqa: F401 (fixtures)

NEW_DISK = "6f1c9a8e-0000-4000-8000-000000000002"


def identify(said, burns):
    return images.identify(said, compared(menu()), burns)


needs_shell = pytest.mark.skipif(not (shutil.which("sh") and shutil.which("curl")), reason="no shell and curl here")
KERNEL = b"\0" * 514 + b"HdrS" + b"k" * 1_200_000
INITRD = b"i" * 1_500_000
GRUB = 'if [ "${next_entry}" ] ; then\n  set default="${next_entry}"\nfi\nif [ -f  ${config_directory}/custom.cfg ]; then\n  source ${config_directory}/custom.cfg\nfi\n'
EFI = """BootCurrent: 0001
BootOrder: 0001,0002
Boot0001* Rocky Linux	HD(1,GPT,6f1c9a8e,0x800,0x12c000)/File(\\EFI\\rocky\\shimx64.efi)
Boot0002* IPv4 Intel	PciRoot(0x0)/Pci(0x1f,0x6)/MAC(f43909010203,0)/IPv4(0.0.0.0)
"""


def test_a_burn_of_this_site_is_known_until_somebody_installs_the_server_again():
    burn = SimpleNamespace(state="done", title="RHEL 8.10 bring-up", restart_at=1_770_000_000, ended_at=1_770_002_400, after_json=json.dumps({"disk": NEW_DISK, "installed": 1_770_002_000}), entry_json="{}")
    assert identify(reading(disk=NEW_DISK), [burn])["how"] == "burnt"
    assert identify(reading(disk=DISK, installer=ROCKY), [burn])["how"] == "installer"
    burn.after_json = "{}"                      # the new system could not be read: its own date tells
    assert identify(reading(installed=1_770_002_000), [burn])["how"] == "burnt"
    assert identify(reading(), [burn])["how"] == "system"
    assert identify(reading(installed=1_770_100_000), [burn])["how"] == "system"        # somebody installed it by hand after that


@pytest.mark.parametrize("after", [json.dumps({"disk": NEW_DISK, "installed": 1_770_002_000}), "{}"])
def test_a_system_that_somebody_installed_by_hand_after_the_burn_had_stopped_is_not_the_burnt_one(after):
    entry = next(image for image in menu() if image["title"] == "RHEL 8.10 bring-up")
    burn = SimpleNamespace(state="done", title=entry["title"], restart_at=1_770_000_000, ended_at=1_770_002_400, after_json=after, entry_json=json.dumps(entry))
    system = lambda arguments: reading(disk=NEW_DISK, installed=1_770_002_000, installer=arguments)
    assert identify(system(ROCKY), [burn]) == {"image": "Rocky 9.4 lab image", "how": "installer", "several": [], "more": 0}
    own = [images.unasked(argument) for argument in entry["args"]]
    assert any(argument.startswith("inst.ks=") for argument in own) and identify(system(own), [burn])["how"] == "burnt" and identify(system(None), [burn])["how"] == "burnt"            # or its log is gone
    repo, ks = own[:2]
    for other in ([repo], [repo, ks[:-4]], [repo, f"{ks}2"], [repo, ks, "POSTFILE=http://webrepo/post/b.sh"]):          # without its kickstart file, with one of another name, and with more than it has
        assert identify(system(other), [burn])["how"] != "burnt", other
    burn.entry_json = json.dumps({**entry, "args": [*entry["args"], *(f"rd.driver.blacklist=driver{n}" for n in range(30)), "POSTFILE=http://webrepo/post/lab-post.sh"]})
    assert identify(system([repo, ks[:-4]]), [burn])["how"] == "burnt" and identify(system(ROCKY), [burn])["how"] == "installer"        # the log of a line that is so long is cut short
    burn.entry_json = json.dumps({**entry, "args": ["inst.repo=http://webrepo/rocky/9.4/BaseOS/x86_64/os", "inst.ks=http://webrepo/ks/{mac}.cfg", "POSTFILE=http://webrepo/post.php?mac={mac}"]})
    assert identify(system([*ROCKY[:2], images.unasked("POSTFILE=http://webrepo/post.php?mac=f4:39:09:01:02:03")]), [burn])["how"] == "burnt"         # nobody knows what the card's address made of it


def test_what_was_read_before_a_burn_restarted_the_server_is_said_to_be_from_before():
    server, entries = {"name": "OPT12"}, compared(menu())
    row = SimpleNamespace(reading_json=json.dumps(reading(installer=ROCKY)), read_at=1_770_000_000, tried_at=1_770_000_000, reason="")
    burn = lambda state, restart_at, ended_at=None: SimpleNamespace(state=state, title="RHEL 8.10 bring-up", restart_at=restart_at, ended_at=ended_at, after_json="{}", entry_json="{}",
                                                                    active_key=None if ended_at or state == "cancelled" else "opt12")
    plain = routes.shown(server, row, entries, [], True)
    assert plain["image"] == "Rocky 9.4 lab image" and plain["kernel"] and plain["seen"] and "before_burn" not in plain
    for before in ([burn("copying", None)], [burn("failed", 1_770_000_500, 1_770_000_900)], [burn("done", 1_769_990_000, 1_769_992_000)]):
        assert routes.shown(server, row, entries, before, True) == plain
    for since in ([burn("installing", 1_770_000_500)], [burn("unknown", 1_770_000_500, 1_770_011_300)], [burn("cancelled", None), burn("unknown", 1_770_000_500, 1_770_011_300)]):
        said = routes.shown(server, row, entries, since, True)
        assert said["before_burn"] and not set(routes.SYSTEM) & set(said) and said["model"] == plain["model"] and said["image"] == "Rocky 9.4 lab image"
        assert (said["os"], said["installed_at"]) == (("", None) if since[0].state == "installing" else (plain["os"], plain["installed_at"]))
    burnt = burn("done", 1_770_000_500, 1_770_002_400)
    for burns in ([burnt], [burn("failed", None, 1_770_009_000), burnt]):          # and a second try that the server refused changes nothing
        done = routes.shown(server, row, entries, burns, True)
        assert (done["image"], done["how"], done["os"], done["before_burn"]) == ("RHEL 8.10 bring-up", "burnt", "", True)
    row.read_at = 1_770_002_399                 # the new system was read, right before the burn was written down as done
    assert "before_burn" not in routes.shown(server, row, entries, [burnt], True)
    # Another server got the name of one that was burnt: nothing was read of it yet, and nothing is said of it.
    unread = SimpleNamespace(reading_json="", read_at=None, tried_at=1_780_000_000, reason="not_allowed")
    for row in (None, unread):
        said = routes.shown(server, row, entries, [burnt], True)
        assert (said["image"], said["how"], "before_burn" in said) == ("", "", False)


def test_the_same_computer_is_known_again_whatever_its_new_system_writes():
    before = {"hardware": HARDWARE.upper()}
    assert not images.another_computer(before, reading()) and images.seen_of(reading()) == images.seen_of(reading(hardware=HARDWARE.upper()))
    assert not images.another_computer(before, reading(hardware="")) and not images.another_computer({}, reading())       # it does not say so
    assert images.another_computer(before, reading(hardware="4c4c4544-0043-3010-8051-b4c04f4b4d33 CZC0123ABC"))


def test_a_system_that_was_there_before_the_burn_is_not_the_burnt_one():
    before = {"disk": DISK, "since": 1_790_000_000}
    new, old = reading(disk=NEW_DISK, installed=1_790_050_000), reading(disk=NEW_DISK, installed=1_760_000_000)
    assert images.new_system(before, new) and not images.older_system(before, new)
    assert images.new_system(before, old) and images.older_system(before, old)
    assert not images.older_system(before, reading(disk=NEW_DISK, installed=None)) and not images.older_system({}, old)          # it does not say so
    assert not images.new_system(before, reading())


@pytest.mark.parametrize("arguments", [
    "inst.repo=http://webrepo/a inst.ks=http://webrepo/k `reboot`", "inst.repo=http://webrepo/a inst.ks=http://webrepo/k \"a'b\"", "inst.repo=http://webrepo/a inst.ks=http://webrepo/k 'a b'",
    "inst.repo=nfs:webrepo:/a inst.ks=http://webrepo/k", "inst.repo=http://webrepo/a inst.ks=nfs:webrepo:/k", "inst.ks=http://webrepo/k", "inst.repo=http://webrepo/a",
    "inst.repo=http://webrepo/a inst.ks=http://webrepo/k x=$secret", "inst.repo=http://webrepo/a inst.ks=http://user:pw@webrepo/k"])
def test_an_entry_that_is_not_plain_is_never_put_into_the_script(arguments):
    image, = parse_menu(f"menuentry 'x' {{\n linux /v {arguments}\n initrd /i\n}}", "webrepo", PXE)[0]
    assert image["why"]
    with pytest.raises(ValueError):
        images.burn_script("copy", MARK, image, server=PXE)
    with pytest.raises(ValueError):                 # also when the menu that was kept says otherwise
        images.burn_script("copy", MARK, {**image, "why": ""} if image["why"] != "variables" else image, server=PXE)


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
        "systemctl": 'echo "systemctl $*" >> "$LOG"', "shutdown": 'echo "shutdown $*" >> "$LOG"', "reboot": 'echo "reboot $*" >> "$LOG"', "flock": "exit ${BUSY:-0}", "findmnt": 'case "$*" in *PARTUUID*) echo "${ESP_ID-6f1c9a8e}";; *) echo root-uuid;; esac',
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
        server = image["repo"].split("/")[2] if image else ""              # the PXE server and the repository are one web server here
        return images.burn_answer(self.run(images.burn_script(do, MARK, image, server=server, hardware=hardware, total=total, mac="f4:39:09:01:02:03"), **given), MARK)

    def files(self):
        return {path.relative_to(self.root).as_posix() for path in (self.root / "boot").rglob("*") if path.is_file()}

    def env(self):
        return [line for line in (self.root / self.grub / "grubenv").read_text().splitlines() if line and not line.startswith("#")]


@pytest.fixture
def machine(tmp_path):
    return Machine(tmp_path)


def image_at(url, own="only-by-tftp"):
    """An image of this menu. own: the folder of its own kernel and first disk, which the web server has too when it is "tftp"."""
    image, = parse_menu(f"menuentry 'Rocky' {{\n linuxefi /{own}/vmlinuz ip=dhcp BOOTIF=01-$net_default_mac inst.repo={url}/rocky inst.ks={url}/ks/a.cfg\n initrdefi /{own}/initrd.img\n}}", "webrepo", PXE)[0]
    return image


SOME_GRUB = r"""if [ -z "$lab_manager" ]; then set lab_manager=1; export lab_manager; configfile $prefix/grub.cfg; fi"""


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
    arguments = f"'ip=dhcp' 'BOOTIF=01-f4:39:09:01:02:03' 'inst.repo={repository.url}/rocky' 'inst.ks={repository.url}/ks/a.cfg'"
    assert re.findall(r"^  if (linux.*)$", entry, re.M) == [f"{linux} /lab-manager-burn/vmlinuz {arguments}; then if {initrd} /lab-manager-burn/initrd.img; then boot; fi; fi"
                                                        for linux, initrd in ([("linuxefi", "initrdefi")] if uefi else []) + [("linux", "initrd")]]
    assert "--unrestricted --id lab-manager-burn {" in entry and "--set=root 1111-2222" in entry
    assert entry.endswith(f"  sleep 10\n  {SOME_GRUB}\n  reboot\n}}\n")       # an installer that cannot be loaded: its own menu again, also where the network comes first
    assert machine.burn("copy", image)["ready"] == total           # once more, as after a restart of the site
    assert "restarting" in machine.burn("restart", total=total)
    assert machine.env() == ["saved_entry=0", "next_entry=lab-manager-burn"] and machine.log.read_text() == "systemctl reboot\n"
    machine.burn("copy", image)                                    # it never restarted, and is burnt once more: what the last one left goes first
    assert machine.env() == ["saved_entry=0"]
    assert "undone" in machine.burn("undo") and machine.files() == before and machine.env() == ["saved_entry=0"]


@needs_shell
def test_a_menu_that_blscfg_fills_is_not_opened_a_second_time(machine, repository):
    """RHEL, Rocky and Fedora: opened inside an entry it would hold no kernel, and the server would end in its firmware's setup."""
    machine.write(f"{machine.grub}/grub.cfg", GRUB + "insmod blscfg\nblscfg\n")
    machine.burn("copy", image_at(repository.url))
    assert (machine.root / machine.grub / "custom.cfg").read_text().endswith("starts again.'\n  sleep 10\n  reboot\n}\n")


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
def test_an_entry_of_another_disk_is_not_the_servers_own(machine, repository):
    other = "Boot0003* Red Hat	HD(1,GPT,aaaaaaaa,0x800,0x12c000)/File(\\EFI\\redhat\\shimx64.efi)\n"
    machine.write("efi", EFI.replace("BootCurrent: 0001", "BootCurrent: 0002").replace("0001,0002", "0003,0001,0002") + other)
    image = image_at(repository.url)
    machine.burn("restart", total=machine.burn("copy", image)["ready"])
    assert machine.log.read_text() == "efibootmgr -q -n 0001\nsystemctl reboot\n"
    machine.burn("undo")
    # An older partition table: findmnt says a1b2c3d4-01, and the firmware 0xa1b2c3d4.
    machine.write("efi", EFI.replace("HD(1,GPT,6f1c9a8e", "HD(1,MBR,0xa1b2c3d4"))
    assert "size" in machine.burn("check", image, ESP_ID="a1b2c3d4-01") and "size" in machine.burn("check", image, ESP_ID="")
    with pytest.raises(BurnFailure) as error:
        machine.burn("check", image)
    assert error.value.code == "starts_from_network"


@needs_shell
def test_a_whole_menu_beside_the_way_to_the_menu_of_this_system_is_not_chosen(machine, repository):
    leads_to = lambda uuid: f"search.fs_uuid {uuid} root hd0,gpt2\nset prefix=($root)'/grub2'\nconfigfile $prefix/grub.cfg\n"
    machine.write("boot/efi/EFI/redhat/grub.cfg", leads_to("1111-2222"))        # this system's own /boot
    with pytest.raises(BurnFailure) as error:
        machine.burn("check", image_at(repository.url))
    assert error.value.code == "two_loaders"
    machine.write("boot/efi/EFI/redhat/grub.cfg", leads_to("3333-4444"))        # left over from a system that is gone
    assert "ready" in machine.burn("copy", image_at(repository.url)) and "boot/efi/EFI/rocky/custom.cfg" in machine.files()
    machine.burn("undo")
    (machine.root / "boot/efi/EFI/rocky/grub.cfg").unlink()                    # and where the menu itself is in /boot
    for name in ("grub.cfg", "grubenv"):
        machine.write(f"boot/grub2/{name}", GRUB if name == "grub.cfg" else "# GRUB Environment Block\n" + "#" * 900 + "\n")
    assert "ready" in machine.burn("copy", image_at(repository.url)) and "boot/grub2/custom.cfg" in machine.files()


@needs_shell
def test_the_entrys_own_kernel_and_first_disk_are_taken_when_both_are_there(machine, repository):
    copied = lambda: [(machine.root / "boot/lab-manager-burn" / name).read_bytes() for name in ("vmlinuz", "initrd.img")]
    kernel, initrd = KERNEL + b"own", INITRD + b"with drivers"
    kept = {path: repository.files[path] for path in ("/tftp/vmlinuz", "/tftp/initrd.img")}
    try:
        repository.files.update({"/tftp/vmlinuz": kernel, "/tftp/initrd.img": initrd})
        machine.burn("copy", image_at(repository.url, "tftp"))
        assert copied() == [kernel, initrd]
        machine.burn("copy", image_at(repository.url))
        assert copied() == [KERNEL, INITRD]
        del repository.files["/tftp/initrd.img"]                               # one of the two would not fit the other one's
        machine.burn("copy", image_at(repository.url, "tftp"))
        assert copied() == [KERNEL, INITRD]
    finally:
        repository.files.update(kept)
    image = image_at("http://10.0.0.1", "tftp")
    assert images.installer_files(image, PXE) == [(f"http://{PXE}/tftp/vmlinuz", f"http://{PXE}/tftp/initrd.img"),
                                                  ("http://10.0.0.1/rocky/images/pxeboot/vmlinuz", "http://10.0.0.1/rocky/images/pxeboot/initrd.img")]
    assert len(images.installer_files({**image, "initrd": []}, PXE)) == 1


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


@needs_shell
def test_a_server_that_cannot_forget_the_installer_does_not_say_that_it_did(machine, repository):
    total = machine.burn("copy", image_at(repository.url))["ready"]
    for name in ("systemctl", "shutdown", "reboot"):
        machine.write(f"bin/{name}", "#!/bin/sh\nexit 1\n")
    machine.write("bin/grub2-editenv", "#!/bin/sh\n" + Machine.COMMANDS["grub2-editenv"].replace("unset)", "unset) exit 1;; never)") + "\n")
    with pytest.raises(BurnFailure) as error:
        machine.burn("restart", total=total)
    assert (error.value.code, error.value.came) == ("not_restarted", "unknown") and "next_entry=lab-manager-burn" in machine.env()
    with pytest.raises(BurnFailure) as error:
        machine.burn("undo")
    assert error.value.code == "no_write"
    machine.write("bin/grub2-editenv", "#!/bin/sh\n" + Machine.COMMANDS["grub2-editenv"] + "\n")
    assert "undone" in machine.burn("undo") and machine.env() == ["saved_entry=0"]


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


# ── what is kept of a burn ─────────────────────────────────────────────────────────────

async def kept(lab, **values):                                                                      # noqa: F811
    """A burn as it stands in the database after its end; nothing is burnt by it."""
    now = time.time()
    async with lab.factory() as db:
        db.add(ImageBurn(**{"id": "b1", "active_key": None, "server_key": "opt12", "name": "OPT12", "host": "opt12", "title": "RHEL 8.10 bring-up", "entry_json": "{}", "state": "unknown", "reason": "unreachable",
                            "before_json": json.dumps({"disk": DISK, "hardware": HARDWARE, "since": 1_790_000_000, "installed": 1_760_000_000}), "left": 2,
                            "started_at": now - 12_000, "restart_at": now - 11_800, "ended_at": now - 1000, **values}))
        await db.commit()


async def burn_now(lab, name="b1"):                                                                 # noqa: F811
    async with lab.factory() as db:
        burn = await db.get(ImageBurn, name)
        return burn.state, burn.reason, burn.left


@pytest.mark.parametrize("said,asked,after", [
    ({}, 1, ("failed", "old_system", 0)),                                                           # the system it had: the installer is taken out of its menu
    ({"disk": NEW_DISK, "installed": 1_790_050_000}, 0, ("unknown", "unreachable", 0)),             # a new one has nothing of it
    ({"disk": NEW_DISK}, 0, ("unknown", "unreachable", 2)),                                         # one of another disk, from before: the first disk still has it
    ({"cmdline": ["inst.ks"]}, 0, ("unknown", "unreachable", 2)), ({"hardware": "4c4c4544-0043-3010-8051-b4c04f4b4d33 CZC0123ABD"}, 0, ("unknown", "unreachable", 2))])
async def test_what_a_burn_left_on_a_server_is_taken_back_when_it_answers_again(lab, monkeypatch, said, asked, after):       # noqa: F811
    calls, works = [], [True]

    async def undo(burning, pauses, tries):
        calls.append((burning.burn.id, tuple(pauses), tries))
        if works[0]:
            await burning.clean()
        return works[0]
    monkeypatch.setattr(images.Burning, "undo", undo)
    await images.take_back("opt12", reading(**said), lab.factory)                                   # nothing was ever burnt there
    await kept(lab, id="older", started_at=1.0)
    await kept(lab)
    works[0] = False                                                                                # it does not answer any more: everything stays
    await images.take_back("opt12", reading(**said), lab.factory)
    if asked:
        assert await burn_now(lab) == ("unknown", "unreachable", 2)
    works[0] = True
    await images.take_back("opt12", reading(**said), lab.factory)
    assert await burn_now(lab) == after and calls == [("b1", (0,), 1)] * 2 * asked
    assert (await burn_now(lab, "older"))[2] == after[2]                                            # there is one place for it on a server
    await kept(lab, id="b2", active_key="opt12", state="copying", left=1, ended_at=None, started_at=time.time())
    await images.take_back("opt12", reading(**said), lab.factory)                                   # one that is under way does it itself
    assert (await burn_now(lab, "b2")) == ("copying", "unreachable", 1) and len(calls) == 2 * asked


async def test_what_a_burn_left_is_taken_back_at_the_address_the_server_has_now(lab, monkeypatch):  # noqa: F811
    asked = []

    async def run(burning, do, seconds, **options):
        asked.append((do, (await burning.way(options["allowed"]))[0]["host"]))
        return {}
    monkeypatch.setattr(images.Burning, "run", run)
    await kept(lab, host="10.7.10.99")                                                              # somebody corrected its address since
    await images.take_back("opt12", reading(), lab.factory)
    assert asked == [] and await burn_now(lab) == ("unknown", "unreachable", 2)
    await images.read_all()
    assert asked == [("undo", "opt12")] and await burn_now(lab) == ("failed", "old_system", 0)


async def test_what_a_burn_left_is_not_said_of_another_computer_with_the_name_of_the_server(lab):   # noqa: F811
    other = dict(hardware="4c4c4544-0043-3010-8051-b4c04f4b4d33 CZC0123ABD")

    async def said(hours, **answer):
        async with lab.factory() as db:
            (await db.get(ImageBurn, "b1")).ended_at = time.time() - hours * 3600
            await db.commit()
        await images.keep("opt12", reading(**answer), "", lab.factory)
        with browser(lab, "operator") as client:
            return [burn["left"] for burn in get(client)["burns"]]
    await kept(lab)
    assert await said(23, **other, disk=NEW_DISK) == [2]                                            # it may only have its address for a while
    assert await said(25, **other, disk=NEW_DISK) == [0] and await said(25, **other) == [2]         # the same disk: another board
    assert await said(25) == [2] and (await burn_now(lab))[2] == 2                                  # and the first one is back


async def test_a_burn_that_was_called_done_without_a_look_is_put_right_by_the_first_one(lab):       # noqa: F811
    entry, now = next(image for image in menu() if image["title"] == "RHEL 8.10 bring-up"), int(time.time())
    await kept(lab, state="done", reason="new_host_key", left=0, entry_json=json.dumps(entry))
    said = lambda arguments, installed: images.look_back("opt12", reading(disk=NEW_DISK, installed=installed, installer=arguments), lab.factory)
    await said([images.unasked(argument) for argument in entry["args"]], now - 5000)
    await said(ROCKY, now - 100)                                                                    # installed again after the burn: nothing says that it failed
    assert await burn_now(lab) == ("done", "new_host_key", 0)
    await said(ROCKY, now - 5000)
    assert await burn_now(lab) == ("failed", "other_image", 0)


async def test_a_server_that_something_was_left_on_is_asked_again_for_a_day(lab, monkeypatch):      # noqa: F811
    read = []

    async def look(server, config, known, networks, factory):
        read.append(server["key"])
    monkeypatch.setattr(images, "read", look)
    await images.ask_again(lab.factory)
    await kept(lab)
    await kept(lab, id="b2", server_key="opt13", left=0)
    await kept(lab, id="b3", server_key="opt14", ended_at=time.time() - 25 * 3600)
    await kept(lab, id="b4", server_key="local", active_key="local", state="installing", ended_at=None)
    await kept(lab, id="b5", server_key="gone")
    await images.ask_again(lab.factory)
    assert read == ["opt12"]
    async with lab.factory() as db:
        db.add(ServerImage(server_key="opt12", tried_at=time.time() - 60, reason="auth_failed", reading_json=""))
        await db.commit()
    await images.ask_again(lab.factory)                                                             # it refused the sign-in a minute ago
    assert read == ["opt12"]


async def test_a_burn_that_this_process_still_carries_on_is_not_begun_a_second_time(lab):           # noqa: F811
    await kept(lab, id="b1", active_key="opt12", state="copying", lease_owner="me", lease_until=time.time() - 5)            # its lease ran out while the VM stood still
    await kept(lab, id="b2", active_key="opt13", server_key="opt13", state="copying", lease_owner="other", lease_until=time.time() + 60)
    await kept(lab, id="b3")
    async with lab.factory() as db:
        assert await images.claim_burns(db, "me", ["b1"]) == []
        assert await images.claim_burns(db, "me") == ["b1"] and await images.claim_burns(db, "me") == []


async def test_an_assigned_server_is_known_by_its_key_when_its_name_was_written_otherwise(lab):     # noqa: F811
    key = ssh_store.slug("gpu box 7")
    async with lab.factory() as db:
        db.add(ServerAssignment(server_key="gpu box 7", name="Dana Levi", since="2026-12-29"))
        await db.commit()
        rows = await assignment_map(db)
        assert images.given_to(rows, {"key": key, "name": "GPU box 7"})["name"] == "Dana Levi"
        given = images.given_to(rows, {"key": key, "name": "GPU box 7 (new card)"})
        assert given["name"] == "Dana Levi" and routes.ALTHOUGH.fullmatch(f"assigned:{given['rev']}") and given["rev"]
        assert images.given_to(rows, {"key": "opt13", "name": "OPT13"}) is None
        assert await routes.in_the_way(db, {"key": key, "name": "GPU box 7 (new card)"}) == {f"assigned:{given['rev']}": "it is assigned to Dana Levi"}


async def test_a_server_that_leaves_the_lab_takes_what_was_read_of_it_along(lab):                   # noqa: F811
    await images.read_all()
    async with lab.factory() as db:
        assert await db.get(ServerImage, "local") is not None
        await images.ended(db, "local")
        await db.commit()
        assert await db.get(ServerImage, "local") is None and await db.get(ServerImage, "opt12") is not None


def test_what_may_be_left_on_a_server_is_told_when_its_burn_has_ended():
    burn = SimpleNamespace(id="b1", server_key="opt12", name="OPT12", title="x", state="installing", reason="", by="", by_name="Dana", started_at=1.0, restart_at=2.0, ended_at=None, active_key="opt12", left=2, detail="10.0.0.1")
    assert routes.burn_of(burn, True)["left"] == 0
    burn.active_key, burn.state, burn.ended_at = None, "unknown", 3.0
    assert routes.burn_of(burn, False)["left"] == 2 and "detail" not in routes.burn_of(burn, False)
