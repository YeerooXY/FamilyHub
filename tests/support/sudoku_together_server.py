"""The server's own Sudoku together (music_web/sudoku_together.py) for the browser tests, with the person in a header."""
import contextlib
import sqlite3
import sys
import tempfile
import threading
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[2]))
from flask import Flask, g, jsonify, request
from music_web.sudoku_together import register


class Refused(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


class Store:
    lock = threading.RLock()

    def __init__(self, path):
        self.path = path

    @contextlib.contextmanager
    def connect(self):
        db = sqlite3.connect(self.path)
        try:
            with db:
                yield db
        finally:
            db.close()


class Profiles:
    @staticmethod
    def list():
        return [{'id': id, 'name': id} for id in ('fixture', 'june', 'kit', 'grandma')]


def person():
    g.user = request.headers['X-Person']


app = Flask(__name__)
app.errorhandler(Refused)(lambda error: (jsonify(error=str(error)), error.status))
with tempfile.TemporaryDirectory() as folder:
    register(app, Store(Path(folder) / 'boards.sqlite3'), Profiles, person, lambda limit: request.get_json(), lambda *_: True, Refused)
    app.run('127.0.0.1', int(sys.argv[1]), threaded=True)
