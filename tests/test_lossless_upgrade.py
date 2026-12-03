import json
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from music_web.sources import lossless_upgrade


def song(workspace, name, title, artist, album, codec='mp3', kbps=128, rate=44100, duration=200.0, owner='owner-1'):
    folder = Path(workspace) / name
    folder.mkdir()
    (folder / 'manifest.json').write_text(json.dumps(dict(
        audio=dict(codec=codec, bit_rate=kbps * 1000, sample_rate=rate, duration=duration, sha256='sha-' + name),
        **{'import': dict(title=title, artist=artist, album=album, added_by=owner)})), encoding='utf-8')


def flac(folder, name, title, artist, album, duration):
    path = Path(folder) / name
    path.write_bytes(b'flac')
    return str(path), dict(tags=dict(title=title, artist=artist, album=album), duration=duration, rate='44100', bits='16')


class LosslessUpgradeTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        root = Path(self.temporary.name)
        self.workspace, self.downloads, self.state = root / 'ws', root / 'dl', root / 'state'
        for folder in (self.workspace, self.downloads, self.state):
            folder.mkdir()
        self.tags = {}
        self.addCleanup(self.temporary.cleanup)

    def add_flac(self, *args):
        path, info = flac(self.downloads, *args)
        self.tags[path] = info

    def probe(self, path):
        return self.tags.get(str(path))

    def test_weak_songs_only(self):
        for name, kwargs in dict(low=dict(kbps=65), mid=dict(kbps=128), high=dict(kbps=320), opus=dict(codec='opus', kbps=130),
                                 lossless=dict(codec='flac', kbps=900), narrow=dict(kbps=250, rate=22050)).items():
            song(self.workspace, name, 'Song ' + name, 'Band', 'Album', **kwargs)
        found = lossless_upgrade.library_songs(self.workspace)
        self.assertEqual(sorted(entry['id'] for entries in found.values() for entry in entries), ['low', 'mid', 'narrow'])

    def test_match_needs_tags_album_and_length(self):
        song(self.workspace, 'a', 'Tear It Up', 'Queen', 'The Works', duration=210.3)
        song(self.workspace, 'b', 'Tear It Up', 'Queen', 'Greatest Hits', duration=210.3)
        song(self.workspace, 'c', 'Break Free', 'Queen', 'The Works', duration=202.0)
        self.add_flac('02.flac', 'Tear It Up', 'Queen', 'The Works (2011 Deluxe Remaster)', 204.6)
        self.add_flac('06.flac', 'Break Free', 'Queen', 'The Works (2011 Deluxe Remaster)', 258.0)  # a different edit
        rows = {row['id']: row for row in lossless_upgrade.find(self.workspace, [self.downloads], self.probe)}
        self.assertTrue(rows['a']['eligible'])
        self.assertEqual(rows['a']['duration_gap'], -5.7)
        self.assertFalse(rows['b']['eligible'])   # the same song on a compilation: another album
        self.assertFalse(rows['c']['eligible'])   # 56 seconds longer: another edition

    def test_lossy_replacement_must_be_clearly_better(self):
        song(self.workspace, 'a', 'Tush', 'ZZ Top', 'Fandango', kbps=128, duration=140.0)
        song(self.workspace, 'b', 'Jeopardy', 'ZZ Top', 'Fandango', kbps=192, duration=140.0)
        for name, title in (('tush.mp3', 'Tush'), ('jeopardy.mp3', 'Jeopardy')):
            path, info = flac(self.downloads, name, title, 'ZZ Top', 'Fandango', 141.0)
            self.tags[path] = dict(info, codec='mp3', kbps=320)
        rows = {row['id']: row for row in lossless_upgrade.find(self.workspace, [self.downloads], self.probe)}
        self.assertEqual(list(rows), ['a'])                        # 128 to 320 is an upgrade; 192 to 320 is not worth it
        self.assertEqual(rows['a']['new'], 'mp3 320 kbps')

    def test_best_file_wins_per_song(self):
        song(self.workspace, 'a', 'Tush', 'ZZ Top', 'Fandango', duration=140.0)
        self.add_flac('live.flac', 'Tush', 'ZZ Top', 'Fandango', 190.0)
        self.add_flac('studio.flac', 'Tush', 'ZZ Top', 'Fandango', 141.0)
        rows = lossless_upgrade.find(self.workspace, [self.downloads], self.probe)
        self.assertEqual(len(rows), 1)
        self.assertTrue(rows[0]['file'].endswith('studio.flac'))

    def test_import_the_album_with_tags_and_skip_duplicate_and_junk(self):
        song(self.workspace, 'old', 'Tear It Up (Remastered)', 'QUEEN', 'The Works')
        album = self.downloads / 'The Works'
        album.mkdir()
        for filename, title, tags in [
                ('01.flac', 'Tear It Up', {'artist': 'Queen', 'album': 'The Works'}),
                ('02.flac', 'Radio Ga Ga', {'artist': 'Queen', 'album': 'The Works', 'track': '2/9'}),
                ('03 - Machines.flac', '', {}),
                ('04.flac', '', {}),
                ('Sample.flac', 'Intro', {}),
                ('05.flac', 'Elsewhere', {'album': 'Other Album'}),
        ]:
            path, info = flac(album, filename, title, '', '', 200)
            self.tags[path] = dict(info, codec='flac', tags={**info['tags'], **tags})
        (album / 'cover.jpg').touch()
        upgrades, _ = self.upgrades()
        imported = []
        upgrades.stage_album = lambda owner, path, metadata: imported.append((owner, path.name, metadata))
        upgrades.add_album(upgrades.release(str(album)), 'Queen', 'The Works', 'owner-1', lossless_only=True)
        self.assertEqual(imported, [
            ('owner-1', '02.flac', dict(artist='Queen', album='The Works', title='Radio Ga Ga', track=2)),
            ('owner-1', '03 - Machines.flac', dict(artist='Queen', album='The Works', title='Machines', track=3)),
        ])

    def test_manual_match_accepts_high_bitrate_song_with_unknown_album_only_when_title_and_duration_match(self):
        song(self.workspace, 'old', 'Tear It Up', 'Queen', 'Unknown album', codec='opus')
        identifier, manifest = next(lossless_upgrade.library_records(self.workspace))
        target = lossless_upgrade.song_record(identifier, manifest)
        self.assertEqual(lossless_upgrade.library_songs(self.workspace), {})
        self.add_flac('01.flac', 'Tear It Up', 'Queen', 'The Works', 215.0)
        self.add_flac('02.flac', 'Another Song', 'Queen', 'The Works', 200.0)
        proposals = lossless_upgrade.find(self.workspace, [self.downloads], self.probe, target=target)
        self.assertEqual([row['eligible'] for row in proposals], [False])
        self.add_flac('03.flac', 'Tear It Up', 'Queen', 'The Works', 200.0)
        [selected] = lossless_upgrade.find(self.workspace, [self.downloads], self.probe, target=target)
        self.assertTrue(selected['eligible'])
        self.assertEqual(selected['release_album'], 'The Works')

    def upgrades(self, stage=None, replace=None):
        steps = []
        upgrades = lossless_upgrade.Upgrades(
            self.workspace, self.state, [self.downloads],
            stage or (lambda owner, path: steps.append(('stage', owner, Path(path).name)) or 'local-new'),
            replace or (lambda old, new, digest, user: steps.append(('replace', old, new, digest, user))),
            lambda old: steps.append(('purge', old)), lambda text: steps.append(('log', text)), self.probe)
        upgrades.scan(force=True)
        return upgrades, steps

    def wait(self, upgrades):
        for _ in range(500):
            with upgrades.lock:
                if not upgrades.running:
                    return
            time.sleep(0.01)
        self.fail('The upgrade queue did not finish.')

    def test_approval_runs_stage_replace_purge_in_order(self):
        song(self.workspace, 'a', 'Tush', 'ZZ Top', 'Fandango', duration=140.0)
        self.add_flac('tush.flac', 'Tush', 'ZZ Top', 'Fandango', 141.0)
        upgrades, steps = self.upgrades()
        self.assertIsNone(upgrades.approve('a', 'admin'))
        self.wait(upgrades)
        self.assertEqual([step[0] for step in steps if step[0] != 'log'], ['stage', 'replace', 'purge'])
        self.assertEqual(steps[0], ('stage', 'owner-1', 'tush.flac'))
        self.assertEqual(steps[1], ('replace', 'a', 'local-new', 'sha-a', 'admin'))
        self.assertEqual(upgrades.snapshot()['proposals'][0]['status'], 'done')
        reloaded = lossless_upgrade.Upgrades(self.workspace, self.state, [self.downloads], None, None, None, print, self.probe)
        self.assertEqual(reloaded.decisions['a']['status'], 'done')   # the decision survives a restart

    def test_failure_keeps_the_song_and_reports_why(self):
        song(self.workspace, 'a', 'Tush', 'ZZ Top', 'Fandango', duration=140.0)
        self.add_flac('tush.flac', 'Tush', 'ZZ Top', 'Fandango', 141.0)
        calls = []

        def broken(old, new, digest, user):
            raise ValueError('The song changed. Refresh the upgrade list.')

        upgrades, steps = self.upgrades(replace=broken)
        self.assertIsNone(upgrades.approve('a', 'admin'))
        self.wait(upgrades)
        row = upgrades.snapshot()['proposals'][0]
        self.assertEqual((row['status'], row['error']), ('failed', 'The song changed. Refresh the upgrade list.'))
        self.assertNotIn(('purge', 'a'), steps)       # nothing is deleted when the replacement failed
        self.assertIsNone(upgrades.approve('a', 'admin'))   # a failed song can be tried again
        self.wait(upgrades)

    def test_several_approvals_run_one_after_another(self):
        for index in range(3):
            song(self.workspace, f's{index}', f'Song {index}', 'Band', 'Album', duration=100.0)
            self.add_flac(f'{index}.flac', f'Song {index}', 'Band', 'Album', 101.0)
        active, overlap = [0], []

        def stage(owner, path):
            active[0] += 1
            overlap.append(active[0])
            time.sleep(0.02)
            active[0] -= 1
            return 'local-' + Path(path).stem

        upgrades, steps = self.upgrades(stage=stage)
        for index in range(3):
            self.assertIsNone(upgrades.approve(f's{index}', 'admin'))
        self.wait(upgrades)
        self.assertEqual(overlap, [1, 1, 1])
        self.assertEqual([step[1] for step in steps if step[0] == 'purge'], ['s0', 's1', 's2'])

    def test_refusals(self):
        song(self.workspace, 'a', 'Tush', 'ZZ Top', 'Fandango', duration=140.0)
        song(self.workspace, 'b', 'Jeopardy', 'ZZ Top', 'Fandango', duration=140.0)
        self.add_flac('tush.flac', 'Tush', 'ZZ Top', 'Fandango', 141.0)
        self.add_flac('jeopardy.flac', 'Jeopardy', 'ZZ Top', 'Fandango', 190.0)
        gate = threading.Event()
        upgrades, _ = self.upgrades(stage=lambda owner, path: gate.wait(5) and 'local-new')
        self.assertEqual(upgrades.approve('missing', 'admin'), 'This song has no upgrade waiting.')
        self.assertIn('different edition', upgrades.approve('b', 'admin'))
        self.assertIsNone(upgrades.approve('a', 'admin'))
        self.assertIn('already being upgraded', upgrades.approve('a', 'admin'))
        self.assertTrue(upgrades.skip('b'))
        self.assertEqual({row['id']: row['status'] for row in upgrades.snapshot()['proposals']}, dict(a='working', b='skipped')
                         if upgrades.decisions['a']['status'] == 'working' else dict(a='queued', b='skipped'))
        gate.set()
        self.wait(upgrades)

    def test_import_can_finish_after_the_old_deadline(self):
        tmp = self.workspace / '.upload-flac'
        tmp.touch()
        job = dict(state='queued', item=None, publish=threading.Lock(), cancel=threading.Event())
        now = [0]

        def finish_after_fifteen_minutes(seconds):
            now[0] += 500
            if now[0] >= 1000:
                job.update(state='done', item=str(self.workspace / 'local-done'))

        with patch.object(lossless_upgrade.time, 'monotonic', side_effect=lambda: now[0]), \
                patch.object(lossless_upgrade.time, 'sleep', side_effect=finish_after_fifteen_minutes):
            self.assertEqual(lossless_upgrade.wait_for_import(job, threading.Lock(), tmp), 'local-done')
        self.assertFalse(job['cancel'].is_set())

    def test_timeout_preserves_an_import_that_has_already_published(self):
        tmp = self.workspace / '.upload-flac'
        tmp.touch()
        job = dict(state='running', committed=True, item=str(self.workspace / 'local-done'),
                   publish=threading.Lock(), cancel=threading.Event())
        self.assertEqual(lossless_upgrade.wait_for_import(job, threading.Lock(), tmp, 0), 'local-done')
        self.assertFalse(job['cancel'].is_set())


if __name__ == '__main__':
    unittest.main()
