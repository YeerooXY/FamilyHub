"""Deezer suggestions use the same recording metadata as playlist imports."""

import re
import threading
import time
from collections import OrderedDict
from http.client import HTTPException

from . import radio
from ..playlist.link_playlists import _deezer, _row
from ..playlist.playlists import PlaylistError, reuse_library_match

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
    key = radio._key(radio.full_credit(name))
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
    try:
        url, name = radio.seed(artist, title, read=reader)
        playlist = radio.read_radio(url, name, read=reader)
    except (PlaylistError, OSError):
        # Deezer has no such artist, or one without songs: often the channel that uploaded the song.
        url = radio.seed_by_title(title, read=reader)
        if url is None:
            raise
        playlist = radio.read_radio(url, f"{title} Radio", read=reader)
    kind, seed_id = radio.URL.fullmatch(url).groups()
    results = []
    for row in playlist["tracks"]:
        identifier = row.get("spotify_uri", "")
        if (kind != "artist" and identifier == f"deezer:{seed_id}") or not re.fullmatch(r"deezer:[0-9]{1,15}", identifier):
            continue
        saved = reuse_library_match(row, library)
        results.append(saved if saved is not None else {
            "id": identifier, "title": row["title"], "channel": row["artist"],
            "duration": row["duration"], "saved": False,
        })
    return results


_PHOTO = re.compile(r"https://(?:cdn-images|e-cdns-images)\.dzcdn\.net/images/artist/([0-9a-f]{32})/[^?#]{1,60}\.jpg")


def artist_photo(identifier, read):
    """The address of the artist's photo on this server, or "" when Deezer has none."""
    try:
        found = _PHOTO.fullmatch(read(f"artist/{identifier}").get("picture_xl") or "")
    except (OSError, HTTPException, ValueError, TypeError, AttributeError):
        return ""
    return f"/api/artists/photos/{found[1]}.jpg" if found else ""


def artist_songs(artist, library, *, read=None, limit=50):
    return artist_page(artist, library, read=read, limit=limit)["results"]


def artist_page(artist, library, *, read=None, limit=50, photo=False):
    """The artist's own most played songs on Deezer, most played first, and their photo. Songs already in the library come
    back as library songs; the rest are Deezer songs that play from the web when they are reached."""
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
        cover = row.get("md5_image") or (row.get("album") or {}).get("md5_image")
        if saved is None and isinstance(cover, str) and re.fullmatch(r"[0-9a-f]{32}", cover):
            found["cover_url"] = f"/api/discovery/covers/{cover}.jpg"
        results.setdefault(found["id"], found)
    return {"results": list(results.values()), "photo": artist_photo(match[2], reader) if photo else ""}


def recording(identifier):
    if not re.fullmatch(r"deezer:[0-9]{1,15}", identifier):
        raise PlaylistError("Invalid Deezer song.")
    song = _deezer("track/" + identifier.split(":")[1])
    artist = (song.get("artist") or {}).get("name")
    if not song.get("title") or not artist:
        raise PlaylistError("This song is unavailable in Deezer.")
    return _row(song["title"], artist, song.get("duration"), identifier, (song.get("album") or {}).get("title"))
