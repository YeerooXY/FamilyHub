from datetime import datetime, timezone
from tempfile import TemporaryDirectory
from threading import RLock
import unittest
from unittest.mock import Mock, patch

from flask import Flask, g, request

from music_web.listening import home_albums
from music_web.listening import home_radio
from music_web.listening.listening_history import ListeningHistory
from music_web.playlist.playlists import PlaylistError, PlaylistStore


def library_track(identifier, title, artist="North Atlas", genre="Rock"):
    return dict(id=identifier, title=title, channel=artist, library_album="Evening Signals",
                duration=203, saved=True, genre=genre)


def deezer(path, **kwargs):
    if path.startswith("search/album?"):
        return {"data": [{"id": 99, "title": "Evening Signals", "artist": {"name": "Other Artist"}},
                         {"id": 42, "title": "Evening Signals", "artist": {"name": "North Atlas"}}]}
    if path == "album/42":
        return {"title": "Evening Signals", "nb_tracks": 2}
    if path == "album/42/tracks?limit=100&index=0":
        return {"data": [{"id": 101, "title": "First Light", "artist": {"name": "North Atlas"}, "duration": 203}]}
    if path == "album/42/tracks?limit=100&index=1":
        return {"data": [{"id": 102, "title": "Last Light", "artist": {"name": "North Atlas"}, "duration": 203}]}
    raise AssertionError(path)


