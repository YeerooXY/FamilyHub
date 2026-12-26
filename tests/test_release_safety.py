"""A fake film never reaches the library: programs, wrong lengths and films that are only in cinemas."""
from contextlib import closing
from datetime import date
import json
import sqlite3
import subprocess
from unittest.mock import Mock, patch

from music_web.movie import movie_import, release_safety
import test_movie_import
import test_movie_index_routes
from test_movies import upstream_json

TODAY = date(2026, 12, 26)


def released(**dates):
    kinds = dict(premiere=1, cinema=3, digital=4, disc=5)
    return {'release_dates': {'results': [{'iso_3166_1': 'US', 'release_dates': [
        {'type': kinds[kind], 'release_date': day + 'T00:00:00.000Z'} for kind, day in dates.items()]}]}}


class FakeFilms(test_movie_import.MovieImportTests):
    # The importer's own tests run in their own file.
    for name in [name for name in dir(test_movie_import.MovieImportTests) if name.startswith('test_')]:
        locals()[name] = None
    del name

    def setUp(self):
        super().setUp()
        self.delete = Mock()
        self.cfg = {'STATE_DIR': self.database.parent, 'MOVIE_DOWNLOADS': {'import': {'enabled': True}}}

    def poll(self, minutes=None):
        importer = movie_import.MovieImport(self.database, self.roots, self.torrents, self.files, self.refresh, None, 'ffprobe', self.delete)
        reply = {'streams': [{'codec_type': 'video'}], 'format': {'duration': str((minutes or 0) * 60)}} if minutes else {}
        with patch.object(release_safety.subprocess, 'run', return_value=Mock(stdout=json.dumps(reply).encode())):
            importer.poll()

    def refused(self):
        return release_safety.refusals(self.cfg, movie_import.DATABASE)

    def test_a_program_stops_the_download_before_it_is_finished(self):
        movie_import.record_request(self.cfg, self.row['name'], self.row['hash'], 'june', minutes=98)
        self.row.update(progress=.1, amount_left=9, state='downloading')
        self.video('pack/readme/readme.mkv')
        self.files.return_value.append(dict(name='pack/The.Film.2026.1080p.WEB.EXE', progress=0, priority=1, size=9))
        with self.assertLogs('music_web.movie.movie_import', level='WARNING'):
            self.poll()
        self.delete.assert_called_once_with(self.row['hash'])
        self.assertEqual(list(self.roots[1].iterdir()), [])
        mine = release_safety.download_items(self.refused(), 'june')
        self.assertEqual([(row['name'], row['state']) for row in mine],
                         [(self.row['name'], 'Refused: it contained a program, The.Film.2026.1080p.WEB.EXE')])
        self.assertEqual(release_safety.download_items(self.refused(), 'alex'), [])

    def test_a_refused_download_is_deleted_again_when_the_first_time_failed(self):
        self.video('pack/setup.exe')
        self.delete.side_effect = [TimeoutError, None]
        with self.assertLogs('music_web.movie.movie_import', level='WARNING'):
            self.poll()
            self.poll()
        self.assertEqual(self.delete.call_count, 2)
        self.assertEqual(list(self.refused()), [self.row['hash']])

    def test_a_film_of_the_wrong_length_or_that_does_not_open_stays_out(self):
        for minutes, reason in ((31, 'the video lasts 31 minutes and the film 98'), (None, 'the video does not open')):
            with self.subTest(minutes=minutes):
                movie_import.record_request(self.cfg, self.row['name'], self.row['hash'], 'june', minutes=98)
                self.files.return_value.clear()
                self.video('pack/film.mkv')
                with self.assertLogs('music_web.movie.movie_import', level='WARNING'):
                    self.poll(minutes)
                self.assertEqual(self.refused()[self.row['hash']][2], reason)
                self.assertEqual(list(self.roots[1].iterdir()), [])

    def test_a_real_film_and_one_of_unknown_length_arrive(self):
        movie_import.record_request(self.cfg, self.row['name'], self.row['hash'], 'june', minutes=98)
        self.video('pack/film.mkv')
        self.poll(94)
        self.assertEqual(len(list(self.roots[1].iterdir())), 1)
        self.row.update(hash='b' * 40, name='Short.Film.2020.1080p')
        self.poll(12)
        self.assertEqual(len(list(self.roots[1].iterdir())), 2)
        self.delete.assert_not_called()

    def test_a_request_table_from_before_the_lengths_still_works(self):
        with closing(sqlite3.connect(self.database)) as db, db:
            db.execute('CREATE TABLE download_requests (key TEXT PRIMARY KEY, profile TEXT, expires INTEGER)')
            db.execute("INSERT INTO download_requests VALUES (?, 'june', 9999999999)", (self.row['hash'],))
        self.video('pack/film.mkv')
        self.poll()
        self.assertEqual([profile for profile, _ in movie_import.library_records(self.cfg).values()], ['june'])

    def test_a_video_that_takes_too_long_to_measure_is_tried_again(self):
        with patch.object(release_safety.subprocess, 'run', side_effect=subprocess.TimeoutExpired('ffprobe', 60)):
            with self.assertRaises(ValueError):
                release_safety.wrong_length('ffprobe', 'film.mkv', 98)

    def test_programs_are_known_by_their_ending(self):
        for name in ('Film.exe', 'pack/Film.mkv.EXE', 'a\\codec.msi', 'Play.lnk', 'x.scr ', 'run.bat.'):
            self.assertIsNotNone(release_safety.program([dict(name=name)]), name)
        for name in ('Film.mkv', 'www.site.com/Film.mkv', 'Film.nfo', 'Film.r00', 'BDMV/JAR/00000.jar', 'Film.exe.mkv'):
            self.assertIsNone(release_safety.program([dict(name=name)]), name)

    def test_only_films_without_a_home_release_count_as_cinema_only(self):
        check = lambda **dates: release_safety.cinema_only(released(**dates), TODAY)
        self.assertIs(check(premiere='2026-12-10', cinema='2026-12-23'), True)
        self.assertIs(check(cinema='2027-02-01'), True)
        self.assertEqual(check(cinema='2026-11-18', digital='2026-12-28'), date(2026, 12, 28))
        for dates in (dict(cinema='2026-11-18', digital='2026-12-20'), dict(digital='2026-12-26'), dict(cinema='1972-03-14'),
                      dict(cinema='1972-03-14', disc='2027-03-01'), dict(premiere='2026-12-10'), dict()):
            self.assertIsNone(check(**dates), dates)
        self.assertIsNone(release_safety.cinema_only(None, TODAY))


