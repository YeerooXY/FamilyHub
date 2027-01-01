"""Complete Deezer albums for Home, with library matches applied at read time."""

from collections import OrderedDict, defaultdict
import hashlib
from http.client import HTTPException
import re
from secrets import token_hex
from threading import BoundedSemaphore, Lock
from time import monotonic, time
from urllib.parse import urlencode

from flask import g, jsonify

from ..library.musicbrainz import Throttled
from ..playlist.link_playlists import MAX_TRACKS, _deezer, _row, fetch_deezer_playlist
from ..playlist.playlists import PlaylistError, library_match_key, reuse_library_match
from .radio import _key
from .album_sources import loose, musicbrainz_album

MAX_ALBUM_VIEWS = 30
CREDIT_SEPARATORS = re.compile(r", | & | feat\. | ft\. | x |; | / ", re.I)


class AlbumNotFound(PlaylistError):
    """The catalogue has no album with this name and artist: retrying cannot help."""


def title_artist(title):
    """'Spor - Count My Blessings' names Spor: label channels (UKF Drum & Bass) put the artist in the title."""
    head, separator, rest = (title or "").partition(" - ")
    return head.strip() if separator and rest.strip() and 0 < len(head.strip()) <= 80 else ""


class AlbumCatalogue:
    def __init__(self):
        self.cache = OrderedDict()
        self.lock = Lock()
        self.requests = BoundedSemaphore(2)

    def lookup(self, name, artist, *, read=None):
        key = (_key(name), _key(artist))
        return self.cached(key, lambda: self._fetch(name, artist, key, read))

    def musicbrainz(self, name, artists, *, read=None):
        """MusicBrainz, asked once per album with every credited name; its own cache entry."""
        def fetch():
            album = musicbrainz_album(name, artists, **({"read": read} if read else {}))
            if album is None:
                raise AlbumNotFound("MusicBrainz could not find this album.")
            return album
        return self.cached(("musicbrainz", _key(name), "\n".join(sorted(loose(a) for a in artists))), fetch)

    def cached(self, key, fetch):
        with self.lock:
            cached = self.cache.get(key)
            if cached and cached[0] > monotonic():
                self.cache.move_to_end(key)
                if cached[1] is None:
                    raise AlbumNotFound("The catalogue could not find this album.")
                return cached[1]
        if not self.requests.acquire(blocking=False):
            raise PlaylistError("Album lookup is busy. Try again.")
        try:
            try:
                album = fetch()
            except AlbumNotFound:
                with self.lock:  # Remember a miss for 6 hours so reopening the album does not ask again.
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


