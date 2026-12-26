"""Keeps fake films out: downloads with programs in them, videos of the wrong length, and films that are only in cinemas.

This covers films and series alone. A download of a program for another part of FamilyHub needs rules of its own.
"""
from contextlib import closing
from datetime import date, timedelta
import json
import logging
import math
from pathlib import PurePosixPath
import sqlite3
import subprocess
from time import time

from ..state import state_path


log = logging.getLogger(__name__)
# A Blu-ray disc holds .jar files of its own, so those are not listed.
PROGRAMS = {'.exe', '.msi', '.msix', '.appx', '.bat', '.cmd', '.com', '.scr', '.pif', '.lnk', '.ps1', '.vbs', '.vbe', '.js', '.jse',
            '.wsf', '.hta', '.cpl', '.reg', '.dll', '.apk', '.dmg', '.pkg', '.sh'}
SHORTEST = .45  # of the film's own length; an old release in two parts keeps about half in its largest file
CINEMA_DAYS = 180  # after this long a missing home release is a gap in the film database
SHOWN = 3 * 86400
REFUSED = 'CREATE TABLE IF NOT EXISTS refused (key TEXT PRIMARY KEY, title TEXT, profile TEXT, reason TEXT, at INTEGER)'


def program(files):
    """The first program or script among a torrent's files, or None."""
    for file in files:
        name = PurePosixPath(str(file.get('name', '')).replace('\\', '/')).name
        if PurePosixPath(name.rstrip('. ')).suffix.lower() in PROGRAMS:
            return name
    return None


def video_minutes(ffprobe, path):
    """The length of a video, or None when it does not open as one."""
    command = [ffprobe, '-v', 'error', '-protocol_whitelist', 'file', '-select_streams', 'v',
               '-show_entries', 'stream=codec_type:format=duration', '-of', 'json', str(path)]
    try:
        result = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=60)
    except subprocess.TimeoutExpired as error:
        raise ValueError('The video could not be measured in time.') from error  # the next round tries again
    try:
        found = json.loads(result.stdout)
        minutes = float(found['format']['duration']) / 60
        return minutes if found['streams'] and math.isfinite(minutes) and minutes > 0 else None
    except (KeyError, TypeError, ValueError):
        return None


def wrong_length(ffprobe, path, expected):
    """Why a film's video cannot be the film, or None."""
    if not ffprobe or not expected:
        return None
    minutes = video_minutes(ffprobe, path)
    if minutes is None:
        return 'the video does not open'
    if minutes < expected * SHORTEST:
        return f'the video lasts {round(minutes)} minutes and the film {expected}'
    return None


def cinema_only(details, today=None):
    """The home release of a film that is only in cinemas: its date, True without one, or None when it is out."""
    today = today or date.today()
    cinema, home = [], []
    try:
        for country in details['release_dates']['results']:
            for release in country['release_dates']:
                if release['type'] in (2, 3, 4, 5, 6):
                    (cinema if release['type'] in (2, 3) else home).append(date.fromisoformat(release['release_date'][:10]))
    except (KeyError, TypeError, ValueError):
        return None
    if not cinema or min(cinema) < today - timedelta(days=CINEMA_DAYS) or home and min(home) <= today + timedelta(days=1):
        return None
    return min(home) if home else True


def cinema_message(home):
    text = 'This film is only in cinemas so far, so a copy found now is most likely fake.'
    return text if home is True else f'{text} It comes out for home viewing on {home.day} {home:%B %Y}.'


def refuse(db, key, title, profile, reason):
    with db:
        db.execute(REFUSED)
        db.execute('INSERT OR REPLACE INTO refused VALUES (?, ?, ?, ?, ?)', (key, title, profile, reason, int(time())))


def refusals(cfg, database):
    """{key: (title, profile, reason, when)} of every refused release."""
    path = state_path(cfg, database)
    if path.is_symlink() or not path.is_file():
        return {}
    try:
        with closing(sqlite3.connect(path.absolute().as_uri() + '?mode=ro', uri=True, timeout=2)) as db:
            if not db.execute("SELECT 1 FROM sqlite_master WHERE name = 'refused'").fetchone():
                return {}
            return {row[0]: row[1:] for row in db.execute('SELECT key, title, profile, reason, at FROM refused')}
    except sqlite3.Error as error:
        log.warning('The refused releases could not be read: %s', type(error).__name__)
        return {}


def download_items(found, profile):
    """A person's refused downloads of the last days, for their download list."""
    return [dict(name=title, progress=0, size=0, state='Refused: ' + reason, eta=None, speed=0)
            for title, owner, reason, at in found.values() if owner == profile and at > time() - SHOWN]
