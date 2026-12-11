"""Public playlists found online: reading each site's results, matching songs to the library (no network)."""
import json
import unittest
from types import SimpleNamespace
from flask import Flask, g
from music_web.playlist import online_playlists as online
from music_web.playlist.playlists import PlaylistError

PID = "37i9dQZF1DX0Yxoavh5qJV"


class OnlinePlaylists(unittest.TestCase):
    def test_deezer_results(self):
        rows = online.search_deezer("x", read=lambda path: {"data": [
            {"id": 5, "title": "Christmas", "nb_tracks": 45, "user": {"name": "Ann"}, "picture_big": "https://example.com/a.jpg"},
            {"id": 6, "title": "Empty", "nb_tracks": 0}, "bad"]})
        self.assertEqual(rows, [{"provider": "deezer", "url": "https://www.deezer.com/playlist/5", "name": "Christmas", "owner": "Ann", "count": 45, "cover_url": ""}])

    def test_youtube_results_keep_playlists_only(self):
        entries = [{"id": "PLaFD9O_6n_0A", "title": "Best", "channel": "Shark", "thumbnails": [{"url": "https://i.ytimg.com/vi/GJvGf_ifiKw/hq720.jpg?x=1"}]},
                   {"id": "GJvGf_ifiKw", "title": "A video"}]
        intake = SimpleNamespace(tool=lambda name: name, youtube_run=lambda *a, **k: (0, json.dumps({"entries": entries}), ""))
        rows = online.search_youtube("x", intake)
        self.assertEqual([row["url"] for row in rows], ["https://www.youtube.com/playlist?list=PLaFD9O_6n_0A"])
        digest = rows[0]["cover_url"].rsplit("/", 1)[1][:-4]
        self.assertEqual(online.covers.get(digest), "https://i.ytimg.com/vi/GJvGf_ifiKw/mqdefault.jpg")
        with self.assertRaises(OSError):
            online.search_youtube("x", SimpleNamespace(tool=str, youtube_run=lambda *a, **k: (1, "", "")))

    def test_spotify_results(self):
        item = {"data": {"uri": "spotify:playlist:" + PID, "name": "Christmas Hits", "ownerV2": {"data": {"name": "Spotify"}},
                         "images": {"items": [{"sources": [{"url": "https://i.scdn.co/image/ab67706f00000002b44781c26f23b2387832ae01"}]}]}}}
        rows = online.read_spotify({"data": {"searchV2": {"playlists": {"items": [item, {"data": {"__typename": "NotFound"}}, {}]}}}})
        self.assertEqual([(row["name"], row["owner"], row["url"]) for row in rows], [("Christmas Hits", "Spotify", "https://open.spotify.com/playlist/" + PID)])
        self.assertTrue(rows[0]["cover_url"])

    def test_songs_prefer_the_library(self):
        library = [{"id": "abcdefghijk", "title": "Last Christmas", "channel": "Wham!", "duration": 263, "saved": True}]
        uri = "spotify:track:" + "a" * 22
        tracks = [{"title": "Last Christmas", "artist": "Wham!", "duration": 262, "spotify_uri": "spotify:track:" + "b" * 22},
                  {"title": "Jingle Bell Rock", "artist": "Bobby Helms", "duration": 130, "spotify_uri": uri},
                  {"title": "Local", "artist": "X", "duration": 1, "spotify_uri": "spotify:local:x"}]
        rows = online.song_rows("spotify", tracks, library)
        self.assertEqual(rows, [library[0], {"id": "spotify:" + "a" * 22, "saved": False, "title": "Jingle Bell Rock", "channel": "Bobby Helms", "duration": 130}])
        self.assertEqual(online.spotify_song("spotify:" + "a" * 22)["artist"], "Bobby Helms")
        with self.assertRaises(PlaylistError): online.spotify_song("spotify:" + "z" * 22)
        video = [{"title": "Song", "artist": "A", "duration": 100, "spotify_uri": "youtube:ABCDEFGHIJK", "source_id": "ABCDEFGHIJK"}]
        self.assertEqual(online.song_rows("youtube", video, [])[0]["id"], "ABCDEFGHIJK")

    def test_routes_check_their_input(self):
        class Refused(Exception):
            def __init__(self, message, code=400): self.code = code
        app = Flask(__name__)
        app.register_error_handler(Refused, lambda error: ({}, error.code))
        app.before_request(lambda: setattr(g, "user", "u"))
        from flask import request
        online.register(app, Refused, lambda *a: True, lambda: request.get_json(), lambda: [], SimpleNamespace(warning=lambda *a: None))
        client = app.test_client()
        for query in ("provider=other&q=abc", "provider=deezer&q=a", "provider=deezer&q=" + "x" * 101):
            self.assertEqual(client.get("/api/online-playlists?" + query).status_code, 400)
        for url in ("https://example.com/playlist/1", "http://www.deezer.com/playlist/1", None, "https://soundcloud.com/a/sets/b"):
            self.assertEqual(client.post("/api/online-playlists/open", json={"url": url}).status_code, 400)
        self.assertEqual(client.get("/api/online-playlists/covers/" + "0" * 32 + ".jpg").status_code, 404)


if __name__ == "__main__":
    unittest.main()
