"""Made-up answers for the check of the SSH use (backend/app/server_use.py): DCIM_TEST_SERVER_USE=1 of preview-server.py.

A Machine prints what the command of that check prints on a real server, so the site's own code reads it, decides and keeps
it; only the sign-in is left out. No server is contacted. install() also takes the place of the DNS names."""
import asyncio
import time

VM = "10.7.0.5"         # the Lab Manager VM: where the check itself comes from
NAMES = {"10.7.12.33": "dana-vm.lab.example", "10.7.12.40": "noam-vm.lab.example", "10.7.12.99": "launchpad.lab.example"}
START = time.time()     # what began "2 hours ago" began then, however often it is read


def etime(seconds):
    """An age as ps writes it: [[days-]hours:]minutes:seconds."""
    days, rest = divmod(max(0, int(seconds)), 86400)
    hours, rest = divmod(rest, 3600)
    clock = f"{rest // 60:02}:{rest % 60:02}"
    return f"{days}-{hours:02}:{clock}" if days else f"{hours:02}:{clock}" if hours else clock


class Machine:
    """A Linux server with systemd as ps, ss, stat and loginctl show it to root."""

    def __init__(self, load=0.08, cores=16):
        self.load, self.cores, self.number, self.panes = load, cores, 1200, 0
        self.ps, self.net, self.tty, self.group, self.script, self.logins = [], [], [], [], [], []
        self.add(0, 40 * 86400, "systemd", pid=1)
        self.daemon = self.add(1, 40 * 86400, "sshd")

    def add(self, parent, seconds, name, tty="?", login="", script="", cpu=0.0, user="root", pid=None):
        self.number += 7
        pid = pid or self.number
        self.ps.append((pid, parent, seconds, cpu, tty, user, name))
        if login:
            self.group.append(f"{pid:>7} 0::/user.slice/user-0.slice/session-{login}.scope")
        if script:
            self.script.append(f"{pid} {script}")
        return pid

    def login(self, address, service="sshd"):
        number = str(len(self.logins) + 11)
        self.logins.append(f"Id={number}\nName=root\nRemoteHost={address}\nService={service}\nClass=user")
        return number

    def session(self, address, seconds, idle=None, programs=()):
        """Somebody connected over SSH. idle: seconds since the last key, None without a terminal. programs: (name, script, seconds)."""
        login, tty = self.login(address), "?"
        if idle is not None:
            tty, self.panes = f"pts/{self.panes}", self.panes + 1
            self.tty.append((f"/dev/{tty}", idle))
        door = self.add(self.daemon, seconds, "sshd", login=login)
        inside = self.add(door, seconds, "sshd", login=login)
        shell = self.add(inside, seconds, "bash", tty=tty, login=login)
        for name, script, age in programs:
            self.add(shell, age, name, tty=tty, login=login, script=script, cpu=30.0)
        port = 40000 + self.number
        self.net.append(f'0      0      10.7.10.11:22   {address}:{port} users:(("sshd",pid={inside},fd=4),("sshd",pid={door},fd=4))')
        return self

    def left(self, address, programs):
        """Programs that go on after the person who started them left."""
        login = self.login(address)
        for name, script, age in programs:
            self.add(1, age, name, login=login, script=script, cpu=60.0)
        return self

    def service(self, name, seconds, cpu):
        """A program of the system: it only shows in the load."""
        self.add(1, seconds, name, cpu=cpu)
        return self

    def text(self, mark):
        now = time.time()
        passed, own, port = now - START, [], 52144
        door = (90001, self.daemon, "sshd", "?"), (90002, 90001, "sshd", "?"), (90003, 90002, "sh", "?"), (90010, 90003, "ps", "?")
        for pid, parent, name, tty in door:
            own.append(f"{pid:>7} {parent:>7} {'00:00':>11}  0.0 {tty:<8} {'root':<32} {name}")
        lines = [f"@@lm-use {mark} begin", f"@self 90003 {VM} {port} 10.7.10.11 22", f"@now {int(now)}",
                 f"@load {self.load + 0.1:.2f} {self.load:.2f} {self.load:.2f} 2/811 90010", f"@cores {self.cores}",
                 "@net", "Recv-Q Send-Q Local Address:Port Peer Address:Port Process", *self.net,
                 f'0      0      10.7.10.11:22   {VM}:{port} users:(("sshd",pid=90002,fd=4),("sshd",pid=90001,fd=4))',
                 "@tty", *(f"{name} {int(now - idle)}" for name, idle in self.tty), "@ps",
                 *(f"{pid:>7} {parent:>7} {etime(seconds + passed):>11} {cpu:>4.1f} {tty:<8} {user:<32} {name}" for pid, parent, seconds, cpu, tty, user, name in self.ps),
                 *own, "@group", *self.group, *(f"{pid:>7} 0::/user.slice/user-0.slice/session-900.scope" for pid, *_ in door),
                 "@script", *self.script, "@sessions", "\n\n".join([*self.logins, f"Id=900\nName=root\nRemoteHost={VM}\nService=sshd\nClass=user"]),
                 f"@@lm-use {mark} end"]
        return "\n".join(lines) + "\n"


HOUR = 3600
MACHINES = {
    # Dana's program runs since two hours; Noam pressed the last key 20 minutes ago.
    "opt11": Machine(load=3.2, cores=32).session("10.7.12.33", 2 * HOUR + 300, idle=30, programs=[("python3", "bringup.py", 2 * HOUR)])
             .session("10.7.12.40", 90 * 60, idle=20 * 60),
    "opt12": Machine(load=0.9).left("10.7.12.40", [("stress.sh", "stress.sh", 5 * HOUR)]),
    "opt14": Machine().session("10.7.12.33", 27 * HOUR, idle=26 * HOUR),
    "opt24": Machine(load=12.4).service("qemu-kvm", 9 * 86400, 730.0),
    "opt32": Machine(load=0.3).session("10.7.12.99", 3 * HOUR, idle=60),
}
FAILURES = {"opt21": "auth_failed", "opt22": "unreachable", "opt23": "refused"}


def install(server_use, machines=MACHINES, failures=FAILURES, names=NAMES, seconds=0.15):
    """Put the made-up servers in the place of the sign-in; every server that is not named is free."""
    unavailable = server_use.unavailable

    async def probe(server, config, known, networks, mark):
        await asyncio.sleep(seconds)
        if server["key"] in failures:
            raise server_use.CheckFailure(failures[server["key"]])
        return machines.get(server["key"], Machine()).text(mark)

    server_use.probe = probe
    server_use.unavailable = lambda: "" if server_use.get_settings().accounts_enabled else unavailable()
    server_use.reverse_name = lambda address: names.get(address, "")
