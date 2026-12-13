"""Songs that sat in review for weeks (13 Dec 2026): Cyrillic titles, producer credits, music-video lengths and
uploads YouTube refuses."""
import tempfile
import threading
import unittest
from music_web.playlist.playlist_preparation import PlaylistPreparation
from music_web.playlist.playlists import (PlaylistStore, forget_source, preferred_match, rank_matches, source_tier,
                                          unusable_source)

PID = "p" * 22


def upload(source, title, channel, duration, **extra):
    return dict(id=source, url="https://www.youtube.com/watch?v=" + source, title=title, channel=channel,
                duration=duration, **extra)


class CyrillicTitleTests(unittest.TestCase):
    def test_kino_matches_its_cyrillic_channel(self):
        track = dict(title="Последний герой", artist="Kino", duration=184)
        official = upload("ufNgB0POzzY", "Последний герой", "Группа КИНО", 185)
        other = upload("v1Or5hu2xik", "Последний герой", "Группа КИНО", 134)
        ranked = rank_matches(track, [other, official])
        self.assertEqual(preferred_match(ranked)["id"], "ufNgB0POzzY")
        self.assertEqual(source_tier(official, "Kino"), 2)
        self.assertFalse(next(row for row in ranked if row["id"] == "v1Or5hu2xik")["recommended"])

    def test_different_cyrillic_song_does_not_match(self):
        track = dict(title="Дерево", artist="Kino", duration=104)
        self.assertFalse(rank_matches(track, [upload("C54xH4Ap0r0", "Троллейбус", "Группа КИНО", 104)])[0]["recommended"])

    def test_accented_latin_titles_still_match(self):
        track = dict(title="Boldogok vagyunk-e", artist="Solére", duration=182)
        row = upload("jmCg7YxzI-k", "Solére - Boldogok vagyunk-e (Official Visualiser)", "Solére", 186)
        self.assertTrue(rank_matches(track, [row])[0]["recommended"])
        track = dict(title="DOMINATION", artist="HOLY PRIEST, Rekkt", duration=168)
        row = upload("LzR9r_-04KI", "Holy Priest & Rekkt - DOMINATION (Official Musicvideo)", "HOLY PRIEST", 175)
        self.assertTrue(rank_matches(track, [row])[0]["recommended"])


class ProducerCreditTests(unittest.TestCase):
    def test_producer_credit_after_the_title_is_ignored(self):
        track = dict(title="Amikor Feladtam", artist="Krúbi, BEATó", duration=223)
        video = upload("kMmZ00Wtip0", "Krúbi - Amikor Feladtam // prod. BEATó & Krúbi (Official Music Video)", "Krúbi", 223)
        others = [upload(f"o{i}", f"Song {i}", "Krúbi - Topic", 223, kind="topic") for i in range(6)]
        self.assertEqual(preferred_match(rank_matches(track, others + [video]))["id"], "kMmZ00Wtip0")
        for title in ("Amikor Feladtam (prod. BEATó)", "Amikor Feladtam prod. by BEATó"):
            self.assertTrue(rank_matches(track, [dict(video, title=title)])[0]["recommended"], title)

    def test_words_that_only_start_with_prod_stay(self):
        track = dict(title="Product", artist="Artist", duration=200)
        self.assertFalse(rank_matches(track, [upload("a", "Artist - Prodigy", "Artist", 200)])[0]["recommended"])


class MusicVideoLengthTests(unittest.TestCase):
    track = dict(title="Szia", artist="Sisi", duration=148)

    def test_artists_own_video_may_run_longer(self):
        video = upload("5v6QlnZtY7w", "Sisi - Szia (Official Music Video)", "Sisi", 195)
        self.assertTrue(rank_matches(self.track, [video])[0]["recommended"])

    def test_loose_length_needs_the_artists_channel_and_a_sane_ratio(self):
        for row in (upload("a", "Sisi - Szia", "Random Uploads", 195),       # not the artist's channel
                    upload("b", "Sisi - Szia (Official Music Video)", "Sisi", 230),  # far too long
                    upload("c", "Sisi - Szia (Official Music Video)", "Sisi", 110),  # far too short
                    upload("d", "Sisi - Szia (Live)", "Sisi", 160)):        # another version
            self.assertFalse(rank_matches(self.track, [row])[0]["recommended"], row["id"])

    def test_studio_upload_of_the_right_length_still_wins(self):
        video = upload("v", "Sisi - Szia (Official Music Video)", "Sisi", 195)
        topic = upload("t", "Szia", "Sisi - Topic", 148, kind="topic")
        self.assertEqual(preferred_match(rank_matches(self.track, [video, topic]))["id"], "t")


class UnusableSourceTests(unittest.TestCase):
    def test_reasons(self):
        self.assertTrue(unusable_source("yt-dlp download failed: ERROR: [youtube] 8YrPnXohD0Q: Sign in to confirm your age."))
        self.assertTrue(unusable_source("ERROR: [youtube] x: Video unavailable. This video has been removed"))
        self.assertTrue(unusable_source(RuntimeError("Private video")))
        self.assertFalse(unusable_source("Sign in to confirm you're not a bot"))
        self.assertFalse(unusable_source("HTTP Error 503"))
        self.assertFalse(unusable_source(None))

    def test_forget_source_keeps_a_list(self):
        track = dict(source_id="a", match=dict(id="a"))
        forget_source(track)
        track.update(match=dict(id="b"))
        forget_source(track)
        self.assertEqual(track, dict(failed_sources=["a", "b"]))

    def test_backlog_moves_on_from_a_refused_upload(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        store = PlaylistStore(folder.name)
        song = dict(title="Baszok Rátok", artist="Sisi", duration=210, spotify_uri="spotify:track:x", state="review",
                    candidates=[upload("8YrPnXohD0Q", "Baszok Rátok", "Sisi - Topic", 211, kind="topic"),
                                upload("5unAFKQaHag", "SiSi x Krúbi - Baszok Rátok", "Kriszitán", 209)])
        store.save("alex", dict(id=PID, name="List", revision=1, tracks=[song]))
        seen = []

        def match(owner, track, _progress):
            failed = set(track.get("failed_sources") or ())
            ranked = rank_matches(track, [row for row in track["candidates"] if row["id"] not in failed])
            seen.append(preferred_match(ranked)["id"])
            return preferred_match(ranked)

        jobs = []
        coordinator = PlaylistPreparation(store, threading.RLock(), lambda *_: None, match)
        store.changed = coordinator.backlog_changed
        acquire = lambda *_: jobs.append({"state": "running"}) or jobs[-1]
        resolve = lambda *_: None
        self.assertTrue(coordinator.sweep(["alex"], lambda: True, acquire, resolve, refresh=True))
        jobs[0].update(state="error", source_unavailable=True)
        coordinator.sweep(["alex"], lambda: True, acquire, resolve)
        saved = store.read("alex", PID)["tracks"][0]
        self.assertEqual(saved["failed_sources"], ["8YrPnXohD0Q"])
        self.assertNotIn("source_id", saved)
        saved.pop("backlog_retry")
        store.save("alex", dict(store.read("alex", PID), tracks=[saved]))
        coordinator.sweep(["alex"], lambda: True, acquire, resolve, refresh=True)
        self.assertEqual(seen, ["8YrPnXohD0Q", "5unAFKQaHag"])


if __name__ == "__main__":
    unittest.main()
