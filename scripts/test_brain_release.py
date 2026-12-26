"""Exercise release checks against local, committed sources only."""

import io
import os
import subprocess
import sys
import tarfile
import tempfile
import unittest
from contextlib import redirect_stderr
from pathlib import Path

from brain_release import ASYNC_BASELINE, FIRST_SEPARATE_ROLLBACK, ROOT, bundle, git, site_revision, staged, verify


SYNC_REVISION = "54fd41024138bd388c50e1fb0a1d08a660f2e79e"


async def reopen(home, previous, current):
    from private_dialogue import Dialogue
    from telegram_dedicated import Dedicated
    from telegram_proxy import Proxy
    from test_telegram import OWNER, update

    config = dict(telegram=OWNER, local="12345:local")
    db = home / ".brain.sqlite"
    if not previous:
        Proxy(db, config, None, None).db.close()
    proxy = Proxy(db, dict(config, telegram_mode="separate"), None, None, separate="56789")
    dialogue = Dialogue(config, None, None, dedicated=proxy.dedicated)
    dedicated = Dedicated(home, OWNER, "56789", None, dialogue)
    try:
        assert dialogue.continuation is None
        if previous:
            assert proxy.db.execute("SELECT boundary FROM routing").fetchone() == (previous,)
            assert dedicated.db.execute("SELECT max(message) FROM receipts").fetchone() == (previous,)
            for mid, text in ((previous, "duplicate"), (previous - 1, "/new")):
                event = update(mid, text)
                event["message"]["date"] = dedicated.started + 1
                assert not await proxy.route(event)
                await dedicated.route(event)
                assert dedicated.task is None
        event = update(current, "/unused")
        event["message"]["date"] = dedicated.started + 1
        await proxy.route(event)
        await dedicated.route(event)
        assert proxy.db.execute("SELECT boundary FROM routing").fetchone() == (current,)
        assert dedicated.db.execute("SELECT max(message) FROM receipts").fetchone() == (current,)
        print(proxy.dedicated)
    finally:
        proxy.db.close()
        dedicated.db.close()


def check_epochs(home, old, broker):
    home.mkdir()
    epochs = set()
    for tree, previous, current in ((old, 0, 10), (broker, 10, 20), (old, 20, 30)):
        epochs.add(subprocess.check_output([
            sys.executable, "-B", "-c",
            "import asyncio, pathlib, sys; from test_brain_release import reopen; "
            "sys.path.insert(0, sys.argv[1]); "
            f"asyncio.run(reopen(pathlib.Path.home(), {previous}, {current}))",
            tree / "scripts",
        ], cwd=ROOT / "scripts", env=dict(os.environ, HOME=str(home), HERMES_HOME=str(home))))
    assert len(epochs) == 1