class HomeAlbumsTests(unittest.TestCase):
    def test_complete_list_cached_and_reconciled_against_fresh_library(self):
        reader = Mock(side_effect=deezer)
        lookup = home_albums.AlbumCatalogue()
        album = lookup.lookup("Evening Signals", "North Atlas", read=reader)
        self.assertEqual([t["spotify_uri"] for t in album["tracks"]], ["deezer:101", "deezer:102"])
        anchor = library_track("01234567890", "First Light")
        self.assertEqual([t["state"] for t in home_albums.match_tracks(album["tracks"], [anchor])], ["saved", "unmatched"])
        cached = lookup.lookup("Evening Signals", "north atlas", read=reader)
        library = [anchor, library_track("12345678901", "Last Light")]
        self.assertEqual([t["source_id"] for t in home_albums.match_tracks(cached["tracks"], library)], [t["id"] for t in library])
        self.assertEqual(reader.call_count, 4)

    def test_incomplete_response_is_retryable(self):
        lookup = home_albums.AlbumCatalogue()
        with self.assertRaises(PlaylistError):
            lookup.lookup("Evening Signals", "North Atlas", read=lambda path: {"data": []} if "index=1" in path else deezer(path))
        self.assertEqual(len(lookup.lookup("Evening Signals", "North Atlas", read=deezer)["tracks"]), 2)

    def test_routes_start_existing_download_preparation_and_reuse_private_playlist(self):
        with TemporaryDirectory() as directory:
            app = Flask(__name__)
            app.before_request(lambda: setattr(g, "user", "alex"))
            store = PlaylistStore(directory)
            preparation = Mock()
            anchor = library_track("01234567890", "First Light")
            home_albums.register(app, lambda limit: request.get_json(), lambda *args: True,
                                 lambda: [anchor], store, preparation, RLock(), lambda p, owner: p)
            client = app.test_client()
            data = {"recording_id": anchor["id"]}
            with patch.object(home_albums, "_deezer", side_effect=OSError("HTTP 503 details")):
                failure = client.post("/api/home/album", json=data)
                self.assertEqual(failure.status_code, 503)
                self.assertNotIn("HTTP", failure.json["error"])
            with patch.object(home_albums, "_deezer", side_effect=deezer) as read:
                album = client.post("/api/home/album", json=data).json["playlist"]
                self.assertEqual(client.post("/api/home/album/play", json={**data, "album_id": "wrong"}).status_code, 409)
                play = {**data, "album_id": album["id"]}
                first = client.post("/api/home/album/play", json=play).json["playlist"]
                second = client.post("/api/home/album/play", json=play).json["playlist"]
                self.assertEqual(first["id"], second["id"])
                self.assertFalse(first["shared"])
                self.assertEqual([t["state"] for t in first["tracks"]], ["saved", "unmatched"])
                preparation.start.assert_called_with("alex", first["id"], "download", actor="alex")
                self.assertEqual(read.call_count, 4)
                # Played from Albums: a hidden album view until saved (owner, 12 Dec 2026).
                self.assertTrue(first["album_view"])
                saved = client.post("/api/home/album/save", json=play).json["playlist"]
                self.assertEqual(saved["id"], first["id"])
                self.assertNotIn("album_view", saved)
                self.assertEqual(saved["revision"], first["revision"] + 1)
                self.assertNotIn("album_view", client.post("/api/home/album/play", json=play).json["playlist"])
                self.assertEqual(len(store.list("alex")), 1)

    def test_guest_credits_find_the_album_and_missing_albums_say_so(self):
        # 12 Dec 2026: "A bálban" by "Mehringer, sosehol" was not found, and an album Deezer lacks offered a Retry that never worked.
        app = Flask(__name__)
        app.before_request(lambda: setattr(g, "user", "alex"))
        guest = {**library_track("01234567890", "First Light"), "channel": "North Atlas, Guest Singer"}
        missing = {**library_track("01234567891", "Over the Rainbow"), "library_album": "Alone In Iz World"}
        home_albums.register(app, lambda limit: request.get_json(), lambda *args: True, lambda: [guest, missing],
                             PlaylistStore(TemporaryDirectory().name), Mock(), RLock(), lambda p, owner: p)
        client = app.test_client()
        with patch.object(home_albums, "_deezer", side_effect=deezer):
            found = client.post("/api/home/album", json={"recording_id": guest["id"]})
            self.assertEqual(found.status_code, 200)
            self.assertEqual(len(found.json["playlist"]["tracks"]), 2)
            self.assertEqual(client.post("/api/home/album", json={"recording_id": guest["id"], "artist": "North Atlas"}).status_code, 200)
        absent = lambda path, **kwargs: {"data": []} if path.startswith("search/album?") else deezer(path)
        with patch.object(home_albums, "_deezer", side_effect=absent) as read, \
                patch.object(home_albums, "musicbrainz_album", return_value=None) as brainz:
            first = client.post("/api/home/album", json={"recording_id": missing["id"]})
            self.assertEqual((first.status_code, first.json["code"]), (404, "album_not_found"))
            calls = read.call_count
            self.assertEqual(client.post("/api/home/album", json={"recording_id": missing["id"]}).status_code, 404)
            self.assertEqual(read.call_count, calls, "a miss is remembered instead of asking Deezer again")
            self.assertEqual(brainz.call_count, 1, "MusicBrainz is asked once, after every Deezer name")

    def test_musicbrainz_tracklist_and_albums_marked_complete(self):
        # 12 Dec 2026: Deezer lacks Alone In Iz World; MusicBrainz has it. An album found nowhere can be marked complete.
        from music_web.listening.album_sources import CompleteAlbums, musicbrainz_album
        mbid = "0" * 8 + "-1111-2222-3333-" + "4" * 12
        recording = "5" * 8 + "-1111-2222-3333-" + "6" * 12

        def brainz(path, **query):
            if path == "release":
                return {"releases": [
                    {"id": "9" * 8 + "-1111-2222-3333-" + "9" * 12, "title": "Alone in IZ World", "status": "Official",
                     "release-group": {"primary-type": "Single"}, "artist-credit": [{"name": "Israel Kamakawiwoʻole"}]},
                    {"id": mbid, "title": "Alone in IZ World", "status": "Official", "release-group": {"primary-type": "Album"},
                     "artist-credit": [{"name": "Israel Kamakawiwoʻole"}]}]}
            self.assertEqual((path, query), ("release/" + mbid, {"inc": "recordings+artist-credits"}))
            return {"title": "Alone in IZ World", "artist-credit": [{"name": "Israel Kamakawiwoʻole"}], "media": [{"tracks": [
                {"title": "Over the Rainbow", "length": 210000, "recording": {"id": recording}},
                {"title": "La Elima", "length": 180000, "recording": {"id": recording.replace("6", "7")}}]}]}

        album = musicbrainz_album("Alone In Iz World", ["Israel Kamakawiwo'ole"], read=brainz)
        self.assertEqual([(t["title"], t["artist"], t["duration"]) for t in album["tracks"]],
                         [("Over the Rainbow", "Israel Kamakawiwoʻole", 210), ("La Elima", "Israel Kamakawiwoʻole", 180)])
        self.assertIsNone(musicbrainz_album("Alone In Iz World", ["Somebody Else"], read=brainz))

        app = Flask(__name__)
        app.before_request(lambda: setattr(g, "user", "alex"))
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        songs = [{**library_track(f"0123456789{n}", title), "library_album": "Animusic", "channel": "Wayne Lytle"}
                 for n, title in enumerate(("Future Retro", "Pipe Dream"))]
        home_albums.register(app, lambda limit: request.get_json(), lambda *args: True, lambda: songs,
                             PlaylistStore(folder.name), Mock(), RLock(), lambda p, owner: p,
                             CompleteAlbums(folder.name + "/complete.json"))
        client = app.test_client()
        absent = lambda path, **kwargs: {"data": []}
        with patch.object(home_albums, "_deezer", side_effect=absent), \
                patch.object(home_albums, "musicbrainz_album", return_value=None):
            self.assertEqual(client.post("/api/home/album", json={"recording_id": songs[0]["id"]}).status_code, 404)
            marked = client.post("/api/home/album/complete", json={"recording_id": songs[0]["id"], "complete": True,
                                                                    "artist": "Wayne Lytle"})
            self.assertEqual(marked.status_code, 200)
            shown = client.post("/api/home/album", json={"recording_id": songs[1]["id"], "artist": "Wayne Lytle"})
            self.assertEqual(shown.status_code, 200)
            playlist = shown.json["playlist"]
            self.assertTrue(playlist["complete"])
            self.assertEqual([(t["title"], t["state"]) for t in playlist["tracks"]], [("Future Retro", "saved"), ("Pipe Dream", "saved")])
            client.post("/api/home/album/complete", json={"recording_id": songs[0]["id"], "complete": False})
            self.assertEqual(client.post("/api/home/album", json={"recording_id": songs[0]["id"]}).status_code, 404)

    def test_album_views_do_not_fill_the_playlist_limit(self):
        with TemporaryDirectory() as directory:
            app = Flask(__name__)
            app.before_request(lambda: setattr(g, "user", "alex"))
            store = PlaylistStore(directory)
            for number in range(100):
                store.save("alex", {"id": f"kept{number:018}", "name": f"Kept {number}", "revision": 1, "tracks": []})
            for number in range(home_albums.MAX_ALBUM_VIEWS):
                store.save("alex", {"id": f"view{number:018}", "name": "View", "revision": 1, "tracks": [],
                                    "album_view": True, "album_view_at": number})
            preparation = Mock(is_active=Mock(side_effect=lambda user, pid: pid == "view" + "0" * 18))
            anchor = library_track("01234567890", "First Light")
            home_albums.register(app, lambda limit: request.get_json(), lambda *args: True,
                                 lambda: [anchor], store, preparation, RLock(), lambda p, owner: p)
            client = app.test_client()
            with patch.object(home_albums, "_deezer", side_effect=deezer):
                album = client.post("/api/home/album", json={"recording_id": anchor["id"]}).json["playlist"]
                play = {"recording_id": anchor["id"], "album_id": album["id"]}
                self.assertEqual(client.post("/api/home/album/play", json=play).status_code, 200)
                ids = {p["id"] for p in store.list("alex")}
                self.assertIn("view" + "0" * 18, ids, "an album view still downloading stays")
                self.assertNotIn("view" + "0" * 17 + "1", ids, "the oldest finished album view makes room")
                self.assertEqual(sum(bool(p.get("album_view")) for p in store.list("alex")), home_albums.MAX_ALBUM_VIEWS)
                full = client.post("/api/home/album/save", json=play)
                self.assertEqual(full.status_code, 409)
                self.assertIn("100 playlists", full.json["error"])


