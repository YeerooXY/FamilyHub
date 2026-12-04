"""The governor reads the service's own CPU quota and gives background work more room while nobody is playing."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from music_web.resource_platform import cgroup_cpu_cores
from music_web.resources import ResourceGovernor


class CgroupQuota(unittest.TestCase):
    def layout(self, quotas):
        root = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: __import__("shutil").rmtree(root, ignore_errors=True))
        for folder, text in quotas.items():
            target = root / folder
            target.mkdir(parents=True, exist_ok=True)
            (target / "cpu.max").write_text(text)
        proc = root / "proc-cgroup"
        proc.write_text("0::/system.slice/familyhub-music-web.service\n")
        return str(proc), str(root)

    def test_quota_of_the_service_is_found_below_the_root(self):
        proc, root = self.layout({".": "max 100000", "system.slice/familyhub-music-web.service": "600000 100000"})
        self.assertEqual(cgroup_cpu_cores(proc, root), 6)

    def test_one_core_quota_and_the_tightest_level_wins(self):
        proc, root = self.layout({"system.slice": "400000 100000", "system.slice/familyhub-music-web.service": "100000 100000"})
        self.assertEqual(cgroup_cpu_cores(proc, root), 1)

    def test_no_limit_or_missing_files_mean_none(self):
        proc, root = self.layout({"system.slice/familyhub-music-web.service": "max 100000"})
        self.assertIsNone(cgroup_cpu_cores(proc, root))
        self.assertIsNone(cgroup_cpu_cores(str(Path(root) / "missing"), root))


class BackgroundRoom(unittest.TestCase):
    def governor(self, capacity=10):
        with patch("music_web.resources.compute_capacity", return_value=capacity):
            return ResourceGovernor()

    def test_background_uses_nearly_every_core_while_nobody_is_around(self):
        governor = self.governor()
        self.assertEqual(governor.background_capacity(), 9)
        governor.presence("anna", "online-idle", 30)
        self.assertEqual(governor.background_capacity(), 9)

    def test_background_halves_when_someone_browses_or_listens(self):
        for state in ("browsing", "searching", "listening"):
            with self.subTest(state=state):
                governor = self.governor()
                governor.presence("anna", state, 30)
                self.assertEqual(governor.background_capacity(), 5)

    def test_small_machines_keep_one_background_slot(self):
        self.assertEqual(self.governor(1).background_capacity(), 1)
        self.assertEqual(self.governor(0).background_capacity(), 1)


if __name__ == "__main__":
    unittest.main()
