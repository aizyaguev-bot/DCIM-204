"""The nginx binary of the edge fixture (tests/upgrade/cases/transport.mjs).

  python tests/upgrade/edge/provision.py            once, with network: Windows downloads the pinned OpenResty win64
                                                    zip (openresty.json) into %LOCALAPPDATA%\\dcim-verify and checks
                                                    its SHA-256; Linux checks that nginx is on PATH (distro package).
  python tests/upgrade/edge/provision.py extract <dest>
                                                    no network: checks the cached zip's SHA-256 again and extracts
                                                    nginx.exe, its DLLs and lualib/ into <dest> (a temporary folder);
                                                    prints {"nginx": path}.
Exit codes: 0 ok, 3 missing (provision first), 4 checksum mismatch (the cached file is deleted).
"""
import hashlib
import json
import os
import shutil
import ssl
import sys
import urllib.request
import zipfile
from pathlib import Path

PIN = json.loads((Path(__file__).resolve().parent / "openresty.json").read_text(encoding="utf-8"))
MISSING, MISMATCH = 3, 4


def cache_dir():
    base = os.environ.get("LOCALAPPDATA") or os.path.join(Path.home(), ".cache")
    return Path(base) / "dcim-verify"


def digest(path):
    hasher = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            hasher.update(block)
    return hasher.hexdigest()


def verified_zip():
    archive = cache_dir() / PIN["file"]
    if not archive.is_file():
        print(f"missing {archive}: run python tests/upgrade/edge/provision.py first", file=sys.stderr)
        raise SystemExit(MISSING)
    actual = digest(archive)
    if actual != PIN["sha256"]:
        archive.unlink()
        print(f"{archive} has SHA-256 {actual}, expected {PIN['sha256']}; deleted", file=sys.stderr)
        raise SystemExit(MISMATCH)
    return archive


def download():
    if os.name != "nt":
        found = shutil.which("nginx")
        if not found:
            print("nginx is not on PATH: install the distro package (with headers-more), e.g. "
                  "apt install nginx libnginx-mod-http-headers-more-filter", file=sys.stderr)
            return MISSING
        print(f"nginx: {found}")
        return 0
    archive = cache_dir() / PIN["file"]
    if not archive.is_file():
        archive.parent.mkdir(parents=True, exist_ok=True)
        partial = archive.with_suffix(".part")
        context = ssl.create_default_context()
        with urllib.request.urlopen(PIN["url"], timeout=120, context=context) as response, open(partial, "wb") as out:
            shutil.copyfileobj(response, out)
        os.replace(partial, archive)
    verified_zip()
    print(f"OpenResty {PIN['version']} (nginx {PIN['nginx']}): {archive} SHA-256 {PIN['sha256']}")
    return 0


def extract(dest):
    if os.name != "nt":
        found = shutil.which("nginx")
        if not found:
            raise SystemExit(MISSING)
        print(json.dumps({"nginx": found}))
        return 0
    archive = verified_zip()
    dest = Path(dest)
    root = PIN["root"] + "/"
    # nginx.exe with its DLLs, and lualib/ (OpenResty's Lua module loads resty.core from there at startup).
    with zipfile.ZipFile(archive) as bundle:
        for member in bundle.infolist():
            relative = member.filename[len(root):] if member.filename.startswith(root) else ""
            parts = relative.split("/")
            if member.is_dir() or not relative or ".." in parts or "\\" in relative or ":" in relative:
                continue
            if not (parts[0] == "lualib" or (len(parts) == 1 and relative.endswith((".exe", ".dll")))):
                continue
            target = dest.joinpath(*parts)
            target.parent.mkdir(parents=True, exist_ok=True)
            with bundle.open(member) as source, open(target, "wb") as out:
                shutil.copyfileobj(source, out)
    nginx = dest / "nginx.exe"
    if not nginx.is_file():
        raise SystemExit(MISSING)
    print(json.dumps({"nginx": str(nginx), "version": PIN["version"], "sha256": PIN["sha256"]}))
    return 0


if __name__ == "__main__":
    if len(sys.argv) == 1:
        raise SystemExit(download())
    if len(sys.argv) == 3 and sys.argv[1] == "extract":
        raise SystemExit(extract(sys.argv[2]))
    raise SystemExit(__doc__)
