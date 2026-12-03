"""An import that waits for a busy server is tried again later; a song that keeps failing is reported."""
import time
import unittest
from pathlib import Path

from music_web.sources import lossless_finder
from music_web.sources import lossless_upgrade
from test_lossless_upgrade import LosslessUpgradeTests, song


class WaitingImportTests(LosslessUpgradeTests):
    def prepare(self):
        song(self.workspace, 'a', 'Tush', 'ZZ Top', 'Fandango', duration=140.0)
        self.add_flac('tush.flac', 'Tush', 'ZZ Top', 'Fandango', 141.0)

    def test_a_waiting_import_is_tried_again_and_then_succeeds(self):
        self.prepare()
        tries = []

        def stage(owner, path):
            tries.append(path)
            if len(tries) < 3:
                raise TimeoutError('The import is waiting for the server.')
            return 'local-new'

        upgrades, steps = self.upgrades(stage=stage)
        upgrades.retry_seconds = 0.01
        self.assertIsNone(upgrades.approve('a', 'admin'))
        self.wait(upgrades)
        self.assertEqual(len(tries), 3)
        self.assertEqual(upgrades.snapshot()['proposals'][0]['status'], 'done')
        self.assertEqual([step[0] for step in steps if step[0] != 'log'], ['replace', 'purge'])

    def test_waiting_forever_reports_a_failure_that_can_be_retried(self):
        self.prepare()
        calls = []

        def stage(owner, path):
            calls.append(1)
            raise TimeoutError('The import is waiting for the server.')

        upgrades, steps = self.upgrades(stage=stage)
        upgrades.retry_seconds = 0.001
        self.assertIsNone(upgrades.approve('a', 'admin'))
        self.wait(upgrades)
        self.assertEqual(len(calls), lossless_upgrade.MAX_WAITS + 1)
        row = upgrades.snapshot()['proposals'][0]
        self.assertEqual(row['status'], 'failed')
        self.assertIn('busy', row['error'])
        self.assertEqual(upgrades.decisions['a']['attempts'], 1)
        self.assertNotIn(('purge', 'a'), steps)

    def test_failure_counts_attempts(self):
        self.prepare()

        def broken(old, new, digest, user):
            raise ValueError('The song changed.')

        upgrades, _ = self.upgrades(replace=broken)
        for expected in (1, 2):
            self.assertIsNone(upgrades.approve('a', 'admin'))
            self.wait(upgrades)
            self.assertEqual(upgrades.decisions['a']['attempts'], expected)

    def test_finder_approves_a_failed_song_again_until_the_limit(self):
        self.prepare()
        upgrades, _ = self.upgrades()
        upgrades.decisions['a'] = dict(status='failed', digest='sha-a', attempts=1, error='The import took too long.')
        approved = []
        upgrades.approve = lambda old, user, **kwargs: approved.append(old)
        finder = lossless_finder.Finder(self.workspace, self.state, None, None, upgrades, 'owner', lambda text: None)
        row = dict(songs=['a'], folder=str(self.downloads / 'Fandango'))
        folder = Path(row['folder'])
        folder.mkdir()
        original = self.downloads / 'tush.flac'
        moved = folder / original.name
        original.rename(moved)
        self.tags[str(moved)] = self.tags.pop(str(original))
        finder._swap(row, time.time(), first=True)
        self.assertEqual(approved, ['a'])
        upgrades.decisions['a']['attempts'] = lossless_finder.MAX_SONG_TRIES
        approved.clear()
        finder._swap(row, time.time(), first=True)
        self.assertEqual(approved, [])


class WaitForImportTests(unittest.TestCase):
    def job(self, state='queued', item=None):
        import threading
        return {'state': state, 'item': item, 'cancel': threading.Event(), 'publish': threading.Lock()}

    def test_a_finished_job_returns_the_file_name(self):
        import threading
        self.assertEqual(lossless_upgrade.wait_for_import(self.job('done', '/lib/new.flac'), threading.Lock(), '/nonexistent', 5), 'new.flac')

    def test_a_job_that_never_starts_is_cancelled_so_it_cannot_land_later(self):
        import tempfile, threading, os
        job = self.job()
        with tempfile.NamedTemporaryFile(delete=False) as handle:
            temporary = handle.name
        with self.assertRaises(TimeoutError):
            lossless_upgrade.wait_for_import(job, threading.Lock(), temporary, 0)
        self.assertTrue(job['cancel'].is_set())
        self.assertEqual(job['state'], 'cancelled')
        self.assertFalse(os.path.exists(temporary))

    def test_a_job_that_finishes_at_the_last_moment_is_kept(self):
        import threading
        self.assertEqual(lossless_upgrade.wait_for_import(self.job('done', '/lib/late.flac'), threading.Lock(), '/nonexistent', 0), 'late.flac')

    def test_an_import_error_is_not_a_timeout(self):
        import threading
        with self.assertRaises(ValueError):
            lossless_upgrade.wait_for_import({**self.job('error'), 'message': 'Damaged.'}, threading.Lock(), '/nonexistent', 5)


if __name__ == '__main__':
    unittest.main()
