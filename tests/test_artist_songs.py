"""An artist mix lists the artist's own Deezer songs, marking the ones already in the library (no network)."""
import unittest
from music_web.listening import similar_songs
from music_web.playlist.playlists import PlaylistError


def song(i, artist, title, duration=200):
    return {"id": i, "title": title, "duration": duration, "artist": {"id": 1, "name": artist}}


def pages(top):
    return {
        "search/artist?q=Sisi&limit=10": {"data": [{"id": 7, "name": "Sisi", "nb_fan": 10}]},
        "artist/7/top?limit=50": {"data": top},
    }


def reader(table):
    def read(path):
        if path not in table:
            raise AssertionError("unexpected Deezer request: " + path)
        return table[path]
    return read


class ArtistSongs(unittest.TestCase):
    def test_returns_library_songs_and_new_releases(self):
        library = [{"id": "abcdefghijk", "title": "Hit One", "channel": "Sisi", "duration": 200, "saved": True}]
        top = [song(1, "Sisi", "Hit One"), song(2, "Sisi", "New Release"), song(3, "Someone Else", "Not Theirs"), song(2, "Sisi", "New Release")]
        found = similar_songs.artist_songs("Sisi", library, read=reader(pages(top)))
        self.assertEqual([row["id"] for row in found], ["abcdefghijk", "deezer:2"])
        self.assertTrue(found[0]["saved"])
        self.assertEqual(found[1], {"id": "deezer:2", "title": "New Release", "channel": "Sisi", "duration": 200, "saved": False})

    def test_unknown_artist_has_no_songs(self):
        table = {"search/artist?q=Nobody&limit=10": {"data": []}}
        with self.assertRaises(PlaylistError):
            similar_songs.artist_songs("Nobody", [], read=reader(table))

    def test_deezer_error_is_not_an_empty_list(self):
        table = pages([])
        table["artist/7/top?limit=50"] = {"error": {"code": 4}}
        with self.assertRaises(OSError):
            similar_songs.artist_songs("Sisi", [], read=reader(table))

    def test_the_artist_page_adds_the_photo_and_covers(self):
        digest, cover = "0123456789abcdef" * 2, "f" * 32
        table = pages([dict(song(1, "Sisi", "Hit One"), md5_image=cover), dict(song(2, "Sisi", "Two"), md5_image="../x")])
        table["artist/7"] = {"picture_xl": f"https://cdn-images.dzcdn.net/images/artist/{digest}/1000x1000-000000-80-0-0.jpg"}
        page = similar_songs.artist_page("Sisi", [], read=reader(table), photo=True)
        self.assertEqual(page["photo"], f"/api/artists/photos/{digest}.jpg")
        self.assertEqual([row.get("cover_url") for row in page["results"]], [f"/api/discovery/covers/{cover}.jpg", None])
        for other in ({}, {"picture_xl": None}, {"picture_xl": "https://example.com/images/artist/" + digest + "/a.jpg"}, []):
            table["artist/7"] = other
            self.assertEqual(similar_songs.artist_page("Sisi", [], read=reader(table), photo=True)["photo"], "")


if __name__ == "__main__":
    unittest.main()