def register(app, body, allow, library_tracks, store, preparation, lock, visible, complete=None):
    catalogue = AlbumCatalogue()

    def album_artists(anchor, wanted):
        """The album's artist from Albums, then the song's whole credit, each credited name, and an artist in the title."""
        artists = [wanted] if isinstance(wanted, str) and 0 < len(wanted.strip()) <= 200 else []
        artists += [anchor["channel"], *CREDIT_SEPARATORS.split(anchor["channel"]), title_artist(anchor.get("title"))]
        unique = {}
        for artist in artists:
            if artist.strip() and _key(artist) not in unique:
                unique[_key(artist)] = artist.strip()
        return list(unique.values())

    def library_album(anchor, artists, library):
        """The library songs of a marked album: same album name and a shared artist, as a complete album of their own."""
        names = {loose(a) for a in artists}
        songs = [t for t in library if loose(t.get("library_album")) == loose(anchor["library_album"]) and (
            {loose(a) for a in (t["channel"], *CREDIT_SEPARATORS.split(t["channel"]), title_artist(t.get("title")))} & names)]
        rows = [_row(t["title"], t["channel"], t.get("duration"), "library:" + t["id"], anchor["library_album"]) for t in songs]
        identifier = "local:" + complete.key(anchor["library_album"], artists[0])
        return {"id": hashlib.sha256(identifier.encode()).hexdigest()[:22], "name": anchor["library_album"][:200], "url": "",
                "tracks": match_tracks(rows, library), "notice": "", "complete": True}

    def catalogue_album(identifier, library):
        """An album found by the Albums search, by its Deezer id: nothing of it needs to be in the library."""
        if not allow("home-album:" + g.user, 24, 60):
            return None, (jsonify(error="Wait a minute before retrying the album."), 429)
        address = f"https://www.deezer.com/album/{identifier}"
        try:
            album = catalogue.cached(("deezer-id", identifier), lambda: fetch_deezer_playlist(
                address, read=lambda path: _deezer(path, timeout=5, max_wait=2)))
        except (OSError, HTTPException, ValueError, OverflowError, TypeError, AttributeError, KeyError):
            return None, (jsonify(error="The full album could not load. Retry the album."), 503)
        return {**album, "tracks": match_tracks(album["tracks"], library)}, None

    def load(data):
        recording, identifier = data.get("recording_id"), data.get("deezer_id")
        if isinstance(identifier, str) and re.fullmatch(r"[0-9]{1,20}", identifier) and recording is None:
            return catalogue_album(identifier, library_tracks())
        if not isinstance(recording, str) or not 1 <= len(recording) <= 160:
            return None, (jsonify(error="Choose an album from your library."), 400)
        if not allow("home-album:" + g.user, 24, 60):
            return None, (jsonify(error="Wait a minute before retrying the album."), 429)
        library = library_tracks()
        anchor = next((t for t in library if t["id"] == recording), None)
        if not anchor or not anchor.get("library_album") or not anchor.get("channel"):
            return None, (jsonify(error="This album could not be found in your library."), 404)
        # Albums lists an album under its main artist, while a song's credit can name guests too ("Mehringer, sosehol"):
        # try each name on Deezer, then MusicBrainz once (12 Dec 2026). An album marked complete is its library songs.
        artists = album_artists(anchor, data.get("artist"))
        if complete and complete.marked(anchor["library_album"], artists):
            return library_album(anchor, artists, library), None
        lookups = [lambda artist=artist: catalogue.lookup(anchor["library_album"], artist) for artist in artists]
        lookups.append(lambda: catalogue.musicbrainz(anchor["library_album"], artists))
        for lookup in lookups:
            try:
                album = lookup()
            except AlbumNotFound:
                continue
            except (OSError, HTTPException, ValueError, OverflowError, TypeError, AttributeError, KeyError, Throttled):
                return None, (jsonify(error="The full album could not load. Retry the album or play your library songs."), 503)
            return {**album, "tracks": match_tracks(album["tracks"], library)}, None
        return None, (jsonify(error="No full tracklist was found for this album, so only your library songs are shown.",
                              code="album_not_found"), 404)

    def requests_for():
        return getattr(getattr(app.extensions.get("music"), "lossless_finder", None), "album_requests", None)

    def request_state(data, album):
        requests = requests_for()
        artist = data.get("artist")
        if requests is None or not isinstance(artist, str) or not artist.strip():
            return None
        return requests.public(artist.strip(), album["name"])

    @app.post("/api/home/album")
    def home_album():
        data = body(4096)
        album, failure = load(data)
        return failure or jsonify(playlist=album, request=request_state(data, album))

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

    finder = getattr(app.extensions.get("music"), "lossless_finder", None)
    if finder is not None:
        finder.album_fallback = lambda owner, pid: preparation.start(owner, pid, "download", actor=owner)

    @app.post("/api/home/album/get")
    def get_home_album():
        """Get album: a torrent of the whole album when the server can search torrents, else the songs one by one."""
        data = body(4096)
        artist = data.get("artist")
        if not isinstance(artist, str) or not 0 < len(artist.strip()) <= 200:
            return jsonify(error="Choose an album from your library."), 400
        with lock:
            playlist, failure = ensure(data, save=False)
            if failure:
                return failure
            pid, missing = playlist["id"], any(t["state"] != "saved" for t in playlist["tracks"])
            requests = requests_for()
            try:
                if missing and requests is not None:
                    requests.start(g.user, pid, artist.strip(), playlist["name"])
                    getattr(getattr(app.extensions.get("music"), "lossless_finder", None), "wake", lambda: None)()
                elif missing:
                    preparation.start(g.user, pid, "download", actor=g.user)
            except ValueError as error:
                return jsonify(error=str(error)), 409
            state = request_state(data, playlist) if requests is not None and missing else dict(state="songs" if missing else "done")
            return jsonify(playlist=visible(store.read(g.user, pid), g.user), request=state)

    @app.post("/api/home/album/complete")
    def complete_home_album():
        """Mark an album found in no catalogue as complete for the whole family, or undo it."""
        data = body(4096)
        recording, state = data.get("recording_id"), data.get("complete")
        if complete is None or not isinstance(recording, str) or type(state) is not bool:
            return jsonify(error="Choose an album from your library."), 400
        anchor = next((t for t in library_tracks() if t["id"] == recording), None)
        if not anchor or not anchor.get("library_album") or not anchor.get("channel"):
            return jsonify(error="This album could not be found in your library."), 404
        try:
            complete.mark(anchor["library_album"], album_artists(anchor, data.get("artist"))[0], g.user, state)
        except (OSError, ValueError):
            return jsonify(error="The album could not be marked. Try again."), 503
        return jsonify(ok=True)

    @app.post("/api/home/album/save")
    def save_home_album():
        # Save as playlist (owner, 12 Dec 2026): the album becomes a normal playlist in Playlists and the sidebar.
        with lock:
            playlist, failure = ensure(body(4096), save=True)
            if failure:
                return failure
            return jsonify(playlist=visible(store.read(g.user, playlist["id"]), g.user))

    return catalogue.lookup
