import unittest

from music_web.library.text_repair import repair


class TextRepairTests(unittest.TestCase):
    def test_code_page_names_repaired_and_other_languages_kept(self):
        self.assertEqual(repair(['Adj még a tûzbõl!', 'Irigy Hónaljmirigy', 'Mirigy']),
                         ['Adj még a tűzből!', 'Irigy Hónaljmirigy', 'Mirigy'])
        self.assertEqual(repair(['Mielõtt elmegyek', 'Bikini', '1985'])[0], 'Mielőtt elmegyek')
        self.assertEqual(repair(['Ïîðà â äîðîãó', 'Vova', 'Äîìèê ñ îêîøêîì â ñàä']),
                         ['Пора в дорогу', 'Vova', 'Домик с окошком в сад'])
        for kept in (['São Paulo', 'Antônio', 'Vão'], ['Août', 'Sûr', 'Où'], ['Tõnu', 'Eesti Päev', 'x'],
                     ['Café', 'Beyoncé', 'Déjà vu'], ['Árvíztűrő', 'Müller', 'Őszi'], ['Ölüm', 'Kardeş', 'x']):
            self.assertEqual(repair(kept), kept)


if __name__ == '__main__':
    unittest.main()
