import unittest
from collections import Counter
from unittest import mock

from flask import Flask, g, request
from werkzeug.exceptions import BadRequest

from music_web.listening import quick_play
from music_web.listening import quick_play_discovery
from music_web.listening import quick_play_routes
from music_web.listening import quick_play_taste
from music_web.library.genres import genre_key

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

    def test_one_stray_genre_tag_does_not_become_a_style(self):
        stray = [dict(RAP[0], id="Eminem:stray", genre="Pop")]
        songs, style, _, _ = pick(["Eminem", "50 Cent"], library=LIBRARY + stray + tracks("Adele", "Pop", 100))
        self.assertEqual([genre_key(row["genre"]) for row in style], ["hiphop"])
        # A picked artist's own song plays whatever its tag; every other artist stays inside the style.
        self.assertEqual({genre_key(track["genre"]) for track in songs if track["channel"] not in ("Eminem", "50 Cent")}, {"hiphop"})

    def test_untagged_songs_of_a_picked_artist_are_not_dropped_by_the_style_lock(self):
        mixed = tracks("Sisi", "Unsorted", 20) + [dict(row, id="tagged" + row["id"]) for row in tracks("Sisi", "Hip-hop", 3)]
        songs, _, _, _ = pick(["Sisi"], library=LIBRARY + mixed, limit=60)
        self.assertEqual(sum(track["channel"] == "Sisi" for track in songs), 23)

    def test_only_picked_artists_excludes_every_other_artist(self):
        for share in (0, 30):
            with self.subTest(share=share):
                songs, _, counts, _ = pick(["Eminem", "50 Cent"], only_picked=True, new_share=share)
                self.assertEqual({track["channel"] for track in songs}, {"Eminem", "50 Cent"})
                self.assertEqual(counts["known"] + counts["new"], len(songs))
        songs, _, _, _ = pick(only_picked=True, genres=["Jazz"], limit=20)
        self.assertGreater(len(songs), 0)

    def test_picked_artists_get_equal_shares_whatever_their_catalogue_size(self):
        from collections import Counter
        for share in (0, 30):
            with self.subTest(share=share):
                songs, _, _, _ = pick(["Eminem", "50 Cent"], only_picked=True, new_share=share, limit=20)
                counts = Counter(track["channel"] for track in songs)
                self.assertLessEqual(abs(counts["Eminem"] - counts["50 Cent"]), 2, counts)

    def test_songs_that_credit_a_picked_artist_second_or_in_another_genre_still_count(self):
        sisi = (tracks("Sisi", "Hip-hop", 3) + tracks("Beton.Hofi, Sisi", "Hip-hop", 4)
                + tracks("Mehringer feat. Sisi", "Pop", 5) + tracks("Sisi", "Pop", 2))
        for only in (True, False):
            with self.subTest(only_picked=only):
                songs, _, _, _ = pick(["Sisi"], only_picked=only, library=LIBRARY + sisi, limit=60)
                ids = {track["id"] for track in songs}
                self.assertTrue({track["id"] for track in sisi} <= ids or only is False and len(ids) > 0)
                if only:
                    self.assertEqual(ids, {track["id"] for track in sisi})

    def test_a_picked_artist_with_no_saved_songs_plays_from_extras(self):
        bubble = [dict(id=f"deezer:{i}", title=f"Song {i}", channel="Michael Bublé", saved=False, duration=200, _quick_play_language="en") for i in range(12)]
        for only in (True, False):
            with self.subTest(only_picked=only):
                songs, _, counts, _ = pick(["Michael Bublé"], only_picked=only, limit=20,
                                          extras=lambda _: (bubble + [dict(row, _quick_play_language="en") for row in tracks("Nas", "Hip-hop", 3)], True))
                self.assertEqual({track["channel"] for track in songs} - {"Nas"}, {"Michael Bublé"})
                self.assertGreaterEqual(sum(track["channel"] == "Michael Bublé" for track in songs), 12)
                if only:
                    self.assertEqual({track["channel"] for track in songs}, {"Michael Bublé"})

    def test_known_and_new_share_and_disabled_new_songs(self):
        for share in (20, 30, 45):
            with self.subTest(share=share):
                songs, _, counts, _ = pick(["Eminem", "50 Cent"], new_share=share)
                self.assertLessEqual(abs(counts["new"] - len(songs) * share / 100), 1)
                self.assertEqual(counts["known"] + counts["new"], len(songs))
        songs, _, counts, _ = pick(["Eminem", "50 Cent"], new_share=100, new_songs=False)
        self.assertEqual(counts["new"], 0)
        self.assertTrue(all(not track["new"] for track in songs))

    def test_genre_only_preview_keeps_known_songs_without_a_preferred_artist(self):
        songs, _, counts, _ = pick(genres=["Jazz"], limit=60, new_songs=False)
        self.assertEqual(len(songs), 60)
        self.assertEqual({track["genre"] for track in songs}, {"Jazz"})
        self.assertEqual(counts, {"known": 60, "new": 0})

    def test_history_default_uses_seed_artists_only_for_new_songs_when_requested(self):
        songs, style, _, _ = pick(new_artists=False)
        self.assertEqual(len(style), 1)
        self.assertEqual(genre_key(style[0]["genre"]), "hiphop")
        self.assertEqual({track["channel"] for track in songs if track["new"]}, {"Eminem", "50 Cent"})

    def test_history_default_mixes_other_artists_heard_often(self):
        # Owner, 8 Dec 2026: Quick play never moved past the artists it showed first.
        songs, _, counts, _ = pick(limit=40)
        known = [track["channel"] for track in songs if not track["new"]]
        others = sum(channel not in {"Eminem", "50 Cent"} for channel in known)
        self.assertGreaterEqual(others, .3 * counts["known"])
        self.assertGreaterEqual(len(known) - others, .6 * counts["known"] - 1)
        self.assertIn("Nas", {track["channel"] for track in songs[:10]})

    def near(self, library, played, **changes):
        """From my taste for somebody who mostly plays Eminem. `played` maps song ids to (completes, score)."""
        rows = {track["id"]: dict(plays=1, completes=1, score=3) for track in RAP[:40]}
        rows.update({ident: dict(plays=1, completes=done, score=score) for ident, (done, score) in played.items()})
        return quick_play_taste.pick(library, dict(recordings=rows, artists={"Eminem": {"plays": 40}}, genres={}), **{**dict(
            artists=[], reference_tracks=[], new_share=30, new_artists=True, new_songs=True, genres=[], languages=[], era=None,
            year=lambda _: None, artist_languages={}, exclude=[], seed=3, limit=40), **changes})[0]

    def test_my_taste_takes_new_artists_only_from_the_circle_of_the_own_ones(self):
        # 25 Dec 2026: somebody who plays Hungarian rap got Yello and Depeche Mode, because one rap song was tagged Electronic.
        stray = [dict(id="stray", channel="Eminem", genre="Electronic", saved=True)]
        guests = [dict(id="both", channel="Eminem, Dido", genre="Pop", saved=True)] + tracks("Dido", "Pop", 5)
        songs = self.near(RAP[:80] + stray + guests + tracks("Yello", "Electronic", 200) + RAP_FILL, {})
        self.assertEqual({track["channel"] for track in songs} - {"Eminem", "Eminem, Dido"}, {"Dido"})

    def test_my_taste_leaves_out_what_was_heard_once_or_skipped(self):
        carols, liked = tracks("Chris de Burgh", "Rock", 1), tracks("Nas", "Hip-hop", 6)
        played = {carols[0]["id"]: (1, 3), RAP[0]["id"]: (0, -1), **{track["id"]: (1, 3) for track in liked}}
        songs = self.near(RAP[:80] + carols + liked, played)
        self.assertNotIn(carols[0]["id"], {track["id"] for track in songs})
        self.assertNotIn(RAP[0]["id"], {track["id"] for track in songs})
        self.assertIn("Nas", {track["channel"] for track in songs}, "an artist heard several times is familiar")

    def test_my_taste_fills_a_short_queue_with_the_same_style_first(self):
        songs = self.near(RAP[:42] + JAZZ + RAP_FILL[:30], {}, exclude=[track["id"] for track in RAP[:36]])
        self.assertEqual(len(songs), 40)
        self.assertEqual(Counter(track["channel"] for track in songs), {"Eminem": 6, "Nas": 30, "Ella Fitzgerald": 4})

    def test_many_styles_keep_their_order_of_size(self):
        shares = quick_play_taste.style_weights({"rap": Counter(rap=80), **{str(n): Counter({n: 1}) for n in range(8)}})
        self.assertGreater(shares["rap"], .5)
        self.assertAlmostEqual(sum(shares.values()), 1)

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


