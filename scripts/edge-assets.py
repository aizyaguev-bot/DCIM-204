#!/usr/bin/env python3
"""Keep the front-end files of recent releases where the HTTPS edge serves them first.

  python3 scripts/edge-assets.py sync   --root DIR --dist frontend/dist --release <label>
  python3 scripts/edge-assets.py prune  --root DIR [--keep-days 30] [--keep-releases 20] [--dry-run]
  python3 scripts/edge-assets.py verify --root DIR [--dist frontend/dist]

DIR is LAB_MANAGER_EDGE_ASSETS in .env and the edge's --assets-root. It holds assets/ (what nginx serves as
/assets/, before asking the app) and releases/ (one record per sync: when, which release, which files).
A page that is already open keeps loading its lazy chunks after an update, and a rollback finds its files.

sync copies every content-fingerprinted file (name-HASH.ext) of DIST/assets and writes NAME.gz next to compressible
ones (gzip level 9; decodes to the same bytes). It never overwrites a fingerprinted file: an existing file with
other content is reported and left alone (exit 3).
prune deletes a retained file only when it is older than --keep-days AND none of the newest --keep-releases release
records lists it; it does nothing while no release is recorded.
Standard library only.
"""
import argparse
import gzip
import json
import os
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

# The same pattern as the edge's $lab_manager_fingerprinted map (deploy/edge/lab-manager.conf.in).
FINGERPRINT = re.compile(r"[A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8}\.(?:js|mjs|css|map|json|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|wasm)")
COMPRESSIBLE = (".js", ".mjs", ".css", ".map", ".json", ".svg")
CONFLICT = 3


class AssetsError(Exception):
    pass


def absolute(value, what):
    path = Path(value)
    if not path.is_absolute():
        raise AssetsError(f"{what} must be an absolute path: {value}")
    return path


def create_once(target, data):
    """Writes target only if it does not exist (an atomic link of a finished temporary file). False if it existed."""
    temporary = target.with_name(f".{target.name}.{os.getpid()}.tmp")
    temporary.write_bytes(data)
    os.chmod(temporary, 0o644)
    try:
        os.link(temporary, target)
        return True
    except FileExistsError:
        return False
    finally:
        temporary.unlink(missing_ok=True)


def gzipped(data):
    return gzip.compress(data, compresslevel=9, mtime=0)


def decodes_to(path, data):
    try:
        return gzip.decompress(path.read_bytes()) == data
    except (OSError, EOFError):
        return False


def cmd_sync(args):
    root = absolute(args.root, "--root")
    assets = Path(args.dist) / "assets"
    if not assets.is_dir():
        raise AssetsError(f"{assets} is not a built front end (no assets folder)")
    label = re.sub(r"[^A-Za-z0-9._-]", "-", args.release)[:40] or "release"
    retained, releases = root / "assets", root / "releases"
    for folder in (root, retained, releases):
        folder.mkdir(mode=0o755, parents=True, exist_ok=True)
    added, kept, skipped, conflicts = [], [], [], []
    files = sorted(path for path in assets.iterdir() if path.is_file())
    for source in files:
        if not FINGERPRINT.fullmatch(source.name):
            skipped.append(source.name)
            continue
        data = source.read_bytes()
        target = retained / source.name
        if create_once(target, data):
            added.append(source.name)
        elif target.read_bytes() == data:
            kept.append(source.name)
        else:
            conflicts.append(source.name)
            continue
        if source.name.endswith(COMPRESSIBLE):
            compressed = retained / (source.name + ".gz")
            if not create_once(compressed, gzipped(data)) and not decodes_to(compressed, data):
                conflicts.append(compressed.name)
    names = [path.name for path in files if FINGERPRINT.fullmatch(path.name)]
    now = datetime.now(timezone.utc)
    record = {"release": label, "synced_at": now.isoformat(timespec="seconds"), "files": names}
    name = f"{now.strftime('%Y%m%dT%H%M%S%fZ')}-{label}.json"
    create_once(releases / name, (json.dumps(record, indent=1) + "\n").encode())
    print(json.dumps({"root": str(root), "release": label, "added": len(added), "kept": len(kept),
                      "skipped": skipped, "conflicts": conflicts}))
    if conflicts:
        print("edge-assets: a retained file has other content than this release's file of the same name; nothing was "
              "overwritten. Run verify and investigate: " + ", ".join(conflicts), file=sys.stderr)
        return CONFLICT
    return 0