class HomeRadioTests(unittest.TestCase):
    def test_history_builds_time_genre_and_artist_shortcuts(self):
        library = [library_track(str(i), f"Song {i}", f"Artist {i % 3}", "Jazz" if i % 2 else "Rock") for i in range(20)]
        events = [dict(recording_id=str(i), started_at=f"2026-11-25T{hour:02}:00:00Z")
                  for i, hour in enumerate([4, 4, 18, 18])]
        now = datetime(2026, 11, 25, 18, tzinfo=timezone.utc)
        result = home_radio.shortcuts(library, events, ["19", "18"], now, ListeningHistory.timestamp, 120)
        keyed = {shortcut["key"]: shortcut for shortcut in result}
        self.assertEqual(keyed["morning"]["track_ids"], ["1", "0"])
        self.assertEqual(keyed["evening"]["track_ids"], ["3", "2"])
        self.assertEqual(keyed["recent"]["track_ids"], ["19", "18"])
        self.assertEqual(keyed["genre:rock"]["label"], "Rock mix")
        self.assertIn("artist:artist 0", keyed)
        self.assertLessEqual(len(result), 7)
        self.assertEqual(result, home_radio.shortcuts(library, events, ["19", "18"], now, ListeningHistory.timestamp, 120))

    def test_cold_start_and_duplicate_recordings(self):
        library = [library_track("1", "First Light"), library_track("2", "First Light"), library_track("3", "Last Light")]
        now = datetime(2026, 11, 25, tzinfo=timezone.utc)
        result = home_radio.shortcuts(library, [], [], now, ListeningHistory.timestamp)
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0]["label"], "Daily mix")
        self.assertEqual(len(result[0]["track_ids"]), 2)
        self.assertEqual(home_radio.shortcuts([], [], [], now, ListeningHistory.timestamp), [])

    def test_route_uses_only_current_profile_and_mixes_without_index(self):
        app = Flask(__name__)
        app.before_request(lambda: setattr(g, "user", "alex"))
        history = Mock(events=Mock(return_value=[]), utc=Mock(return_value=datetime(2026, 11, 25, tzinfo=timezone.utc)))
        library = [library_track("1", "First Light"), library_track("2", "New Arrival", "Second Artist")]
        library[1]["added_at"] = "2026-11-25T08:00:00+00:00"
        home_radio.register(app, lambda *args: True, lambda: library, lambda: None, history, None)
        response = app.test_client().get("/api/home/radio?offset=60")
        self.assertEqual(response.status_code, 200)
        self.assertEqual([row["key"] for row in response.json["shortcuts"]], ["daily", "recent"])
        history.events.assert_called_once_with("alex")
