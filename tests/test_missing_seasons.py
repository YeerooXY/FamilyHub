"""Get every missing season of a series (11 Dec 2026)."""
import io
import json
import unittest
import urllib.parse
from datetime import date
from unittest.mock import patch

from test_music_web import Base
from test_movies import MovieReleaseSearch
from music_web.movie import missing_seasons

SEASONS = list(range(1, 9))


def row(title, seeders=20, size=10**9):
    return dict(title=title, seeders=seeders, size=size)


class Spans(unittest.TestCase):
    def test_reads_ranges_single_seasons_and_complete_packs(self):
        cases = {'Regular.Show.S01-S08.1080p.WEB-DL': set(range(1, 9)), 'Regular Show Season 3 720p': {3},
                 'Regular Show Seasons 2 to 4': {2, 3, 4}, 'Regular Show S05 S06 1080p': {5, 6},
                 'Regular Show Complete Series 1080p': set(SEASONS), 'Regular.Show.S03E04.1080p': None,
                 'Regular Show 2010 1080p': None, 'Regular Show 3x04': None}
        for title, expected in cases.items():
            with self.subTest(title=title):
                self.assertEqual(missing_seasons.span(title, SEASONS), expected and frozenset(expected))

    def test_aired_skips_specials_empty_and_future_seasons(self):
        detail = {'seasons': [dict(season_number=0, episode_count=4, air_date='2010-01-01'),
                              dict(season_number=1, episode_count=12, air_date='2010-09-06'),
                              dict(season_number=2, episode_count=0, air_date='2011-01-01'),
                              dict(season_number=3, episode_count=10, air_date='2027-03-01'),
                              dict(season_number=4, episode_count=10)]}
        self.assertEqual(missing_seasons.aired(detail, date(2026, 12, 11)), [1])
        self.assertEqual(missing_seasons.aired(None), [])


class Plans(unittest.TestCase):
    def test_one_complete_pack_beats_season_packs(self):
        rows = [row(f'Regular Show S{n:02d} 1080p WEB-DL') for n in SEASONS] + [row('Regular Show S01-S08 1080p WEB-DL', 9)]
        picks, left = missing_seasons.plan(rows, [3, 4, 5], SEASONS)
        self.assertEqual([pick['title'] for pick in picks], ['Regular Show S01-S08 1080p WEB-DL'])
        self.assertEqual(left, [])

    def test_poorly_shared_pack_loses_to_shared_seasons_and_gaps_are_reported(self):
        rows = [row('Regular Show Complete Series', 1), row('Regular Show S02 1080p', 30), row('Regular Show S03 720p', 5),
                row('Regular Show S03 1080p BluRay', 40), row('Regular Show S04 dead', 0)]
        picks, left = missing_seasons.plan(rows, [2, 3, 4], [2, 3, 4])
        self.assertEqual([(pick['title'], pick['seasons']) for pick in picks][:2],
                         [('Regular Show S03 1080p BluRay', [3]), ('Regular Show S02 1080p', [2])])
        # Only the one-seeder pack still holds season 4, so it fills that gap last.
        self.assertEqual(picks[2]['title'], 'Regular Show Complete Series')
        self.assertEqual(left, [])
        picks, left = missing_seasons.plan(rows[1:], [2, 3, 4], [2, 3, 4])
        self.assertEqual(left, [4])

    def test_names_must_match(self):
        names = [missing_seasons.movie_search.words('Regular Show')]
        self.assertTrue(missing_seasons.names_match('Regular.Show.S01.1080p', names))
        self.assertFalse(missing_seasons.names_match('Regular Joe S01', names))


class Route(Base):
    extra = {**MovieReleaseSearch.extra, 'TMDB_API_KEY': 'fixture-tmdb'}
    select = MovieReleaseSearch.select

    @patch('music_web.movie.movies.urllib.request.build_opener')
    def test_searches_once_then_per_uncovered_season_and_issues_download_refs(self, opener):
        terms = []

        def reply(req, timeout):
            url = urllib.parse.urlsplit(req.full_url)
            if url.hostname == 'api.themoviedb.org':
                self.assertEqual(url.path, '/3/tv/1234')
                return io.BytesIO(json.dumps({'name': 'Regular Show', 'seasons': [
                    dict(season_number=n, episode_count=10, air_date=f'201{n}-01-01') for n in range(1, 6)]}).encode())
            term = urllib.parse.parse_qs(url.query)['query'][0]
            terms.append(term)
            titles = {'Regular Show': ['Regular Show S02-S04 1080p WEB-DL', 'Regular Show S01 1080p', 'Regular Joe S05'],
                      'Regular Show S05': ['Regular Show S05 720p HDTV']}.get(term, [])
            return io.BytesIO(json.dumps([dict(title=title, indexer='Fixture', seeders=12, size=5 * 10**9,
                                               guid='guid-' + title) for title in titles]).encode())

        opener.return_value.open.side_effect = reply
        client, selected = self.select('sample-a')
        reply_json = self.post(client, selected['csrf_token'], '/api/movies/missing-seasons',
                               json={'series': 1234, 'title': 'Regular Show', 'owned': [1]})
        self.assertEqual(reply_json.status_code, 200, reply_json.json)
        body = reply_json.json
        self.assertEqual(body['missing'], [2, 3, 4, 5])
        self.assertEqual([(pick['title'], pick['seasons']) for pick in body['plan']],
                         [('Regular Show S02-S04 1080p WEB-DL', [2, 3, 4]), ('Regular Show S05 720p HDTV', [5])])
        self.assertEqual(body['not_found'], [])
        self.assertTrue(all(len(pick['guid']) == 24 and pick['indexerId'] in (1, 3) for pick in body['plan']))
        self.assertEqual(sorted(set(terms)), ['Regular Show', 'Regular Show S05'])

        bad = self.post(client, selected['csrf_token'], '/api/movies/missing-seasons',
                        json={'series': 1234, 'title': 'Regular Show', 'owned': ['1']})
        self.assertEqual(bad.status_code, 400)
        other, other_selected = self.select('sample-b')
        self.assertEqual(self.post(other, other_selected['csrf_token'], '/api/movies/missing-seasons',
                                   json={'series': 1234, 'title': 'Regular Show', 'owned': []}).status_code, 404)


if __name__ == '__main__':
    unittest.main()
