from unittest import TestCase
from unittest.mock import Mock

from music_web.movie.movie_matches import indexed_matches


class IndexedMatchFields(TestCase):
    def test_available_metadata_is_returned_in_ranked_reply(self):
        index = Mock()
        index.search.return_value = [dict(kind='movie', tmdb_id=42, title='Harbour Town', year=2019, poster=None)]
        index.film.return_value = dict(backdrop_path='/harbour.jpg', overview='A boat leaves the harbour.', runtime=95)

        matches = indexed_matches(index, 'Harbour Town')

        self.assertEqual(list(matches.values()), [dict(
            id=42, kind='movie', title='Harbour Town', year=2019, poster=None,
            backdrop='https://image.tmdb.org/t/p/w780/harbour.jpg', overview='A boat leaves the harbour.', runtime=95,
        )])
