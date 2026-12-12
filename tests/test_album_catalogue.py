import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import RLock
import unittest
from unittest.mock import Mock, patch

from flask import Flask, g, request

from music_web.listening import album_catalogue, home_albums
from music_web.listening.album_sources import CompleteAlbums
from music_web.playlist.playlists import PlaylistStore

MBID = "6018533d-2cc6-42e4-9a10-fab945f8c5fe"


def song(identifier, title, artist, album):
    return dict(id=identifier, title=title, channel=artist, library_album=album, duration=200, saved=True)


def deezer(path, **kwargs):
    if path.startswith("search/album?") and "Meteora" in path:
        return {"data": [{"id": 1346746, "title": "Meteora", "artist": {"name": "Linkin Park"}, "nb_tracks": 13,
                          "record_type": "album", "md5_image": "8" * 32}]}
    if path.startswith("search/album?") and "Afraid" in path:
        return {"data": [{"id": 5, "title": "Afraid", "artist": {"name": "Kuuro"}, "nb_tracks": 1, "record_type": "single"}]}
    if path.startswith("search/album?"):
        return {"data": []}
    raise AssertionError(path)


def brainz(path, **query):
    if "Alone In Iz World" in query.get("query", ""):
        return {"releases": [{"id": MBID, "title": "Alone in IZ World", "status": "Official", "track-count": 13,
                              "release-group": {"primary-type": "Album"}, "artist-credit": [{"name": "Israel Kamakawiwoʻole"}]}]}
    return {"releases": []}


class AlbumCatalogueTests(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.library = [song("a1", "Numb", "Linkin Park", "Meteora"), song("a2", "Faint", "Linkin Park, Guest", "Meteora"),
                        song("b1", "Over the Rainbow", "Israel Kamakawiwo'ole", "Alone In Iz World"),
                        song("c1", "Nothing", "Nobody", "Unknown Songs"), song("d1", "x", "Someone", "Selected recordings"),
                        song("e1", "Spor - Count My Blessings", "UKF Drum & Bass", "Anachronic")]
        self.now = [1_000_000.0]
        self.catalogue = album_catalogue.AlbumCatalogue(self.folder / "catalogue.json", lambda: self.library,
                                                        deezer=deezer, brainz=brainz, clock=lambda: self.now[0])

    def test_pairs_use_the_main_artist_and_the_title_artist_for_label_channels(self):
        pairs = album_catalogue.album_pairs(self.library)
        self.assertEqual(sorted(pairs.values()), [("Alone In Iz World", "Israel Kamakawiwo'ole"), ("Anachronic", "Spor"),
                                                  ("Meteora", "Linkin Park"), ("Unknown Songs", "Nobody")])

    def test_deezer_then_musicbrainz_then_a_miss_retried_after_30_days(self):
        self.assertEqual(self.catalogue.run_once(), 4)
        rows = self.catalogue.public()
        self.assertEqual(rows[album_catalogue.key("Meteora", "Linkin Park")], ["album", 13, "/api/discovery/covers/" + "8" * 32 + ".jpg"])
        self.assertEqual(rows[album_catalogue.key("Alone In Iz World", "Israel Kamakawiwo'ole")],
                         ["album", 13, f"/api/albums/covers/{MBID}.jpg"])
        self.assertEqual(rows[album_catalogue.key("Unknown Songs", "Nobody")], ["", 0, ""])
        self.assertEqual(self.catalogue.run_once(), 0)
        self.now[0] += 31 * 86400
        self.assertEqual(self.catalogue.run_once(), 2, "the two misses are asked again; matches are kept")
        reopened = album_catalogue.AlbumCatalogue(self.folder / "catalogue.json", lambda: self.library)
        self.assertEqual(reopened.public(), self.catalogue.public())

    def test_errors_are_retried_next_day_and_throttling_ends_the_pass(self):
        from music_web.library.musicbrainz import Throttled
        failing = album_catalogue.AlbumCatalogue(self.folder / "c2.json", lambda: self.library, clock=lambda: self.now[0],
                                                 deezer=Mock(side_effect=OSError("down")), brainz=brainz)
        self.assertEqual(failing.run_once(), 4)
        self.assertEqual(failing.public(), {}, "an error is not reported as a miss")
        slowed = album_catalogue.AlbumCatalogue(self.folder / "c3.json", lambda: self.library, clock=lambda: self.now[0],
                                                deezer=deezer, brainz=Mock(side_effect=Throttled("slow")))
        self.assertEqual(slowed.run_once(), 1, "Meteora is found on Deezer, then MusicBrainz slowing down ends the pass")

    def test_routes_list_matches_marks_and_search_hides_singles(self):
        app = Flask(__name__)
        app.before_request(lambda: setattr(g, "user", "alex"))
        complete = CompleteAlbums(self.folder / "complete.json")
        complete.mark("Unknown Songs", "Nobody", "alex", True)
        album_catalogue.register(app, self.catalogue, complete, lambda *a: True, start=False)
        self.catalogue.run_once()
        client = app.test_client()
        listed = client.get("/api/albums/catalogue").json
        self.assertEqual(listed["complete"], [complete.key("Unknown Songs", "Nobody")])
        self.assertEqual(listed["albums"][album_catalogue.key("Meteora", "Linkin Park")][1], 13)
        with patch.object(album_catalogue, "_deezer", side_effect=deezer):
            self.assertEqual([a["name"] for a in client.get("/api/albums/search?q=Meteora").json["albums"]], ["Meteora"])
            self.assertEqual(client.get("/api/albums/search?q=Afraid").json["albums"], [])
        self.assertEqual(client.get("/api/albums/covers/not-an-id.jpg").status_code, 404)


class GetAlbumTests(unittest.TestCase):
    def test_catalogue_album_opens_by_id_and_get_album_asks_for_a_torrent(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        app = Flask(__name__)
        app.before_request(lambda: setattr(g, "user", "alex"))
        requests = Mock()
        requests.public.return_value = dict(state="searching")
        finder = Mock(album_requests=requests)
        app.extensions["music"] = Mock(lossless_finder=finder)
        preparation = Mock()
        home_albums.register(app, lambda limit: request.get_json(), lambda *a: True, lambda: [], PlaylistStore(folder.name),
                             preparation, RLock(), lambda p, owner: p)
        self.assertIsNotNone(finder.album_fallback)

        def read(path, **kwargs):
            if path == "album/77":
                return {"title": "High Voltage", "nb_tracks": 1}
            if path.startswith("album/77/tracks"):
                return {"data": [{"id": 9, "title": "T.N.T.", "artist": {"name": "AC/DC"}, "duration": 214}]}
            raise AssertionError(path)

        client = app.test_client()
        with patch.object(home_albums, "_deezer", side_effect=read):
            opened = client.post("/api/home/album", json={"deezer_id": "77", "artist": "AC/DC"})
            self.assertEqual(opened.status_code, 200)
            album = opened.json["playlist"]
            self.assertEqual((album["name"], [t["state"] for t in album["tracks"]]), ("High Voltage", ["unmatched"]))
            got = client.post("/api/home/album/get", json={"deezer_id": "77", "album_id": album["id"], "artist": "AC/DC"})
        self.assertEqual(got.status_code, 200)
        self.assertEqual(got.json["request"], dict(state="searching"))
        owner, pid, artist, name = requests.start.call_args.args
        self.assertEqual((owner, artist, name), ("alex", "AC/DC", "High Voltage"))
        preparation.start.assert_not_called()
        finder.album_fallback("alex", pid)
        preparation.start.assert_called_once_with("alex", pid, "download", actor="alex")


if __name__ == "__main__":
    unittest.main()
