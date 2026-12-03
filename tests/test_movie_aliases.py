import unittest

from music_web.movie.movie_aliases import ROMAN, aliases, fold


class TitleAliases(unittest.TestCase):
    def names(self, title, collection=None, position=None):
        result = aliases([title], collection, position)
        self.assertTrue(all(kind == 'alias' and weight > 0 for _, kind, weight in result))
        self.assertEqual(len(result), len({name.casefold() for name, *_ in result}))
        return {name for name, *_ in result}

    def test_accents_case_and_punctuation(self):
        self.assertEqual(fold('  JÓBARÁTOK '), 'jobaratok')
        self.assertEqual(fold('Szomszédok'), 'szomszedok')
        self.assertEqual(fold('Őrült: tűz – A film'), 'orult tuz a film')

    def test_numbered_episode_and_subtitle(self):
        names = self.names('Star Wars: Episode VI - Return of the Jedi')
        self.assertTrue({'Star Wars Episode 6', 'Star Wars 6', 'Star Wars VI', 'Return of the Jedi',
                         'Star Wars Return of the Jedi'} <= names)
        self.assertIn('Star Wars Episode VI: Return of the Jedi', names)

    def test_numerals_in_both_directions_through_twenty(self):
        for number, roman in enumerate(ROMAN, 1):
            with self.subTest(number=number):
                self.assertIn(f'Signal {number}', self.names(f'Signal Part {roman}'))
                self.assertIn(f'Signal Chapter {roman}', self.names(f'Signal {number}'))
                self.assertIn(f'Signal Part {roman}', self.names(f'Signal {number}'))

    def test_articles_ampersands_and_collection_position(self):
        self.assertIn('Salt and Pepper', self.names('Salt & Pepper'))
        self.assertIn('Salt & Pepper', self.names('The Salt and Pepper'))
        self.assertIn('The Salt & Pepper', self.names('Salt & Pepper'))
        self.assertIn('LOTR', self.names('The Lord of the Rings'))
        self.assertIn('LOTR 3', self.names('The Return of the King', 'The Lord of the Rings Collection', 3))
        self.assertIn('Star Wars 3', self.names('Return of the Jedi', 'Star Wars Collection', 3))
        self.assertIn('Terminator 2', self.names('Judgment Day', 'Terminator Collection', 2))
