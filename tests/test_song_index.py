from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from music_web.song_index import SongIndex, core_title, fold_song


def seed_songs(index, rows):
    index.save_songs(rows)
    index.set_state(ready="1", last_run="2026-12-01T02:30:00+00:00")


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
        self.assertEqual(self.index.status()["songs"], 0)
        target = self.root / "other.sqlite3"
        target.write_bytes(b"")
        try:
            self.index.path.symlink_to(target)
        except OSError:
            self.skipTest("symlinks unavailable in this environment")
        with self.assertRaises(sqlite3.OperationalError):
            self.index.lookup("Queen", "Bohemian Rhapsody")

    def test_lookup_and_search_rank_exact_core_aliases_and_fuzzy_without_network(self):
        seed_songs(
            self.index,
            [
                {
                    "mbid": "11111111-1111-1111-1111-111111111111",
                    "title": "Bohemian Rhapsody",
                    "artist": "Queen",
                    "artist_credit": "Queen",
                    "album": "A Night at the Opera",
                    "year": 1975,
                    "length_ms": 354000,
                    "isrc": "GBUM71029604",
                    "popularity": 950.0,
                    "aliases": ["Bohemian Rhapsody (Remastered)"],
                },
                {
                    "mbid": "22222222-2222-2222-2222-222222222222",
                    "title": "Tavaszi szél vizet áraszt",
                    "artist": "Queen",
                    "artist_credit": "Queen",
                    "album": "Live Magic",
                    "year": 1986,
                    "length_ms": 110000,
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


if __name__ == "__main__":
    unittest.main()
