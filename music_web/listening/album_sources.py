"""Album tracklists from MusicBrainz when Deezer has none, and albums the family marked complete.

Owner, 12 Dec 2026: Deezer lacks some albums (Alone In Iz World, A Csillagok Háborognak) that MusicBrainz lists.
An album found nowhere can be marked complete, and then it shows like any other complete album.
"""
import hashlib
import json
import re
import unicodedata
from pathlib import Path
from threading import Lock
from time import time

from ..library import musicbrainz
from ..playlist.link_playlists import MAX_TRACKS, _row
from ..state import write_json

MBID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")


def loose(value):
    """Letters and digits only, without accents: "Kamakawiwoʻole" and "Kamakawiwo'ole" match."""
    # lower(), not casefold(): the app computes the same key with ToLowerInvariant.
    value = unicodedata.normalize("NFKD", value or "").lower()
    return "".join(c for c in value if unicodedata.category(c)[0] in "LN" and unicodedata.category(c) != "Lm")


def _credit(credits):
    return "".join(str(c.get("name") or "") + str(c.get("joinphrase") or "") for c in credits or [] if isinstance(c, dict)).strip()


def musicbrainz_album(name, artists, read=musicbrainz.read):
    """The release named `name` credited to one of `artists`, or None. Albums before singles, official before others."""
    wanted = {loose(a) for a in artists if loose(a)}
    found = read("release", query=f'release:"{name.replace(chr(34), "")}"', limit=25)
    candidates = []
    for order, release in enumerate(found.get("releases") or []):
        if not isinstance(release, dict) or not MBID.fullmatch(str(release.get("id"))):
            continue
        credits = release.get("artist-credit") or []
        names = {loose(_credit(credits))} | {loose(c.get("name")) for c in credits if isinstance(c, dict)}
        if loose(release.get("title")) != loose(name) or not names & wanted:
            continue
        kind = (release.get("release-group") or {}).get("primary-type")
        candidates.append((kind != "Album", release.get("status") != "Official", order, release["id"]))
    if not candidates:
        return None
    identifier = min(candidates)[3]
    release = read("release/" + identifier, inc="recordings+artist-credits")
    title = str(release.get("title") or name)
    tracks = []
    for medium in release.get("media") or []:
        for track in (medium or {}).get("tracks") or []:
            recording = track.get("recording") or {}
            if not track.get("title") or not MBID.fullmatch(str(recording.get("id"))):
                continue
            artist = _credit(track.get("artist-credit") or recording.get("artist-credit")) or _credit(release.get("artist-credit"))
            length = track.get("length") or recording.get("length")
            tracks.append(_row(track["title"], artist, length / 1000 if type(length) is int else 0,
                               "musicbrainz:" + recording["id"], title))
    if not tracks or len(tracks) > MAX_TRACKS:
        return None
    return {"id": hashlib.sha256(f"musicbrainz:release:{identifier}".encode()).hexdigest()[:22], "name": title[:200],
            "url": "https://musicbrainz.org/release/" + identifier, "tracks": tracks, "notice": ""}


class CompleteAlbums:
    """Albums marked complete by a family member, keyed by album and artist, shared by every profile."""

    def __init__(self, path):
        self.path, self.lock = Path(path), Lock()

    @staticmethod
    def key(name, artist):
        return loose(name) + "\n" + loose(artist)

    def read(self):
        try:
            if self.path.is_symlink():
                return {}
            data = json.loads(self.path.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    def marked(self, name, artists):
        data = self.read()
        return any(self.key(name, artist) in data for artist in artists)

    def mark(self, name, artist, user, complete):
        with self.lock:
            data = self.read()
            if complete:
                if len(data) >= 20000:
                    raise ValueError("Too many albums are marked complete.")
                data[self.key(name, artist)] = {"by": user, "at": round(time())}
            else:
                for key in [k for k in data if k.split("\n")[0] == loose(name)]:
                    data.pop(key)
            write_json(self.path, data)
