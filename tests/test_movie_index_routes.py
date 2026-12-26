from io import BytesIO
import json
import sqlite3
from threading import Event
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from music_web.movie.movie_index_build import start
from music_web.movie.movie_aliases import aliases, fold
from music_web.movie.movie_releases import merge_indexed
from music_web.movie.movie_titles import film_name_patterns, release_matches
from test_movie_index import index_details
import test_movies
from test_movies import upstream_json
from test_music_web import Base


SEARCH = '/api/movies/index/search'
FILM = '/api/movies/index/film'
NAMES = '/api/movies/index/names'
STATUS = '/api/server/movie-index'
RUN = STATUS + '/run'
MATCHES = '/api/movies/matches'


class FilmIndexRoutes(Base):
    extra = {**test_movies.MovieSessions.extra, 'ADMIN_USERS': ['sample-a'],
             'MOVIE_RELEASE_SEARCH': {'api_key': 'fixture-key', 'profiles': ['sample-a'], 'indexer_ids': [1, 3]},
             'MOVIE_DOWNLOADS': {'profiles': ['sample-a']}, 'TMDB_API_KEY': 'fixture-poster-key'}
    select = test_movies.MovieSessions.select

    def setUp(self):
        def capture(*args):
            self.index, self.builder = start(*args)
            return self.index, self.builder

        with patch('music_web.movie.movie_index_build.start', side_effect=capture):
            super().setUp()
        index_details(self.index, 6, 'Return of the Jedi', original='Star Wars Episode VI',
                      names=[('A Jedi visszatér', 'translation', 'hu', 85), ('Star Wars 6', 'alternative', '', 75)])
        self.client, profile = self.select('sample-a')
        self.csrf = profile['csrf_token']

    def test_search_guards_validation_and_result(self):
        self.assertEqual(self.go(self.app.test_client(), 'GET', SEARCH + '?q=jedi').status_code, 401)
        member, profile = self.select('sample-b')
        self.assertEqual(self.go(member, 'GET', SEARCH + '?q=jedi').status_code, 403)
        self.assertEqual(self.go(member, 'GET', STATUS).status_code, 403)
        self.assertEqual(self.post(member, profile['csrf_token'], NAMES, json={}).status_code, 403)
        self.assertEqual(self.post(member, profile['csrf_token'], RUN, json={'limit': 1}).status_code, 403)
        tests = [{}, {'q': 'q' * 101}, {'q': 'A\x00B'}, {'q': 'x', 'kind': 'music'},
                 {'q': 'x', 'limit': '0'}, {'q': 'x', 'limit': '21'}, {'q': 'x', 'limit': 'x'}]
        for query in tests:
            with self.subTest(query=query):
                self.assertEqual(self.go(self.client, 'GET', SEARCH, query_string=query).status_code, 400)
        expected = dict(results=[dict(kind='movie', tmdb_id=6, title='Return of the Jedi', original_title='Star Wars Episode VI',
                                      year=1983, poster='https://image.tmdb.org/t/p/w342/poster.jpg',
                                      matched='A Jedi visszatér', source='tmdb')], ready=False)
        self.assertEqual(self.go(self.client, 'GET', SEARCH + '?q=a+jedi+visszater&limit=1').json, expected)
        self.index.set_state(ready=1)
        self.assertEqual(self.go(self.client, 'GET', SEARCH + '?q=unknown').json, dict(results=[], ready=True))

    def test_admin_writes_require_csrf_and_validate_identity(self):
        alias = dict(kind='movie', tmdb_id=6, name='ROTJ')
        self.assertEqual(self.go(self.client, 'POST', NAMES, json=alias).status_code, 400)
        self.assertEqual(self.post(self.client, self.csrf, NAMES, json={**alias, 'tmdb_id': True}).status_code, 400)
        self.assertEqual(self.post(self.client, self.csrf, NAMES, json={**alias, 'tmdb_id': 9}).status_code, 404)
        self.assertEqual(self.post(self.client, self.csrf, NAMES, json=alias).status_code, 201)
        film = self.go(self.client, 'GET', FILM + '?kind=movie&id=6').json
        self.assertEqual(set(film), {'film', 'queries'})
        self.assertEqual(film['film']['title'], 'Return of the Jedi')
        self.assertEqual(film['queries'][:3], ['Return of the Jedi 1983', 'Star Wars Episode VI 1983', 'ROTJ'])
        self.assertEqual(self.go(self.client, 'GET', FILM + '?kind=tv&id=-1').status_code, 400)
        data = dict(kind='tv', title='Ki mit tud', year=None, search_terms=['Ki mit tud show'])
        reply = self.post(self.client, self.csrf, NAMES, json=data)
        self.assertEqual(reply.status_code, 201)
        self.assertLess(reply.json['film']['tmdb_id'], 0)
        status = self.go(self.client, 'GET', STATUS).json
        self.assertEqual(set(status), {'films', 'names', 'enriched', 'custom', 'queue_length', 'last_run', 'last_error', 'window_open'})
        self.assertEqual((status['films'], status['enriched'], status['custom']), (2, 1, 1))

    def test_manual_run_is_bounded_and_reports_conflict(self):
        for limit in (True, 1001):
            self.assertEqual(self.post(self.client, self.csrf, RUN, json={'limit': limit}).status_code, 400)
        with patch.object(self.builder, 'configured', True), patch.object(self.builder, 'run_now', side_effect=[True, False]) as run:
            started = self.post(self.client, self.csrf, RUN, json={'limit': 20})
            self.assertEqual((started.status_code, started.json), (202, dict(state='started', limit=20)))
            self.assertEqual(self.post(self.client, self.csrf, RUN, json={'limit': 1}).status_code, 409)
            self.assertEqual([call.args for call in run.call_args_list], [(20,), (1,)])

    def test_opening_missing_film_enriches_and_records_seen(self):
        row = dict(name='Sample Show', original_name='Műsor', first_air_date='2026-01-02')
        with patch.object(self.builder, 'configured', True), patch.object(self.builder.client, 'get', return_value=row) as get:
            response = self.go(self.client, 'GET', FILM + '?kind=tv&id=17')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json['queries'][:2], ['Sample Show', 'Műsor'])
        get.assert_called_once()
        self.assertEqual(get.call_args.args[0], 'tv/17')
        with self.index.connect() as db:
            self.assertEqual(tuple(db.execute('SELECT * FROM seen').fetchone()), ('tv', 17, 1))

    @patch('music_web.movie.movie_index_build.MovieIndexBuilder.enrich')
    @patch('music_web.movie.movies.urllib.request.build_opener')
    def test_matches_fall_back_once_and_opening_title_records_seen(self, opener, enrich):
        opener.return_value.open.side_effect = [
            upstream_json(dict(results=[dict(media_type='movie', id=11, title='Sample Film')])),
            upstream_json(dict(id=11, title='Sample Film')),
        ]
        self.builder.configured = True
        expected = dict(matches=[dict(kind='movie', id=11, title='Sample Film', year=None,
                                      poster=None, backdrop=None, overview='')])
        for term in ('Sample S02', 'sample season 2'):
            response = self.post(self.client, self.csrf, MATCHES, json={'query': term})
            self.assertEqual((response.status_code, response.json), (200, expected))
        opener.return_value.open.assert_called_once()
        request = opener.return_value.open.call_args.args[0]
        self.assertEqual(urlsplit(request.full_url).path, '/3/search/multi')
        self.assertEqual(parse_qs(urlsplit(request.full_url).query)['query'], ['Sample'])
        enrich.assert_not_called()
        self.assertEqual(self.go(self.client, 'GET', '/api/movies/title-details?kind=movie&tmdb=11').status_code, 200)
        enrich.assert_called_once_with('movie', 11)
        with self.index.connect() as db:
            rows = db.execute('SELECT * FROM seen ORDER BY tmdb_id').fetchall()
            self.assertEqual([tuple(row) for row in rows], [('movie', 11, 1)])

    @patch('music_web.movie.movies.urllib.request.build_opener')
    def test_ranked_index_hits_keep_existing_shape_without_tmdb(self, opener):
        self.builder.configured = True
        self.index.load_export('movie', [dict(kind='movie', id=7, title='Jedi Patrol', popularity=90)], 'test', 1)
        index_details(self.index, 8, 'Jedi Academy', kind='tv', popularity=23)
        self.index.add_custom('Jedi', None, 'tv', ['Jedi custom'])
        reply = self.post(self.client, self.csrf, MATCHES, json={'query': 'JÉDI'})
        self.assertEqual(reply.status_code, 200)
        self.assertEqual([row['id'] for row in reply.json['matches']], [7, 8, 6])
        self.assertEqual(reply.json['matches'][0], dict(id=7, kind='movie', title='Jedi Patrol', year=None,
                                                       poster=None, backdrop=None, overview=''))
        self.assertEqual(reply.json['matches'][2], dict(id=6, kind='movie', title='Return of the Jedi', year=1983,
                                                       poster='https://image.tmdb.org/t/p/w342/poster.jpg',
                                                       backdrop=None, overview='', runtime=120))
        self.index.load_export('movie', [dict(kind='movie', id=i, title=f'Jedi {i}', popularity=i)
                                         for i in range(10, 22)], 'test', 2)
        capped = self.post(self.client, self.csrf, MATCHES, json={'query': 'Jedi'}).json['matches']
        self.assertEqual([row['id'] for row in capped], [7, 8, 21, 20, 19, 18, 17, 16, 15, 14])
        opener.assert_not_called()

    @patch('music_web.movie.movies.urllib.request.build_opener')
    def test_sparse_index_merges_tmdb_by_kind_and_id(self, opener):
        opener.return_value.open.return_value = upstream_json(dict(results=[
            dict(media_type='movie', id=6, title='Duplicate'),
            dict(media_type='tv', id=6, name='Jedi Series'),
            dict(media_type='tv', id=6, name='Duplicate Series'),
        ]))
        reply = self.post(self.client, self.csrf, MATCHES, json={'query': 'Return of the Jedi'})
        self.assertEqual(reply.status_code, 200)
        self.assertEqual([(row['kind'], row['id'], row['title']) for row in reply.json['matches']],
                         [('movie', 6, 'Return of the Jedi'), ('tv', 6, 'Jedi Series')])
        opener.return_value.open.assert_called_once()

    @patch('music_web.movie.movies.urllib.request.build_opener')
    def test_unavailable_index_uses_tmdb(self, opener):
        opener.return_value.open.return_value = upstream_json(dict(results=[dict(media_type='movie', id=99, title='Jedi')]))
        with patch.object(self.index, 'search', side_effect=sqlite3.OperationalError):
            reply = self.post(self.client, self.csrf, MATCHES, json={'query': 'Jedi'})
        self.assertEqual((reply.status_code, reply.json['matches'][0]['id']), (200, 99))

    @patch('music_web.movie.movies.urllib.request.build_opener')
    def test_tmdb_timeout_keeps_local_result(self, opener):
        release, finished = Event(), Event()

        def delayed(*args, **kwargs):
            release.wait(5)
            finished.set()
            return upstream_json(dict(results=[dict(media_type='movie', id=99, title='Late Match')]))

        opener.return_value.open.side_effect = delayed
        try:
            with patch('music_web.movie.movie_matches.TMDB_TIMEOUT', 0.05), self.assertLogs(level='INFO') as logs:
                reply = self.post(self.client, self.csrf, MATCHES, json={'query': 'Return of the Jedi'})
                self.assertFalse(finished.is_set())
            self.assertEqual((reply.status_code, [row['id'] for row in reply.json['matches']]), (200, [6]))
            self.assertTrue(any('TimeoutError' in message for message in logs.output))
        finally:
            release.set()
            finished.wait(1)

    @patch('music_web.movie.movies.urllib.request.build_opener')
    def test_season_title_and_id_keep_existing_lookup_and_cache(self, opener):
        opener.return_value.open.side_effect = [
            upstream_json(dict(results=[dict(media_type='tv', id=42, name='Harbour Town', first_air_date='2019-01-01')])),
            upstream_json(dict(seasons=[dict(season_number=1, episode_count=5)])),
        ]
        expected = dict(series_id=42, seasons=[dict(number=1, episode_count=5)])
        with patch.object(self.index, 'search') as search, patch.object(self.builder, 'touch') as touch:
            for term in ('tmdb:tv:title:2019:Harbour Town', 'tmdb:tv:42'):
                reply = self.post(self.client, self.csrf, MATCHES, json={'query': term})
                self.assertEqual((reply.status_code, reply.json), (200, expected))
            search.assert_not_called()
            self.assertEqual([call.args for call in touch.call_args_list], [([('tv', 42)],)] * 2)
        self.assertEqual(opener.return_value.open.call_count, 2)

    @patch('music_web.movie.movie_torrents.movie_import.record_request', return_value=None)
    @patch('music_web.movie.movie_releases.urllib.request.build_opener')
    def test_release_queries_merge_filter_fallback_and_learn_after_grab(self, opener, options):
        queries = self.index.names_for_search('movie', 6)
        searches, grabbed = [], []

        def upstream(req, timeout):
            if 'themoviedb' in req.full_url:
                return upstream_json({})
            if req.get_method() == 'POST':
                grabbed.extend(json.loads(req.data))
                return BytesIO()
            args = parse_qs(urlsplit(req.full_url).query)
            term, source = args['query'][0], args['indexerIds'][0]
            searches.append((term, source))
            if term == queries[0] and source == '3':
                return upstream_json([dict(title='Return.of.the.Jedi.1983', guid='best', seeders=20, infoHash='a' * 40),
                                      dict(title='Return.of.the.Jedi.2000', guid='wrong year', seeders=90),
                                      dict(title='Unrelated.1983', guid='wrong name', seeders=80)])
            if term == queries[1] and source == '1':
                return upstream_json([dict(title='Star.Wars.Episode.VI.1983', guid='other', seeders=1, infoHash='a' * 40),
                                      dict(title='Release.tt0086190', guid='imdb', seeders=5)])
            if term == queries[2] and source == '1':
                return upstream_json([dict(title='Return.of.the.Jedi.1983', guid='best', seeders=7)])
            return upstream_json([])

        opener.return_value.open.side_effect = upstream
        response = self.post(self.client, self.csrf, '/api/movies/releases', json={'query': 'Star Wars 6', 'kind': 'movie', 'tmdb_id': 6})
        self.assertEqual(response.status_code, 200)
        self.assertCountEqual(searches, [(term, source) for term in queries for source in ('1', '3')])
        self.assertCountEqual([row['seeders'] for row in response.json['results']], [20, 5])
        winner = next(row for row in response.json['results'] if row['seeders'] == 20)
        self.assertNotIn('learning', winner)
        self.assertNotEqual(winner['guid'], 'best')
        learned = lambda: [row['name'] for row in self.index.film('movie', 6)['names'] if row['kind'] == 'learned']
        self.assertEqual(learned(), [])
        reply = self.post(self.client, self.csrf, '/api/movies/download',
                          json=dict(guid=winner['guid'], indexer_id=winner['indexerId'], title=winner['title']))
        self.assertEqual(reply.json, {'state': 'sent'})
        self.assertEqual(grabbed, [dict(guid='best', indexerId=3)])
        self.assertEqual(learned(), [queries[0]])
        searches.clear()
        fallback = self.post(self.client, self.csrf, '/api/movies/releases', json={'query': 'Unknown', 'kind': 'movie', 'tmdb_id': 9})
        self.assertEqual(fallback.json, {'results': [], 'unavailable': 0})
        self.assertCountEqual(searches, [('Unknown', '1'), ('Unknown', '3')])

    @patch('music_web.movie.movie_releases.urllib.request.build_opener')
    def test_prefetch_warms_the_search_so_the_real_search_answers_from_the_cache(self, opener):
        queries = self.index.names_for_search('movie', 6)
        searches = []

        def upstream(req, timeout):
            args = parse_qs(urlsplit(req.full_url).query)
            searches.append((args['query'][0], args['indexerIds'][0]))
            return upstream_json([dict(title='Return.of.the.Jedi.1983', guid='best', seeders=20, infoHash='a' * 40)])

        opener.return_value.open.side_effect = upstream
        warmed = self.post(self.client, self.csrf, '/api/movies/releases',
                           json={'query': 'Star Wars 6', 'kind': 'movie', 'tmdb_id': 6, 'prefetch': True})
        self.assertEqual(warmed.json, {'prefetched': True})
        self.assertCountEqual(searches, [(term, source) for term in queries for source in ('1', '3')])
        searches.clear()
        found = self.post(self.client, self.csrf, '/api/movies/releases', json={'query': 'Star Wars 6', 'kind': 'movie', 'tmdb_id': 6})
        self.assertEqual(searches, [])
        self.assertEqual([row['seeders'] for row in found.json['results']], [20])
        without_film = self.post(self.client, self.csrf, '/api/movies/releases', json={'query': 'Star Wars 6', 'prefetch': True})
        self.assertEqual(without_film.json, {'prefetched': False})
        self.assertEqual(searches, [])

    @patch('music_web.movie.movie_releases.urllib.request.build_opener')
    def test_search_returns_the_recommended_releases_and_leaves_camera_copies_out(self, opener):
        def upstream(req, timeout):
            return upstream_json([dict(title='Return.of.the.Jedi.1983.1080p.BluRay.x264', guid='good', seeders=20, size=8 * 10 ** 9, infoHash='a' * 40),
                                  dict(title='Return.of.the.Jedi.1983.1080p.CAMRip', guid='cam', seeders=90, size=2 * 10 ** 9, infoHash='b' * 40)])

        opener.return_value.open.side_effect = upstream
        reply = self.post(self.client, self.csrf, '/api/movies/releases', json={'query': 'Star Wars 6', 'kind': 'movie', 'tmdb_id': 6}).json
        picked = [(pick['slot'], reply['results'][pick['index']]['title']) for pick in reply['picks']]
        self.assertEqual(picked, [('best', 'Return.of.the.Jedi.1983.1080p.BluRay.x264')])
        self.assertEqual(len(reply['results']), 2)

    def test_learned_query_year_cannot_match_an_unrelated_release(self):
        index_details(self.index, 7, 'Judgment')
        self.index.learn(dict(kind='movie', tmdb_id=7), 'Judgment 1983')
        rows = [dict(torrent_title='Unrelated.1983', torrent_hash='', guid='unrelated', seeders=20),
                dict(torrent_title='Judgment.1983', torrent_hash='', guid='matching', seeders=5)]
        film = self.index.film('movie', 7)
        self.assertEqual([row['guid'] for row in merge_indexed([rows], film, None)], ['matching'])

    def test_a_release_needs_the_films_own_name_and_part_number(self):
        cases = {
            ('Dune: Part Three', 2026): (
                ['Dune.Part.Three.2026.1080p', 'Dune.Part.III.2026.2160p', 'Dune.3.2026.1080p', 'Dűne / Dune: Part Three (2026)'],
                ['Batman.Knightfall.Part.2.Knightquest.2026.1080p.DDP5.1', 'Another.Film.Part.Three.2026.1080p',
                 'Masik.Film.Harmadik.resz.2026', 'Dune.Part.Two.2026.1080p', 'Dune.Part.Three.2025.1080p']),
            ('Dune', 2021): (['Dune.2021.2160p.DDP5.1', 'Dune.Part.One.2021.1080p'],
                             ['The.Batman.Something.2021.1080p', 'Dune.Part.Two.2021.1080p']),
            ('Dune', 1984): (['Dune.1984.REMASTERED.2160p'], ['The.Terminator.1984.1080p']),
            ("Schindler's List", 1993): (['Schindlers.List.1993', "Schindler's List (1993)"], ['The.List.1993']),
            ('Spider-Man', 2002): (['Spiderman.2002.720p', 'Spider-Man.2002'], ['Spider-Man.2.2002', 'The.Man.2002']),
            ('1917', 2019): (['1917.2019.1080p'], ['The.Other.Film.2019']),
            ('9', 2009): (['9.2009.1080p'], ['District.9.2009.1080p']),
            ('1984', 1984): (['1984.1984.1080p', '1984.1080p'], ['The.Terminator.1984']),
        }
        for (title, year), (accepted, refused) in cases.items():
            film = dict(title=title, original_title=title, year=year, imdb_id='tt1',
                        names=[dict(folded=fold(name)) for name in (title, 'Harmadik rész', *(row[0] for row in aliases([title])))])
            patterns = film_name_patterns(film)
            for release in (*accepted, *refused):
                with self.subTest(film=title, year=year, release=release):
                    self.assertEqual(release_matches(film, patterns, release), release in accepted)

    def test_a_series_release_needs_no_start_year(self):
        cases = {
            ('Breaking Bad', 2008): (
                ['Breaking.Bad.S01.1080p.BluRay', 'Breaking.Bad.2008.S01.1080p', 'Breaking.Bad.S05.2012.1080p', 'Breaking Bad Season 2',
                 'Breaking.Bad.S01E02.720p', 'Totál szívás - Breaking Bad S03', 'Breaking Bad 1. évad', 'Breaking.Bad.Complete.1080p'],
                ['Breaking.Point.S01.1080p', 'Breaking.Bad.Habits.S01', 'Bad.S01', 'Breaking.Bad.1999.S01']),
            ('The Walking Dead', 2010): (['The.Walking.Dead.S01.1080p', 'Walking.Dead.S11'], ['Fear.the.Walking.Dead.S01.1080p',
                                         'The.Walking.Dead.Dead.City.S01']),
            ('Dark', 2017): (['Dark.S01.2160p'], ['Dark.Matter.S01.1080p', 'His.Dark.Materials.S01']),
            ('The Office', 2005): (['The.Office.US.S02'], ['The.Office.2001.S01']),
            ('9-1-1', 2018): (['9-1-1.S01.1080p', '911.S02.720p'], ['9-1-1.Lone.Star.S01']),
        }
        for (title, year), (accepted, refused) in cases.items():
            film = dict(kind='tv', title=title, original_title=title, year=year, imdb_id='tt1',
                        names=[dict(folded=fold(name)) for name in (title, *(['Totál szívás'] if year == 2008 else []),
                                                                    *(row[0] for row in aliases([title])))])
            patterns = film_name_patterns(film)
            for release in (*accepted, *refused):
                with self.subTest(series=title, release=release):
                    self.assertEqual(release_matches(film, patterns, release), release in accepted)
        index_details(self.index, 9, 'Breaking Bad', kind='tv', year=2008)
        self.assertEqual(self.index.names_for_search('tv', 9)[0], 'Breaking Bad')

    def test_the_part_number_alone_is_not_searched(self):
        index_details(self.index, 8, 'Dune: Part Three')
        searched = self.index.names_for_search('movie', 8)
        self.assertTrue(searched)
        self.assertTrue(all('dune' in fold(name).split() for name in searched), searched)