class BatchTests(unittest.TestCase):
    def test_each_batch_keeps_its_own_artists_and_style(self):
        batches = [dict(artists=["Eminem"], new_share=0), dict(artists=["Ella Fitzgerald"], new_share=50)]
        meta = dict(year=lambda _: None, artist_languages={})
        selection = dict(genres=[], languages=[], era=None, exclude=[], seed=7)
        options = dict(reference_tracks=[], new_artists=False, new_songs=True, only_picked=True)
        songs, style, counts = quick_play_routes.pick_batches(LIBRARY, HISTORY, batches, selection, options, meta, 60)
        self.assertEqual(len(songs), 60)
        self.assertEqual(len({track["id"] for track in songs}), 60)
        by_batch = {index: {track["channel"] for track in songs if track["batch"] == index} for index in (0, 1)}
        self.assertEqual(by_batch, {0: {"Eminem"}, 1: {"Ella Fitzgerald"}})
        self.assertEqual({genre_key(row["genre"]) for row in style}, {"hiphop", "jazz"})
        self.assertEqual(counts["new"] + counts["known"], 60)
        self.assertTrue(all(not track["new"] for track in songs if track["batch"] == 0))
        self.assertTrue(all(left["channel"] != right["channel"] for left, right in zip(songs, songs[1:])))


