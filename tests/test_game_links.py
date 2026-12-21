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


class PuzzleInbox(Base):
    """Send to the family: a puzzle goes to every other profile's inbox for that game, until they open it."""
    extra = {'FAMILY_PROFILES': True, 'ALLOWED_USERS': ['sample-a', 'sample-b'], 'WORDLE_DAILY_ANSWER': lambda day: 'apple'}
    PUZZLE = 'hard.8eea242361d448a1'

    def selected(self, name):
        client = self.app.test_client()
        token = self.go(client, 'GET', '/api/connect').json['csrf_token']
        response = self.post(client, token, '/api/profile/select', json=self.profile_credentials(name))
        self.assertEqual(response.status_code, 200)
        return client, response.json['csrf_token']

    def send(self, client, token, game, puzzle):
        return self.go(client, 'POST', f'/api/game-inbox/{game}', json={'puzzle': puzzle}, headers={'X-CSRF-Token': token})

    def test_a_sent_puzzle_reaches_the_rest_of_the_family_once(self):
        sender, token = self.selected('sample-a')
        other, other_token = self.selected('sample-b')
        self.assertEqual(self.send(sender, token, 'shapes', self.PUZZLE).status_code, 200)
        self.assertEqual(self.send(sender, token, 'shapes', self.PUZZLE).status_code, 200)
        self.assertEqual(self.go(sender, 'GET', '/api/game-inbox/shapes').json['puzzles'], [])
        self.assertEqual(self.go(other, 'GET', '/api/game-inbox/sudoku').json['puzzles'], [])
        [entry] = self.go(other, 'GET', '/api/game-inbox/shapes').json['puzzles']
        self.assertEqual((entry['game'], entry['puzzle'], entry['from']), ('shapes', self.PUZZLE, 'sample-a'))
        self.assertTrue(entry['name'])
        self.assertRegex(entry['id'], '^[0-9a-f]{32}$')
        # Only the owner can mark it opened; opening it empties the inbox.
        self.go(sender, 'DELETE', f"/api/game-inbox/shapes/{entry['id']}", json={}, headers={'X-CSRF-Token': token})
        self.assertEqual(len(self.go(other, 'GET', '/api/game-inbox/shapes').json['puzzles']), 1)
        reply = self.go(other, 'DELETE', f"/api/game-inbox/shapes/{entry['id']}", json={}, headers={'X-CSRF-Token': other_token})
        self.assertEqual(reply.status_code, 200)
        self.assertEqual(self.go(other, 'GET', '/api/game-inbox/shapes').json['puzzles'], [])

    def test_bad_puzzles_and_strangers_are_refused(self):
        sender, token = self.selected('sample-a')
        for game, puzzle in (('shapes', 'hard.xyz'), ('wordle', 'CRANE'), ('chess', 'abcd'), ('sudoku', self.PUZZLE), ('topple', 7)):
            self.assertIn(self.send(sender, token, game, puzzle).status_code, (400, 404), (game, puzzle))
        self.assertEqual(self.send(sender, token, 'wordle', 'crane').status_code, 200)
        self.assertEqual(self.go(sender, 'GET', '/api/game-inbox/chess').status_code, 404)
        self.assertEqual(self.go(sender, 'DELETE', '/api/game-inbox/shapes/not-an-id', json={}, headers={'X-CSRF-Token': token}).status_code, 400)
        self.assertEqual(self.go(self.app.test_client(), 'GET', '/api/game-inbox/wordle').status_code, 401)


if __name__ == '__main__':
    unittest.main()
