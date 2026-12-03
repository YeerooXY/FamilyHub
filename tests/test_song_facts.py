import os
import tempfile
import unittest

from music_web.library import song_facts


def fake_deezer(rows, dates):
    calls = []

    def read(path):
        calls.append(path)
        if path.startswith("search?"):
            return {"data": rows}
        return {"release_date": dates[int(path.split("/")[1])]}
    return read, calls


class ReleaseYearTest(unittest.TestCase):
    def test_earliest_matching_version_wins(self):
        rows = [{"id": 1, "title": "Enjoy the Silence (2006 Remaster)", "artist": {"name": "Depeche Mode"}},
                {"id": 2, "title": "Enjoy the Silence", "artist": {"name": "Depeche Mode"}},
                {"id": 3, "title": "Enjoy the Silence", "artist": {"name": "Cover Band"}}]
        read, calls = fake_deezer(rows, {1: "2006-01-01", 2: "1990-02-05", 3: "1985-01-01"})
        self.assertEqual(song_facts.release_year("Depeche Mode", "Enjoy the Silence (Official Video)", read), 1990)
        self.assertNotIn("track/3", calls, "another artist's song is never asked about")

    def test_no_match_or_bad_date_is_unknown(self):
        read, _ = fake_deezer([{"id": 1, "title": "Other Song", "artist": {"name": "X"}}], {1: "2000-01-01"})
        self.assertIsNone(song_facts.release_year("X", "Missing", read))
        read, _ = fake_deezer([{"id": 1, "title": "Song", "artist": {"name": "X"}}], {1: "0000-00-00"})
        self.assertIsNone(song_facts.release_year("X", "Song", read))

    def test_facts_are_stored_and_reloaded(self):
        rows = [{"id": 7, "title": "Lush Life", "artist": {"name": "Zara Larsson"}}]
        read, _ = fake_deezer(rows, {7: "2015-06-05"})
        with tempfile.TemporaryDirectory() as folder:
            facts = song_facts.SongFacts(folder, read=read, clock=lambda: 1000)
            track = {"id": "abc", "channel": "Zara Larsson", "title": "Lush Life"}
            self.assertEqual(facts.due([track]), [track])
            self.assertTrue(facts.update(track))
            facts.save()
            again = song_facts.SongFacts(folder, read=read, clock=lambda: 1000)
            self.assertEqual(again.year("abc"), 2015)
            self.assertEqual(again.due([track]), [])
            self.assertTrue(os.path.exists(os.path.join(folder, ".song-facts.json")))


class LanguageTest(unittest.TestCase):
    def test_artists_get_a_language_from_their_titles(self):
        tracks = [
            {"channel": "Quimby", "title": "Most múlik pontosan"},
            {"channel": "Quimby", "title": "Lámpát ha gyújtok"},
            {"channel": "Quimby", "title": "Halleluja"},
            {"channel": "Kispál és a Borz", "title": "Ha az életben"},
            {"channel": "The Prodigy", "title": "Firestarter"},
            {"channel": "The Prodigy", "title": "Breathe"},
            {"channel": "Zara Larsson", "title": "Lush Life"},
            {"channel": "Die Toten Hosen", "title": "Tage wie diese"},
            {"channel": "Die Toten Hosen", "title": "Hier kommt Alex"},
            {"channel": "Kino", "title": "Группа крови"},
        ]
        languages = song_facts.artist_languages(tracks)
        self.assertEqual(languages[song_facts.artist_key("Quimby")], "hu")
        self.assertEqual(languages[song_facts.artist_key("Kispál és a Borz")], "hu")
        self.assertEqual(languages[song_facts.artist_key("The Prodigy")], "en")
        self.assertEqual(languages[song_facts.artist_key("Zara Larsson")], "en")
        self.assertEqual(languages[song_facts.artist_key("Die Toten Hosen")], "other")
        self.assertEqual(languages[song_facts.artist_key("Kino")], "other")


if __name__ == "__main__":
    unittest.main()
