#!/usr/bin/env python3
"""Render the Lab Manager HTTPS edge (nginx) configuration and switch its HSTS stage.

Production (on the VM; see docs/https-edge.md):
  python3 scripts/edge-config.py render --prefix /srv/lab-manager-edge --out /srv/lab-manager-edge/conf.cutover \\
      --server-name ftlab.nvidia.com --listen 0.0.0.0 --listen [::] --https-port 443 --legacy-port 8000 \\
      --http-port 80 --upstream-port 8001 --cert /path/fullchain.pem --key /path/privkey.pem
  (the same with --no-legacy-port and --out .../conf.staged: the front door before the cutover window)
  python3 scripts/edge-config.py hsts --conf-dir /srv/lab-manager-edge/conf stage1

The verification fixture renders the same templates (deploy/edge) with loopback values. Standard library only.
"""
import argparse
import hashlib
import ipaddress
import json
import os
import posixpath
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TEMPLATES = ROOT / "deploy" / "edge"
MANIFEST = "edge-config.json"
HSTS_STAGES = ("off", "stage1", "stage2", "clear")
CSP_STAGES = ("enforce", "report-only")   # enforce is the default; report-only is the rollback stage
# A staged setting: the active file (an include) is a copy of <folder>/<stage>.conf.
STAGED = {"hsts": ("lab-manager-hsts.conf", HSTS_STAGES), "csp": ("lab-manager-csp.conf", CSP_STAGES)}
# Rendered file -> template (".in" templates have placeholders; the others are copied as they are).
FILES = {
    "nginx.conf": "nginx.conf.in",
    "lab-manager.conf": "lab-manager.conf.in",
    "lab-manager-locations.conf": "lab-manager-locations.conf.in",
    "lab-manager-proxy.conf": "lab-manager-proxy.conf.in",
    "lab-manager-assets.conf": "lab-manager-assets.conf",
    "lab-manager-headers.conf": "lab-manager-headers.conf",
    "lab-manager-nosniff.conf": "lab-manager-nosniff.conf",
    "lab-manager-shell-headers.conf": "lab-manager-shell-headers.conf",
    "lab-manager-frame-headers.conf": "lab-manager-frame-headers.conf",
    **{f"{kind}/{stage}.conf": f"{kind}/{stage}.conf" for kind, (_, stages) in STAGED.items() for stage in stages},
}
PLACEHOLDER = re.compile(r"\{\{(\w+)\}\}")
LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
# Characters that could end or extend an nginx directive, or that nginx would read as a variable or an escape.
UNSAFE = re.compile(r"[\s;{}\"'`$#\\]|[\x00-\x1f\x7f]")


class ConfigError(Exception):
    pass


def server_name(value):
    name = value.strip().lower()
    try:
        ipaddress.ip_address(name.strip("[]"))
    except ValueError:
        pass
    else:
        raise ConfigError(f"--server-name must be a DNS name, not an IP literal: {value}")
    if len(name) > 253 or not re.fullmatch(rf"{LABEL}(?:\.{LABEL})+", name) or name.rsplit(".", 1)[-1].isdigit():
        raise ConfigError(f"--server-name must be a fully qualified DNS name such as ftlab.nvidia.com: {value}")
    return name


def port(value, what):
    if not 1 <= value <= 65535:
        raise ConfigError(f"{what} must be between 1 and 65535: {value}")
    return value


def listen_address(value):
    raw = value.strip()
    inner = raw[1:-1] if raw.startswith("[") and raw.endswith("]") else raw
    try:
        address = ipaddress.ip_address(inner)
    except ValueError:
        raise ConfigError(f"--listen must be an IPv4 or IPv6 address such as 0.0.0.0 or [::]: {value}") from None
    return f"[{address.compressed}]" if address.version == 6 else str(address)


def config_path(value, what):
    path = value.replace("\\", "/") if os.name == "nt" else value
    if not (posixpath.isabs(path) or re.match(r"^[A-Za-z]:/", path)):
        raise ConfigError(f"{what} must be an absolute path: {value}")
    if UNSAFE.search(path) or ".." in path.split("/"):
        raise ConfigError(f"{what} contains a character or segment not allowed in the edge configuration: {value}")
    return path.rstrip("/") or "/"


