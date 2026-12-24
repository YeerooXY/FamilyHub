"""Exercise torrent hand-off with temporary media and fake upstreams."""
from contextlib import closing
import errno
import os
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

from music_web.movie import movie_import
from music_web.movie import release_archives


class MovieImportTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name).resolve()
        self.roots = tuple(root / name for name in ('downloads', 'Movies', 'Shows'))
        for directory in self.roots:
            directory.mkdir()
        self.database = root / movie_import.DATABASE
        self.row = dict(hash='a' * 40, name='Tears.of.Steel.2012.1080p.WEB-DL',
                        category='familyhub', state='stalledUP', progress=1, amount_left=0,
                        save_path='/data/downloads/complete')
        self.torrents = Mock(return_value=[self.row])
        self.files = Mock(return_value=[])
        self.refresh = Mock()

    def importer(self):
        return movie_import.MovieImport(self.database, self.roots, self.torrents, self.files, self.refresh)

    def video(self, name):
        path = self.roots[0] / 'complete' / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b'fixture')
        path.chmod(0o660)
        self.files.return_value.append(dict(name=name, progress=1, priority=1, size=7))
        return path

    def test_season_pack_hardlinks_completed_episodes_and_retries_refresh_after_restart(self):
        self.row['name'] = 'Peaky.Blinders.S01.1080p.BluRay'
        sources = [self.video(f'pack/Peaky.Blinders.S01E{number:02d}.mkv') for number in (1, 2)]
        self.video('pack/Sample/dummy.mkv')
        self.refresh.side_effect = TimeoutError
        with self.assertRaises(TimeoutError):
            self.importer().poll()
        season = self.roots[2] / 'Peaky Blinders' / 'Season 01'
        targets = sorted(season.iterdir())
        self.assertEqual([p.name for p in targets], ['Peaky Blinders - S01E01.mkv', 'Peaky Blinders - S01E02.mkv'])
        self.assertTrue(all(source.samefile(target) for source, target in zip(sources, targets)))
        self.refresh.side_effect = None
        with self.assertLogs('music_web.movie.movie_import', level='WARNING'):
            self.torrents.side_effect = TimeoutError
            self.importer().poll()
        self.torrents.side_effect = None
        self.importer().poll()
        self.files.assert_called_once_with(self.row['hash'])
        # Once when the episodes were placed and once at the end of each round, until the library answers.
        self.assertEqual(self.refresh.call_count, 3)

    def test_movie_copy_is_atomic_and_keeps_original(self):
        source = self.video('pack/Tears.of.Steel.2012.mkv')
        target = self.roots[1] / 'Tears of Steel (2012)' / 'Tears of Steel (2012).mkv'
        real_link = os.link

        def separate_mounts(src, dst, **kwargs):
            if src == source:
                raise OSError(errno.EXDEV, 'cross-device link')
            return real_link(src, dst, **kwargs)

        with patch.object(movie_import.os, 'link', side_effect=separate_mounts), patch.object(movie_import, 'FREE_RESERVE', 0):
            self.importer().poll()
        self.assertEqual(target.read_bytes(), source.read_bytes())
        self.assertFalse(target.samefile(source))
        self.assertEqual(list(target.parent.iterdir()), [target])
        self.assertEqual(self.refresh.call_count, 2)

    def test_existing_series_uses_its_year_tagged_folder_and_realtime_monitor(self):
        self.row['name'] = 'Peaky.Blinders.S02.1080p.BluRay'
        source = self.video('pack/Peaky.Blinders.S02E01.mkv')
        shows = self.roots[2]
        series = shows / 'Peaky Blinders (2013)'
        series.mkdir()
        importer = movie_import.MovieImport(self.database, self.roots, self.torrents, self.files, None)
        importer.poll()
        imported = series / 'Season 02' / 'Peaky Blinders (2013) - S02E01.mkv'
        self.assertTrue(imported.samefile(source))
        self.assertEqual(list(shows.iterdir()), [series])
        with closing(sqlite3.connect(self.database)) as journal:
            self.assertEqual(journal.execute('SELECT refresh_pending FROM imported').fetchone(), (0,))

    def test_ambiguous_series_stays_in_downloads(self):
        self.row['name'] = 'Fixture.Series.S02.1080p'
        self.video('Fixture.Series.S02E01.mkv')
        for year in (2012, 2022):
            (self.roots[2] / f'Fixture Series ({year})').mkdir()
        with self.assertLogs('music_web.movie.movie_import', level='WARNING') as log:
            self.importer().poll()
        self.assertIn('Multiple library folders match the series.', log.output[0])
        self.assertFalse(list(self.roots[2].glob('*/Season 02')))
        self.refresh.assert_not_called()

    def test_copy_does_not_replace_a_concurrent_library_write(self):
        source = self.video('Tears.of.Steel.2012.mkv')
        target = self.roots[1] / 'Tears of Steel (2012)' / 'Tears of Steel (2012).mkv'
        real_link = os.link

        def concurrent_write(src, dst, **kwargs):
            if src == source:
                raise OSError(errno.EXDEV, 'cross-device link')
            target.write_bytes(b'concurrent movie')
            return real_link(src, dst, **kwargs)

        with patch.object(movie_import.os, 'link', side_effect=concurrent_write), patch.object(movie_import, 'FREE_RESERVE', 0):
            with self.assertLogs('music_web.movie.movie_import', level='WARNING'):
                self.importer().poll()
        self.assertEqual(target.read_bytes(), b'concurrent movie')
        self.assertEqual(source.read_bytes(), b'fixture')
        self.assertEqual(list(target.parent.iterdir()), [target])
        self.importer().poll()
        self.refresh.assert_called_once()

    def test_dry_run_and_ineligible_torrents_leave_disk_and_jellyfin_untouched(self):
        self.video('Tears.of.Steel.2012.mkv')
        self.torrents.return_value += [dict(self.row, hash='b' * 40, category='other'),
                                       dict(self.row, hash='c' * 40, state='moving'),
                                       dict(self.row, hash='d' * 40, progress=0.9)]
        with self.assertLogs('music_web.movie.movie_import', level='INFO') as log:
            self.importer().poll(dry_run=True)
        self.assertIn('Tears of Steel (2012).mkv', log.output[0])
        self.assertFalse(self.database.exists())
        self.assertEqual(list(self.roots[1].iterdir()), [])
        self.files.assert_called_once_with(self.row['hash'])
        self.refresh.assert_not_called()

    def test_traversal_is_rejected_and_existing_movie_is_preserved(self):
        self.video('Tears.of.Steel.2012.mkv')
        self.files.return_value[0]['name'] = '../escape.mkv'
        with self.assertLogs('music_web.movie.movie_import', level='WARNING'):
            self.importer().poll()
        self.refresh.assert_not_called()
        folder = self.roots[1] / 'Tears of Steel (2012)'
        folder.mkdir()
        existing = folder / 'Manual copy.mp4'
        existing.write_bytes(b'keep')
        self.files.return_value[0]['name'] = 'Tears.of.Steel.2012.mkv'
        self.importer().poll()
        self.assertEqual(list(folder.iterdir()), [existing])
        self.assertEqual(existing.read_bytes(), b'keep')
        self.refresh.assert_called_once()

    def test_library_files_remember_who_asked_and_which_release_they_are(self):
        cfg = {'STATE_DIR': self.database.parent, 'MOVIE_DOWNLOADS': {'import': {'enabled': True}}}
        self.assertEqual(movie_import.library_records(cfg), {})
        movie_import.record_request(cfg, self.row['name'], self.row['hash'], 'june')
        rejected = movie_import.record_request(cfg, 'Other.Film.2020', '', 'alex')
        rejected()
        self.video('pack/film.mkv')
        self.importer().poll()
        film = self.roots[1] / 'Tears of Steel (2012)' / 'Tears of Steel (2012).mkv'
        self.assertEqual(movie_import.library_records(cfg), {film: ('june', 'Tears.of.Steel.2012.1080p.WEB-DL')})
        with closing(sqlite3.connect(self.database)) as db:
            self.assertEqual(db.execute('SELECT count(*) FROM download_requests').fetchone(), (0,))
        # nCore's releases reach the search with their language after the name.
        self.row.update(hash='c' * 40, name='Minions.2015.1080p.Blu-ray.HuN-Grp')
        movie_import.record_request(cfg, self.row['name'] + ' HUN', '', 'june')
        self.files.return_value.clear()
        self.video('pack/minions.mkv')
        self.importer().poll()
        film = self.roots[1] / 'Minions (2015)' / 'Minions (2015).mkv'
        self.assertEqual(movie_import.library_records(cfg)[film], ('june', 'Minions.2015.1080p.Blu-ray.HuN-Grp'))
        # An episode keeps the name of its own file, and a download from elsewhere has nobody's name.
        self.row.update(hash='b' * 40, name='Peaky.Blinders.S01.1080p.BluRay')
        self.files.return_value.clear()
        self.video('pack/Peaky.Blinders.S01E01.1080p.BluRay.mkv')
        self.importer().poll()
        episode = self.roots[2] / 'Peaky Blinders' / 'Season 01' / 'Peaky Blinders - S01E01.mkv'
        self.assertEqual(movie_import.library_records(cfg)[episode], (None, 'Peaky.Blinders.S01E01.1080p.BluRay'))

    def test_a_film_in_rar_volumes_reaches_the_library_and_leaves_no_copy(self):
        self.row['name'] = 'Tears.of.Steel.2012.720p.BluRay.x264.HuN-Grp'
        for name in ('pack/grp-tos.rar', 'pack/grp-tos.r00', 'pack/Sample/grp-tos-sample.mkv'):
            self.video(name)
        unpacked = self.roots[0] / 'unpacked' / self.row['hash']

        def seven_zip(command, **options):
            self.assertEqual(command[-2:], ['--', str(self.roots[0] / 'complete/pack/grp-tos.rar')])
            if 'l' in command:
                return Mock(stdout=b'Path = tos.mkv\nFolder = -\nSize = 9\nEncrypted = -\n\n')
            options['stdout'].write(b'the video')

        with patch.object(release_archives, 'tool', return_value='7z'), patch.object(release_archives, 'FREE_RESERVE', 0), \
                patch.object(release_archives.subprocess, 'run', side_effect=seven_zip) as run:
            self.importer().poll()
        film = self.roots[1] / 'Tears of Steel (2012)' / 'Tears of Steel (2012).mkv'
        self.assertEqual(film.read_bytes(), b'the video')
        self.assertEqual(run.call_count, 2)
        self.assertFalse(unpacked.exists())
        self.assertTrue((self.roots[0] / 'complete/pack/grp-tos.rar').is_file())
