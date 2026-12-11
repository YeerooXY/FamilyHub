"""Torrent albums on the replace page (11 Dec 2026): releases are listed for an entry with an album, choosing one
binds the YouTube recording now and marks the entry, and a marked entry starts a better-quality request once saved."""
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from music_web.playlist import playlist_lossless
from music_web.playlist.playlists import PlaylistStore
from tests.test_music_web import Base
from tests.test_playlist_preparation import candidate, entry

RELEASE = {"title": "Artist - Album (2001) [FLAC]", "size": 300 << 20, "seeders": 12}


class PicksTests(unittest.TestCase):
    def test_no_album_or_no_search_lists_nothing(self):
        self.assertEqual(playlist_lossless.picks(None, "Artist", "Album"), [])
        self.assertEqual(playlist_lossless.picks(lambda query: [RELEASE], "Artist", " "), [])

    def test_releases_carry_a_quality_badge(self):
        with patch.object(playlist_lossless, "audio_picks", return_value=[("lossless", RELEASE)]) as picks:
            rows = playlist_lossless.picks(object(), "Artist, Guest", "Album")
        self.assertEqual(picks.call_args.args[1:], ("Artist", "Album"))
        self.assertEqual(rows, [dict(slot="lossless", badge="UHD", title=RELEASE["title"], size=RELEASE["size"], seeders=12)])


class MarkedTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.store = PlaylistStore(self.folder.name)
        track = {**entry(), "album": "Album", "source_id": "abcdefghijk", "lossless_wanted": {"by": "sample-a"}}
        self.store.save("sample-a", {"id": "p" * 22, "name": "Mix", "revision": 0, "tracks": [track]})

    def tearDown(self):
        self.folder.cleanup()

    def manifest(self, codec="opus"):
        return {"manifest": {"audio": {"sha256": "d" * 64, "duration": 200, "codec": codec, "bit_rate": 128000},
                             "import": {"title": "Song", "artist": "Artist", "album": ""}}}

    def run_marks(self, saved):
        started = []
        count = playlist_lossless.start_marked(self.store, threading.Lock(), saved, lambda owner, song: started.append((owner, song)), print)
        return count, started, self.store.read("sample-a", "p" * 22)["tracks"][0]

    def test_waits_until_the_recording_is_saved(self):
        count, started, track = self.run_marks(lambda source: None)
        self.assertEqual((count, started), (0, []))
        self.assertIn("lossless_wanted", track)

    def test_saved_recording_starts_a_request_with_the_entry_album(self):
        count, started, track = self.run_marks(lambda source: self.manifest())
        self.assertEqual(count, 1)
        owner, song = started[0]
        self.assertEqual((owner, song["id"], song["album"], song["owner"]), ("sample-a", "abcdefghijk", "Album", "sample-a"))
        self.assertNotIn("lossless_wanted", track)

    def test_lossless_recording_only_clears_the_mark(self):
        count, started, track = self.run_marks(lambda source: self.manifest("flac"))
        self.assertEqual((count, started), (1, []))
        self.assertNotIn("lossless_wanted", track)


class RouteTests(Base):
    def create(self, client, token, album="Album"):
        playlist = self.post(client, token, "/api/playlists", json={"name": "Review"}).get_json()["playlist"]
        playlist["tracks"] = [{**entry(), "album": album, "state": "review", "candidates": [candidate(), candidate("lmnopqrstuv")]}]
        PlaylistStore(self.ws).save("sample-a", playlist)
        return playlist, "/api/playlists/" + playlist["id"]

    def test_without_torrent_search_nothing_is_listed_or_marked(self):
        self.state.lossless_finder = None
        client, token = self.signed_in()
        playlist, path = self.create(client, token)
        self.assertEqual(self.go(client, "GET", path + "/torrents?index=0").json["releases"], [])
        result = self.post(client, token, path + "/recording", json={"index": 0, "choice": 0, "source_id": "abcdefghijk",
                                                                       "revision": playlist["revision"], "lossless": True})
        self.assertEqual(result.status_code, 200)
        self.assertNotIn("lossless_wanted", PlaylistStore(self.ws).read("sample-a", playlist["id"])["tracks"][0])

    def test_choosing_a_release_binds_the_recording_and_marks_the_entry(self):
        self.state.lossless_finder = SimpleNamespace(audio_picks=lambda query: [], wake=lambda: None)
        client, token = self.signed_in()
        playlist, path = self.create(client, token)
        with patch.object(playlist_lossless, "audio_picks", return_value=[("lossless", RELEASE)]):
            releases = self.go(client, "GET", path + "/torrents?index=0").json["releases"]
        self.assertEqual([row["badge"] for row in releases], ["UHD"])
        result = self.post(client, token, path + "/recording", json={"index": 0, "choice": 1, "source_id": "lmnopqrstuv",
                                                                       "revision": playlist["revision"], "lossless": True})
        self.assertEqual(result.status_code, 200)
        track = PlaylistStore(self.ws).read("sample-a", playlist["id"])["tracks"][0]
        self.assertEqual((track["source_id"], track["lossless_wanted"]), ("lmnopqrstuv", {"by": "sample-a"}))


if __name__ == "__main__":
    unittest.main()
