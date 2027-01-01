"""The server's own Wordle routes (music_web/wordgame) for tests/wordle_special_days.cjs, with the person in a header.
POST /day/<date> moves its clock."""
import sys
import tempfile
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[2]))
from flask import Flask, g, jsonify, request
from music_web.wordgame import wordle


class Refused(Exception):
    def __init__(self, text, status=400):
        super().__init__(text)
        self.status = status


class Profiles:
    @staticmethod
    def list():
        return [dict(id='fixture', name='Alex'), dict(id='june', name='June')]


def person():
    g.user = request.headers.get('X-Person', '')


def nothing_outside(*_):
    raise OSError('This server asks nobody outside.')


app = Flask(__name__)
app.secret_key = 'special days'
app.errorhandler(Refused)(lambda error: (jsonify(error=str(error)), error.status))


@app.post('/day/<day>')
def move_clock(day):
    wordle.current_day = lambda: date.fromisoformat(day)
    return jsonify(ok=True)


with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
    wordle.register(app, dict(WORKSPACE=folder, ADMIN_USERS=['fixture'], WORDLE_EXPLANATION_FETCH=nothing_outside, WORDLE_HUNGARIAN_FETCH=nothing_outside),
                    person, Profiles, lambda limit=None: request.get_json(), Refused, lambda day: 'grape')
    app.run('127.0.0.1', int(sys.argv[1]), threaded=True)