class RefusedReleases(test_movie_index_routes.FilmIndexRoutes):
    for name in [name for name in dir(test_movie_index_routes.FilmIndexRoutes) if name.startswith('test_')]:
        locals()[name] = None
    del name

    @patch('music_web.movie.movies.urllib.request.build_opener')
    def test_a_cinema_film_is_not_sent_and_a_known_fake_is_not_offered(self, opener):
        sent, details = [], released(cinema=date.today().isoformat())

        def upstream(req, timeout):
            if 'themoviedb' in req.full_url:
                return upstream_json(details)
            if req.get_method() == 'POST':
                sent.append(req)
                return upstream_json([])
            return upstream_json([dict(title='Return.of.the.Jedi.1983.1080p', guid='one', seeders=20, infoHash='a' * 40),
                                  dict(title='Return.of.the.Jedi.1983.720p', guid='two', seeders=9, infoHash='b' * 40)])

        opener.return_value.open.side_effect = upstream
        search = lambda: self.post(self.client, self.csrf, '/api/movies/releases', json={'query': 'Jedi', 'kind': 'movie', 'tmdb_id': 6}).json['results']
        rows = search()
        self.assertEqual(len(rows), 2)
        grab = lambda row: self.post(self.client, self.csrf, '/api/movies/download', json=dict(guid=row['guid'], indexer_id=row['indexerId'], title=row['title']))
        reply = grab(rows[0])
        self.assertEqual(reply.status_code, 409)
        self.assertIn('only in cinemas', reply.json['error'])
        self.assertEqual(sent, [])
        fakes = {'a' * 40: ('Return.of.the.Jedi.1983.1080p', 'sample-a', 'a program', 0)}
        with patch.object(release_safety, 'refusals', return_value=fakes):
            self.assertEqual([row['title'] for row in search()], ['Return.of.the.Jedi.1983.720p'])
            self.assertEqual(next(grab(row) for row in rows if '1080p' in row['title']).json['error'], 'This copy was a fake. Choose another one.')
