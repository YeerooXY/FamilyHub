"""Deezer suggestions use the same recording metadata as playlist imports."""

import re
import threading
import time
from collections import OrderedDict
from http.client import HTTPException

from . import radio
from ..playlist.link_playlists import _deezer, _row
from ..playlist.playlists import PlaylistError, reuse_library_match
from ..library.song_facts import artist_key

_RELATED_TTL = 7 * 86400
_related_cache = OrderedDict()
_related_lock = threading.Lock()


def _bounded_reader(seconds):
    deadline = time.monotonic() + seconds

    def bounded_read(path):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise OSError("Deezer lookup timed out.")
        return _deezer(path, timeout=min(5, remaining), max_wait=min(1, remaining))

    return bounded_read


def related_artists(name):
    key = artist_key(name)
    if not key:
        return []
    with _related_lock:
        cached = _related_cache.get(key)
        if cached and cached[0] > time.monotonic():
            _related_cache.move_to_end(key)
            return list(cached[1])

    read = _bounded_reader(3)
    try:
        url, _ = radio.seed(name, read=read)
        match = radio.URL.fullmatch(url)
        if not match or match[1] != "artist":
            return []
        rows = read(f"artist/{match[2]}/related?limit=8").get("data")
        if not isinstance(rows, list):
            return []
        names = [row["name"].strip() for row in rows[:8] if isinstance(row, dict)
                 and isinstance(row.get("name"), str) and row["name"].strip()]
    except (OSError, HTTPException, ValueError, TypeError, KeyError, AttributeError, OverflowError, RecursionError):
        return []

    with _related_lock:
        _related_cache[key] = (time.monotonic() + _RELATED_TTL, tuple(names))
        _related_cache.move_to_end(key)
        if len(_related_cache) > 1024:
            _related_cache.popitem(last=False)
    return names


def suggestions(artist, title, library, *, read=None):
    reader = read or _bounded_reader(25)
    url, name = radio.seed(artist, title, read=reader)
    playlist = radio.read_radio(url, name, read=reader)
    kind, seed_id = radio.URL.fullmatch(url).groups()
    results = []
    for row in playlist["tracks"]:
        identifier = row.get("spotify_uri", "")
        if (kind == "track" and identifier == f"deezer:{seed_id}") or not re.fullmatch(r"deezer:[0-9]{1,15}", identifier):
            continue
        saved = reuse_library_match(row, library)
        results.append(saved if saved is not None else {
            "id": identifier, "title": row["title"], "channel": row["artist"],
            "duration": row["duration"], "saved": False,
        })
    return results


def artist_songs(artist, library, *, read=None, limit=50):
    """The artist's own most played songs on Deezer. Songs already in the library come back as library songs;
    the rest are Deezer songs that play from the web when they are reached."""
    reader = read or _bounded_reader(20)
    url, _ = radio.seed(artist, "", read=reader)
    match = radio.URL.fullmatch(url)
    if not match or match[1] != "artist":
        raise PlaylistError("Deezer has no songs for this artist.")
    reply = reader(f"artist/{match[2]}/top?limit={int(limit)}")
    rows = reply.get("data") if isinstance(reply, dict) else None
    if not isinstance(rows, list):
        raise OSError("Deezer top songs failed.")
    results = {}
    for row in rows:
        if not isinstance(row, dict) or type(row.get("id")) is not int or not isinstance(row.get("title"), str):
            continue
        name = (row.get("artist") or {}).get("name")
        if not isinstance(name, str) or not (radio._key(name) == radio._key(radio.first_artist(artist)) or radio._named_in(name, artist)):
            continue
        identifier = f"deezer:{row['id']}"
        song = {"title": row["title"], "artist": name, "duration": row.get("duration"), "spotify_uri": identifier}
        saved = reuse_library_match(song, library)
        found = saved if saved is not None else {"id": identifier, "title": row["title"], "channel": name,
                                                 "duration": row.get("duration"), "saved": False}
        results.setdefault(found["id"], found)
    return list(results.values())


def recording(identifier):
    if not re.fullmatch(r"deezer:[0-9]{1,15}", identifier):
        raise PlaylistError("Invalid Deezer song.")
    song = _deezer("track/" + identifier.split(":")[1])
    artist = (song.get("artist") or {}).get("name")
    if not song.get("title") or not artist:
        raise PlaylistError("This song is unavailable in Deezer.")
    return _row(song["title"], artist, song.get("duration"), identifier, (song.get("album") or {}).get("title"))