class Release(unittest.TestCase):
    def test_revision_stage(self):
        script = (ROOT / "Dockerfile").read_text().split("<<'JS'\n", 1)[1].split("\nJS\n", 1)[0]
        revision = git("rev-parse", "HEAD")
        with tempfile.TemporaryDirectory() as directory:
            repo = Path(directory) / ".git"
            ref = repo / "refs/heads/main"
            ref.parent.mkdir(parents=True)
            head = repo / "HEAD"

            def resolve(override=""):
                return subprocess.run(["node", "--input-type=module"], input=script.encode(),
                                      cwd=directory, capture_output=True, check=True,
                                      env=dict(os.environ, BRAIN_RELEASE_REVISION=override)).stdout

            with self.assertRaises(subprocess.CalledProcessError):
                resolve()
            self.assertEqual(resolve(revision.decode().strip()), revision)
            head.write_bytes(revision)
            self.assertEqual(resolve(), revision)
            head.write_text("ref: refs/heads/main\n")
            with self.assertRaises(subprocess.CalledProcessError):
                resolve()
            (repo / "packed-refs").write_bytes(b"# pack-refs\n" + revision.rstrip() + b" refs/heads/main\n")
            self.assertEqual(resolve(), revision)
            ref.write_text("a" * 40 + "\n")
            self.assertEqual(resolve(), ref.read_bytes())
            ref.write_text("A" * 40 + "\n")
            with self.assertRaises(subprocess.CalledProcessError):
                resolve()
            for branch in ("release+proof", "feature@proof", "نشر/الإصدار"):
                with self.subTest(branch=branch):
                    path = ref.parent / branch
                    path.parent.mkdir(exist_ok=True)
                    path.write_bytes(revision)
                    head.write_text(f"ref: refs/heads/{branch}\n")
                    self.assertEqual(resolve(), revision)
            for branch in ("../outside", "a b", "a@{b", "a.lock", "a\\b"):
                with self.subTest(branch=branch), self.assertRaises(subprocess.CalledProcessError):
                    (ref.parent / branch).write_bytes(revision)
                    head.write_text(f"ref: refs/heads/{branch}\n")
                    resolve()

    def test_site_proofs(self):
        sha = "a" * 40
        file = (sha + "\n").encode()
        for inputs in ((sha, file), (sha, None), (None, file)):
            self.assertEqual(site_revision(*inputs), sha)
        for inputs in ((None, None), ("b" * 40, file), ("", file), (sha, b""), ("unknown", None)):
            with self.assertRaises(ValueError):
                site_revision(*inputs)

    def test_broker_only_upgrade_and_rollback(self):
        revision = SYNC_REVISION
        prior = FIRST_SEPARATE_ROLLBACK
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            folder, broker, old = root / "release", root / "broker", root / "old"
            worker = root / "archive_worker.py"
            bundle(revision, folder)
            with tarfile.open(folder / "source.tar") as archive:
                archive.extractall(broker, filter="data")
            with tarfile.open(fileobj=io.BytesIO(git("archive", prior))) as archive:
                archive.extractall(old, filter="data")
            worker.write_bytes((folder / worker.name).read_bytes())
            with self.assertRaises(subprocess.CalledProcessError):
                staged(revision, folder, revision, broker, worker)
            with self.assertRaises(subprocess.CalledProcessError):
                bundle(prior, root / "downgrade")
            with redirect_stderr(io.StringIO()) as warning:
                staged(revision, folder, revision, broker, worker, (prior, old))
            self.assertIn("hold Brain DM sends", warning.getvalue())
            with self.assertRaises(ValueError):
                staged(revision, folder, prior, broker, worker, (prior, old))

            check_epochs(root / "synthetic", old, broker)
            (old / "scripts/telegram_gateway.py").write_bytes(b"")
            with self.assertRaises(ValueError):
                staged(revision, folder, revision, broker, worker, (prior, old))

    def test_matched_inputs_or_refusal(self):
        revision = git("rev-parse", "HEAD").decode().strip()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            folder, broker, worker = root / "release", root / "broker", root / "archive_worker.py"
            bundle(revision, folder)
            verify(revision, folder)
            with tarfile.open(folder / "source.tar") as archive:
                archive.extractall(broker, filter="data")
            worker.write_bytes((folder / worker.name).read_bytes())

            def preflight(site=revision):
                staged(revision, folder, site, broker, worker)

            preflight()
            previous = root / "previous"
            baseline = root / "baseline"
            bundle(ASYNC_BASELINE, baseline)
            with tarfile.open(baseline / "source.tar") as archive:
                archive.extractall(previous, filter="data")
            staged(ASYNC_BASELINE, baseline, ASYNC_BASELINE, previous, baseline / worker.name)
            check_epochs(root / "synthetic", previous, broker)
            with self.assertRaises(ValueError):
                staged(revision, folder, revision, broker, worker, (ASYNC_BASELINE, previous))
            with self.assertRaises(ValueError):
                staged(revision, folder, revision, previous, worker)
            with self.assertRaises(ValueError):
                preflight("0" * 40)
            for path in (worker, broker / "scripts/telegram_gateway.py", folder / "release.json",
                         folder / "source.tar"):
                original = path.read_bytes()
                path.write_bytes(original + b"\n")
                with self.assertRaises(ValueError):
                    preflight()
                path.write_bytes(original)
            (broker / "scripts/telegram.py").touch()
            with self.assertRaises(ValueError):
                preflight()
            with self.assertRaises(FileExistsError):
                bundle(revision, folder)


if __name__ == "__main__":
    unittest.main()
