"""Library albums matched to Deezer or MusicBrainz in the background (owner, 12 Dec 2026).

Each album and main artist in the library is looked up once: Deezer first, then MusicBrainz. The answer gives the
Albums view a cover for albums without artwork, the album's real song count ("1 of 12"), and its release type, so
singles stay out and one-song albums that no catalogue knows can be hidden. Misses are asked again after 30 days.
"""
import io
import json
import re
import threading
import time
import urllib.request
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlencode, urlsplit

from flask import abort, g, jsonify, request, send_file

from ..library import musicbrainz
from ..library.discovery import cover_hash
from ..playlist.link_playlists import _deezer
from ..state import write_json
from .album_sources import MBID, _credit, loose
from .home_albums import CREDIT_SEPARATORS, title_artist

PLACEHOLDERS = {"selected recordings", "unknown album", "mp3", "unknown", "various", ""}
LABEL_WORDS = re.compile(r"\b(?:music|records|recordings|drum (?:and )?bass|dnb|tv|official|channel|label|sounds|entertainment)\b")
RETRY_MISS, RETRY_ERROR = 30 * 86400, 86400


def key(album, artist):
    return loose(album) + "\n" + loose(artist)


def main_artist(track):
    """The first credited name; for label channels (UKF Drum & Bass) the artist named in the title, like the app."""
    channel = track.get("channel") or ""
    words = re.sub(r"[^\w]+", " ", channel.lower()).strip()
    head = title_artist(track.get("title")) if LABEL_WORDS.search(words) else ""
    return CREDIT_SEPARATORS.split(head or channel)[0].strip()


def album_pairs(library):
    pairs = {}
    for track in library:
        album = (track.get("library_album") or "").strip()
        artist = main_artist(track)
        if album.lower() not in PLACEHOLDERS and artist and loose(album) and loose(artist):
            pairs.setdefault(key(album, artist), (album, artist))
    return pairs


def _names(credit):
    return {loose(credit)} | {loose(name) for name in CREDIT_SEPARATORS.split(credit or "")}


def match(album, artist, deezer=None, brainz=None):
    """{source, id, cover, total, kind} for the album, or {source: ""} when neither catalogue lists it."""
    deezer = deezer or (lambda path: _deezer(path, timeout=6, max_wait=4))
    brainz = brainz or musicbrainz.read
    wanted, name = loose(artist), loose(album)
    found = deezer("search/album?" + urlencode(dict(q=f"{artist} {album}", limit=15)))
    for row in found.get("data") or []:
        if not isinstance(row, dict) or not re.fullmatch(r"[0-9]{1,20}", str(row.get("id"))):
            continue
        if loose(row.get("title")) == name and wanted in _names((row.get("artist") or {}).get("name")):
            digest = cover_hash(row)
            total = row.get("nb_tracks")
            return dict(source="deezer", id=str(row["id"]), cover=f"/api/discovery/covers/{digest}.jpg" if digest else "",
                        total=total if type(total) is int and 0 < total <= 500 else 0, kind=str(row.get("record_type") or "album"))
    found = brainz("release", query=f'release:"{album.replace(chr(34), "")}"', limit=25)
    candidates = []
    for order, release in enumerate(found.get("releases") or []):
        if not isinstance(release, dict) or not MBID.fullmatch(str(release.get("id"))) or loose(release.get("title")) != name:
            continue
        credits = release.get("artist-credit") or []
        if wanted not in _names(_credit(credits)) | {loose(c.get("name")) for c in credits if isinstance(c, dict)}:
            continue
        kind = str((release.get("release-group") or {}).get("primary-type") or "album").lower()
        candidates.append((kind != "album", release.get("status") != "Official", order, release, kind))
    if candidates:
        *_, release, kind = min(candidates, key=lambda c: c[:3])
        total = release.get("track-count")
        return dict(source="musicbrainz", id=release["id"], cover=f"/api/albums/covers/{release['id']}.jpg",
                    total=total if type(total) is int and 0 < total <= 500 else 0, kind=kind)
    return dict(source="")


