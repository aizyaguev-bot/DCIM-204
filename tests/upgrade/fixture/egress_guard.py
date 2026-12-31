"""Loopback-only networking for isolated application fixtures.

install() makes every non-loopback connect, datagram, DNS lookup and network tool launch fail inside this
process and records the attempt as one JSON line in VERIFY_EGRESS_LOG, which the runner turns into a failure.
"""
import errno
import ipaddress
import json
import os
import socket
import subprocess
import sys
import time

_TOOLS = {"ping", "ping6", "ssh", "scp", "sftp", "curl", "wget", "nc", "ncat", "telnet", "nslookup", "dig", "ipmitool"}
_installed = False


def _loopback(host):
    if host in (None, "", "localhost"):
        return True
    try:
        address = ipaddress.ip_address(str(host).split("%")[0])
    except ValueError:
        return False
    if address.is_loopback:
        return True
    mapped = getattr(address, "ipv4_mapped", None)
    return bool(mapped and mapped.is_loopback)


def _record(kind, detail):
    line = json.dumps({"at": time.time(), "kind": kind, "detail": str(detail)[:300]})
    print("VERIFY_EGRESS_BLOCKED " + line, file=sys.stderr, flush=True)
    target = os.environ.get("VERIFY_EGRESS_LOG")
    if target:
        with open(target, "a", encoding="utf-8") as log:
            log.write(line + "\n")


def _inet(sock):
    return sock.family in (socket.AF_INET, socket.AF_INET6)


def install():
    global _installed
    if _installed:
        return
    _installed = True
    connect, connect_ex, sendto = socket.socket.connect, socket.socket.connect_ex, socket.socket.sendto
    getaddrinfo = socket.getaddrinfo

    def guarded_connect(self, address):
        if _inet(self) and not _loopback(address[0]):
            _record("connect", address)
            raise PermissionError(errno.EACCES, "verify egress guard: loopback only")
        return connect(self, address)

    def guarded_connect_ex(self, address):
        if _inet(self) and not _loopback(address[0]):
            _record("connect", address)
            return errno.EACCES
        return connect_ex(self, address)

    def guarded_sendto(self, data, *args):
        address = args[-1]
        if _inet(self) and isinstance(address, tuple) and not _loopback(address[0]):
            _record("sendto", address)
            raise PermissionError(errno.EACCES, "verify egress guard: loopback only")
        return sendto(self, data, *args)

    def guarded_getaddrinfo(host, *args, **kwargs):
        name = host.decode() if isinstance(host, bytes) else host
        if not _loopback(name):
            _record("dns", name)
            raise socket.gaierror(socket.EAI_NONAME, "verify egress guard: loopback only")
        return getaddrinfo(host, *args, **kwargs)

    socket.socket.connect = guarded_connect
    socket.socket.connect_ex = guarded_connect_ex
    socket.socket.sendto = guarded_sendto
    socket.getaddrinfo = guarded_getaddrinfo

    popen_init = subprocess.Popen.__init__

    def guarded_popen(self, args, *rest, **kwargs):
        argv = [args] if isinstance(args, (str, bytes, os.PathLike)) else list(args)
        program = os.path.basename(os.fsdecode(argv[0])).split()[0].lower() if argv else ""
        if program.removesuffix(".exe") in _TOOLS:
            _record("process", program)
            raise PermissionError(errno.EACCES, "verify egress guard: network tools are blocked")
        return popen_init(self, args, *rest, **kwargs)

    subprocess.Popen.__init__ = guarded_popen
