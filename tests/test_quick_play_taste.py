import unittest
from collections import Counter
from unittest import mock

from music_web import quick_play_taste
from music_web.genres import genre_key

from test_music_web import Base


def tracks(artist, genre, count):
    return [dict(id=f"{artist}:{i}", channel=artist, genre=genre, saved=True) for i in range(count)]


RAP = tracks("Eminem", "Hip-hop", 100) + tracks("50 Cent", "Hip Hop", 100)
RAP_FILL = tracks("Nas", "Hip-hop", 100)
JAZZ = tracks("Ella Fitzgerald", "Jazz", 100)
JAZZ_FILL = tracks("Louis Armstrong", "Jazz", 100)
LIBRARY = RAP + RAP_FILL + JAZZ + JAZZ_FILL
PLAYED = RAP[:50] + RAP[100:150] + RAP_FILL[:80] + JAZZ[:50] + JAZZ_FILL[:80]
HISTORY = {
    "recordings": {track["id"]: {"plays": 1} for track in PLAYED},
    "artists": {"Eminem": {"plays": 100}, "50 Cent": {"plays": 50}},
    "genres": {},
}


def pick(artists=(), **changes):
    options = dict(artists=artists, reference_tracks=[], new_share=30, new_artists=True, new_songs=True,
                   genres=[], languages=[], era=None, year=lambda _: None, artist_languages={}, exclude=[], seed=42)
    options.update(changes)
    return quick_play_taste.pick(options.pop("library", LIBRARY), HISTORY, **options)


class TasteSelectionTests(unittest.TestCase):
    def test_rap_artists_lock_the_genre_and_seed_artist_share(self):
        songs, style, counts, _ = pick(["Eminem", "50 Cent"])
        self.assertEqual(len(style), 1)
        self.assertEqual(genre_key(style[0]["genre"]), "hiphop")
        self.assertEqual({genre_key(track["genre"]) for track in songs}, {"hiphop"})
        self.assertGreaterEqual(sum(not track["new"] and track["channel"] in {"Eminem", "50 Cent"}
                                    for track in songs), .6 * counts["known"])
        self.assertTrue(all(track["new"] == (track["id"] not in HISTORY["recordings"]) for track in songs))
        self.assertEqual((songs, style, counts), pick(["Eminem", "50 Cent"])[:3])

    def test_two_styles_split_slots_and_reference_tracks_supply_seeds(self):
        songs, style, _, _ = pick(["Eminem", "50 Cent"], reference_tracks=[JAZZ[0]["id"]])
        self.assertEqual({genre_key(row["genre"]): row["share"] for row in style}, {"hiphop": 66.67, "jazz": 33.33})
        self.assertEqual(Counter(genre_key(track["genre"]) for track in songs), {"hiphop": 133, "jazz": 67})

    def test_minor_style_gets_at_least_twenty_percent(self):
        songs, style, _, _ = pick(["Eminem", "50 Cent", "Nas"], reference_tracks=[JAZZ[0]["id"]],
                                 library=RAP + RAP_FILL + JAZZ[:25] + JAZZ_FILL)
        self.assertEqual(len(songs), 200)
        self.assertEqual(style[-1]["share"], 20)
        self.assertEqual(sum(track["genre"] == "Jazz" for track in songs), 40)

    def test_known_and_new_share_and_disabled_new_songs(self):
        for share in (20, 30, 45):
            with self.subTest(share=share):
                songs, _, counts, _ = pick(["Eminem", "50 Cent"], new_share=share)
                self.assertLessEqual(abs(counts["new"] - len(songs) * share / 100), 1)
                self.assertEqual(counts["known"] + counts["new"], len(songs))
        songs, _, counts, _ = pick(["Eminem", "50 Cent"], new_share=100, new_songs=False)
        self.assertEqual(counts["new"], 0)
        self.assertTrue(all(not track["new"] for track in songs))

    def test_history_default_uses_seed_artists_only_for_new_songs_when_requested(self):
        songs, style, _, _ = pick(new_artists=False)
        self.assertEqual(len(style), 1)
        self.assertEqual(genre_key(style[0]["genre"]), "hiphop")
        self.assertEqual({track["channel"] for track in songs if track["new"]}, {"Eminem", "50 Cent"})

    def test_scarce_seed_recordings_limit_other_known_songs(self):
        songs, _, counts, _ = pick(["Eminem"], library=RAP[:12] + RAP_FILL)
        own = sum(not track["new"] and track["channel"] == "Eminem" for track in songs)
        self.assertEqual(own, 12)
        self.assertGreaterEqual(own, .6 * counts["known"])
        self.assertEqual(counts["new"], 20)

    def test_unsorted_seeds_keep_the_artist_without_reporting_a_style(self):
        songs, styles, counts, _ = quick_play_taste.pick(tracks("Unsorted Artist", "Unsorted", 1) + RAP, HISTORY,
            artists=["Unsorted Artist"], reference_tracks=[], new_share=30, new_artists=True, new_songs=True,
            genres=[], languages=[], era=None, year=lambda _: None, artist_languages={}, exclude=[], seed=0)
        self.assertEqual(styles, [])
        self.assertEqual([song["channel"] for song in songs], ["Unsorted Artist"])
        self.assertEqual(counts, {"known": 0, "new": 1})

    def test_deezer_uses_the_recording_artists_genre_and_stays_new(self):
        def extras(_):
            return [dict(id=f"deezer:{index}", channel=artist, saved=False, _quick_play_language="en")
                    for index, artist in enumerate(("Eminem", "Ella Fitzgerald", "Unclassified"), 1)], True

        songs, _, _, _ = pick(["Eminem", "50 Cent"], extras=extras)
        added = [track for track in songs if not track["saved"]]
        self.assertEqual([track["id"] for track in added], ["deezer:1"])
        self.assertTrue(added[0]["new"])
        self.assertNotIn("_quick_play_language", added[0])


