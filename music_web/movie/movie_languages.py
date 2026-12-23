"""Gives every film and episode English and Hungarian subtitles and sound, in the background and without anybody asking."""
import logging
import os
from pathlib import Path
import shutil
import sqlite3
from threading import Thread
from time import monotonic, sleep, time
import traceback
import urllib.error

from ..resources import lower_background_priority
from ..state import state_path
from .movie_import import library_records
from .server_library import ServerLibrary
from .sound_finder import sound_finder
from .subtitle_fill import SubtitleFill


log = logging.getLogger(__name__)
DATABASE = '.movie-languages.sqlite3'
PAUSE = 300
STEP = 600  # each part gets about ten minutes, then the other one has its turn
DAY = 24 * 60 * 60


class Attempts:
    """What was tried for each file or season. A file that changed starts over."""

    def __init__(self, path, clock=time):
        self.db, self.clock = sqlite3.connect(path, timeout=5, isolation_level=None), clock
        self.db.execute('CREATE TABLE IF NOT EXISTS attempts (key TEXT, job TEXT, stamp TEXT, tries INTEGER, due REAL, '
                        'PRIMARY KEY (key, job))')

    def last(self, key, job, stamp):
        """(tries, when the next one is due) for the file as it is now. A finished job is never due again."""
        row = self.db.execute('SELECT tries, due FROM attempts WHERE key = ? AND job = ? AND stamp = ?',
                              (str(key), job, stamp)).fetchone()
        return row or (0, 0)

    def due(self, key, job, stamp):
        due = self.last(key, job, stamp)[1]
        return due is not None and due <= self.clock()

    def failed(self, key, job, stamp):
        """Waits 2, 4, 8 and 16 days, then 30 each time."""
        tries = self.last(key, job, stamp)[0] + 1
        self.save(key, job, stamp, tries, self.clock() + min(30, 2 ** min(tries, 5)) * DAY)

    def finished(self, key, job, stamp):
        self.save(key, job, stamp, 0, None)

    def save(self, key, job, stamp, tries, due):
        self.db.execute('INSERT OR REPLACE INTO attempts VALUES (?, ?, ?, ?, ?)', (str(key), job, stamp, tries, due))


def spot(error):
    """What went wrong and where, without the message: it can hold an address with a key in it."""
    frame = traceback.extract_tb(error.__traceback__)[-1]
    return f'{type(error).__name__} in {Path(frame.filename).name}:{frame.lineno}'


def start(cfg, base, provider, limits):
    key, ffmpeg, ffprobe = cfg.get('JELLYFIN_API_KEY'), shutil.which('ffmpeg'), shutil.which('ffprobe')
    if not (base and isinstance(key, str) and key and not any(c.isspace() for c in key) and ffmpeg and ffprobe
            and hasattr(os, 'O_PATH')):
        return

    def watch():
        lower_background_priority()
        steps = ()
        while True:
            sleep(PAUSE)
            try:
                if not steps:
                    library, attempts = ServerLibrary(base, key), Attempts(state_path(cfg, DATABASE))
                    fill = SubtitleFill(library, attempts, provider, lambda: library_records(cfg), ffmpeg, ffprobe)
                    steps = tuple(filter(None, (fill, sound_finder(cfg, fill, limits))))
            except (OSError, ValueError, sqlite3.Error) as error:
                log.warning('Automatic languages cannot start yet: %s', spot(error))
            for step in steps:
                try:
                    step.run(monotonic() + STEP)
                except Exception as error:  # one part never stops the other, or the next round
                    if isinstance(error, urllib.error.HTTPError):
                        error.close()
                    log.warning('%s will try again: %s', type(step).__name__, spot(error))

    Thread(target=watch, name='movie-languages', daemon=True).start()
