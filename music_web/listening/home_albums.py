"""Complete Deezer albums for Home, with library matches applied at read time."""

from collections import OrderedDict, defaultdict
from http.client import HTTPException
import re
from secrets import token_hex
from threading import BoundedSemaphore, Lock
from time import monotonic, time
from urllib.parse import urlencode

from flask import g, jsonify

from ..playlist.link_playlists import MAX_TRACKS, _deezer, fetch_deezer_playlist
from ..playlist.playlists import PlaylistError, library_match_key, reuse_library_match
from .radio import _key

MAX_ALBUM_VIEWS = 30
CREDIT_SEPARATORS = re.compile(r", | & | feat\. | ft\. | x |; | / ", re.I)


class AlbumNotFound(PlaylistError):
    """Deezer has no album with this name and artist: retrying cannot help."""


class AlbumCatalogue:
    def __init__(self):
        self.cache = OrderedDict()
        self.lock = Lock()
        self.requests = BoundedSemaphore(2)

    def lookup(self, name, artist, *, read=None):
        key = (_key(name), _key(artist))
        with self.lock:
            cached = self.cache.get(key)
            if cached and cached[0] > monotonic():
                self.cache.move_to_end(key)
                if cached[1] is None:
                    raise AlbumNotFound("Deezer could not find this album.")
                return cached[1]
        if not self.requests.acquire(blocking=False):
            raise PlaylistError("Album lookup is busy. Try again.")
        try:
            try:
                album = self._fetch(name, artist, key, read)
            except AlbumNotFound:
                with self.lock:  # Remember a miss for 6 hours so reopening the album does not ask Deezer again.
                    self.cache[key] = (monotonic() + 6 * 3600, None)
                    if len(self.cache) > 128:
                        self.cache.popitem(last=False)
                raise
            with self.lock:
                self.cache[key] = (monotonic() + 86400, album)
                self.cache.move_to_end(key)
                if len(self.cache) > 128:
                    self.cache.popitem(last=False)
            return album
        finally:
            self.requests.release()

    @staticmethod
    def _fetch(name, artist, key, read):
        deadline = monotonic() + 8
        expected = None

        def bounded(path):
            nonlocal expected
            remaining = deadline - monotonic()
            if remaining <= 0:
                raise OSError("Album lookup timed out")
            result = read(path) if read else _deezer(path, timeout=min(3, remaining), max_wait=min(.5, remaining))
            if re.fullmatch(r"album/[0-9]+", path):
                expected = result.get("nb_tracks")
                if type(expected) is not int or not 1 <= expected <= MAX_TRACKS or _key(result.get("title")) != key[0]:
                    raise PlaylistError("Deezer returned an incomplete album.")
            return result

        found = bounded("search/album?" + urlencode(dict(q=f"{artist} {name}", limit=25)))
        for row in found["data"][:25]:
            identifier = row.get("id")
            if not re.fullmatch(r"[0-9]{1,20}", str(identifier)):
                continue
            if (_key(row.get("title")), _key((row.get("artist") or {}).get("name"))) == key:
                album = fetch_deezer_playlist(f"https://www.deezer.com/album/{identifier}", read=bounded)
                if len(album["tracks"]) != expected or any(
                    not t["artist"].strip() or not re.fullmatch(r"deezer:[0-9]{1,15}", t["spotify_uri"])
                    for t in album["tracks"]
                ):
                    raise PlaylistError("Deezer returned an incomplete album.")
                return album
        raise AlbumNotFound("Deezer could not find this album.")


def match_tracks(rows, library):
    candidates = defaultdict(list)
    for track in library:
        candidates[library_match_key(track["title"], track["channel"])].append(track)
    tracks = []
    for row in rows:
        track = dict(row)
        match = reuse_library_match(track, candidates[library_match_key(row["title"], row["artist"])])
        if match is not None:
            track.update(state="saved", source_id=match["id"], match=match)
        tracks.append(track)
    return tracks


