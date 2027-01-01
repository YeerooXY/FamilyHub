"""Sudoku together: several profiles fill one board that the server keeps."""
import unittest

from test_music_web import Base

SOLUTION = '581724936927836145463159287674512893312698754859473621736285419198347562245961378'
GIVENS = ''.join(value if at % 3 else '0' for at, value in enumerate(SOLUTION))
PUZZLE = dict(level='Medium', seed='0123456789abcdef' * 2, givens=GIVENS, solution=SOLUTION)
OPEN = '/api/sudoku/together'


class SudokuTogether(Base):
    extra = {'FAMILY_PROFILES': True, 'ALLOWED_USERS': ['sample-a', 'sample-b', 'sample-c'], 'WORDLE_DAILY_ANSWER': lambda day: 'apple'}

    def setUp(self):
        super().setUp()
        self.boards = self.app.extensions['sudoku_together']
        self.now = 1000.0
        self.boards.clock = lambda: self.now
        self.people = {name: self.selected('sample-' + name) for name in 'abc'}

    def selected(self, name):
        client = self.app.test_client()
        token = self.go(client, 'GET', '/api/connect').json['csrf_token']
        response = self.post(client, token, '/api/profile/select', json=self.profile_credentials(name))
        self.assertEqual(response.status_code, 200)
        return client, response.json['csrf_token']

    def ask(self, who, method, path='', status=200, **data):
        client, token = self.people[who]
        more = {} if method == 'GET' else dict(json=data, headers={'X-CSRF-Token': token})
        reply = self.go(client, method, OPEN + path, **more)
        self.assertEqual(reply.status_code, status, reply.get_data(as_text=True))
        return reply.json

    def start(self, *guests):
        return self.ask('a', 'POST', **PUZZLE, guests=['sample-' + guest for guest in guests or 'b'])

    def write(self, who, board, *moves, status=200):
        return self.ask(who, 'POST', f"/{board['id']}/moves", status, at=0, moves=[dict(cell=cell, value=str(value), notes=notes, **more) for cell, value, notes, more in moves])

    def test_an_invitation_is_shown_until_it_is_answered(self):
        board = self.start('b', 'c')
        [invite] = self.ask('b', 'GET', '/invites')['invites']
        self.assertEqual((invite['id'], invite['by'], invite['level']), (board['id'], 'sample-a', 'Medium'))
        self.assertEqual(self.ask('a', 'GET', '/invites')['invites'], [])
        self.ask('b', 'GET', '/' + board['id'], 404)
        joined = self.ask('b', 'POST', f"/{board['id']}/join")
        self.assertEqual([(player['state'], player['here']) for player in joined['players']], [('joined', True), ('joined', True), ('invited', False)])
        self.assertEqual(self.ask('b', 'GET', '/invites')['invites'], [])
        self.ask('c', 'DELETE', '/' + board['id'])
        self.assertEqual(self.ask('c', 'GET', '/invites')['invites'], [])
        self.assertEqual(self.ask('c', 'GET')['boards'], [])
        self.assertEqual(self.ask('a', 'GET')['here'], ['sample-b', 'sample-c'])

    def test_an_old_invitation_stays_in_the_list_only(self):
        board = self.start()
        self.now += 601
        self.assertEqual(self.ask('b', 'GET', '/invites')['invites'], [])
        [row] = self.ask('b', 'GET')['boards']
        self.assertEqual((row['id'], row['joined'], row['players']), (board['id'], False, ['sample-a', 'sample-b']))

    def test_both_write_and_everyone_sees_who_wrote_what(self):
        board = self.start()
        self.ask('b', 'POST', f"/{board['id']}/join")
        self.write('a', board, (0, 5, 0, {}))
        seen = self.write('b', board, (3, 7, 0, {}), (6, 0, 1 << 9, {}))
        self.assertEqual((seen['values'][0], seen['by'][0], seen['values'][3], seen['by'][3], seen['notes'][6]), ('5', '0', '7', '1', 512))
        # The last number counts; one that was right already stays with its writer; a given never changes.
        seen = self.write('b', board, (0, 9, 0, {}), (3, 7, 0, {}), (1, 1, 0, {}))
        self.assertEqual((seen['values'][0], seen['by'][0], seen['values'][1], seen['by'][1]), ('9', '1', GIVENS[1], '.'))
        # Undo puts the other person's number back in their name.
        seen = self.write('b', board, (0, 5, 0, dict(by=0)))
        self.assertEqual((seen['values'][0], seen['by'][0]), ('5', '0'))
        seen = self.write('a', board, (0, 0, 0, {}))
        self.assertEqual((seen['values'][0], seen['by'][0]), ('0', '.'))

    def test_a_number_can_be_marked_as_not_sure(self):
        board = self.start()
        seen = self.write('a', board, (0, 5, 1, {}))
        self.assertEqual((seen['values'][0], seen['notes'][0]), ('5', 1))
        # Being sure changes the mark and not the writer.
        self.ask('b', 'POST', f"/{board['id']}/join")
        seen = self.write('b', board, (0, 5, 0, {}))
        self.assertEqual((seen['values'][0], seen['by'][0], seen['notes'][0]), ('5', '0', 0))

    def test_the_last_right_number_ends_the_game(self):
        board = self.start()
        moves = [(cell, SOLUTION[cell], 0, {}) for cell in range(0, 81, 3)]
        self.assertFalse(self.write('a', board, *moves[:-1])['solved'])
        self.now += 5
        done = self.write('a', board, moves[-1])
        self.assertEqual((done['solved'], done['ms'], done['values']), (True, 5000, SOLUTION))
        self.assertEqual(self.write('a', board, (0, 1, 0, {}))['values'], SOLUTION)
        self.assertEqual(self.ask('a', 'GET')['boards'], [])

    def test_time_counts_while_someone_is_there(self):
        board = self.start()
        self.now += 5
        self.assertEqual(self.ask('a', 'GET', f"/{board['id']}?at=4")['ms'], 0)
        self.write('a', board, (0, 5, 0, {}))
        self.now += 4
        self.assertEqual(self.ask('a', 'GET', f"/{board['id']}?at=4")['ms'], 4000)
        self.now += 3600
        seen = self.ask('a', 'GET', f"/{board['id']}?at=4")
        self.assertEqual((seen['ms'], seen['players'][0]['at']), (4000, 4))

    def test_a_board_outlives_a_restart_and_goes_when_nobody_is_left(self):
        from music_web.sudoku_together import Boards
        board = self.start()
        self.write('a', board, (0, 5, 0, {}))
        again = Boards(self.boards.store, lambda: self.now)
        self.assertEqual(again.boards[board['id']]['values'][0], '5')
        self.ask('a', 'DELETE', '/' + board['id'])
        self.assertEqual(self.ask('b', 'GET')['boards'], [])
        self.assertEqual(Boards(self.boards.store, lambda: self.now).boards, {})

    def test_an_untouched_board_goes_after_two_weeks(self):
        self.start()
        self.now += 15 * 86400
        self.assertEqual(self.ask('a', 'GET')['boards'], [])

    def test_bad_boards_moves_and_strangers_are_refused(self):
        for change in (dict(level='Easy!'), dict(seed='x'), dict(givens='1' + GIVENS[1:]), dict(solution='1' * 81), dict(guests=[]), dict(guests=['sample-a']),
                       dict(guests=['nobody']), dict(guests=['sample-b', 'sample-b']), dict(guests='sample-b')):
            self.ask('a', 'POST', status=400, **{**PUZZLE, 'guests': ['sample-b'], **change})
        board = self.start()
        for move in ((81, 1, 0, {}), (0, 'x', 0, {}), (0, 0, 1, {}), (0, 5, 2, {}), (0, 0, 1024, {}), (0, 1, 0, dict(by=2))):
            self.write('a', board, move, status=400)
        self.write('a', board, status=400)
        self.write('c', board, (0, 5, 0, {}), status=404)
        self.ask('c', 'POST', f"/{board['id']}/join", 404)
        self.ask('c', 'DELETE', '/' + board['id'], 404)


if __name__ == '__main__':
    unittest.main()
