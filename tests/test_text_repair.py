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
                     ['Café', 'Beyoncé', 'Déjà vu'], ['ÁÁÁ', 'Mirror Glimpse', 'x'], ['¿Qué pasó?', 'Señor', 'm³'],
                     ['Dźwięk', 'Für Elise – Nº 5', 'Привет'], ['Smør', 'Bjørn', 'Blåbær'], ['Árvíztűrő', 'Müller', 'Őszi'], ['Ölüm', 'Kardeş', 'x']):
            self.assertEqual(repair(kept), kept)

    def test_names_from_every_old_format(self):
        def misread(text, codec):
            return text.encode(codec).decode('latin-1')
        for codec in ('cp1251', 'koi8-r', 'cp866'):
            for title, artist in (('Замуж хочу', 'Лазурный берег'), ('Ночной дозор', 'Uma2rman'), ('Катюша', 'Choir'), ('ПЛАМЯ', 'ВИА'),
                                  ('Любэ', 'x'), ('Justify Sex (КАЧЕСТВО)', 'Dan Balan')):
                with self.subTest(codec=codec, title=title):
                    self.assertEqual(repair([misread(title, codec), misread(artist, codec), 'Album']), [title, artist, 'Album'])
        for codec, names in (('cp1250', ['Csúnya szövegű', 'Öregnéne Bőrzekéje', 'Valóság Shokk']), ('cp852', ['Família', 'Neoton', 'Tűz']),
                             ('cp1250', ['Miłość', 'Grażyna Łobaszewska', 'Śpiewa']), ('cp1250', ['Příběh', 'Lucie Bílá', 'Živě']),
                             ('cp1252', ['You’re Dead – Live', 'Die Toten Hosen', 'Schön']), ('utf-8', ['Tűzből', 'Любэ', 'Café'])):
            with self.subTest(codec=codec, names=names):
                self.assertEqual(repair([misread(name, codec) for name in names]), names)
        swapped = '\ufffd' + 'Edison Fonográf Album'.encode('utf-16-le').decode('utf-16-be')
        self.assertEqual(repair(['Viktoria', 'Fonográf', swapped]), ['Viktoria', 'Fonográf', 'Edison Fonográf Album'])
        self.assertEqual(repair([None, 'Ëþáý', 3]), [None, 'Любэ', 3])


if __name__ == '__main__':
    unittest.main()