def values_from(args):
    https_port = port(args.https_port, "--https-port")
    legacy_port = None if args.no_legacy_port else port(args.legacy_port, "--legacy-port")
    upstream_port = port(args.upstream_port, "--upstream-port")
    http_port = port(args.http_port, "--http-port") if args.http_port is not None else None
    if upstream_port == args.legacy_port:
        raise ConfigError("--upstream-port must differ from --legacy-port: the legacy port only redirects")
    ports = [p for p in (https_port, legacy_port, http_port, upstream_port) if p is not None]
    if len(set(ports)) != len(ports):
        raise ConfigError(f"the HTTPS, legacy, plain HTTP and upstream ports must all differ: {ports}")
    listen = [listen_address(value) for value in args.listen]
    if len(set(listen)) != len(listen):
        raise ConfigError(f"--listen repeats an address: {args.listen}")
    if args.worker_processes != "auto" and not (args.worker_processes.isdigit() and 1 <= int(args.worker_processes) <= 64):
        raise ConfigError(f"--worker-processes must be auto or 1-64: {args.worker_processes}")
    if args.worker_user is not None and not re.fullmatch(r"[a-z_][a-z0-9_-]{0,31}", args.worker_user):
        raise ConfigError(f"--worker-user must be a plain user name: {args.worker_user}")
    modules = [config_path(value, "--load-module") for value in args.load_module]
    if any(not module.endswith(".so") for module in modules):
        raise ConfigError("--load-module must name a dynamic module file (.so)")
    name = server_name(args.server_name)
    prefix = config_path(args.prefix, "--prefix")
    return {
        "server_name": name,
        "canonical": name if https_port == 443 else f"{name}:{https_port}",
        "https_port": https_port,
        "legacy_port": legacy_port,
        "http_port": http_port,
        "upstream_port": upstream_port,
        "listen": listen,
        "cert": config_path(args.cert, "--cert"),
        "key": config_path(args.key, "--key"),
        "prefix": prefix,
        "conf_dir": config_path(args.out, "--out") if args.out else f"{prefix}/conf",
        "log_dir": config_path(args.log_dir, "--log-dir") if args.log_dir else f"{prefix}/logs",
        "assets_root": config_path(args.assets_root, "--assets-root") if args.assets_root else f"{prefix}/retained",
        "worker_processes": args.worker_processes,
        "worker_user": args.worker_user,
        "load_modules": modules,
    }


