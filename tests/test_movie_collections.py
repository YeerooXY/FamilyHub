from contextlib import closing
import io
import json
from pathlib import Path
import sqlite3
import sys
import time
import urllib.error
import urllib.parse
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from music_web.movie import movie_import
from music_web.movie.movie_index_build import start
import test_movies
from test_movies import upstream_json
from test_music_web import Base


COLLECTIONS = '/api/movies/collections'
REQUEST = '/api/movies/collections/request'


def add_film(index, *, kind='movie', tmdb_id, title, original=None, year=None,
             popularity=10.0, collection_id=None, collection_name=None,
             collection_order=None, imdb_id=None, poster_path='/poster.jpg',
             genres=('Action', 'Sci-Fi'), names=(), hidden=False):
    original = original or title
    index.save_details(
        dict(kind=kind, tmdb_id=tmdb_id, title=title, original_title=original,
             year=year, runtime=120, imdb_id=imdb_id, popularity=popularity,
             collection_id=collection_id, collection_name=collection_name,
             poster_path=poster_path, genres=list(genres), country=['US'],
             language='en', domestic=0, enriched_at='2026-12-01T01:00:00Z'),
        [(title, 'title', 'en', 100), (original, 'original', 'en', 96), *names],
    )
    if collection_order is not None or hidden:
        with index.connect() as db:
            db.execute(
                'UPDATE films SET collection_order=?, hidden=? WHERE kind=? AND tmdb_id=?',
                (collection_order, int(hidden), kind, tmdb_id),
            )


