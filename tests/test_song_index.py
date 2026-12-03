from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from music_web.library.song_index import SongIndex, core_title, fold_song
from music_web.library.song_index_catalogue import get_album, get_artist, search_artists


def seed_songs(index, rows):
    index.save_songs(rows)
    index.set_state(ready="1", schema_version="2", last_run="2026-12-01T02:30:00+00:00")


class SongIndexTests(unittest.TestCase):
    def setUp(self):
        root = TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.root = Path(root.name)
        self.index = SongIndex(str(self.root))

    def test_fold_and_core_title_normalize_accents_apostrophes_and_editions(self):
        self.assertEqual(fold_song("Don't Stop Me Now!"), "dont stop me now")
        self.assertEqual(fold_song("Árvíztűrő tükörfúrógép"), "arvizturo tukorfurogep")
        self.assertEqual(core_title("Queen - Bohemian Rhapsody (2011 Remaster)", "Queen"), "Bohemian Rhapsody")
        self.assertEqual(core_title("Midnight City [Official Audio]", "M83"), "Midnight City")
        self.assertEqual(core_title("Heroes - 2017 Remastered Version", "David Bowie"), "Heroes")

    def test_missing_index_and_symlink_safety(self):
        self.assertFalse(self.index.ready())
        self.assertEqual(self.index.lookup("Queen", "Bohemian Rhapsody"), [])
        self.assertEqual(self.index.search("Bohemian Rhapsody"), [])
        self.assertEqual(search_artists(self.index, "Queen"), [])
        self.assertIsNone(get_artist(self.index, 1))
        self.assertIsNone(get_album(self.index, 1))
        self.assertEqual(self.index.status()["songs"], 0)
        target = self.root / "other.sqlite3"
        target.write_bytes(b"")
        try:
            self.index.path.symlink_to(target)
        except OSError:
            self.skipTest("symlinks unavailable in this environment")
        with self.assertRaises(sqlite3.OperationalError):
            self.index.lookup("Queen", "Bohemian Rhapsody")

    def test_lookup_search_and_catalogue_entities_without_network(self):
        artist_ids = self.index.save_artists([
            {
                "mbid": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                "name": "Queen",
                "sort_name": "Queen",
                "type": "Group",
                "country": "GB",
                "begin_year": 1970,
                "popularity": 950.0,
            },
            {
                "mbid": "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
                "name": "Stevie Wonder",
                "sort_name": "Wonder, Stevie",
                "type": "Person",
                "country": "US",
                "begin_year": 1950,
                "popularity": 500.0,
            },
        ])
        album_ids = self.index.save_albums([
            {
                "mbid": "cccccccc-cccc-cccc-cccc-cccccccccccc",
                "title": "A Night at the Opera",
                "artist_id": artist_ids["aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"],
                "year": 1975,
                "type": "Album",
                "track_count": 12,
            },
        ])
        seed_songs(
            self.index,
            [
                {
                    "mbid": "11111111-1111-1111-1111-111111111111",
                    "title": "Bohemian Rhapsody",
                    "artist": "Queen",
                    "artist_credit": "Queen",
                    "artist_id": artist_ids["aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"],
                    "album": "A Night at the Opera",
                    "album_id": album_ids["cccccccc-cccc-cccc-cccc-cccccccccccc"],
                    "year": 1975,
                    "length_ms": 354000,
                    "disc": 1,
                    "track_number": 11,
                    "isrc": "GBUM71029604",
                    "language": "en",
                    "genres": ["rock", "classic rock"],
                    "popularity": 950.0,
                    "aliases": ["Bohemian Rhapsody (Remastered)"],
                },
                {
                    "mbid": "22222222-2222-2222-2222-222222222222",
                    "title": "Tavaszi szél vizet áraszt",
                    "artist": "Queen",
                    "artist_credit": "Queen",
                    "artist_id": artist_ids["aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"],
                    "album": "A Night at the Opera",
                    "album_id": album_ids["cccccccc-cccc-cccc-cccc-cccccccccccc"],
                    "year": 1986,
                    "length_ms": 110000,
                    "disc": 1,
                    "track_number": 2,
                    "language": "hu",
                    "genres": ["folk"],
                    "isrc": None,
                    "popularity": 200.0,
                    "aliases": ["Tavaszi szel"],
                },
                {
                    "mbid": "33333333-3333-3333-3333-333333333333",
                    "title": "Bohemian Rhapsody (Live Aid)",
                    "artist": "Cover Band",
                    "artist_credit": "Cover Band",
                    "album": "Covers",
                    "year": 2005,
                    "length_ms": 350000,
                    "isrc": None,
                    "popularity": 10.0,
                },
                {
                    "mbid": "44444444-4444-4444-4444-444444444444",
                    "title": "Signed, Sealed, Delivered",
                    "artist": "Stevie Wonder",
                    "artist_credit": "Stevie Wonder feat. Choir",
                    "artist_id": artist_ids["bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"],
                    "album": "Signed, Sealed & Delivered",
                    "year": 1970,
                    "length_ms": 160000,
                    "isrc": "USMO17000101",
                    "popularity": 500.0,
                },
            ],
        )
        with patch("urllib.request.build_opener", side_effect=AssertionError("network call forbidden")):
            exact = self.index.lookup("Queen", "Bohemian Rhapsody")
            self.assertEqual(exact[0]["mbid"], "11111111-1111-1111-1111-111111111111")
            self.assertEqual(exact[0]["match"], "exact")
            self.assertEqual(exact[0]["genres"], ["rock", "classic rock"])
            self.assertEqual(exact[0]["language"], "en")
            self.assertEqual(exact[0]["track_number"], 11)

            core = self.index.lookup("Queen feat. Somebody", "Bohemian Rhapsody (2011 Remaster) [Official Audio]")
            self.assertEqual(core[0]["mbid"], "11111111-1111-1111-1111-111111111111")
            self.assertEqual(core[0]["match"], "core")

            accented = self.index.lookup("Queen", "tavaszi szel vizet araszt")
            self.assertEqual(accented[0]["mbid"], "22222222-2222-2222-2222-222222222222")

            fuzzy = self.index.lookup("Stevie", "Signed Sealed")
            self.assertEqual(fuzzy[0]["mbid"], "44444444-4444-4444-4444-444444444444")
            self.assertEqual(fuzzy[0]["match"], "fuzzy")

            dash = self.index.search("Queen - Bohemian Rhapsody", limit=2)
            self.assertEqual(dash[0]["mbid"], "11111111-1111-1111-1111-111111111111")
            self.assertEqual(len(self.index.search("Bohemian", limit=1)), 1)
            self.assertEqual(self.index.search("Bohemian", limit=0), [])

            queen = search_artists(self.index, "Queen")
            self.assertEqual((queen[0]["song_count"], queen[0]["album_count"]), (2, 1))
            self.assertEqual(search_artists(self.index, "Wonder, Stevie")[0]["name"], "Stevie Wonder")
            self.assertEqual(search_artists(self.index, "Stevie")[0]["match"], "prefix")

            artist_detail = get_artist(self.index, artist_ids["aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"])
            self.assertEqual([s["title"] for s in artist_detail["songs"]], ["Bohemian Rhapsody", "Tavaszi szél vizet áraszt"])
            album_detail = get_album(self.index, album_ids["cccccccc-cccc-cccc-cccc-cccccccccccc"])
            self.assertEqual([t["track_number"] for t in album_detail["tracks"]], [2, 11])


if __name__ == "__main__":
    unittest.main()