def render_text(text, values, source):
    """{{name}} is a value; a line holding a list value ({{addr}}, {{load_module}}, {{worker_user}}) is written once per
    item, possibly never; lines between "#if name" and "#endif" are kept only when that value is set."""
    scalars = {key: str(value) for key, value in values.items() if not isinstance(value, list) and value is not None}
    lists = {"addr": values["listen"], "load_module": values["load_modules"],
             "worker_user": [values["worker_user"]] if values["worker_user"] else []}
    flags = {key: value is not None for key, value in values.items() if not isinstance(value, list)}
    out, skipping = [], []
    for number, line in enumerate(text.splitlines(), 1):
        stripped = line.strip()
        condition = re.fullmatch(r"#if (\w+)", stripped)
        if condition:
            if condition.group(1) not in flags:
                raise ConfigError(f"{source}:{number}: unknown condition {condition.group(1)}")
            skipping.append(not flags[condition.group(1)])
            continue
        if stripped == "#endif":
            if not skipping:
                raise ConfigError(f"{source}:{number}: #endif without #if")
            skipping.pop()
            continue
        if any(skipping):
            continue
        names = PLACEHOLDER.findall(line)
        unknown = sorted({name for name in names if name not in scalars and name not in lists})
        if unknown:
            raise ConfigError(f"{source}:{number}: no value for {', '.join(unknown)}")
        repeated = sorted({name for name in names if name in lists})
        if len(repeated) > 1:
            raise ConfigError(f"{source}:{number}: more than one list value on a line")
        items = lists[repeated[0]] if repeated else [None]
        for item in items:
            out.append(PLACEHOLDER.sub(lambda match: item if match.group(1) in lists else scalars[match.group(1)], line))
    if skipping:
        raise ConfigError(f"{source}: #if without #endif")
    return "\n".join(out) + "\n"


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def write_atomic(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    temporary.write_bytes(data)
    os.replace(temporary, path)


def cmd_render(args):
    values = values_from(args)
    out = Path(values["conf_dir"])
    if out.exists() and any(out.iterdir()):
        if not args.replace or not (out / MANIFEST).is_file():
            raise ConfigError(f"{out} is not empty; render into a new folder (or --replace one rendered by this tool)")
    rendered, templates = {}, {}
    for name, template in FILES.items():
        raw = (TEMPLATES / template).read_bytes()
        templates[template] = sha256(raw)
        text = raw.decode("utf-8").replace("\r\n", "\n")
        rendered[name] = (render_text(text, values, template) if template.endswith(".in") else text).encode("utf-8")
    for kind, (active, _) in STAGED.items():
        rendered[active] = rendered[f"{kind}/{getattr(args, kind)}.conf"]
    for directory in (values["prefix"], values["log_dir"]):
        Path(directory).mkdir(mode=0o750, parents=True, exist_ok=True)
    if not args.assets_root:   # nothing retained yet: every /assets/ request goes to the app
        Path(values["assets_root"], "assets").mkdir(mode=0o755, parents=True, exist_ok=True)
    for name, data in rendered.items():
        write_atomic(out / name, data)
    manifest = {"generator": "scripts/edge-config.py", "values": values, "hsts": args.hsts, "csp": args.csp,
                "templates": templates, "files": {name: sha256(data) for name, data in sorted(rendered.items())}}
    write_atomic(out / MANIFEST, (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode("utf-8"))
    conf = f"{values['conf_dir']}/nginx.conf"
    print(f"rendered {len(rendered)} files into {out} for https://{values['canonical']}/ (HSTS {args.hsts}, CSP {args.csp})")
    print(f"validate: nginx -t -p {values['prefix']} -c {conf}")
    return 0


def cmd_stage(args):
    """Switches a staged setting (HSTS or CSP) of a rendered folder: the active include becomes a copy of the stage."""
    active, _ = STAGED[args.command]
    conf_dir = Path(config_path(args.conf_dir, "--conf-dir"))
    manifest_path = conf_dir / MANIFEST
    if not manifest_path.is_file():
        raise ConfigError(f"{conf_dir} was not rendered by scripts/edge-config.py ({MANIFEST} is missing)")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    source = conf_dir / args.command / f"{args.stage}.conf"
    if not source.is_file():
        raise ConfigError(f"{source} is missing: render this folder again with the current scripts/edge-config.py")
    data = source.read_bytes()
    write_atomic(conf_dir / active, data)
    manifest[args.command] = args.stage
    manifest["files"][active] = sha256(data)
    write_atomic(manifest_path, (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode("utf-8"))
    values = manifest["values"]
    conf = f"{values['conf_dir']}/nginx.conf"
    print(f"{args.command.upper()} {args.stage} written to {conf_dir / active}; it applies after a validated reload:")
    print(f"  nginx -t -p {values['prefix']} -c {conf} && nginx -s reload -p {values['prefix']} -c {conf}")
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description="Lab Manager HTTPS edge configuration (nginx)")
    sub = parser.add_subparsers(dest="command", required=True)
    render = sub.add_parser("render", help="render deploy/edge into a new configuration folder")
    render.add_argument("--server-name", required=True, help="canonical DNS name (the certificate's SAN)")
    render.add_argument("--listen", action="append", required=True, help="listen address; repeat (0.0.0.0, [::])")
    render.add_argument("--https-port", type=int, default=443)
    render.add_argument("--legacy-port", type=int, default=8000, help="old plain HTTP port: TLS + redirect only")
    render.add_argument("--no-legacy-port", action="store_true",
                        help="front door staged before the cutover, while the old backend still holds the legacy port")
    render.add_argument("--http-port", type=int, default=None, help="optional plain HTTP port (80): redirect only")
    render.add_argument("--upstream-port", type=int, required=True, help="private uvicorn port on 127.0.0.1")
    render.add_argument("--cert", required=True, help="certificate chain (PEM), leaf first")
    render.add_argument("--key", required=True, help="private key (PEM)")
    render.add_argument("--prefix", required=True, help="nginx prefix: pid and temporary files")
    render.add_argument("--out", help="configuration folder (default <prefix>/conf)")
    render.add_argument("--log-dir", help="log folder (default <prefix>/logs)")
    render.add_argument("--assets-root", help="retained front-end files, served first for /assets/ (LAB_MANAGER_EDGE_ASSETS, "
                                              "kept by scripts/edge-assets.py; default <prefix>/retained, empty)")
    render.add_argument("--worker-processes", default="auto")
    render.add_argument("--worker-user", help="unprivileged worker user when nginx starts as root")
    render.add_argument("--load-module", action="append", default=[], help="dynamic module (.so), e.g. headers-more")
    render.add_argument("--hsts", choices=HSTS_STAGES, default="off")
    render.add_argument("--csp", choices=CSP_STAGES, default="enforce",
                        help="the shell policy: enforce (default), or report-only to roll back a directive that a real "
                             "device needs (frame-ancestors 'none' stays enforced)")
    render.add_argument("--replace", action="store_true", help="overwrite a folder this tool rendered before")
    for kind, (_, stages) in STAGED.items():
        stage = sub.add_parser(kind, help=f"switch the {kind.upper()} stage of a rendered configuration")
        stage.add_argument("--conf-dir", required=True)
        stage.add_argument("stage", choices=stages)
    args = parser.parse_args(argv)
    try:
        return cmd_render(args) if args.command == "render" else cmd_stage(args)
    except ConfigError as error:
        print(f"edge-config: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
