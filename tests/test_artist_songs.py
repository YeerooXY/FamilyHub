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


if __name__ == "__main__":
    unittest.main()
