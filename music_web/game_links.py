"""Pages for shared free-play puzzles: /api/play/<game>/<code> opens the FamilyHub app at that puzzle.

The code is made and read by the app (SharedGames.cs); the server only checks its shape and hands it to familyhub://play/...
The page needs no sign-in and shows no names or puzzle contents, so a chat app's link preview learns nothing.
"""
import html
import re
import uuid

from flask import Response, g, jsonify, request

GAMES = {'wordle': 'Wordle', 'sudoku': 'Sudoku', 'word-families': 'Word Families', 'shapes': 'Shapes', 'topple': 'Topple'}
CODE = re.compile(r'[A-Za-z0-9_-]{4,200}')
PUZZLES = {
    'wordle': r'[a-z]{5}',
    'word-families': r'[0-9a-f]{16}',
    'sudoku': r'(easy|medium|hard|impossible)\.[0-9a-f]{32}',
    'shapes': r'(easy|medium|hard|impossible)\.[0-9a-f]{16}',
    'topple': r'(easy|medium|hard|impossible)\.[0-9a-f]{16}',
}


def page(game, code):
    name = GAMES[game]
    target = f'familyhub://play/{game}/{code}'
    body = ('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            '<meta name="robots" content="noindex"><title>%s puzzle for you</title><link rel="stylesheet" href="/static/share.css">'
            '<script src="/static/play.js" defer></script></head>'
            '<body><main><h1>A %s puzzle for you</h1>'
            '<p>It opens in the FamilyHub app, where you play it on your own board.</p>'
            '<p lang="hu">A FamilyHub alkalmazásban nyílik meg, a saját tábládon játszhatod.</p>'
            '<p><a class="button" id="open" href="%s">Open in FamilyHub</a></p></main></body></html>'
            % (html.escape(name), html.escape(name), html.escape(target, quote=True)))
    response = Response(body, mimetype='text/html')
    response.headers['Referrer-Policy'] = 'no-referrer'
    response.headers['X-Robots-Tag'] = 'noindex'
    response.cache_control.no_store = True
    return response


def register(app, allow):
    @app.get('/api/play/<game>/<code>', endpoint='game_link')
    def game_link(game, code):
        if game not in GAMES or not CODE.fullmatch(code) or not allow('play-link:' + (request.remote_addr or '-'), 120, 60):
            return Response('Not found', status=404, mimetype='text/plain')
        return page(game, code)


def register_inbox(app, store, profiles, require_family, body, allow, api_error):
    with store.lock, store.connect() as db:
        db.execute("""CREATE TABLE IF NOT EXISTS puzzle_inbox (
            owner TEXT NOT NULL, id TEXT NOT NULL, game TEXT NOT NULL,
            puzzle TEXT NOT NULL, sender TEXT NOT NULL,
            PRIMARY KEY (owner, id), UNIQUE (owner, game, puzzle, sender))""")

    @app.get('/api/game-inbox/<game>')
    def puzzle_inbox(game):
        require_family()
        if game not in GAMES:
            raise api_error('Unknown game.', 404)
        with store.lock, store.connect() as db:
            rows = db.execute('SELECT id, puzzle, sender FROM puzzle_inbox WHERE owner = ? AND game = ? ORDER BY rowid DESC',
                              (g.user, game)).fetchall()
        names = {profile['id']: profile['name'] for profile in profiles.list()}
        return jsonify(puzzles=[{'id': id, 'game': game, 'puzzle': puzzle, 'from': sender,
                                'name': names.get(sender, sender)} for id, puzzle, sender in rows])

    @app.post('/api/game-inbox/<game>')
    def send_puzzle(game):
        require_family()
        data = body(limit=1024)
        puzzle = data.get('puzzle')
        if game not in PUZZLES or not isinstance(puzzle, str) or not re.fullmatch(PUZZLES[game], puzzle):
            raise api_error('Invalid puzzle.')
        if not allow('puzzle-inbox:' + g.user, 30, 60):
            raise api_error('Too many sends. Try again shortly.', 429)
        recipients = [profile['id'] for profile in profiles.list() if profile['id'] != g.user]
        with store.lock, store.connect() as db:
            for owner in recipients:
                if db.execute('SELECT 1 FROM puzzle_inbox WHERE owner = ? AND game = ? AND puzzle = ? AND sender = ?',
                              (owner, game, puzzle, g.user)).fetchone():
                    continue
                if db.execute('SELECT COUNT(*) FROM puzzle_inbox WHERE owner = ?', (owner,)).fetchone()[0] >= 500:
                    raise api_error('A family inbox is full.', 409)
                db.execute('INSERT INTO puzzle_inbox VALUES (?, ?, ?, ?, ?)',
                           (owner, uuid.uuid4().hex, game, puzzle, g.user))
        return jsonify(ok=True)

    @app.delete('/api/game-inbox/<game>/<id>')
    def open_puzzle(game, id):
        require_family()
        if game not in GAMES or not re.fullmatch('[a-f0-9]{32}', id):
            raise api_error('Invalid puzzle.')
        with store.lock, store.connect() as db:
            db.execute('DELETE FROM puzzle_inbox WHERE owner = ? AND game = ? AND id = ?', (g.user, game, id))
        return jsonify(ok=True)
