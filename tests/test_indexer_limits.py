"""A private tracker on trial (nCore, 23 Dec 2026): one person, two downloads a day, nothing newer than a week, no queue."""
import io
import json
from pathlib import Path
import runpy
import tempfile
import unittest
import urllib.parse
from unittest.mock import Mock, patch

from test_movies import MovieDownloads, MovieSessions, upstream_json
from test_music_web import Base
from music_web.movie.indexer_limits import IndexerLimits

audit = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'scripts/torrent-ratio-audit.py'))
RULE = {'profiles': ['sample-a'], 'daily_limit': 2, 'minimum_age_days': 7}


class Rules(unittest.TestCase):
    def test_an_incomplete_rule_closes_the_source(self):
        for rule in ({}, None, {**RULE, 'daily_limit': 0}, {**RULE, 'daily_limit': True}, {'profiles': ['sample-a']}):
            limits = IndexerLimits({}, {'restricted_indexers': {'3': rule}})
            self.assertEqual(limits.usable((1, 3), 'sample-a'), (1,))

    def test_age_is_a_full_week_and_must_be_known(self):
        limits = IndexerLimits({}, {'restricted_indexers': {'3': RULE}})
        for hours, wanted in ((167.9, False), (168, True), (None, False), ('900', False)):
            self.assertEqual(limits.ripe(dict(indexerId=3, ageHours=hours)), wanted)
        self.assertTrue(limits.ripe(dict(indexerId=1)))

    def test_the_count_covers_a_rolling_day_and_survives_a_restart(self):
        with tempfile.TemporaryDirectory() as folder:
            now, cfg = [1000.0], {'WORKSPACE': folder, 'STATE_DIR': folder}
            make = lambda: IndexerLimits(cfg, {'restricted_indexers': {'3': RULE}}, clock=lambda: now[0])
            self.assertTrue(make().reserve(3))
            now[0] += 3600
            second = make().reserve(3)
            self.assertIsNone(make().reserve(3))
            self.assertEqual(make().reserve(1), 0)
            make().release(second)
            self.assertTrue(make().reserve(3))
            now[0] = 1000 + 24 * 3600 - 1
            self.assertIsNone(make().reserve(3))
            now[0] += 1
            self.assertTrue(make().reserve(3))
            self.assertIsNone(make().reserve(3))

    def test_a_download_nobody_waits_for_leaves_one_for_the_person(self):
        with tempfile.TemporaryDirectory() as folder:
            limits = IndexerLimits({'STATE_DIR': folder}, {'restricted_indexers': {'3': RULE}})
            first = limits.reserve(3, spare=1)
            self.assertTrue(first)
            self.assertIsNone(limits.reserve(3, spare=1))
            self.assertTrue(limits.reserve(3))
            self.assertIsNone(limits.reserve(3))
            limits.release(first)
            self.assertIsNone(limits.reserve(3, spare=1))
            self.assertEqual(limits.reserve(1, spare=1), 0)


