"""Authenticated leaderboard coverage with the real local stores and offline Jellyfin."""
import io
import json
import urllib.parse
from datetime import date, datetime, time, timezone
from unittest.mock import patch
from uuid import uuid4

from music_web.wordgame import wordle
from music_web.leaderboards.leaderboard import ordered
from music_web.listening.listening_stats import ListeningStats
from test_family_profiles import FamilyProfiles
from test_music_web import Base


DAY = date(2026, 12, 9)
PERIODS = ('today', 'week', 'month', 'all')
URL = '/api/leaderboard'


def instant(day):
    return datetime.combine(day, time(12), timezone.utc)


class LeaderboardTests(Base):
    extra = {
        'FAMILY_PROFILES': True, 'WORDLE_DAILY_ANSWER': lambda day: 'apple',
        'JELLYFIN_PUBLIC_URL': 'https://movies.test', 'JELLYFIN_API_KEY': 'server-key',
        'JELLYFIN_PROFILES': {'sample-a': {'username': 'viewer-a', 'password': 'password-a'},
                             'sample-b': {'username': 'viewer-b', 'password': 'password-b'}},
    }
    bootstrap = FamilyProfiles.bootstrap
    select = FamilyProfiles.select

    def setUp(self):
        self.now = instant(DAY)

        def start_stats(cfg, **kwargs):
            self.stats = ListeningStats(cfg, utc=lambda: self.now, **kwargs)
            return self.stats

        with patch('music_web.ListeningStats', side_effect=start_stats):
            super().setUp()
        self.day = self.enterContext(patch.object(wordle, 'current_day', return_value=DAY))
        self.history = self.app.extensions['listening_history']
        self.history.utc = lambda: self.now
        self.a, self.token = self.select()
        self.b, self.other_token = self.select('sample-b')

    def get(self, category, period, *, client=None, sort=None):
        url = f'{URL}?category={category}&period={period}'
        response = self.go(client or self.a, 'GET', url + (f'&sort={sort}' if sort else ''))
        self.assertEqual(response.status_code, 200, response.json)
        self.assertIn('no-store', response.headers['Cache-Control'])
        self.assertEqual((response.json['category'], response.json['period'], response.json['as_of']),
                         (category, period, DAY.isoformat()))
        return response.json

    def win(self, client, token, day, guesses, ms=1000):
        self.day.return_value = day
        for count, guess in enumerate(guesses):
            response = self.post(client, token, '/api/wordle/guess',
                                 json=dict(date=day.isoformat(), word=guess, guess_count=count, guess_active_ms=ms))
            self.assertEqual(response.status_code, 200, response.json)
        self.assertEqual(response.json['status'], 'won')
        self.day.return_value = DAY

    def add_listening(self, profile, **days):
        entries = [dict(day=day, seconds=seconds, plays=1) for day, seconds in days.items()]
        self.stats.sync(profile, '1' * 32, entries)

    def event(self, day, title='New Song', artist='New Artist', genre='Jazz'):
        return dict(event_id=str(uuid4()), recording_id='abcdefghijk' if title == 'New Song' else 'lmnopqrstuv',
                    started_at=instant(date.fromisoformat(day)).isoformat(), duration=60, position=60,
                    listened_seconds=60, outcome='completed', source='library', device_kind='windows',
                    track=dict(title=title, channel=artist, genre=genre))

    def add_watch(self, profile, day, minutes):
        self.now = instant(date.fromisoformat(day))
        self.stats.add_watch(profile, minutes * 60)
        self.now = instant(DAY)

    def test_auth_validation_empty_and_rate_limit(self):
        self.assertEqual(self.go(self.app.test_client(), 'GET', URL).status_code, 401)
        for query in ('category=other', 'period=last7days', 'category=movies&sort=favourite_genre'):
            self.assertEqual(self.go(self.a, 'GET', URL + '?' + query).status_code, 400)
        with patch('music_web.leaderboards.leaderboard_movies.authenticate', side_effect=TimeoutError()):
            for category in ('wordle', 'music', 'movies', 'records'):
                data = self.get(category, 'all')
                self.assertEqual(data['rows'], [])
                self.assertEqual(data['me'], {'rank': None, 'gap': {}})
                self.assertIsNone(data['hidden'])
                if category == 'records':
                    self.assertEqual(data['records'], [])
                else:
                    self.assertNotIn('records', data)
        for _ in range(26):
            self.get('wordle', 'all')
        self.assertEqual(self.go(self.a, 'GET', URL).status_code, 429)
        self.get('wordle', 'all', client=self.b)

    def test_wordle_periods_private_today_and_per_stat_gaps(self):
        self.win(self.a, self.token, date(2026, 11, 28), ('alley', 'apple'))
        self.win(self.a, self.token, date(2026, 12, 3), ('alley', 'apple'))
        self.win(self.a, self.token, date(2026, 12, 8), ('alley', 'apple'))
        self.win(self.a, self.token, DAY, ('apple',))
        # Only people who play hold the results back, so the other player has a word in progress.
        started = self.post(self.b, self.other_token, '/api/wordle/guess',
                            json=dict(date=DAY.isoformat(), word='alley', guess_count=0, guess_active_ms=1000))
        self.assertEqual(started.status_code, 200, started.json)
        private = self.get('wordle', 'today')
        self.assertEqual(private['hidden'], {'reason': 'wordle_today_waiting'})
        self.assertEqual([(r['profile_id'], r['rank']) for r in private['rows']], [('sample-a', None)])
        self.assertEqual(private['rows'][0]['values']['favourite_word'], 'apple')
        self.assertEqual(private['me'], {'rank': None, 'gap': {}})
        self.assertEqual(self.get('wordle', 'all')['rows'][0]['values']['hard_played'], 3)
        self.assertNotIn('win_rate', self.get('wordle', 'today', client=self.b)['rows'][0]['values'])
        private_records = {r['id']: r for r in self.get('records', 'today')['records']}
        self.assertIsNone(private_records['wordle-fewest-guesses']['period'])
        self.assertEqual(private_records['wordle-fewest-guesses']['all_time']['value'], 2)

        finished = self.post(self.b, self.other_token, '/api/wordle/guess',
                             json=dict(date=DAY.isoformat(), word='apple', guess_count=1, guess_active_ms=1000))
        self.assertEqual(finished.json['status'], 'won')
        for period, played in zip(PERIODS, (1, 2, 3, 4)):
            with self.subTest(period=period):
                result = self.get('wordle', period, client=self.b, sort='avg_guesses')
                self.assertIsNone(result['hidden'])
                self.assertEqual([r['profile_id'] for r in result['rows']], ['sample-a', 'sample-b'])
                self.assertEqual(result['rows'][0]['values']['hard_played'], played)
                self.assertEqual(result['rows'][0]['values']['longest_streak'], min(played, 2))
                self.assertEqual(result['me']['rank'], 2)
                self.assertGreater(result['me']['gap']['avg_guesses'], 0)
                self.assertEqual(result['me']['gap']['hard_won'], played - 1)
                legacy = self.go(self.a, 'GET', '/api/wordle/stats?period=' + period).json
                self.assertEqual(legacy['personal']['played'], played)

    def test_music_period_totals_event_rankings_and_paused_profile(self):
        self.add_listening('sample-a', **{'2025-01-01': 900, '2026-11-28': 180, '2026-12-03': 120,
                                         '2026-12-08': 60, '2026-12-09': 30})
        self.add_listening('sample-b', **{'2026-12-09': 90})
        self.now = instant(date(2025, 1, 1))
        old = self.event('2025-01-01', 'Old Song', 'Old Artist', 'Pop')
        self.history.append('sample-a', [old, {**old, 'event_id': str(uuid4())}])
        self.now = instant(DAY)
        for day in ('2026-11-28', '2026-12-03', '2026-12-08', '2026-12-09', '2026-12-09'):
            self.history.append('sample-a', [self.event(day)])
        for period, seconds, plays in zip(PERIODS, (30, 90, 210, 1290), (2, 3, 4, 7)):
            with self.subTest(period=period):
                data = self.get('music', period)
                own = next(row['values'] for row in data['rows'] if row['profile_id'] == 'sample-a')
                self.assertEqual(own, dict(listening_seconds=seconds, plays=plays,
                                          favourite_genre='Jazz', most_replayed_song='New Song',
                                          favourite_artist='New Artist'))
                self.assertEqual(bool(data['notes']), period == 'all')
        self.assertEqual(self.get('music', 'today')['me']['gap']['listening_seconds'], 60)
        paused = self.go(self.b, 'PATCH', '/api/profile/preferences', json={'listening_history_paused': True},
                         headers={'X-CSRFToken': self.other_token})
        self.assertEqual(paused.status_code, 200)
        self.assertEqual([r['profile_id'] for r in self.get('music', 'all')['rows']], ['sample-a'])

    def test_movies_all_periods_use_bound_viewers_and_fall_back_to_minutes(self):
        for day, minutes in zip(('2026-11-28', '2026-12-03', '2026-12-08', '2026-12-09'), (40, 30, 20, 10)):
            self.add_watch('sample-a', day, minutes)
        self.add_watch('sample-b', '2026-12-09', 5)
        calls = []

        def reply(request, timeout):
            url = urllib.parse.urlsplit(request.full_url)
            auth = request.get_header('Authorization')
            self.assertGreater(timeout, 0)
            self.assertNotIn('server-key', auth)
            calls.append((request.get_method(), url.path))
            if url.path == '/Users/AuthenticateByName':
                username = json.loads(request.data)['Username']
                if username == 'viewer-b':
                    raise TimeoutError('secret-upstream-details')
                return io.BytesIO(json.dumps(dict(User=dict(Id='a-id', Name=username,
                    Policy=dict(IsAdministrator=False)), AccessToken='private-token')).encode())
            self.assertIn('Token="private-token"', auth)
            if url.path == '/Sessions/Logout':
                return io.BytesIO()
            self.assertEqual(urllib.parse.parse_qs(url.query)['userId'], ['a-id'])
            items = [dict(Name=title, Genres=[genre], UserData=dict(PlayCount=count, LastPlayedDate=day + 'T09:00:00Z'))
                     for title, genre, count, day in (
                         ('Older film', 'Drama', 20, '2026-11-28'), ('Monthly film', 'Comedy', 10, '2026-12-03'),
                         ('Weekly film', 'Action', 5, '2026-12-08'), ('Today film', 'Action', 2, '2026-12-09'))]
            return io.BytesIO(json.dumps(dict(Items=items, TotalRecordCount=len(items))).encode())

        with patch('music_web.movie.movie_session.urllib.request.build_opener') as opener:
            opener.return_value.open.side_effect = reply
            for period, minutes, title, genre in zip(PERIODS, (10, 30, 60, 100),
                    ('Today film', 'Weekly film', 'Monthly film', 'Older film'), ('Action', 'Action', 'Action', 'Drama')):
                with self.subTest(period=period):
                    data = self.get('movies', period)
                    self.assertEqual(data['rows'][0]['values'], dict(minutes_watched=minutes,
                                                                     most_rewatched_title=title, favourite_genre=genre))
                    self.assertEqual(data['rows'][1]['values'], {'minutes_watched': 5})
                    self.assertIn('Movie titles and genres are unavailable for some profiles.', data['notes'])
                    self.assertNotRegex(str(data), r'private-token|secret-upstream-details|password-a')
            self.assertEqual(calls, [('POST', '/Users/AuthenticateByName'), ('GET', '/Items'),
                                     ('POST', '/Sessions/Logout'), ('POST', '/Users/AuthenticateByName')])

    def test_records_compare_period_and_all_time_and_count_only_personal_holds(self):
        self.add_listening('sample-a', **{'2026-11-28': 800, '2026-12-03': 80, '2026-12-09': 30})
        self.add_listening('sample-b', **{'2026-12-08': 90, '2026-12-09': 60})
        self.add_watch('sample-a', '2026-11-28', 75)
        self.add_watch('sample-b', '2026-12-09', 15)
        self.win(self.a, self.token, date(2026, 12, 8), ('apple',), ms=100)
        self.win(self.a, self.token, DAY, ('alley', 'apple'))
        self.win(self.b, self.other_token, DAY, ('apple',), ms=500)
        for period, holder in zip(PERIODS, ('sample-b', 'sample-b', 'sample-b', 'sample-a')):
            with self.subTest(period=period):
                data = self.get('records', period)
                records = {r['id']: r for r in data['records']}
                self.assertEqual(len(records), 12)
                movie = records['movies-day']
                self.assertEqual(movie['period']['holder']['profile_id'], holder)
                self.assertEqual(movie['all_time'], dict(holder=dict(profile_id='sample-a', name=self.name('sample-a', data)),
                                                         value=75, day='2026-11-28'))
                self.assertEqual(records['wordle-fastest']['period']['value'], 500 if period == 'today' else 100)
                self.assertEqual(records['wordle-fewest-guesses']['period']['value'], 1)
                # A first-guess win beat every word the game accepts: the luckiest win there can be.
                self.assertGreater(records['wordle-luckiest']['period']['value'], 10000)
                self.assertEqual(records['wordle-streak']['period']['value'], 1 if period == 'today' else 2)
                self.assertEqual(records['family-day']['period']['holder'], dict(profile_id=None, name='Family'))
                counts = {row['profile_id']: row['values']['records_held'] for row in data['rows']}
                self.assertEqual(sum(counts.values()), sum(bool(r['period'] and r['period']['holder']['profile_id'])
                                                           for r in data['records']))
                if period == 'all':
                    self.assertTrue(all(r['period'] == r['all_time'] for r in data['records']))

    @staticmethod
    def name(owner, data):
        return next(row['name'] for row in data['rows'] if row['profile_id'] == owner)