class TasteRouteTests(Base):
    def test_old_shape_and_taste_fields(self):
        client, token = self.signed_in()
        legacy = self.post(client, token, "/api/quickplay", json={})
        taste = self.post(client, token, "/api/quickplay", json={"taste": True})
        self.assertEqual(legacy.status_code, 200)
        self.assertEqual(taste.status_code, 200)
        self.assertEqual(set(legacy.json), {"results", "total", "years_known", "library", "complete"})
        self.assertEqual(set(taste.json) - set(legacy.json), {"style", "counts"})

    def test_batches_are_validated_and_accepted(self):
        client, token = self.signed_in()
        good = self.post(client, token, "/api/quickplay", json={
            "taste": True, "limit": 20, "only_picked": True,
            "batches": [{"artists": ["A"], "new_share": 10}, {"artists": ["B"], "new_share": 0}]})
        self.assertEqual(good.status_code, 200)
        for bad in ([{"artists": "A"}], [{"artists": [], "new_share": 101}], [{"artists": [], "x": 1}], [{"artists": []}] * 5, "x"):
            self.assertEqual(self.post(client, token, "/api/quickplay", json={"taste": True, "batches": bad}).status_code, 400)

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
                        {"reference_tracks": [17]}, {"artists": ["Artist"] * 31},
                        {"limit": 0}, {"limit": 61}, {"limit": True}):
            with self.subTest(invalid=invalid):
                self.assertEqual(self.post(client, token, "/api/quickplay", json={"taste": True, **invalid}).status_code, 400)
        codes = [self.post(client, token, "/api/quickplay", json={"taste": i % 2 == 0}).status_code for i in range(61)]
        self.assertEqual(codes, [200] * 60 + [429])