class TasteRouteTests(Base):
    def test_old_shape_and_taste_fields(self):
        client, token = self.signed_in()
        legacy = self.post(client, token, "/api/quickplay", json={})
        taste = self.post(client, token, "/api/quickplay", json={"taste": True})
        self.assertEqual(legacy.status_code, 200)
        self.assertEqual(taste.status_code, 200)
        self.assertEqual(set(legacy.json), {"results", "total", "years_known", "library", "complete"})
        self.assertEqual(set(taste.json) - set(legacy.json), {"style", "counts"})

    def test_quick_play_scope_keeps_recordings_from_expired_events(self):
        store = self.app.extensions["listening_history"]
        tracks = [dict(id="abcdefghijk", channel="Eminem", genre="Hip-hop", saved=True)]
        metadata = {tracks[0]["id"]: tracks[0]}
        state = {"years": {"2024": {"songs": {"abcdefghijk": {"starts": 3}}}}}
        with mock.patch.object(store, "_read_path", return_value=([], state)), mock.patch.object(store, "_state", return_value=state):
            recent = store.summary("sample-a", metadata)
            taste = store.quick_play_summary("sample-a", metadata)
        self.assertEqual(recent["recordings"], {})
        self.assertEqual(taste["recordings"], {"abcdefghijk": {"plays": 3}})
        self.assertEqual(taste["artists"], {"Eminem": {"plays": 3}})
        songs, styles, counts, _ = quick_play_taste.pick(tracks, taste, artists=[], reference_tracks=[], new_share=30,
            new_artists=True, new_songs=False, genres=[], languages=[], era=None, year=lambda _: None,
            artist_languages={}, exclude=[], seed=4)
        self.assertEqual(styles, [{"genre": "Hip-hop", "share": 100}])
        self.assertEqual((songs[0]["new"], counts), (False, {"known": 1, "new": 0}))

    def test_invalid_input_and_existing_rate_limit(self):
        client, token = self.signed_in()
        for invalid in ({"taste": 1}, {"new_artists": 0}, {"new_songs": "true"}, {"new_share": True},
                        {"new_share": -1}, {"new_share": 101}, {"new_share": 30.5}, {"reference_tracks": "abcdefghijk"},
                        {"reference_tracks": ["abcdefghijk"] * 31}, {"reference_tracks": ["bad"]},
                        {"reference_tracks": [17]}, {"artists": ["Artist"] * 31}):
            with self.subTest(invalid=invalid):
                self.assertEqual(self.post(client, token, "/api/quickplay", json={"taste": True, **invalid}).status_code, 400)
        codes = [self.post(client, token, "/api/quickplay", json={"taste": i % 2 == 0}).status_code for i in range(61)]
        self.assertEqual(codes, [200] * 60 + [429])