class Routes(Base):
    extra = {**MovieDownloads.extra, 'JELLYFIN_PROFILES': {name: {'username': name, 'password': 'fixture'} for name in ('sample-a', 'sample-b')},
             'MOVIE_RELEASE_SEARCH': {'api_key': 'fixture-key', 'profiles': ['sample-a', 'sample-b'], 'indexer_ids': [1, 3],
                                      'restricted_indexers': {'3': RULE}},
             'MOVIE_DOWNLOADS': {**MovieDownloads.extra['MOVIE_DOWNLOADS'], 'profiles': ['sample-a', 'sample-b']}}
    select = MovieSessions.select

    @patch('music_web.movie.movies.monotonic')
    @patch('music_web.movie.movie_releases.urllib.request.build_opener')
    def test_private_results_survive_repeat_searches_and_empty_replies_expire(self, opener, clock):
        clock.return_value = 100
        requests = []

        def upstream(req, timeout):
            params = urllib.parse.parse_qs(urllib.parse.urlsplit(req.full_url).query)
            if params['indexerIds'] != ['3']:
                return upstream_json([])
            requests.append(params['query'][0])
            if len(requests) == 1:
                return upstream_json([])
            return upstream_json([dict(title='Old Harbour 1080p', indexer='nCore', guid='private',
                                       indexerId=3, ageHours=800)])

        opener.return_value.open.side_effect = upstream
        client, profile = self.select('sample-a')

        def search(title):
            return self.post(client, profile['csrf_token'], '/api/movies/releases',
                             json={'query': title}).json['results']

        self.assertEqual(search('Old Harbour'), [])
        clock.return_value += 61
        first = search('Old Harbour')[0]
        clock.return_value += 3600
        second = search('old harbour')[0]
        self.assertEqual(first['title'], second['title'])
        self.assertNotEqual(first['guid'], second['guid'])
        self.assertEqual(len(requests), 2)
        clock.return_value += 86400
        search('Old Harbour')
        self.assertEqual(len(requests), 3)

    @patch('music_web.movie.movies.urllib.request.build_opener')
    def test_only_the_owner_searches_and_downloads_and_the_third_download_waits(self, opener):
        asked, sent, answer = [], [], [None]

        def upstream(req, timeout):
            if req.get_method() == 'POST':
                sent.append(json.loads(req.data))
                if answer[0]:
                    raise answer[0]
                return io.BytesIO()
            ids = urllib.parse.parse_qs(urllib.parse.urlsplit(req.full_url).query)['indexerIds']
            asked.append(ids)
            if ids == ['1']:
                return upstream_json([dict(title='Old Harbour 1080p', indexer='Open', guid='open', indexerId=1, ageHours=1)])
            return upstream_json([dict(title=f'Old Harbour 1080p {name}', indexer='nCore', guid=name, indexerId=3, ageHours=hours)
                                  for name, hours in (('week', 200), ('month', 800), ('year', 9000), ('fresh', 20))])

        opener.return_value.open.side_effect = upstream
        owner, mine = self.select('sample-a')
        other, theirs = self.select('sample-b')
        search = lambda client, profile: self.post(client, profile['csrf_token'], '/api/movies/releases', json={'query': 'Old Harbour'}).json['results']
        rows = search(other, theirs)
        self.assertEqual((asked, [row['source'] for row in rows]), ([['1']], ['Open']))
        found = {row['title'].split()[-1]: row for row in search(owner, mine) if row['source'] == 'nCore'}
        self.assertEqual(set(found), {'week', 'month', 'year'})
        self.assertEqual([row['source'] for row in search(other, theirs)], ['Open'])

        def download(client, profile, row):
            return self.post(client, profile['csrf_token'], '/api/movies/download',
                             json=dict(guid=row['guid'], indexer_id=row['indexerId'], title=row['title'])).status_code

        self.assertEqual(download(other, theirs, found['week']), 404)
        self.assertEqual(sent, [])
        self.assertEqual(download(owner, mine, found['week']), 200)
        # A refused release does not use up a place; one with an unknown answer does.
        answer[0] = urllib.error.HTTPError('http://prowlarr.test', 404, 'gone', {}, io.BytesIO(b''))
        self.assertEqual(download(owner, mine, found['month']), 404)
        answer[0] = TimeoutError()
        self.assertEqual(download(owner, mine, found['month']), 503)
        answer[0] = None
        self.assertEqual(download(owner, mine, found['year']), 429)
        self.assertEqual(len(sent), 3)
        open_row = next(row for row in search(owner, mine) if row['source'] == 'Open')
        self.assertEqual(download(owner, mine, open_row), 200)


class Queue(unittest.TestCase):
    def test_ncore_torrents_skip_the_queue_and_return_to_it_when_done(self):
        row = lambda letter, state, tracker='', private=True, **more: dict(hash=letter * 40, state=state, tracker=tracker, private=private, **more)
        ncore, done = 'https://t.ncore.example/x', dict(ratio=2.0, seeding_time=10)
        rows = [row('a', 'queuedUP', ncore), row('b', 'queuedDL'), row('c', 'queuedUP', 'https://other.example/x'), row('d', 'queuedUP', '', False),
                row('e', 'forcedUP', ncore, ratio=.2, seeding_time=9), row('f', 'forcedUP', ncore, **done),
                row('1', 'forcedUP', ncore, ratio=.1, seeding_time=14 * 86400), row('2', 'forcedUP', 'https://other.example/x', **done),
                row('3', 'uploading', ncore), row('4', 'stoppedUP', ncore)]
        opener = Mock()
        opener.open.side_effect = lambda *_a, **_k: io.BytesIO()
        audit['skip_queue'](rows, opener, 'http://qb.test')
        sent = [urllib.parse.parse_qs(call.args[0].data.decode()) for call in opener.open.call_args_list]
        self.assertEqual(sent, [{'hashes': ['a' * 40 + '|' + 'b' * 40], 'value': ['true']}, {'hashes': ['f' * 40 + '|' + '1' * 40], 'value': ['false']}])
        self.assertTrue(all(call.args[0].full_url == 'http://qb.test/api/v2/torrents/setForceStart' for call in opener.open.call_args_list))


if __name__ == '__main__':
    unittest.main()
