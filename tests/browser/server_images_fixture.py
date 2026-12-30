"""Made-up servers and a made-up PXE menu for the PXE images (backend/app/server_images.py): DCIM_TEST_SERVER_IMAGES=1 of
preview-server.py.

A Box prints what the reading script of the site prints on a real server, so the site's own code reads it, compares it with
the menu and keeps it. Nothing is contacted: no server, no PXE server, no web server. A burn is never carried out here: to
its script every server is silent."""
import asyncio
import hashlib
import re
import time

VM, PXE = "10.7.0.5", "192.168.136.101"
DAY = 86400
MENU = r"""
set timeout=60
menuentry 'Boot from the local disk' { exit }
submenu 'RHEL' {
  menuentry 'RHEL 9.4 dev' { linuxefi /images/rhel94/vmlinuz ip=dhcp inst.repo=http://webrepo/rhel/9.4/BaseOS/x86_64/os inst.ks=http://webrepo/ks/rhel94-dev.ks POSTFILE=http://webrepo/post/dev.sh
    initrdefi /images/rhel94/initrd.img }
  menuentry 'RHEL 9.4 bring-up' { linuxefi /images/rhel94/vmlinuz ip=dhcp inst.repo=http://webrepo/rhel/9.4/BaseOS/x86_64/os inst.ks=http://webrepo/ks/rhel94-bringup.ks
    initrdefi /images/rhel94/initrd.img }
  menuentry 'RHEL 8.10 lab' { linuxefi /images/rhel810/vmlinuz ip=dhcp inst.repo=http://webrepo/rhel/8.10/BaseOS/x86_64/os inst.ks=http://webrepo/ks/rhel810.ks
    initrdefi /images/rhel810/initrd.img }
}
submenu 'Rocky' {
  menuentry 'Rocky 9.5 lab' { linuxefi /images/rocky95/vmlinuz ip=dhcp inst.repo=http://webrepo/rocky/9.5/BaseOS/x86_64/os inst.ks=http://webrepo/ks/rocky95.ks
    initrdefi /images/rocky95/initrd.img }
  menuentry 'Rocky 9.5 by hand' { linuxefi /images/rocky95/vmlinuz ip=dhcp inst.repo=http://webrepo/rocky/9.5/BaseOS/x86_64/os
    initrdefi /images/rocky95/initrd.img }
}
menuentry 'Fedora 41 for a rack' { linuxefi /images/f41/vmlinuz inst.repo=http://webrepo/fedora/41 inst.ks=http://webrepo/ks/$rack.ks
  initrdefi /images/f41/initrd.img }
menuentry 'Ubuntu 24.04 autoinstall' { linux /images/ubuntu/vmlinuz ip=dhcp autoinstall
  initrd /images/ubuntu/initrd }
"""
RHEL94, RHEL810, ROCKY95 = "Red Hat Enterprise Linux 9.4 (Plow)", "Red Hat Enterprise Linux 8.10 (Ootpa)", "Rocky Linux 9.5 (Blue Onyx)"


def kickstart(url):
    """The made-up kickstart file at an address of the menu; both the menu and a server have its checksum."""
    return f"# made-up kickstart file: {re.sub(r'^[a-z]+://[^/]*', '', url)}\n".encode()


