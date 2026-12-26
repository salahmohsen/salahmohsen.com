"""Build or verify inert Brain release inputs from an approved commit."""

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import tarfile
import tomllib
from importlib.metadata import version
from importlib.util import find_spec
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FLOOR = "24116bc2047cbcf69970c00d429bd0c70cb954b1"
HERMES = "8fc0374447313e276f6b9a2764bfc750190c966a"
SYNC = ["uv", "sync", "--frozen", "--no-dev", "--no-install-project", "--extra", "telegram", "--extra", "sms"]


def check(condition):
    if not condition:
        raise ValueError("Incompatible release")


def git(*args, root=ROOT):
    return subprocess.check_output(["git", "--no-optional-locks", *args], cwd=root)


def artifacts(revision):
    check(re.fullmatch("[0-9a-f]{40}", revision))
    git("merge-base", "--is-ancestor", FLOOR, revision)
    check(git("rev-parse", revision + "^{commit}").decode().strip() == revision)
    source = git("-c", "tar.umask=0002", "archive", "--format=tar", revision)
    worker = git("show", revision + ":scripts/archive_worker.py")
    node = git("show", revision + ":.nvmrc").decode().strip()
    pnpm = json.loads(git("show", revision + ":package.json"))["packageManager"]
    check(re.fullmatch(r"26\.\d+\.\d+", node) and re.fullmatch(r"pnpm@\d+\.\d+\.\d+", pnpm))
    check(f"FROM node:{node}-alpine AS runner".encode() in git("show", revision + ":Dockerfile"))
    manifest = {
        "revision": revision,
        "source": {"file": "source.tar", "sha256": hashlib.sha256(source).hexdigest()},
        "node": node, "packageManager": pnpm,
        "hermes": {"revision": HERMES, "python": "3.14", "install": SYNC},
        "site": {"dockerfile": "Dockerfile", "target": "runner", "processes": 1,
                 "labels": {"org.opencontainers.image.revision": revision}},
        "broker": {"processes": 1, "install": ["pnpm", "install", "--frozen-lockfile"],
                   "entry": ["python", "-B", "scripts/telegram_gateway.py"],
                   "modes": ["serve", "filter"], "proxy": "127.0.0.1:8645", "umask": "077"},
        "worker": {"file": "archive_worker.py", "sha256": hashlib.sha256(worker).hexdigest(),
                   "scheduler": "existing Hermes", "no_agent": True, "deliver": "local",
                   "HERMES_CRON_SCRIPT_TIMEOUT": 240},
    }
    return {"source.tar": source, "archive_worker.py": worker,
            "release.json": (json.dumps(manifest, sort_keys=True, indent=2) + "\n").encode()}


def bundle(revision, output):
    check(not output.resolve().is_relative_to(ROOT))
    files = artifacts(revision)
    output.mkdir(mode=0o700)
    for name, data in files.items():
        with (output / name).open("xb") as stream:
            stream.write(data)


def verify(revision, folder):
    files = artifacts(revision)
    check(not folder.is_symlink() and {p.name for p in folder.iterdir()} == set(files))
    for name, data in files.items():
        path = folder / name
        check(not path.is_symlink() and path.is_file() and path.read_bytes() == data)


def staged(revision, folder, site_revision, broker, worker):
    verify(revision, folder)
    check(site_revision == revision and not broker.is_symlink())
    check(not worker.is_symlink() and worker.is_file()
          and worker.read_bytes() == (folder / "archive_worker.py").read_bytes())
    with tarfile.open(folder / "source.tar") as archive:
        expected = {entry.name: entry for entry in archive if not entry.isdir()}
        for parent, dirs, names in broker.walk(on_error=walk_error):
            if parent == broker and "node_modules" in dirs:
                dirs.remove("node_modules")
            for name in names:
                path = parent / name
                entry = expected.pop(str(path.relative_to(broker)), None)
                check(entry is not None)
                if entry.issym():
                    check(path.is_symlink() and os.readlink(path) == entry.linkname)
                else:
                    check(entry.isfile() and not path.is_symlink() and path.is_file()
                          and path.read_bytes() == archive.extractfile(entry).read())
        check(not expected)


def walk_error(error):
    raise error


def runtime(hermes):
    check(sys.version_info[:2] == (3, 14) and sys.prefix != sys.base_prefix)
    check(git("rev-parse", "HEAD", root=hermes).decode().strip() == HERMES)
    check(not git("status", "--porcelain", "--ignored", root=hermes))
    for name in ("gateway", "hermes_cli", "agent"):
        check(Path(find_spec(name).origin).resolve() == hermes / name / "__init__.py")
    locked = tomllib.loads((hermes / "uv.lock").read_text())["package"]
    for module, package in (("telegram", "python-telegram-bot"), ("httpx", "httpx"),
                            ("aiohttp", "aiohttp"), ("wcwidth", "wcwidth")):
        check(Path(find_spec(module).origin).resolve().is_relative_to(Path(sys.prefix).resolve()))
        check([p["version"] for p in locked if p["name"] == package] == [version(package)])
    subprocess.run([*SYNC, "--check", "--offline"], cwd=hermes, check=True,
                   env=dict(os.environ, UV_PROJECT_ENVIRONMENT=sys.prefix))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(required=True)
    for name in ("bundle", "verify", "preflight"):
        command = commands.add_parser(name)
        command.add_argument("revision")
        command.add_argument("folder", type=Path)
        command.set_defaults(action=name)
        if name != "bundle":
            command.add_argument("hermes", type=Path)
        if name == "preflight":
            command.add_argument("site_revision")
            command.add_argument("broker", type=Path)
            command.add_argument("worker", type=Path)
    args = parser.parse_args()
    if args.action == "bundle":
        bundle(args.revision, args.folder)
        return
    if args.action == "verify":
        verify(args.revision, args.folder)
    else:
        staged(args.revision, args.folder, args.site_revision, args.broker, args.worker)
        node = subprocess.check_output(["node", "--version"], text=True).strip()
        check(node == "v" + (args.broker / ".nvmrc").read_text().strip())
        check(os.access(args.broker / "node_modules/.bin/tsx", os.X_OK))
    runtime(args.hermes.resolve())


if __name__ == "__main__":
    main()
