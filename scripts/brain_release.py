"""Build or verify inert Brain release inputs from an approved commit."""

import argparse
import hashlib
import io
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
FIRST_SEPARATE_ROLLBACK = "11dc8e8576c42386550e4e54dcb38ffc9e9e1185"
LOCKED_BROKER = "f9884b99be315d185b6001062a449ac9f657ad56"
ASYNC_BASELINE = "deffc466bbb32bd614a501bdd8926f1c2c10d73d"
SITE_FILE = "/app/.brain-release-revision"
SITE_LABEL = "org.opencontainers.image.revision"
HERMES = "8fc0374447313e276f6b9a2764bfc750190c966a"
SYNC = ["uv", "sync", "--frozen", "--no-dev", "--no-install-project", "--extra", "telegram", "--extra", "sms"]


def check(condition):
    if not condition:
        raise ValueError("Incompatible release")


def git(*args, root=ROOT):
    return subprocess.check_output(["git", "--no-optional-locks", *args], cwd=root)


def source_archive(revision, floor):
    check(re.fullmatch("[0-9a-f]{40}", revision))
    git("merge-base", "--is-ancestor", floor, revision)
    check(git("rev-parse", revision + "^{commit}").decode().strip() == revision)
    return git("-c", "tar.umask=0002", "archive", "--format=tar", revision)


def artifacts(revision):
    source = source_archive(revision, FLOOR)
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
                 "revisionFile": SITE_FILE, "revisionLabel": SITE_LABEL},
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


def site_revision(label, file):
    if file is not None:
        check(re.fullmatch(b"[0-9a-f]{40}\n", file))
        baked = file[:-1].decode()
        check(label is None or label == baked)
        return baked
    check(label is not None and re.fullmatch("[0-9a-f]{40}", label))
    return label


def inspect_site(image):
    check(re.fullmatch("sha256:[0-9a-f]{64}", image))
    container = subprocess.check_output([
        "docker", "create", "--pull=never", "--network=none", "--entrypoint=/bin/true", image,
    ], text=True).strip()
    try:
        template = ('{{range $k,$v := .Config.Labels}}{{if eq $k "' + SITE_LABEL +
                    '"}}{{json $v}}{{end}}{{end}}')
        label = subprocess.check_output([
            "docker", "container", "inspect", "--format", template, container,
        ], text=True).strip()
        result = subprocess.run(["docker", "cp", container + ":" + SITE_FILE, "-"], capture_output=True)
        file = None
        if result.returncode:
            missing = f"Error response from daemon: Could not find the file {SITE_FILE} in container {container}"
            check(result.stderr.decode().strip() == missing)
        else:
            with tarfile.open(fileobj=io.BytesIO(result.stdout)) as archive:
                entry, = archive.getmembers()
                check(entry.isfile() and entry.uid == 0 and entry.mode == 0o444 and entry.size == 41)
                file = archive.extractfile(entry).read()
        return site_revision(json.loads(label) if label else None, file)
    finally:
        subprocess.run(["docker", "rm", "-v", container], stdout=subprocess.DEVNULL, check=True)


def staged(revision, folder, site, broker, worker, broker_only=None):
    verify(revision, folder)
    check(site == revision)
    if not broker_only:
        git("merge-base", "--is-ancestor", ASYNC_BASELINE, revision)
    check(not worker.is_symlink() and worker.is_file()
          and worker.read_bytes() == (folder / "archive_worker.py").read_bytes())
    with (folder / "source.tar").open("rb") as source:
        verify_broker(source, broker)
    if broker_only:
        prior, previous = broker_only
        git("merge-base", "--is-ancestor", LOCKED_BROKER, revision)
        source = source_archive(prior, FIRST_SEPARATE_ROLLBACK)
        git("merge-base", "--is-ancestor", prior, revision)
        contract = "src/modules/archive/model/conversation.ts"
        check(git("show", prior + ":" + contract) == git("show", revision + ":" + contract))
        check(prior != revision and Path(previous).resolve() != broker.resolve())
        verify_broker(io.BytesIO(source), Path(previous))
        if git("merge-base", FLOOR, prior).decode().strip() != FLOOR:
            git("merge-base", "--is-ancestor", prior, FLOOR)
            print("Pre-#39 rollback: hold Brain DM sends until a verified #39+ broker is restored.",
                  file=sys.stderr)


def verify_broker(source, broker):
    check(not broker.is_symlink())
    with tarfile.open(fileobj=source) as archive:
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
            command.add_argument("site_image")
            command.add_argument("broker", type=Path)
            command.add_argument("worker", type=Path)
            command.add_argument("--broker-only", nargs=2, metavar=("PRIOR_REV", "PRIOR_BROKER"))
    args = parser.parse_args()
    if args.action == "bundle":
        bundle(args.revision, args.folder)
        return
    if args.action == "verify":
        verify(args.revision, args.folder)
    else:
        staged(args.revision, args.folder, inspect_site(args.site_image), args.broker, args.worker,
               args.broker_only)
        node = subprocess.check_output(["node", "--version"], text=True).strip()
        check(node == "v" + (args.broker / ".nvmrc").read_text().strip())
        check(os.access(args.broker / "node_modules/.bin/tsx", os.X_OK))
    runtime(args.hermes.resolve())


if __name__ == "__main__":
    main()