def release_records(root):
    folder = root / "releases"
    if not folder.is_dir():
        return []
    records = []
    for path in sorted(folder.glob("*.json")):
        try:
            records.append((path, json.loads(path.read_text(encoding="utf-8"))))
        except (OSError, ValueError):
            raise AssetsError(f"unreadable release record {path}; not pruning") from None
    return records


def cmd_prune(args):
    root = absolute(args.root, "--root")
    if args.keep_days < 1 or args.keep_releases < 1:
        raise AssetsError("--keep-days and --keep-releases must be at least 1")
    records = release_records(root)
    if not records:
        print(json.dumps({"root": str(root), "deleted": [], "note": "no release recorded; nothing pruned"}))
        return 0
    newest = records[-args.keep_releases:]
    keep = {name for _, record in newest for name in record.get("files", [])}
    cutoff = time.time() - args.keep_days * 86400
    deleted = []
    for path in sorted((root / "assets").iterdir()):
        base = path.name[:-3] if path.name.endswith(".gz") else path.name
        if not path.is_file() or not FINGERPRINT.fullmatch(base) or base in keep:
            continue
        original = path.with_name(base)
        age_from = original if original.is_file() else path
        if age_from.stat().st_mtime >= cutoff:
            continue
        deleted.append(path.name)
        if not args.dry_run:
            path.unlink()
    old_records = [path.name for path, _ in records[:-args.keep_releases] if path.stat().st_mtime < cutoff]
    if not args.dry_run:
        for name in old_records:
            (root / "releases" / name).unlink()
    print(json.dumps({"root": str(root), "dry_run": args.dry_run, "deleted": deleted, "records_deleted": old_records,
                      "kept_releases": [path.name for path, _ in newest]}))
    return 0


def cmd_verify(args):
    root = absolute(args.root, "--root")
    retained = root / "assets"
    problems = []
    if not retained.is_dir():
        problems.append(f"{retained} is missing")
    else:
        for path in sorted(retained.iterdir()):
            if path.name.startswith(".") and path.name.endswith(".tmp"):
                problems.append(f"leftover temporary file {path.name}")
            elif path.name.endswith(".gz"):
                original = path.with_name(path.name[:-3])
                if not original.is_file() or not decodes_to(path, original.read_bytes()):
                    problems.append(f"{path.name} does not decode to {original.name}")
        records = release_records(root)
        if records:
            for name in records[-1][1].get("files", []):
                if not (retained / name).is_file():
                    problems.append(f"{name} of the newest release is missing")
    if args.dist and not (Path(args.dist) / "assets").is_dir():
        problems.append(f"{args.dist} has no assets folder")
    elif args.dist:
        for source in sorted((Path(args.dist) / "assets").iterdir()):
            if FINGERPRINT.fullmatch(source.name):
                target = retained / source.name
                if not target.is_file() or target.read_bytes() != source.read_bytes():
                    problems.append(f"{source.name} is not retained with identical content")
    print(json.dumps({"root": str(root), "problems": problems}))
    return 1 if problems else 0


def main(argv=None):
    parser = argparse.ArgumentParser(description="Retained front-end files for the Lab Manager HTTPS edge")
    sub = parser.add_subparsers(dest="command", required=True)
    sync = sub.add_parser("sync", help="add a release's fingerprinted files (never overwrites)")
    sync.add_argument("--root", required=True)
    sync.add_argument("--dist", required=True, help="the built front end (frontend/dist)")
    sync.add_argument("--release", required=True, help="a label for this release, e.g. the commit")
    prune = sub.add_parser("prune", help="delete old files no recent release needs")
    prune.add_argument("--root", required=True)
    prune.add_argument("--keep-days", type=int, default=30)
    prune.add_argument("--keep-releases", type=int, default=20)
    prune.add_argument("--dry-run", action="store_true")
    verify = sub.add_parser("verify", help="check the retained files")
    verify.add_argument("--root", required=True)
    verify.add_argument("--dist")
    args = parser.parse_args(argv)
    try:
        return {"sync": cmd_sync, "prune": cmd_prune, "verify": cmd_verify}[args.command](args)
    except AssetsError as error:
        print(f"edge-assets: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
