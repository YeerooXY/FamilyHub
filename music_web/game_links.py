"""Pages for shared free-play puzzles: /api/play/<game>/<code> opens the FamilyHub app at that puzzle.

The code is made and read by the app (SharedGames.cs); the server only checks its shape and hands it to familyhub://play/...
The page needs no sign-in and shows no names or puzzle contents, so a chat app's link preview learns nothing.
"""
import html
import re

from flask import Response, request

GAMES = {'wordle': 'Wordle', 'sudoku': 'Sudoku', 'word-families': 'Word Families', 'shapes': 'Shapes', 'topple': 'Topple'}
CODE = re.compile(r'[A-Za-z0-9_-]{4,200}')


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