def register(app, body, allow, library_tracks, store, preparation, lock, visible):
    catalogue = AlbumCatalogue()

    def load(data):
        recording = data.get("recording_id")
        if not isinstance(recording, str) or not 1 <= len(recording) <= 160:
            return None, (jsonify(error="Choose an album from your library."), 400)
        if not allow("home-album:" + g.user, 24, 60):
            return None, (jsonify(error="Wait a minute before retrying the album."), 429)
        library = library_tracks()
        anchor = next((t for t in library if t["id"] == recording), None)
        if not anchor or not anchor.get("library_album") or not anchor.get("channel"):
            return None, (jsonify(error="This album could not be found in your library."), 404)
        # Albums lists an album under its main artist, while a song's credit can name guests too ("Mehringer, sosehol"):
        # try the album's artist, then the whole credit, then each credited name (12 Dec 2026).
        wanted = data.get("artist")
        artists = [wanted] if isinstance(wanted, str) and 0 < len(wanted.strip()) <= 200 else []
        artists += [anchor["channel"], *CREDIT_SEPARATORS.split(anchor["channel"])]
        tried = set()
        for artist in artists:
            artist = artist.strip()
            if not artist or _key(artist) in tried:
                continue
            tried.add(_key(artist))
            try:
                album = catalogue.lookup(anchor["library_album"], artist)
            except AlbumNotFound:
                continue
            except (OSError, HTTPException, ValueError, OverflowError, TypeError, AttributeError, KeyError):
                return None, (jsonify(error="The full album could not load from Deezer. Retry the album or play your library songs."), 503)
            return {**album, "tracks": match_tracks(album["tracks"], library)}, None
        return None, (jsonify(error="Deezer does not have this album, so only your library songs are shown.", code="album_not_found"), 404)

    @app.post("/api/home/album")
    def home_album():
        album, failure = load(body(4096))
        return failure or jsonify(playlist=album)

    def kept(playlists):
        """Playlists that count toward the 100 limit: album views from Albums are not listed, so they do not count."""
        return [p for p in playlists if not p.get("album_view")]

    def prune_album_views(playlists):
        """Keep the newest album views. One that is still downloading stays until it finishes."""
        views = sorted((p for p in playlists if p.get("album_view")), key=lambda p: p.get("album_view_at", 0))
        extra = len(views) - (MAX_ALBUM_VIEWS - 1)
        for old in views:
            if extra <= 0:
                break
            if not preparation.is_active(g.user, old["id"]):
                store.delete(g.user, old["id"])
                extra -= 1

    def ensure(data, save):
        """The album as one of this profile's playlists. Played albums stay hidden album views; saving lists them."""
        album, failure = load(data)
        if failure:
            return None, failure
        if album["id"] != data.get("album_id"):
            return None, (jsonify(error="The album changed. Reopen it and try again."), 409)
        playlists = store.list(g.user)
        entries = [t["spotify_uri"] for t in album["tracks"]]
        previous = next((p for p in playlists if p.get("home_album") == album["id"]
                         and [t.get("spotify_uri") for t in p["tracks"]] == entries), None)
        listed = previous is not None and not previous.get("album_view")
        if save and not listed and len(kept(playlists)) >= 100:
            return None, (jsonify(error="Delete a playlist before saving another album. You can save up to 100 playlists."), 409)
        if previous is None:
            if not save:
                prune_album_views(playlists)
            playlist = {**album, "home_album": album["id"], "id": token_hex(11), "shared": False, "revision": 1}
            if not save:
                playlist.update(album_view=True, album_view_at=time())
            store.save(g.user, playlist)
        elif save and previous.get("album_view"):
            playlist = {key: value for key, value in previous.items() if key not in ("album_view", "album_view_at")}
            playlist["revision"] = previous.get("revision", 0) + 1
            store.save(g.user, playlist)
        else:
            playlist = previous
        return playlist, None

    @app.post("/api/home/album/play")
    def prepare_home_album():
        with lock:
            playlist, failure = ensure(body(4096), save=False)
            if failure:
                return failure
            pid = playlist["id"]
            try:
                if any(t["state"] != "saved" for t in playlist["tracks"]):
                    preparation.start(g.user, pid, "download", actor=g.user)
            except ValueError as error:
                return jsonify(error=str(error)), 409
            return jsonify(playlist=visible(store.read(g.user, pid), g.user))

    @app.post("/api/home/album/save")
    def save_home_album():
        # Save as playlist (owner, 12 Dec 2026): the album becomes a normal playlist in Playlists and the sidebar.
        with lock:
            playlist, failure = ensure(body(4096), save=True)
            if failure:
                return failure
            return jsonify(playlist=visible(store.read(g.user, playlist["id"]), g.user))
