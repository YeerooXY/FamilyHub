"""The server's own watch rooms (music_web/listening/watch_together.py) and hearts (music_web/movie/movie_trakt.py) for the browser
tests, with the person in a header."""
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[2]))
from flask import Flask, g, jsonify, request
from music_web.listening.listening_rooms import ListeningRooms, RoomError
from music_web.listening.watch_together import register_watch_together
from music_web.movie import movie_trakt


class Profiles:
    names = {'june': 'June', 'kit': 'Kit', 'grandma': 'Grandma', 'alex': 'Alex', 'sam': 'Sam', 'fixture': 'Alex',
             'nell': 'Nell', 'robin': 'Robin', 'zoe': 'Zoe', 'noor': 'Noor'}

    @classmethod
    def get(cls, id):
        if id not in cls.names:
            raise RoomError('Choose a profile.', 404)
        return {'id': id, 'name': cls.names[id]}


def person():
    g.user = request.headers.get('X-Person', '')


hearts = {}


def movie_hearts(title, id=None, count=None):
    given = hearts.setdefault(title, {})
    if id:
        given[id] = count
    return [dict(profile_id=id, name=Profiles.names[id], hearts=count) for id, count in given.items()]


app = Flask(__name__)
app.extensions['listening_rooms'] = ListeningRooms()
app.errorhandler(RoomError)(lambda error: (jsonify(error=str(error)), error.status))
app.before_request(person)
register_watch_together(app, lambda limit: request.get_json(), person, Profiles, lambda *_: True)
# No keys: this server asks nobody outside.
movie_trakt.register(app, {'WORKSPACE': tempfile.gettempdir(), 'JELLYFIN_PROFILES': dict.fromkeys(Profiles.names, {})},
                     lambda: request.get_json(), lambda *_: True, '', movie_hearts)
app.run('127.0.0.1', int(sys.argv[1]), threaded=True)
