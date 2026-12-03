from datetime import datetime, timedelta, timezone
import gzip
from io import BytesIO
import json
from tempfile import TemporaryDirectory
import unittest
from urllib.error import HTTPError

from music_web.movie.movie_index import MovieIndex
from music_web.movie.movie_index_build import APPEND, MovieIndexBuilder


class Clock:
    def __init__(self):
        self.now = datetime(2026, 12, 1, 0, 0, tzinfo=timezone.utc)
        self.elapsed = 0

    def wait(self, seconds):
        self.elapsed += seconds
        self.now += timedelta(seconds=seconds)


class TMDBFixture:
    def __init__(self, clock):
        self.clock = clock
        self.exports, self.responses, self.calls = {}, {}, []

    def export(self, kind, day):
        self.calls.append((f'export/{kind}', day, self.clock.elapsed))
        rows = self.exports.get((kind, day), [])
        if rows is None:
            raise HTTPError('https://files.tmdb.org/', 404, '', {}, BytesIO())
        return BytesIO(gzip.compress(''.join(json.dumps(row) + '\n' for row in rows).encode()))

    def get(self, path, params):
        self.calls.append((path, params, self.clock.elapsed))
        if path.startswith('discover/'):
            key = path, params.get('with_original_language') or params.get('with_origin_country'), params['page']
            return self.responses.get(key, dict(results=[], total_pages=1))
        row = self.responses.get(path, {'title': f'Film {path}', 'name': f'Series {path}'})
        if isinstance(row, list):
            row = row.pop(0)
        if isinstance(row, Exception):
            raise row
        return row


