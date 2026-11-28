import unittest

from music_web import quick_play, song_facts


def song(song_id, artist, genre, title="Song"):
    return {"id": song_id, "channel": artist, "genre": genre, "title": title}


LIBRARY = [
    song("r1", "Foo Fighters", "Rock"), song("r2", "Foo Fighters", "Rock"), song("r3", "Foo Fighters", "Rock"),
    song("r4", "Foo Fighters", "Rock"), song("r5", "Pearl Jam", "Rock"), song("r6", "Pearl Jam", "Rock"),
    song("r7", "Quimby", "Rock", "Most múlik pontosan"), song("r8", "Quimby", "Rock", "Lámpát ha gyújtok"),
    song("e1", "The Prodigy", "Electronic"), song("e2", "TheFatRat", "Electronic"),
    song("p1", "Zara Larsson", "Pop"),
]
YEARS = {"r1": 1997, "r2": 2011, "r3": 1999, "r4": 2002, "r5": 1991, "r6": 1994, "r7": 1999, "r8": 1996,
         "e1": 1997, "e2": 2016, "p1": 2015}
LANGS = song_facts.artist_languages(LIBRARY)


def pick(**options):
    songs, total = quick_play.pick(LIBRARY, year=YEARS.get, artist_languages=LANGS, seed=1, **options)
    return [s["id"] for s in songs], total


class QuickPlayTest(unittest.TestCase):
    def test_genre_is_strict(self):
        ids, total = pick(genres=["Rock"])
        self.assertEqual(total, 8)
        self.assertTrue(all(i.startswith("r") for i in ids))

    def test_language_uses_the_artist_guess(self):
        ids, _ = pick(genres=["Rock"], languages=["hu"])
        self.assertEqual(sorted(ids), ["r7", "r8"])
        ids, _ = pick(genres=["Rock"], languages=["en"])
        self.assertNotIn("r7", ids)

    def test_era_leaves_out_newer_and_unknown_years(self):
        ids, _ = pick(genres=["Rock"], era=(1990, 1999))
        self.assertEqual(sorted(ids), ["r1", "r3", "r5", "r6", "r7", "r8"])
        ids, _ = quick_play.pick(LIBRARY, genres=["Pop"], era=(2010, 2019), artist_languages=LANGS)
        self.assertEqual(ids, [], "no year known: left out of an era session")

    def test_preferred_artists_limit_unless_outside_artists_are_allowed(self):
        ids, _ = pick(genres=["Rock"], artists=["Pearl Jam"], outside_artists=False)
        self.assertEqual(sorted(ids), ["r5", "r6"])
        ids, total = pick(genres=["Rock"], artists=["Pearl Jam"], outside_artists=True)
        self.assertEqual(total, 8)

    def test_no_artist_twice_in_a_row_while_others_remain(self):
        for seed in range(20):
            songs, _ = quick_play.pick(LIBRARY, genres=["Rock"], artist_languages=LANGS, seed=seed)
            artists = [s["channel"] for s in songs]
            spaced = artists[:-2]  # the tail may hold the last artist's leftovers
            self.assertTrue(all(a != b for a, b in zip(spaced, spaced[1:])), artists)

    def test_exclude_skips_songs_already_queued(self):
        ids, _ = pick(genres=["Electronic"], exclude=["e1"])
        self.assertEqual(ids, ["e2"])


if __name__ == "__main__":
    unittest.main()
