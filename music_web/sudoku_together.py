"""Sudoku together (29 Dec 2026): up to four family members fill one board.

The server keeps each board, so a game outlives a restart and can go on another day. A number belongs to whoever wrote
it; the last one written in a square counts. These games stay out of personal bests and the leaderboard."""
import json
import re
import secrets
import threading
import time

from flask import g, jsonify, request

PLAYERS = 4
CELLS = 81
KEPT = 14 * 86400          # an untouched board goes after two weeks
OPEN_BOARDS = 20           # per person; the oldest gives way
HERE = 8                   # seconds after the last question from someone's board
IN_APP = 20                # seconds after the last question from someone's app
INVITED = 600              # an invitation pops up for ten minutes; the board stays in the list
LEVELS = ('Easy', 'Medium', 'Hard', 'Impossible')


class TogetherError(ValueError):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def full(grid):
    """Whether 81 digits are a finished Sudoku."""
    units = [[row * 9 + at for at in range(9)] for row in range(9)] + [[at * 9 + column for at in range(9)] for column in range(9)]
    units += [[top + left + row * 9 + column for row in range(3) for column in range(3)] for top in (0, 27, 54) for left in (0, 3, 6)]
    return all(len({grid[cell] for cell in unit} & set('123456789')) == 9 for unit in units)


def clean_puzzle(data):
    level, seed, givens, solution = (data.get(key) for key in ('level', 'seed', 'givens', 'solution'))
    if level not in LEVELS or not isinstance(seed, str) or not re.fullmatch('[0-9a-f]{32}', seed):
        raise TogetherError('Invalid puzzle.')
    if not isinstance(givens, str) or not re.fullmatch('[0-9]{81}', givens) or not isinstance(solution, str) or not re.fullmatch('[1-9]{81}', solution):
        raise TogetherError('Invalid puzzle.')
    if givens.count('0') < 10 or not full(solution) or any(given not in ('0', right) for given, right in zip(givens, solution)):
        raise TogetherError('Invalid puzzle.')
    return dict(level=level, seed=seed, givens=givens, solution=solution)


class Boards:
    def __init__(self, store, clock=time.time):
        self.store, self.clock, self.lock = store, clock, threading.RLock()
        self.app_seen, self.at, self.touched = {}, {}, {}
        with store.lock, store.connect() as db:
            db.execute('CREATE TABLE IF NOT EXISTS sudoku_together (id TEXT PRIMARY KEY, updated REAL NOT NULL, data TEXT NOT NULL)')
            self.boards = {id: json.loads(data) for id, data in db.execute('SELECT id, data FROM sudoku_together')}

    def save(self, board):
        board['updated'] = self.clock()
        with self.store.lock, self.store.connect() as db:
            db.execute('INSERT OR REPLACE INTO sudoku_together VALUES (?, ?, ?)', (board['id'], board['updated'], json.dumps(board, separators=(',', ':'))))

    def drop(self, board):
        self.boards.pop(board['id'], None)
        self.touched.pop(board['id'], None)
        with self.store.lock, self.store.connect() as db:
            db.execute('DELETE FROM sudoku_together WHERE id = ?', (board['id'],))

    def prune(self):
        for board in [board for board in self.boards.values() if self.clock() - board['updated'] > KEPT]:
            self.drop(board)

    @staticmethod
    def player(board, user, *states):
        return next((player for player in board['players'] if player['id'] == user and player['state'] in (states or ('joined',))), None)

    def access(self, key, user, *states):
        board = self.boards.get(key)
        if board is None or self.player(board, user, *states) is None:
            raise TogetherError('This shared Sudoku is no longer there.', 404)
        return board

    def mine(self, user):
        return sorted((board for board in self.boards.values() if self.player(board, user, 'joined', 'invited')), key=lambda board: -board['updated'])

    def in_app(self, user):
        return self.clock() - self.app_seen.get(user, 0) < IN_APP

    def create(self, user, puzzle, guests):
        self.prune()
        for old in [board for board in self.mine(user) if self.player(board, user)][OPEN_BOARDS - 1:]:
            self.leave(old, user)
        board = dict(puzzle, id=secrets.token_urlsafe(12), values=puzzle['givens'], by='.' * CELLS, notes=[0] * CELLS, revision=1, ms=0,
                     solved=False, made=self.clock(), players=[dict(id=user, state='joined')] + [dict(id=guest, state='invited') for guest in guests])
        self.boards[board['id']] = board
        self.save(board)
        return board

    def join(self, board, user):
        player = self.player(board, user, 'joined', 'invited')
        if player['state'] != 'joined':
            player['state'] = 'joined'
            board['revision'] += 1
            self.save(board)

    def leave(self, board, user):
        """Places in the list never move, because the board remembers who wrote each number by them."""
        self.player(board, user, 'joined', 'invited')['state'] = 'left'
        self.at.pop((board['id'], user), None)
        if not any(player['state'] == 'joined' for player in board['players']):
            return self.drop(board)
        board['revision'] += 1
        self.save(board)

    def visit(self, board, user, at):
        """Someone has the board open. Time counts from the first number, while anyone is there."""
        now = self.clock()
        self.app_seen[user] = now
        self.at[board['id'], user] = (at, now)
        gap = now - self.touched.get(board['id'], now)
        if not board['solved'] and board['values'] != board['givens'] and 0 < gap < HERE:
            board['ms'] += round(gap * 1000)
        self.touched[board['id']] = now

    def write(self, board, user, moves):
        if board['solved']:
            return
        me = board['players'].index(self.player(board, user))
        values, by, notes = list(board['values']), list(board['by']), board['notes'][:]
        for move in moves:
            cell, value, marks = move['cell'], move['value'], move['notes']
            if board['givens'][cell] != '0':
                continue
            # Undo gives a number back to whoever wrote it.
            writer = move.get('by', me)
            by[cell] = '.' if value == '0' else str(writer if values[cell] != value or by[cell] == '.' else by[cell])
            values[cell], notes[cell] = value, marks
        after = dict(values=''.join(values), by=''.join(by), notes=notes)
        if all(board[key] == after[key] for key in after):
            return
        board.update(after, revision=board['revision'] + 1, solved=after['values'] == board['solution'])
        self.save(board)

    def view(self, board):
        now = self.clock()
        players = []
        for player in board['players']:
            at, seen = self.at.get((board['id'], player['id']), (-1, 0))
            here = player['state'] == 'joined' and now - seen < HERE
            players.append(dict(id=player['id'], state=player['state'], here=here, at=at if here else -1))
        return dict({key: board[key] for key in ('id', 'level', 'seed', 'givens', 'solution', 'values', 'by', 'notes', 'revision', 'ms', 'solved')}, players=players)

    def row(self, board, user):
        return dict(id=board['id'], level=board['level'], values=board['values'], ms=board['ms'], joined=self.player(board, user) is not None,
                    players=[player['id'] for player in board['players'] if player['state'] != 'left'])