class FilmIndexBuild(unittest.TestCase):
    def setUp(self):
        root = TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.index, self.clock = MovieIndex(root.name), Clock()
        self.client = TMDBFixture(self.clock)
        self.builder = self.new_builder()

    def new_builder(self):
        return MovieIndexBuilder(self.index, self.client, clock=lambda: self.clock.now,
                                 steady=lambda: self.clock.elapsed, wait=self.clock.wait)

    def test_priority_exports_collections_hungarian_and_popularity(self):
        day = self.builder.local().date()
        self.client.exports['movie', day] = None
        self.client.exports['movie', day - timedelta(days=1)] = [
            dict(id=4, original_title='Popular Film', popularity=3),
            dict(id=31, original_title='Rare Film', popularity=.1),
            dict(id=32, original_title='Adult Film', popularity=20, adult=True),
            dict(id=33, original_title='Video Entry', popularity=20, video=True),
        ]
        self.client.exports['tv', day] = [dict(id=5, original_name='Popular Series', popularity=25),
                                         dict(id=6, original_name='Rare Series', popularity=1.5)]
        self.index.mark_seen([('movie', 7)])
        collection = dict(id=50, name='Terminator Collection')
        self.client.responses.update({
            'movie/7': dict(title='The Terminator', belongs_to_collection=collection),
            'movie/9': dict(title='Judgment Day', belongs_to_collection=collection),
            'collection/50': dict(name=collection['name'], parts=[
                dict(id=9, title='Judgment Day', release_date='1991-01-01'),
                dict(id=7, title='The Terminator', release_date='1984-01-01')]),
            ('discover/movie', 'hu', 1): dict(results=[dict(id=20)], total_pages=2),
            ('discover/movie', 'hu', 2): dict(results=[], total_pages=2),
            ('discover/tv', 'HU', 1): dict(results=[dict(id=21)], total_pages=1),
            'movie/20': dict(title='Hungarian Film', original_language='hu', release_date='1985-01-01',
                             runtime=91, poster_path='/poster.jpg', external_ids={'imdb_id': 'tt0123456'},
                             translations={'translations': [{'iso_639_1': 'hu', 'data': {'title': 'Őszi film'}}]},
                             alternative_titles={'titles': [{'iso_3166_1': 'HU', 'title': 'Másik név'}]}),
        })
        self.assertTrue(self.builder.run())
        self.assertEqual(self.index.state('ready'), '1')
        calls = self.client.calls
        self.assertEqual([(path, date) for path, date, _ in calls[:3]], [
            ('export/movie', day), ('export/movie', day - timedelta(days=1)), ('export/tv', day)])
        self.assertEqual([path for path, _, _ in calls[3:]], [
            'movie/7', 'collection/50', 'movie/9', 'discover/movie', 'movie/20', 'discover/movie',
            'discover/movie', 'discover/tv', 'discover/tv', 'tv/21', 'movie/4', 'tv/5'])
        self.assertEqual([p['page'] for path, p, _ in calls if path == 'discover/movie'], [1, 2, 1])
        self.assertEqual(calls[3][1], {'language': 'en-US', 'append_to_response': APPEND})
        self.assertTrue(all(b[2] - a[2] >= .09999 for a, b in zip(calls, calls[1:])))
        self.assertEqual(self.index.search('terminator 2')[0]['tmdb_id'], 9)
        self.assertEqual(self.index.film('movie', 9)['collection_order'], 2)
        self.assertEqual(self.index.search('oszi film')[0]['tmdb_id'], 20)
        self.assertEqual(self.index.search('masik nev')[0]['tmdb_id'], 20)
        self.assertEqual(self.index.film('movie', 20)['imdb_id'], 'tt0123456')
        self.assertIsNone(self.index.film('movie', 31)['enriched_at'])
        self.assertIsNone(self.index.film('movie', 32))
        self.assertIsNone(self.index.film('movie', 33))

    def test_retry_after_and_bounded_daytime_run(self):
        self.clock.now = self.clock.now.replace(hour=13)
        self.index.mark_seen([('movie', 1), ('movie', 2)])
        self.client.responses['movie/1'] = [HTTPError('', 429, '', {'Retry-After': '4'}, BytesIO()), dict(title='First Film')]
        self.builder.run()
        self.assertEqual(self.client.calls, [])
        self.builder.run(2)
        self.assertEqual([(path, at) for path, _, at in self.client.calls], [('movie/1', 0), ('movie/1', 4)])
        self.assertEqual(self.index.pending(1), ('movie', 2))

    def test_four_failures_pause_and_persist(self):
        self.index.mark_seen([('movie', 1)])
        self.client.responses['movie/1'] = [HTTPError('', 503, '', {}, BytesIO()) for _ in range(4)]
        self.builder.run(5)
        self.assertEqual([at for _, _, at in self.client.calls], [0, 1, 3, 7])
        self.assertEqual(self.index.status()['last_error'], 'TMDB HTTP 503')
        self.new_builder().touch([('movie', 1)])
        self.assertEqual(len(self.client.calls), 4)

    def test_window_is_open_by_day_only_while_the_server_is_idle(self):
        self.clock.now = self.clock.now.replace(hour=14)
        self.assertFalse(self.builder.window_open())
        busy = [False]
        self.builder.idle = lambda: not busy[0]
        self.assertTrue(self.builder.window_open())
        busy[0] = True
        self.assertFalse(self.builder.window_open())

    def test_cutoff_and_restart_preserve_pending_title(self):
        self.clock.now = self.clock.now.replace(hour=4, minute=59, second=59, microsecond=950000)
        self.index.mark_seen([('movie', 1), ('movie', 2)])
        day = self.builder.local().date().isoformat()
        self.index.set_state(export_movie_checked=day, export_tv_checked=day)
        self.builder.run()
        self.assertEqual([path for path, _, _ in self.client.calls], ['movie/1'])
        self.assertFalse(self.builder.window_open())
        self.assertEqual(self.index.pending(1), ('movie', 2))
        self.clock.wait(19 * 3600)
        self.index = MovieIndex(self.index.path.parent)
        restarted = self.new_builder()
        restarted.run()
        self.assertIsNone(self.index.pending(1))
        self.assertTrue(self.index.film('movie', 2)['enriched_at'])
        self.assertEqual([path for path, _, _ in self.client.calls].count('movie/1'), 1)