class LeaderboardGateTests(Base):
    def test_requires_family_mode(self):
        client, _ = self.signed_in()
        self.assertEqual(self.go(client, 'GET', URL).status_code, 409)

    def test_equal_values_use_name_order_and_missing_values_are_unranked(self):
        rows = ordered([dict(id='a', name='Zara'), dict(id='b', name='ada'), dict(id='c', name='Charlie')],
                       {'a': {'avg': 3}, 'b': {'avg': 3}, 'c': {}}, 'avg', False)
        self.assertEqual([(row['profile_id'], row['rank']) for row in rows], [('b', 1), ('a', 2), ('c', None)])


class SudokuLeaderboardTests(LeaderboardTests):
    """Solved puzzles come from the fitness store; ranking is by puzzles solved, then best time."""

    def solve(self, owner, seed, level, ms, day=DAY):
        store = self.app.extensions['fitness_store']
        data = dict(seed=seed, level=level, daily=seed.startswith('daily-'), active_ms=ms)
        entry_id = uuid4().hex
        self.assertTrue(store.put(owner, entry_id, 'sudoku', int(instant(day).timestamp()), data))

    def test_sudoku_dailies_per_level_count_one_day(self):
        # Three daily puzzles a day, one per level (21 Dec 2026): each counts as solved, the day once for streaks.
        self.solve('sample-a', 'daily-2026-12-08-easy', 'Easy', 120000, date(2026, 12, 8))
        self.solve('sample-a', 'daily-2026-12-09-easy', 'Easy', 110000)
        self.solve('sample-a', 'daily-2026-12-09-hard', 'Hard', 700000)
        mine = self.get('sudoku', 'all')['rows'][0]['values']
        self.assertEqual((mine['solved'], mine['daily_solved'], mine['longest_streak']), (3, 2, 2))

    def test_sudoku_ranking_period_and_best_time(self):
        self.solve('sample-a', 'daily-2026-12-08', 'Medium', 300000, date(2026, 12, 8))
        self.solve('sample-a', 'daily-2026-12-09', 'Medium', 280000)
        self.solve('sample-a', 'abcdefgh12345678', 'Hard', 900000)
        self.solve('sample-a', 'abcdefgh12345678', 'Hard', 800000)      # the same puzzle again counts once
        self.solve('sample-b', 'daily-2026-12-09', 'Medium', 250000)
        everyone = self.get('sudoku', 'all')
        self.assertEqual([(r['profile_id'], r['values']['solved']) for r in everyone['rows']], [('sample-a', 3), ('sample-b', 1)])
        mine = everyone['rows'][0]['values']
        self.assertEqual((mine['best_seconds'], mine['longest_streak'], mine['daily_solved']), (280, 2, 2))
        fastest = self.get('sudoku', 'all', sort='best_seconds')
        self.assertEqual([r['profile_id'] for r in fastest['rows']], ['sample-b', 'sample-a'])
        today = self.get('sudoku', 'today')
        self.assertEqual({r['profile_id']: r['values']['solved'] for r in today['rows']}, {'sample-a': 2, 'sample-b': 1})
        self.assertEqual(self.get('sudoku', 'week', client=self.b)['me']['rank'], 2)
