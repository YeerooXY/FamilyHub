"""Shared free-play puzzle links: the page opens the app and reveals nothing without a sign-in."""
import unittest

from test_music_web import Base


class GameLinks(Base):
    def test_page_opens_the_app_without_sign_in(self):
        client = self.app.test_client()
        reply = self.go(client, 'GET', '/api/play/shapes/AbC-_123')
        self.assertEqual(reply.status_code, 200)
        page = reply.get_data(as_text=True)
        self.assertIn('href="familyhub://play/shapes/AbC-_123"', page)
        self.assertIn('A Shapes puzzle for you', page)
        self.assertIn('/static/play.js', page)
        self.assertNotIn('<script>', page)
        self.assertEqual(reply.headers['Referrer-Policy'], 'no-referrer')
        self.assertIn('no-store', reply.headers['Cache-Control'])

    def test_topple_links_open(self):
        page = self.go(self.app.test_client(), 'GET', '/api/play/topple/AbC-_123').get_data(as_text=True)
        self.assertIn('href="familyhub://play/topple/AbC-_123"', page)
        self.assertIn('A Topple puzzle for you', page)

    def test_unknown_games_and_bad_codes_are_not_found(self):
        client = self.app.test_client()
        for path in ('/api/play/chess/abcd', '/api/play/wordle/ab', '/api/play/wordle/<script>', '/api/play/wordle/' + 'a' * 201):
            self.assertEqual(self.go(client, 'GET', path).status_code, 404, path)

    def test_the_script_is_served(self):
        reply = self.go(self.app.test_client(), 'GET', '/static/play.js')
        self.assertEqual(reply.status_code, 200)
        reply.close()


if __name__ == '__main__':
    unittest.main()
