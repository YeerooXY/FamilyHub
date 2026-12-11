"""Public playlists found on YouTube, Deezer and Spotify: search, look inside, then import through the normal link import."""
import functools
import hashlib
import io
import json
import re
import threading
import time
import urllib.request
from collections import OrderedDict
from urllib.parse import quote, quote_plus

from flask import abort, g, jsonify, request, send_file

from . import link_playlists
from .playlists import PlaylistError, fetch_playlist, fetch_youtube_playlist, library_match_key, reuse_library_match
from ..resources import PROVIDERS

LIMIT = 10
SHOWN_SONGS = 500
COVER_BYTES = 512 * 1024
_COVERS = re.compile(r"https://(?:i\.ytimg\.com/vi/[A-Za-z0-9_-]{11}/mqdefault\.jpg"
                     r"|cdn-images\.dzcdn\.net/images/(?:cover|playlist)/[0-9a-f-]{32,160}/\d{2,4}x\d{2,4}[0-9-]{0,30}\.jpg"
                     r"|(?:i|mosaic)\.scdn\.co/(?:image|300|640)/[0-9a-f]{20,200}"
                     r"|image-cdn-[a-z]{2}\.spotifycdn\.com/image/[0-9a-f]{20,80})")
# A Spotify search opens a hidden browser, so one runs at a time.
_spotify_search = threading.Lock()


class Remembered:
    """The newest entries, for a limited time."""
    def __init__(self, size, seconds=None):
        self.size, self.seconds, self.rows, self.lock = size, seconds, OrderedDict(), threading.Lock()

    def get(self, key):
        with self.lock:
            stored = self.rows.get(key)
            return stored[1] if stored and (self.seconds is None or time.monotonic() - stored[0] < self.seconds) else None

    def put(self, key, value):
        with self.lock:
            self.rows[key] = (time.monotonic(), value)
            self.rows.move_to_end(key)
            while len(self.rows) > self.size:
                self.rows.popitem(last=False)


covers = Remembered(2000)
# Spotify songs by id, so a song from an opened playlist can be matched to a recording when it is played.
spotify_songs = Remembered(20000)


def _row(provider, url, name, owner="", count=0, cover=""):
    digest = ""
    if isinstance(cover, str) and _COVERS.fullmatch(cover):
        digest = hashlib.sha256(cover.encode()).hexdigest()[:32]
        covers.put(digest, cover)
    return {"provider": provider, "url": url, "name": str(name)[:200], "owner": str(owner or "")[:120],
            "count": count if type(count) is int and count > 0 else 0,
            "cover_url": f"/api/online-playlists/covers/{digest}.jpg" if digest else ""}


def search_deezer(query, read=None):
    read = read or functools.partial(link_playlists._deezer, timeout=8)
    rows = read(f"search/playlist?q={quote(query)}&limit={LIMIT}").get("data")
    return [_row("deezer", f"https://www.deezer.com/playlist/{row['id']}", row["title"], (row.get("user") or {}).get("name"),
                 row.get("nb_tracks"), row.get("picture_big")) for row in rows or []
            if isinstance(row, dict) and type(row.get("id")) is int and row.get("title") and row.get("nb_tracks")]


def search_youtube(query, intake):
    # sp=EgIQAw== is YouTube's own "Type: Playlist" search filter.
    address = "https://www.youtube.com/results?search_query=" + quote_plus(query) + "&sp=EgIQAw%3D%3D"
    rc, output, _ = intake.youtube_run([intake.tool("yt-dlp"), "--ignore-config", "--flat-playlist", "--dump-single-json",
                                       "--playlist-end", str(LIMIT), "--", address], 30, "YouTube playlist search", True, caller="search")
    if rc:
        raise OSError("YouTube playlist search failed.")
    found = []
    for row in json.loads(output).get("entries") or []:
        if not isinstance(row, dict) or not row.get("title") or not re.fullmatch(r"(?:PL|OL)[A-Za-z0-9_-]{8,98}", str(row.get("id", ""))):
            continue
        video = re.match(r"https://i\.ytimg\.com/vi/([A-Za-z0-9_-]{11})/", str(((row.get("thumbnails") or [{}])[-1] or {}).get("url", "")))
        found.append(_row("youtube", "https://www.youtube.com/playlist?list=" + row["id"], row["title"], row.get("channel"),
                          row.get("playlist_count"), f"https://i.ytimg.com/vi/{video[1]}/mqdefault.jpg" if video else ""))
    return found


def read_spotify(payload):
    found = []
    for item in payload["data"]["searchV2"]["playlists"]["items"][:LIMIT]:
        row = item.get("data") or {}
        match = re.fullmatch(r"spotify:playlist:([A-Za-z0-9]{22})", str(row.get("uri", "")))
        if not match or not row.get("name"):
            continue
        images = (row.get("images") or {}).get("items") or [{}]
        sources = (images[0] or {}).get("sources") or [{}]
        owner = ((row.get("ownerV2") or {}).get("data") or {}).get("name")
        found.append(_row("spotify", "https://open.spotify.com/playlist/" + match[1], row["name"], owner, 0, sources[0].get("url")))
    return found