class MovieCollectionsTests(Base):
    extra = {
        **test_movies.MovieSessions.extra,
        'ALLOWED_USERS': ['sample-a', 'sample-b', 'sample-c'],
        'JELLYFIN_PROFILES': {
            'sample-a': {'username': 'viewer', 'password': 'fixture'},
            'sample-c': {'username': 'viewer-c', 'password': 'fixture'},
        },
        'MOVIE_REQUESTS': {
            'enabled': True, 'url': 'http://127.0.0.1:5055', 'api_key': 'fixture-key',
            'profiles': {'sample-a': 7}, 'daily_limit': 2,
        },
    }
    select = test_movies.MovieSessions.select

    def setUp(self):
        def capture(*args):
            self.index, self.builder = start(*args)
            return self.index, self.builder

        with patch('music_web.movie.movie_index_build.start', side_effect=capture):
            super().setUp()

        # Star Wars-like group inserted out of release and story order.
        sw = dict(collection_id=10, collection_name='Star Wars Collection', genres=['Adventure', 'Science Fiction'])
        add_film(self.index, tmdb_id=1892, title='Return of the Jedi', year=1983,
                 collection_order=6, popularity=50.0, imdb_id='tt0086190',
                 names=[('A Jedi visszatér', 'translation', 'hu', 85)], **sw)
        add_film(self.index, tmdb_id=1893, title='The Phantom Menace', year=1999,
                 collection_order=1, popularity=40.0, imdb_id='tt0120915', **sw)
        add_film(self.index, tmdb_id=11, title='Star Wars', year=1977,
                 collection_order=4, popularity=80.0, imdb_id='tt0076759', **sw)
        add_film(self.index, tmdb_id=1894, title='Attack of the Clones', year=2002,
                 collection_order=2, popularity=35.0, imdb_id='tt0121765', **sw)
        add_film(self.index, tmdb_id=1891, title='The Empire Strikes Back', year=1980,
                 collection_order=5, popularity=75.0, imdb_id='tt0080684', **sw)
        add_film(self.index, tmdb_id=999999, title='Untitled Future Episode', year=None,
                 collection_order=None, popularity=5.0, **sw)

        # Second multi-film collection (higher raw popularity than Star Wars if Star Wars owns nothing).
        hg = dict(collection_id=20, collection_name='The Hunger Games Collection', genres=['Action', 'Drama'])
        add_film(self.index, tmdb_id=70160, title='The Hunger Games', year=2012,
                 collection_order=1, popularity=200.0, imdb_id='tt1392170', **hg)
        add_film(self.index, tmdb_id=101299, title='The Hunger Games: Catching Fire', year=2013,
                 collection_order=2, popularity=180.0, imdb_id='tt1951264', **hg)

        # Group of one (must be hidden).
        add_film(self.index, tmdb_id=555, title='Solo Franchise Film', year=2020,
                 collection_id=30, collection_name='Standalone Collection', collection_order=1, popularity=500.0)

        # Two rows where one is hidden -> effective size 1 (must be hidden).
        add_film(self.index, tmdb_id=601, title='Hidden Group Visible', year=2018,
                 collection_id=40, collection_name='Hidden Pair Collection', collection_order=1, popularity=400.0)
        add_film(self.index, tmdb_id=602, title='Hidden Group Masked', year=2019,
                 collection_id=40, collection_name='Hidden Pair Collection', collection_order=2, hidden=True)

        # Film with no collection at all.
        add_film(self.index, tmdb_id=700, title='Orphan Film', year=2021, popularity=300.0)

        self.client, selection = self.select('sample-a')
        self.csrf = selection['csrf_token']

    def test_guards_and_query_parameter_validation(self):
        self.assertEqual(self.go(self.app.test_client(), 'GET', COLLECTIONS).status_code, 401)
        unmapped, _ = self.select('sample-b')
        self.assertEqual(self.go(unmapped, 'GET', COLLECTIONS).status_code, 403)
        bad_queries = [
            {'limit': '0'}, {'limit': '101'}, {'limit': 'abc'},
            {'offset': '-1'}, {'offset': '10001'}, {'offset': 'x'},
            {'order': 'popularity'}, {'order': ''},
            {'q': 'a' * 101}, {'q': 'bad\x00query'},
        ]
        for query in bad_queries:
            with self.subTest(query=query):
                self.assertEqual(self.go(self.client, 'GET', COLLECTIONS, query_string=query).status_code, 400)

    def test_release_vs_story_order_singleton_filtering_search_and_pagination(self):
        with patch('music_web.movie.movie_collections.urllib.request.build_opener') as opener:
            opener.return_value.open.return_value = upstream_json({'Items': [], 'TotalRecordCount': 0})

            rel = self.go(self.client, 'GET', COLLECTIONS).json
            self.assertEqual(rel['total'], 2)
            self.assertEqual(rel['order'], 'release')
            self.assertEqual([c['name'] for c in rel['collections']], ['The Hunger Games Collection', 'Star Wars Collection'])
            sw = next(c for c in rel['collections'] if c['id'] == 10)
            self.assertEqual([item['tmdb_id'] for item in sw['items']], [11, 1891, 1892, 1893, 1894, 999999])
            self.assertEqual(sw['items'][0]['poster'], 'https://image.tmdb.org/t/p/w342/poster.jpg')
            self.assertEqual(sw['items'][0]['poster_path'], '/poster.jpg')
            self.assertTrue(all(not item['owned'] and item['state'] == 'missing' for item in sw['items']))

            story = self.go(self.client, 'GET', COLLECTIONS + '?order=story').json
            sw_story = next(c for c in story['collections'] if c['id'] == 10)
            self.assertEqual([item['tmdb_id'] for item in sw_story['items']], [1893, 1894, 11, 1891, 1892, 999999])

            # Search matches collection name and Hungarian alias without hitting network.
            by_alias = self.go(self.client, 'GET', COLLECTIONS + '?q=jedi+visszater').json
            self.assertEqual([c['id'] for c in by_alias['collections']], [10])
            by_group = self.go(self.client, 'GET', COLLECTIONS + '?q=hunger').json
            self.assertEqual([c['id'] for c in by_group['collections']], [20])

            # Pagination preserves total and slices cleanly.
            page = self.go(self.client, 'GET', COLLECTIONS + '?limit=1&offset=1').json
            self.assertEqual((page['total'], page['limit'], page['offset']), (2, 1, 1))
            self.assertEqual([c['id'] for c in page['collections']], [10])
            opener.return_value.open.assert_called_once()

    def test_ownership_mix_ranking_and_60s_cache(self):
        # Write local movie-imports state: Empire Strikes Back in download_options, Attack of the Clones pending import.
        imp_path = Path(self.ws) / movie_import.DATABASE
        with closing(sqlite3.connect(imp_path)) as db, db:
            db.execute('CREATE TABLE download_options (key TEXT PRIMARY KEY, audio INTEGER, subtitles INTEGER, expires INTEGER)')
            db.execute('CREATE TABLE subtitle_imports (path TEXT, language TEXT, torrent TEXT, PRIMARY KEY (path, language))')
            db.execute('CREATE TABLE imported (hash TEXT PRIMARY KEY, refresh_pending INTEGER NOT NULL)')
            db.execute('INSERT INTO download_options VALUES (?, 0, 0, ?)',
                       ('title:The Empire Strikes Back 1980', int(time.time() + 3600)))
            db.execute('INSERT INTO subtitle_imports VALUES (?, ?, ?)',
                       ('/srv/media/movies/Attack of the Clones (2002)/Attack of the Clones (2002).mkv', '', 'h1'))
            db.execute('INSERT INTO imported VALUES (?, 1)', ('h1',))

        # Jellyfin owns Star Wars (TMDB) and Phantom Menace (IMDb only), so Star Wars owns 4 total and outranks Hunger Games.
        jf_items = [
            {'Type': 'Movie', 'Name': 'Star Wars', 'ProductionYear': 1977, 'ProviderIds': {'Tmdb': '11'}},
            {'Type': 'Movie', 'Name': 'Phantom', 'ProductionYear': 1999, 'ProviderIds': {'Imdb': 'tt0120915'}},
        ]
        with patch('music_web.movie.movies.monotonic', return_value=100.0) as clock, \
             patch('music_web.movie.movie_collections.urllib.request.build_opener') as opener:
            opener.return_value.open.side_effect = [
                upstream_json({'Items': jf_items, 'TotalRecordCount': 2}),
                upstream_json({'Items': jf_items, 'TotalRecordCount': 2}),
            ]
            first = self.go(self.client, 'GET', COLLECTIONS).json
            self.assertEqual([c['id'] for c in first['collections']], [10, 20])
            sw = first['collections'][0]
            self.assertEqual((sw['owned_count'], sw['available_count'], sw['downloading_count']), (4, 2, 2))
            by_id = {item['tmdb_id']: (item['owned'], item['state']) for item in sw['items']}
            self.assertEqual(by_id[11], (True, 'available'))
            self.assertEqual(by_id[1893], (True, 'available'))
            self.assertEqual(by_id[1891], (True, 'downloading'))
            self.assertEqual(by_id[1894], (True, 'downloading'))
            self.assertEqual(by_id[1892], (False, 'missing'))
            self.assertEqual(opener.return_value.open.call_count, 1)

            # Still within 60 s -> cached, zero additional Jellyfin calls.
            clock.return_value = 159.0
            second = self.go(self.client, 'GET', COLLECTIONS).json
            self.assertEqual(second, first)
            self.assertEqual(opener.return_value.open.call_count, 1)

            # Past 60 s -> refreshes once.
            clock.return_value = 160.1
            self.go(self.client, 'GET', COLLECTIONS)
            self.assertEqual(opener.return_value.open.call_count, 2)

    def test_collection_request_guards_seerr_state_and_daily_cap(self):
        self.assertEqual(self.post(self.app.test_client(), self.csrf, REQUEST, json={'kind': 'movie', 'tmdb_id': 1892}).status_code, 401)
        self.assertEqual(self.go(self.client, 'POST', REQUEST, json={'kind': 'movie', 'tmdb_id': 1892}).status_code, 400)

        unmapped, unmapped_sel = self.select('sample-b')
        self.assertEqual(self.post(unmapped, unmapped_sel['csrf_token'], REQUEST, json={'kind': 'movie', 'tmdb_id': 1892}).status_code, 403)

        no_seerr, no_seerr_sel = self.select('sample-c')
        self.assertEqual(self.post(no_seerr, no_seerr_sel['csrf_token'], REQUEST, json={'kind': 'movie', 'tmdb_id': 1892}).status_code, 404)

        for bad in ({'kind': 'movie', 'tmdb_id': True}, {'kind': 'custom', 'tmdb_id': 1},
                    {'kind': 'movie', 'tmdb_id': 1892, 'extra': 1}, {'kind': 'movie'}):
            self.assertEqual(self.post(self.client, self.csrf, REQUEST, json=bad).status_code, 400)

        # Non-collection and singleton films return 404 without calling upstream.
        with patch('music_web.movie.movies.urllib.request.build_opener') as seerr_opener:
            for ident in (700, 555, 601):
                self.assertEqual(self.post(self.client, self.csrf, REQUEST, json={'kind': 'movie', 'tmdb_id': ident}).status_code, 404)
            seerr_opener.assert_not_called()

        accepted = io.BytesIO(b'{"id":10,"status":2}')
        accepted.status = 201
        accepted2 = io.BytesIO(b'{"id":11,"status":1}')
        accepted2.status = 201
        accepted3 = io.BytesIO(b'{"id":12,"status":2}')
        accepted3.status = 201
        conflict = urllib.error.HTTPError('', 409, 'Conflict', None, None)

        seerr_replies = iter([conflict, accepted, accepted2, accepted3])
        jf_calls, seerr_calls = [], []

        def upstream(req, timeout):
            if '/Items?' in req.full_url:
                jf_calls.append(req)
                return upstream_json({'Items': [], 'TotalRecordCount': 0})
            seerr_calls.append(req)
            reply = next(seerr_replies)
            if isinstance(reply, Exception):
                raise reply
            return reply

        now = [1_800_000_000.0]
        with patch('music_web.movie.movie_collections._clock', side_effect=lambda: now[0]), \
             patch('urllib.request.build_opener') as opener:
            opener.return_value.open.side_effect = upstream

            # 409 existing does not consume daily cap.
            existing = self.post(self.client, self.csrf, REQUEST, json={'kind': 'movie', 'tmdb_id': 1892})
            self.assertEqual(existing.status_code, 200)
            self.assertEqual((existing.json['state'], existing.json['daily_used'], existing.json['daily_remaining']),
                             ('existing', 0, 2))

            # First real request succeeds and immediately flips item to 'downloading' in GET collections.
            r1 = self.post(self.client, self.csrf, REQUEST, json={'kind': 'movie', 'tmdb_id': 1892})
            self.assertEqual(r1.status_code, 200)
            self.assertEqual(r1.json, dict(state='approved', kind='movie', tmdb_id=1892,
                                           daily_used=1, daily_limit=2, daily_remaining=1))
            req = seerr_calls[-1]
            self.assertEqual(req.get_header('X-api-user'), '7')
            self.assertEqual(json.loads(req.data), {'mediaType': 'movie', 'mediaId': 1892, 'is4k': False})

            cols = self.go(self.client, 'GET', COLLECTIONS + '?q=star+wars').json
            jedi = next(i for i in cols['collections'][0]['items'] if i['tmdb_id'] == 1892)
            self.assertEqual((jedi['owned'], jedi['state']), (True, 'downloading'))
            self.assertEqual(len(jf_calls), 1)

            # Second request reaches daily cap (2/2).
            r2 = self.post(self.client, self.csrf, REQUEST, json={'kind': 'movie', 'tmdb_id': 1893})
            self.assertEqual((r2.status_code, r2.json['state'], r2.json['daily_used'], r2.json['daily_remaining']),
                             (200, 'pending', 2, 0))

            # Third request on the same UTC day is rejected with 429.
            r3 = self.post(self.client, self.csrf, REQUEST, json={'kind': 'movie', 'tmdb_id': 1894})
            self.assertEqual(r3.status_code, 429)

            # Next UTC day resets the daily cap.
            now[0] += 86400.0
            r4 = self.post(self.client, self.csrf, REQUEST, json={'kind': 'movie', 'tmdb_id': 1894})
            self.assertEqual((r4.status_code, r4.json['state'], r4.json['daily_used'], r4.json['daily_remaining']),
                             (200, 'approved', 1, 1))