def clean_moves(data, players):
    moves = data.get('moves')
    if not isinstance(moves, list) or not 1 <= len(moves) <= 400:
        raise TogetherError('Invalid move.')
    for move in moves:
        if (not isinstance(move, dict) or type(move.get('cell')) is not int or not 0 <= move['cell'] < CELLS
                or not isinstance(move.get('value'), str) or not re.fullmatch('[0-9]', move['value'])
                or type(move.get('notes')) is not int or not 0 <= move['notes'] < 1024
                # An empty square keeps notes of 1 to 9 as bits. Bit 0 on a number means that its writer is not sure of it.
                or (move['notes'] & 1 if move['value'] == '0' else move['notes'] > 1)
                or type(move.get('by', 0)) is not int or not 0 <= move.get('by', 0) < players):
            raise TogetherError('Invalid move.')
    return moves


def register(app, store, profiles, require_family, body, allow, api_error):
    boards = Boards(store)
    app.extensions['sudoku_together'] = boards

    def answer(work):
        """Runs the work under the lock and answers with fresh JSON; a refusal says what to do next."""
        require_family()
        try:
            with boards.lock:
                response = jsonify(work())
        except TogetherError as error:
            raise api_error(str(error), error.status) from None
        response.cache_control.no_store = True
        return response

    def where(value):
        return value if type(value) is int and 0 <= value < CELLS else -1

    @app.get('/api/sudoku/together')
    def sudoku_together():
        def work():
            boards.prune()
            return dict(here=[profile['id'] for profile in profiles.list() if profile['id'] != g.user and boards.in_app(profile['id'])],
                        boards=[boards.row(board, g.user) for board in boards.mine(g.user) if not board['solved']])
        return answer(work)

    @app.get('/api/sudoku/together/invites')
    def sudoku_together_invites():
        def work():
            boards.app_seen[g.user] = boards.clock()
            return dict(invites=[dict(id=board['id'], by=board['players'][0]['id'], level=board['level']) for board in boards.mine(g.user)
                                 if boards.player(board, g.user, 'invited') and not board['solved'] and boards.clock() - board['made'] < INVITED])
        return answer(work)

    @app.post('/api/sudoku/together')
    def sudoku_together_start():
        def work():
            data = body(limit=2048)
            puzzle, guests = clean_puzzle(data), data.get('guests')
            family = {profile['id'] for profile in profiles.list()} - {g.user}
            if (not isinstance(guests, list) or not 1 <= len(guests) < PLAYERS or not all(isinstance(guest, str) for guest in guests)
                    or len(set(guests)) != len(guests) or not family.issuperset(guests)):
                raise TogetherError('Choose one to three people.')
            if not allow('sudoku-together:' + g.user, 20, 60):
                raise TogetherError('Too many invitations. Try again shortly.', 429)
            board = boards.create(g.user, puzzle, guests)
            boards.visit(board, g.user, -1)
            return boards.view(board)
        return answer(work)

    @app.post('/api/sudoku/together/<key>/join')
    def sudoku_together_join(key):
        def work():
            board = boards.access(key, g.user, 'joined', 'invited')
            boards.join(board, g.user)
            boards.visit(board, g.user, -1)
            return boards.view(board)
        return answer(work)

    @app.route('/api/sudoku/together/<key>', methods=['GET', 'DELETE'])
    def sudoku_together_board(key):
        def work():
            if request.method == 'DELETE':
                boards.leave(boards.access(key, g.user, 'joined', 'invited'), g.user)
                return dict(ok=True)
            board = boards.access(key, g.user)
            boards.visit(board, g.user, where(request.args.get('at', type=int)))
            return boards.view(board)
        return answer(work)

    @app.post('/api/sudoku/together/<key>/moves')
    def sudoku_together_moves(key):
        def work():
            board, data = boards.access(key, g.user), body(limit=32768)
            moves = clean_moves(data, len(board['players']))
            boards.visit(board, g.user, where(data.get('at')))
            boards.write(board, g.user, moves)
            return boards.view(board)
        return answer(work)
