"""Exercise release checks against local, committed sources only."""

import tarfile
import tempfile
import unittest
from pathlib import Path

from brain_release import bundle, git, staged, verify


class Release(unittest.TestCase):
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