def search_spotify(query):
    """A signed-out web player session, as playlist imports use. Spotify's app interface only reads the app owner's playlists."""
    try:
        from playwright.sync_api import sync_playwright, Error
    except ImportError:
        raise PlaylistError("Spotify search is unavailable on this server.") from None
    if not _spotify_search.acquire(timeout=20):
        raise OSError("Spotify search is busy.")
    try:
        with sync_playwright() as runtime:
            browser = runtime.chromium.launch(headless=True)
            try:
                page = browser.new_context().new_page()
                # Pictures and media are never shown here.
                page.route("**/*", lambda route: route.abort() if route.request.resource_type in ("image", "media", "font") else route.continue_())

                def is_search(response):
                    return response.request.method == "POST" and "/pathfinder/" in response.url \
                        and '"searchPlaylists"' in (response.request.post_data or "")
                with PROVIDERS["spotify"].request(), page.expect_response(is_search, timeout=20_000) as pending:
                    page.goto("https://open.spotify.com/search/" + quote(query, safe="") + "/playlists", wait_until="domcontentloaded", timeout=20_000)
                return read_spotify(pending.value.json())
            finally:
                browser.close()
    except Error:
        # Browser errors can contain session headers; never expose them.
        raise OSError("Spotify playlist search failed.") from None
    finally:
        _spotify_search.release()


def song_rows(provider, tracks, library):
    """The playlist's songs for the app: library songs where the family has them, the rest playable from the web."""
    by_id, by_key = {row["id"]: row for row in library}, {}
    for row in library:
        by_key.setdefault(library_match_key(row["title"], row["channel"]), []).append(row)
    found = OrderedDict()
    for track in tracks:
        saved = by_id.get(track.get("source_id")) or reuse_library_match(track, by_key.get(library_match_key(track["title"], track["artist"]), []))
        key = str(track.get("spotify_uri", ""))
        if saved is not None:
            row = saved
        elif provider == "youtube" and track.get("source_id"):
            row = {"id": track["source_id"], "url": "https://www.youtube.com/watch?v=" + track["source_id"], "saved": False}
        elif provider == "deezer" and re.fullmatch(r"deezer:[0-9]{1,15}", key):
            row = {"id": key, "saved": False}
        elif provider == "spotify" and re.fullmatch(r"spotify:track:[A-Za-z0-9]{22}", key):
            row = {"id": "spotify:" + key[-22:], "saved": False}
            spotify_songs.put(row["id"], track)
        else:
            continue
        if saved is None:
            row.update(title=track["title"], channel=track["artist"], duration=track.get("duration"))
        found.setdefault(row["id"], row)
        if len(found) == SHOWN_SONGS:
            break
    return list(found.values())


def spotify_song(identifier):
    """A song from a playlist opened earlier, ready for matching."""
    track = spotify_songs.get(identifier)
    if track is None:
        raise PlaylistError("Open the playlist again to play this song.")
    return {**track, "candidates": [], "state": "unmatched"}


@functools.lru_cache(maxsize=96)
def cover_jpeg(url):
    with urllib.request.build_opener(link_playlists.NoRedirect).open(urllib.request.Request(url, headers={"User-Agent": "FamilyHubMusic/0.1"}), timeout=6) as response:
        data = response.read(COVER_BYTES + 1)
    if len(data) > COVER_BYTES or not data.startswith(b"\xff\xd8\xff"):
        raise ValueError("Invalid cover image")
    return data


def register(app, ApiError, allow, body, library_tracks, log):
    searched, opened = Remembered(200, 3600), Remembered(12, 1800)

    @app.get("/api/online-playlists")
    def search_online_playlists():
        provider, query = request.args.get("provider", ""), request.args.get("q", "").strip()
        if provider not in ("youtube", "deezer", "spotify"): raise ApiError("Choose YouTube, Deezer or Spotify.")
        if not 2 <= len(query) <= 100 or any(ord(c) < 32 or ord(c) == 127 for c in query): raise ApiError("Enter 2 to 100 characters to search.")
        key = (provider, query.casefold())
        found = searched.get(key)
        if found is None:
            if not allow("online-playlists:" + g.user, 30, 60): raise ApiError("Too many searches. Wait a minute.", 429)
            try:
                found = (search_youtube(query, app.intake) if provider == "youtube"
                         else search_deezer(query) if provider == "deezer" else search_spotify(query))
            except Exception as error:
                log.warning("online playlists: %s search failed (%s)", provider, type(error).__name__)
                raise ApiError("Playlists could not be searched right now.", 503)
            searched.put(key, found)
        return jsonify(results=found)

    @app.post("/api/online-playlists/open")
    def open_online_playlist():
        url = body().get("url")
        provider = link_playlists.detect(url)
        if provider not in ("youtube", "deezer", "spotify"): raise ApiError("This playlist can't be opened.")
        playlist = opened.get(url)
        if playlist is None:
            if not allow("open-online-playlist:" + g.user, 15, 60): raise ApiError("Wait a minute before opening another playlist.", 429)
            playlist = (fetch_youtube_playlist(url, app.intake) if provider == "youtube"
                        else link_playlists.fetch_deezer_playlist(url) if provider == "deezer" else fetch_playlist(url))
            opened.put(url, playlist)
        return jsonify(name=playlist["name"], count=len(playlist["tracks"]), results=song_rows(provider, playlist["tracks"], library_tracks()))

    @app.get("/api/online-playlists/covers/<digest>.jpg")
    def online_playlist_cover(digest):
        url = covers.get(digest)
        if url is None: abort(404)
        try: image = cover_jpeg(url)
        except (OSError, ValueError, PlaylistError): abort(404)
        return send_file(io.BytesIO(image), mimetype="image/jpeg", max_age=86400)