class Box:
    """A server as the reading script finds it. arguments: what its installer wrote down of the menu's entry (none: it kept no
    log of it); ks: the address of the kickstart file it keeps; repo: the repository that file names; days: how long ago it was
    installed; later: why it cannot be read from its second reading on."""

    def __init__(self, system=RHEL94, arguments=(), ks="", repo="", days=30.0, up=6.0, switch=("sw-lab-1", "Eth1/1"), model="HP Z2 Tower G9 Workstation Desktop PC", kernel="5.14.0-427.13.1.el9_4.x86_64", later=""):
        self.system, self.arguments, self.ks, self.repo, self.switch, self.model, self.kernel, self.later, self.seen = system, arguments, ks, repo, switch, model, kernel, later, 0
        self.installed, self.since = int(time.time() - days * DAY), int(time.time() - min(up, days) * DAY)

    def text(self, server, mark):
        code = hashlib.sha256(server["key"].encode()).hexdigest()       # one server, always the same numbers
        mac = lambda n: ":".join(["02", code[n:n + 2], code[n + 2:n + 4], code[n + 4:n + 6], code[n + 6:n + 8], code[n + 8:n + 10]])
        disk = f"{code[:8]}-{code[8:12]}-4{code[13:16]}-8{code[17:20]}-{code[20:32]}"
        kept = [f"= original-ks.cfg {hashlib.sha256(kickstart(self.ks)).hexdigest()}"] if self.ks else [f"= anaconda-ks.cfg {code}", f"url --url={self.repo}"] if self.repo else []
        lldp = ["@lldp on", f"lldp.eno1.chassis.name={self.switch[0]}", f"lldp.eno1.port.ifname={self.switch[1]}"] if self.switch else ["@lldp none"]
        lines = [f"@@lm-image {mark} begin", f"@self 900 {VM} 52144 10.7.10.11 22", f"@host {server['name'].lower()}.lab.example", f"@kernel {self.kernel}", f"@since {self.since}",
                 f"@hardware {code[:8]}-{code[8:12]}-{code[12:16]}-{code[16:20]}-{code[20:32]} CZC{code[:7].upper()}", f"@root {code[:32]} {disk}", "@os", f'PRETTY_NAME="{self.system}"',
                 f"@installed {self.installed} /root/anaconda-ks.cfg", "@ks", *kept, "@installer", *(["="] if self.arguments else []), *self.arguments, "@cmdline", "@dmi", "sys_vendor=HP", f"product_name={self.model}",
                 "bios_version=U50 Ver. 03.02.05", "bios_date=11/14/2025", "@boot uefi", "BootCurrent: 0001", "BootOrder: 0001,0002", "Boot0001* Red Hat Enterprise Linux", "Boot0002* IPv4 Intel(R) Ethernet",
                 "@nics", f"eno1 {mac(0)} up 1000", f"ens1f0np0 {mac(12)} up 200000", f"ens1f1np1 {mac(24)} down -", "@addresses", "2: eno1    inet 10.7.10.11/24 brd 10.7.10.255 scope global dynamic eno1",
                 "@dhcp", "GENERAL.DEVICE:eno1", f"DHCP4.OPTION[3]:next_server = {PXE}", "DHCP4.OPTION[4]:filename = grub.efi", *lldp, f"@@lm-image {mark} end"]
        return "\n".join(lines) + "\n"


def arguments(repo, ks, *more):
    """What the installer keeps of an entry that was edited by hand, as the lab's guide says."""
    return (f"inst.repo=http://{PXE}/{repo}", f"inst.ks=http://{PXE}/ks/{ks}", *more)


DEV = arguments("rhel/9.4/BaseOS/x86_64/os", "rhel94-dev.ks", "POSTFILE=http://webrepo/post/dev.sh")
BOXES = {
    "opt11": Box(arguments=DEV, days=12, switch=("sw-lab-1", "Eth1/3")),
    "opt12": Box(system=RHEL810, ks=f"http://{PXE}/ks/rhel810.ks", days=210, up=80, switch=("sw-lab-1", "Eth1/4"), kernel="4.18.0-553.el8_10.x86_64"),
    "opt13": Box(system=ROCKY95, repo=f"http://{PXE}/rocky/9.5/BaseOS/x86_64/os", days=3, switch=None),
    "opt14": Box(system="Ubuntu 24.04.1 LTS", days=61, switch=("sw-lab-2", "Eth1/9"), kernel="6.8.0-45-generic"),
    "opt24": Box(arguments=arguments("rhel/9.4/BaseOS/x86_64/os", "rhel94-bringup.ks"), days=40, switch=("sw-lab-2", "Eth1/11"), later="host_key_changed"),
}
FAILURES = {"opt21": "auth_failed", "opt22": "unreachable", "opt23": "refused"}


def install(server_use, server_images, boxes=BOXES, failures=FAILURES, menu=MENU, place="grub/grub.cfg", seconds=0.1):
    """Put the made-up servers and the made-up PXE server in the place of every way out. A server that is not named has a
    system nobody knows an image for."""
    async def ask(server, config, known, networks, script, wait=None):
        await asyncio.sleep(seconds)
        mark = re.search(r"@@lm-image (\w+) begin", script)
        if server["key"] in failures or not mark:
            raise server_use.CheckFailure(failures.get(server["key"], "unreachable"))
        box = boxes.get(server["key"], Box(switch=None))
        box.seen += 1
        if box.later and box.seen > 1:
            raise server_use.CheckFailure(box.later)
        return box.text(server, mark[1])

    async def tftp_get(host, path, **options):
        await asyncio.sleep(seconds)
        if menu is None:
            raise server_images.MenuError("no_answer")
        if path != place:
            raise server_images.MenuError("no_file")
        return menu.encode()

    async def web_get(url, *args, **options):
        if "/ks/" not in url or menu is None:
            raise server_images.MenuError("no_file")
        return kickstart(url)

    unavailable = server_use.unavailable
    server_use.ask, server_images.tftp_get, server_images.web_get = ask, tftp_get, web_get
    server_use.unavailable = lambda: "" if server_use.get_settings().accounts_enabled else unavailable()
