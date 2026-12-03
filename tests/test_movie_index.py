from concurrent.futures import ThreadPoolExecutor
from tempfile import TemporaryDirectory
import unittest

from music_web.movie.movie_index import MovieIndex


def index_details(index, ident, title, *, kind='movie', original=None, year=1983, popularity=1,
                  country=(), language='en', names=()):
    original = original or title
    index.save_details(dict(kind=kind, tmdb_id=ident, title=title, original_title=original, year=year, runtime=120,
                            imdb_id='tt0086190', popularity=popularity, collection_id=None, collection_name=None,
                            poster_path='/poster.jpg', genres=['Adventure'], country=list(country), language=language,
                            domestic=int('HU' in country or language == 'hu'), enriched_at='2026-12-01T01:00:00Z'),
                       [(title, 'title', 'en', 100), (original, 'original', language, 96), *names])


class FilmIndex(unittest.TestCase):
    def setUp(self):
        root = TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.index = MovieIndex(root.name)

    def test_round_trip_hungarian_title_and_rank(self):
        index_details(self.index, 1, 'Friends', kind='tv', popularity=25,
                      names=[('Jóbarátok', 'translation', 'hu', 85)])
        index_details(self.index, 2, 'Jóbarátok nyaralása', popularity=999)
        index_details(self.index, 3, 'Jóbarátok', country=['HU'], popularity=25)
        self.assertEqual([row['tmdb_id'] for row in self.index.search('jobaratok')[:3]], [3, 1, 2])
        self.assertEqual(self.index.search('JÓBARÁT', 'tv')[0]['matched'], 'Jóbarátok')
        match = self.index.search('nyaralasa')[0]
        self.assertEqual(match['tmdb_id'], 2)
        self.assertEqual(match['poster'], 'https://image.tmdb.org/t/p/w342/poster.jpg')
        self.assertEqual(self.index.film('movie', 3)['country'], ['HU'])
        self.assertEqual(self.index.film('movie', 3)['genres'], ['Adventure'])

    def test_tracker_order_keeps_official_and_folds_duplicates(self):
        index_details(self.index, 6, 'Return of the Jedi', original='Star Wars: Episode VI',
                      names=[('A Jedi visszatér', 'translation', 'hu', 85), ('Star Wars 6', 'alternative', '', 75)])
        film = self.index.film('movie', 6)
        self.index.add_name(film, 'Star Wárs 6', 'alias')
        self.index.learn(film, 'star wars 6')
        self.assertEqual(self.index.names_for_search('movie', 6), [
            'Return of the Jedi 1983', 'Star Wars: Episode VI 1983', 'Star Wárs 6', 'A Jedi visszatér'])
        self.assertFalse(any(row['kind'] == 'learned' for row in self.index.film('movie', 6)['names']))
        index_details(self.index, 7, 'Szomszédok', original='Szomszedok')
        self.assertEqual(self.index.names_for_search('movie', 7)[0], 'Szomszédok 1983')

    def test_custom_identity_queries_and_privacy(self):
        film = self.index.add_custom('A Hajsza', None, 'tv', ['A Hajsza TV', 'Hajsza sorozat'], 'sample-a')
        self.assertLess(film['tmdb_id'], 0)
        self.assertEqual((film['kind'], film['custom_kind']), ('custom', 'tv'))
        self.assertNotIn('sample-a', str(film))
        self.assertEqual(self.index.search('hajsza', 'tv')[0]['source'], 'custom')
        self.assertEqual(self.index.search('hajsza', 'movie'), [])
        self.assertEqual(self.index.names_for_search('custom', film['tmdb_id']), ['A Hajsza TV', 'Hajsza sorozat'])

    def test_export_refresh_replaces_seed_name_and_keeps_enriched_and_local_names(self):
        def load(ident, title, offset):
            self.index.load_export('movie', [dict(kind='movie', id=ident, title=title, popularity=2)], 'line', offset)

        load(1, 'Old Name', 1)
        self.index.learn(self.index.film('movie', 1), 'Local Name')
        load(1, 'New Name', 2)
        self.assertEqual(self.index.search('old name'), [])
        self.assertEqual(self.index.search('new name')[0]['title'], 'New Name')
        self.assertEqual(self.index.search('local name')[0]['title'], 'New Name')
        index_details(self.index, 1, 'Official Name')
        load(1, 'Export Name', 3)
        self.assertEqual(self.index.film('movie', 1)['title'], 'Official Name')
        self.assertEqual(self.index.state('line'), '3')

    def test_concurrent_custom_names_and_seen_counts(self):
        index_details(self.index, 1, 'Return of the Jedi')
        film = self.index.film('movie', 1)

        def update(number):
            self.index.mark_seen([('movie', 1)])
            self.index.learn(film, 'Jedi Finale')
            return self.index.add_custom(f'Custom {number}', None, 'movie', [f'Term {number}'])['tmdb_id']

        with ThreadPoolExecutor(max_workers=8) as pool:
            ids = set(pool.map(update, range(16)))
        self.assertEqual(ids, set(range(-16, 0)))
        self.assertEqual(len([row for row in self.index.film('movie', 1)['names'] if row['kind'] == 'learned']), 1)
        with self.index.connect() as db:
            self.assertEqual(tuple(db.execute('SELECT * FROM seen').fetchone()), ('movie', 1, 16))
            self.assertEqual(db.execute('PRAGMA journal_mode').fetchone()[0], 'wal')