class PreviewRouteTests(unittest.TestCase):
    def client(self, library, history):
        from threading import Lock

        app = Flask(__name__)

        @app.before_request
        def set_listener():
            g.user = "listener"

        quick_play_routes.register(app, lambda: library, mock.Mock(quick_play_summary=lambda *_: history),
                                   mock.Mock(year=lambda _: None), lambda **_: request.get_json(),
                                   lambda *_: True, Lock(), BadRequest)
        return app.test_client()

    def test_discovery_reads_cached_artist_even_when_another_needs_a_page(self):
        discovery = quick_play_discovery.Discovery()
        cached = [dict(id="deezer:1", channel="Cached", title="Fresh")]
        with mock.patch.object(quick_play_discovery.time, "monotonic", return_value=0), \
                mock.patch.object(quick_play_discovery.threading.Thread, "start") as start:
            discovery.pages[("cached", 0)] = (60, cached, True)
            self.assertEqual(discovery.cached(["Missing", "Cached"], extend=False), (cached, False, True))
            start.assert_not_called()
            self.assertEqual(discovery.cached(["Missing", "Cached"], extend=True), (cached, True, True))
            start.assert_called_once()

    def test_choices_expose_library_languages_and_filter_each_individually(self):
        labels = ("English", "Hungarian", "Spanish", "German", "Russian", "Cyrillic")
        titles = ("Paper Planes", "Szerelem és szív", "Contigo canción", "Ich und mein Herz",
                  "Ты моя любовь", "Дніпро")
        library = [dict(id=str(index), channel=name, title=title, genre="Pop")
                   for index, (name, title) in enumerate(zip(labels, titles))]
        inferred = quick_play.library_languages(library)
        self.assertEqual(inferred["spanish"], "es")
        self.assertEqual(set(inferred.values()), {"en", "hu", "es", "de", "ru", "other"})
        client = self.client(library, dict(recordings={}, artists={}, genres={}))
        choices = client.get("/api/quickplay/choices?include=languages").json
        self.assertEqual(choices["languages"], ["de", "en", "es", "hu", "other", "ru"])
        for language, artist in (("ru", "Russian"), ("es", "Spanish"), ("other", "Cyrillic")):
            response = client.post("/api/quickplay", json={"taste": True, "limit": 60, "genres": ["Pop"],
                                                          "languages": [language]})
            self.assertEqual([song["channel"] for song in response.json["results"]], [artist])

    def test_preview_serves_library_first_then_reads_bounded_cached_pages(self):
        library = [{**track, "title": f"Saved {index}"} for index, track in enumerate(tracks("Artist", "Rock", 20))]
        history = dict(recordings={track["id"]: {} for track in library}, artists={}, genres={})
        client = self.client(library, history)
        payload = {"taste": True, "limit": 60, "artists": ["Artist"], "not_on_server": True, "new_share": 70}
        jobs, paths = [], []

        def read(path):
            paths.append(path)
            if path.startswith("search/"):
                return {"data": [{"name": "Artist", "id": 23}]}
            offset = 30 if "index=30" in path else 0
            return {"data": [{"id": index + 1, "title": f"Fresh {index}", "artist": {"name": "Artist"}}
                             for index in range(offset, offset + 30)]}

        with mock.patch.object(quick_play_discovery.threading.Thread, "start", lambda thread: jobs.append(thread)), \
                mock.patch("music_web.listening.similar_songs._deezer", side_effect=lambda path, **_: read(path)):
            first = client.post("/api/quickplay", json=payload).json
            self.assertEqual({track["id"] for track in first["results"]}, {track["id"] for track in library})
            self.assertTrue(first["pending"])
            self.assertEqual(paths, [])
            self.assertEqual(client.post("/api/quickplay", json=payload).json, first)
            self.assertEqual(len(jobs), 1)
            jobs.pop().run()

            second = client.post("/api/quickplay", json=payload).json
            self.assertEqual(second["total"], 50)
            self.assertTrue(second["pending"])
            self.assertEqual(len(jobs), 1)
            jobs.pop().run()

            final = client.post("/api/quickplay", json=payload).json
            self.assertEqual(final["total"], 60)
            self.assertFalse(final["pending"])
            self.assertEqual(final["counts"], {"known": 18, "new": 42})
            self.assertEqual(client.post("/api/quickplay", json=payload).json, final)
            self.assertEqual(jobs, [])
            self.assertEqual(paths, ["search/artist?q=Artist&limit=10", "artist/23/top?limit=30",
                                     "search/artist?q=Artist&limit=10", "artist/23/top?limit=30&index=30"])