class AlbumCatalogue:
    def __init__(self, path, library_tracks, idle=lambda: True, log=print, deezer=None, brainz=None, clock=time.time):
        self.path, self.library_tracks, self.idle, self.log = Path(path), library_tracks, idle, log
        self.deezer, self.brainz, self.clock = deezer, brainz, clock
        self.lock = threading.Lock()
        try:
            self.albums = json.loads(self.path.read_text(encoding="utf-8")) if not self.path.is_symlink() else {}
        except (OSError, ValueError):
            self.albums = {}
        if not isinstance(self.albums, dict):
            self.albums = {}
        self.pairs = 0
        self.cached = (None, None)

    def due(self, pairs, now):
        for album_key, pair in pairs.items():
            row = self.albums.get(album_key)
            if row is None or row.get("error") and now - row.get("at", 0) > RETRY_ERROR \
                    or not row.get("source") and not row.get("error") and now - row.get("at", 0) > RETRY_MISS:
                yield album_key, pair

    def run_once(self, limit=20):
        """Look up to `limit` albums; returns how many were looked up. MusicBrainz asking to slow down ends the pass."""
        library = self.library_tracks()
        if not library:
            return 0
        pairs = album_pairs(library)
        self.pairs = len(pairs)
        done = 0
        for album_key, (album, artist) in list(self.due(pairs, self.clock()))[:limit]:
            try:
                row = match(album, artist, self.deezer, self.brainz)
            except musicbrainz.Throttled:
                break
            except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
                row = dict(source="", error=type(error).__name__)
            row["at"] = round(self.clock())
            with self.lock:
                self.albums[album_key] = row
                self.cached = (None, None)
            done += 1
        if done:
            with self.lock:
                write_json(self.path, self.albums)
        return done

    def run(self, stop):
        while not stop.wait(5):
            try:
                if not self.idle():
                    stop.wait(60)
                    continue
                if self.run_once() == 0:
                    stop.wait(600)
            except Exception as error:  # one bad pass never ends the thread
                self.log(f"album catalogue pass failed: {type(error).__name__}")
                stop.wait(300)

    def public(self):
        """Compact rows for the app: key -> [kind, total, cover]; a checked miss is ["", 0, ""]."""
        with self.lock:
            if self.cached[0] is None:
                rows = {k: [v.get("kind", ""), v.get("total", 0), v.get("cover", "")] for k, v in self.albums.items()
                        if v.get("source") or not v.get("error")}
                self.cached = (rows, None)
            return self.cached[0]


class _Redirect(Exception):
    def __init__(self, location):
        super().__init__(location)
        self.location = location


class _StopRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise _Redirect(newurl)


@lru_cache(maxsize=64)
def cover_art(mbid):
    """The release's front cover from the Cover Art Archive, which redirects to archive.org."""
    address = f"https://coverartarchive.org/release/{mbid}/front-250"
    for _ in range(4):
        host = urlsplit(address).hostname or ""
        if not (host == "coverartarchive.org" or host == "archive.org" or host.endswith(".archive.org")):
            raise ValueError("Unexpected cover host")
        try:  # redirects are followed by hand so every host is checked
            with urllib.request.build_opener(_StopRedirect).open(
                    urllib.request.Request(address, headers={"User-Agent": "FamilyHubMusic/0.1"}), timeout=6) as response:
                data = response.read(524289)
                if response.headers.get_content_type() not in ("image/jpeg", "image/png") or len(data) > 524288:
                    raise ValueError("Invalid cover image")
                return data, response.headers.get_content_type()
        except _Redirect as redirect:
            address = redirect.location
    raise ValueError("Too many redirects")


def register(app, catalogue, complete, allow, start=True):
    if start:
        stop = threading.Event()
        threading.Thread(target=catalogue.run, args=(stop,), name="album-catalogue", daemon=True).start()

    @app.get("/api/albums/catalogue")
    def album_catalogue():
        return jsonify(albums=catalogue.public(), complete=sorted(complete.read()) if complete else [],
                       checked=len(catalogue.albums), total=catalogue.pairs)

    @app.get("/api/albums/search")
    def album_search():
        """Albums from Deezer for the Albums search, so albums outside the library can be opened and fetched."""
        query = (request.args.get("q") or "").strip()
        if not 2 <= len(query) <= 120:
            return jsonify(albums=[])
        if not allow("album-search:" + g.user, 30, 60):
            return jsonify(error="Too many searches. Wait a minute."), 429
        try:
            found = _deezer("search/album?" + urlencode(dict(q=query, limit=24)), timeout=6, max_wait=3)
        except (OSError, ValueError):
            return jsonify(error="Album search is unavailable. Try again."), 503
        albums = []
        for row in found.get("data") or []:
            if not isinstance(row, dict) or not re.fullmatch(r"[0-9]{1,20}", str(row.get("id"))) or row.get("record_type") == "single":
                continue
            digest = cover_hash(row)
            total = row.get("nb_tracks")
            albums.append(dict(id=str(row["id"]), name=str(row.get("title") or "")[:200],
                               artist=str((row.get("artist") or {}).get("name") or "")[:200],
                               cover=f"/api/discovery/covers/{digest}.jpg" if digest else "",
                               total=total if type(total) is int and 0 < total <= 500 else 0))
        return jsonify(albums=albums)

    @app.get("/api/albums/covers/<mbid>.jpg")
    def album_cover(mbid):
        if not MBID.fullmatch(mbid):
            abort(404)
        try:
            data, kind = cover_art(mbid)
        except (OSError, ValueError):
            abort(404)
        return send_file(io.BytesIO(data), mimetype=kind, max_age=86400)
