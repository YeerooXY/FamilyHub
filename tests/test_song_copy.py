from datetime import date, datetime, timedelta
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from music_web.library import song_copy
from music_web.library.song_copy import SongCopy, due, settings

DAY = date(2027, 1, 2)


class SongCopyTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        root = Path(folder.name)
        self.library, self.workspace, self.folder = root / 'music', root / 'work', root / 'other' / 'copy'
        for path, text in {'Local Imports/Artist/song é.mp3': 'one', 'Managed/two.opus': 'two', 'Managed/half.opus.part': 'x'}.items():
            self.write(self.library / path, text)
        for path, text in {'local-1/manifest.json': '{}', 'local-1/audio.mp3': 'one', '.profile-artwork/a.jpg': 'face', '.playlist-artwork/b/c.jpg': 'cover', '.finished-audio/big.flac': 'big'}.items():
            self.write(self.workspace / path, text)
        self.cfg = {'LIBRARY': str(self.library), 'WORKSPACE': str(self.workspace), 'SONG_COPY': {'folder': str(self.folder)}}

    def write(self, path, text):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding='utf-8')

    def copy(self, free=1e15, **more):
        self.cfg['SONG_COPY'].update(more)
        return SongCopy(self.cfg, sleep=lambda seconds: None, free=lambda folder: free)

    def held(self):
        return {path.relative_to(self.folder).as_posix(): path.read_text(encoding='utf-8') for path in self.folder.rglob('*') if path.is_file() and path.name != 'status.json'}

    def test_songs_manifests_and_pictures_are_copied_once(self):
        done = self.copy().run(DAY)
        self.assertEqual((done['state'], done['copied'], done['songs']), ('done', 5, 2))
        self.assertEqual(self.held(), {'songs/Local Imports/Artist/song é.mp3': 'one', 'songs/Managed/two.opus': 'two', 'items/local-1/manifest.json': '{}',
                                       'pictures/profile-artwork/a.jpg': 'face', 'pictures/playlist-artwork/b/c.jpg': 'cover'})
        self.assertEqual(self.copy().run(DAY)['copied'], 0)
        self.assertEqual(self.copy().last()['state'], 'done')

    def test_removed_and_replaced_songs_wait_before_they_go(self):
        self.copy().run(DAY)
        (self.library / 'Managed/two.opus').unlink()
        self.write(self.library / 'Local Imports/Artist/song é.mp3', 'better')
        done = self.copy().run(DAY)
        self.assertEqual((done['copied'], done['removed']), (1, 1))
        held = self.held()
        self.assertEqual(held['songs/Local Imports/Artist/song é.mp3'], 'better')
        self.assertEqual((held['removed/2027-01-02/songs/Managed/two.opus'], held['removed/2027-01-02/songs/Local Imports/Artist/song é.mp3']), ('two', 'one'))
        self.copy().run(DAY + timedelta(days=30))
        self.assertTrue((self.folder / 'removed/2027-01-02').exists())
        self.copy().run(DAY + timedelta(days=31))
        self.assertFalse((self.folder / 'removed/2027-01-02').exists())

    def test_a_missing_disk_takes_nothing_from_the_copy(self):
        for number in range(30):
            self.write(self.library / f'Managed/{number}.mp3', str(number))
        self.copy().run(DAY)
        before = self.held()
        for path in list(self.library.rglob('*')):
            if path.is_file():
                path.unlink()
        done = self.copy().run(DAY)
        self.assertEqual((done['state'], self.held()), ('stopped', before))
        self.library.rename(self.library.with_name('gone'))
        with self.assertRaises(OSError):
            self.copy().run(DAY)
        self.assertEqual(self.held(), before)

    def test_it_stops_before_the_disk_is_full(self):
        done = self.copy(free=30e9).run(DAY)
        self.assertEqual((done['state'], self.held()), ('stopped', {}))
        self.assertIn('30 GB', done['reason'])

    def test_an_unreadable_song_is_skipped_and_reported(self):
        plain = open

        def broken(path, *rest, **more):
            if str(path).endswith('two.opus'):
                raise OSError(5, 'Input/output error')
            return plain(path, *rest, **more)

        with patch.object(song_copy, 'open', broken, create=True):
            done = self.copy().run(DAY)
        self.assertEqual((done['state'], done['failed'], done['copied']), ('incomplete', 1, 4))
        self.assertEqual(self.copy().run(DAY)['state'], 'done')
        self.assertEqual([path for path in self.held() if path.endswith(song_copy.PART)], [])

    def test_the_speed_is_kept(self):
        waited = []
        SongCopy({**self.cfg, 'SONG_COPY': {'folder': str(self.folder), 'speed_mb': 1}}, sleep=waited.append, free=lambda folder: 1e15)
        big = self.library / 'Managed/big.flac'
        big.write_bytes(bytes(3 << 20))
        copy = SongCopy({**self.cfg, 'SONG_COPY': {'folder': str(self.folder), 'speed_mb': 1}}, sleep=waited.append, free=lambda folder: 1e15)
        copy.run(DAY)
        self.assertGreater(sum(waited), 2.5)

    def test_settings(self):
        self.assertIsNone(settings({**self.cfg, 'SONG_COPY': None}))
        self.assertIsNone(song_copy.start({**self.cfg, 'SONG_COPY': None}))
        good = self.cfg['SONG_COPY']
        for wrong in ({**good, 'hour': 24}, {**good, 'hour': True}, {**good, 'speed': 4}, {'folder': 'copy'}, {'hour': 3}, {'folder': str(self.library / 'copy')},
                      {'folder': str(self.workspace)}, {'folder': str(self.library.parent)}, 'yes'):
            with self.subTest(wrong), self.assertRaisesRegex(ValueError, 'SONG_COPY'):
                settings({**self.cfg, 'SONG_COPY': wrong})

    def test_once_a_night_also_after_a_night_switched_off(self):
        at = lambda day, hour: datetime(2027, 1, day, hour).astimezone()
        done = lambda day, hour, state='done': {'state': state, 'started': at(day, hour).isoformat()}
        self.assertTrue(due(at(2, 12), 3, {}))
        self.assertFalse(due(at(2, 12), 3, done(2, 3)))
        self.assertFalse(due(at(3, 2), 3, done(2, 3)))
        self.assertTrue(due(at(3, 3), 3, done(2, 3)))
        self.assertTrue(due(at(3, 9), 3, done(1, 3)))
        self.assertTrue(due(at(2, 12), 3, done(2, 3, 'stopped')))
        self.assertTrue(due(at(2, 12), 3, done(2, 3, 'running')))


if __name__ == '__main__':
    unittest.main()
