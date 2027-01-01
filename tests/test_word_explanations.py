"""Wordle explanation routes with local dates, translations and source fixtures."""
from contextlib import closing
from datetime import timedelta
from io import BytesIO
import json
from pathlib import Path
from shutil import which
import struct
from subprocess import CalledProcessError, TimeoutExpired, run
from threading import Event
from time import monotonic, sleep
from unittest import skipUnless
from unittest.mock import Mock, patch
from urllib.parse import quote
from urllib.error import HTTPError
import zlib

from music_web.wordgame import word_explanations as explanations
from music_web.wordgame import wiktionary_hu
from music_web.wordgame import wordle
from music_web.http_limits import WORDLE_PICTURE_LIMIT
from tests import test_wordle
from tests.test_music_web import Base


DAY = test_wordle.DAY
OLD = DAY - timedelta(days=1)
EXPLANATION = "/api/wordle/explanation"
PICTURE = EXPLANATION + "/picture/"
OVERRIDES = "/api/wordle/overrides"
THUMBNAIL = "https://upload.wikimedia.org/wikipedia/commons/thumb/fruit.png"


def png(width=1, height=1):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    header = struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0)
    pixels = (b"\x00" + b"\xaa" * width) * height
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(pixels))
            + chunk(b"IEND", b""))


def dictionary(part, *definitions):
    return [{"phonetics": [{"text": "/test/"}], "meanings": [
        {"partOfSpeech": part, "definitions": [{"definition": definition} for definition in definitions]}
    ]}]


class WordExplanationTests(Base):
    selected = test_wordle.DailyWordTests.selected
    guess = test_wordle.DailyWordTests.guess
    administrator = test_wordle.ChosenWordTests.administrator

    def setUp(self):
        self.sources = {}
        self.hungarian = {}
        self.wiktionary = Mock(side_effect=lambda url, limit: json.dumps({"query": {"pages": [
            {"title": title, "revisions": [{"slots": {"main": {"content": text}}}]}
            for title, text in self.hungarian.items() if quote(title) in url]}}).encode("utf-8"))
        self.fetcher = Mock(side_effect=self.fetch)
        self.answers = {DAY: "apple", OLD: "apple"}
        self.extra = {
            "FAMILY_PROFILES": True,
            "ADMIN_USERS": ["sample-a"],
            "WORDLE_DAILY_ANSWER": lambda day: self.answers[day],
            "WORDLE_EXPLANATION_FETCH": self.fetcher,
            "WORDLE_TRANSLATOR": "translator-python",
            "WORDLE_HUNGARIAN_FETCH": self.wiktionary,
        }
        super().setUp()
        self.day = self.enterContext(patch.object(wordle, "current_day", return_value=DAY))
        self.enterContext(patch.object(explanations, "sleep"))
        self.translate = self.enterContext(patch.object(explanations.subprocess, "run"))
        self.translate.return_value.stdout = "Egy gyümölcs."

    def fetch(self, url, limit):
        value = self.sources[url]
        if isinstance(value, Exception):
            raise value
        if callable(value):
            value = value()
        return value if isinstance(value, bytes) else json.dumps(value).encode("utf-8")

    def explain(self, client, day=OLD):
        return self.go(client, "GET", f"{EXPLANATION}?date={day.isoformat()}")

    def ready(self, client, day=OLD):
        deadline = monotonic() + 4
        while monotonic() < deadline:
            response = self.explain(client, day)
            self.assertEqual(response.status_code, 200)
            if not response.json["pending"]:
                return response.json
            sleep(0.01)
        self.fail("Explanation did not complete")

    def put(self, client, token, **fields):
        return self.go(client, "PUT", OVERRIDES, headers={"X-CSRFToken": token}, json=fields)

    def upload(self, client, token, day, data):
        return self.go(client, "PUT", f"{OVERRIDES}/picture?date={day}", headers={"X-CSRFToken": token},
                       data=data, content_type="image/png")

    def apple_picture(self):
        self.sources.update({
            explanations.DICTIONARY + "apple": dictionary("noun", "A common, round fruit.", "A tree.",
                                                          "A kind of fruit.", "A fourth definition."),
            explanations.WIKIPEDIA + "apple": {"type": "standard", "thumbnail": {"source": THUMBNAIL}},
            THUMBNAIL: png(),
        })

    def test_current_day_requires_own_win_or_loss_and_fetches_once_the_viewer_finishes(self):
        self.apple_picture()
        player, token = self.selected("sample-b")
        other, other_token = self.administrator()
        self.assertEqual(self.explain(self.app.test_client(), DAY).status_code, 401)
        denied = self.explain(player, DAY)
        self.assertEqual((denied.status_code, denied.mimetype), (403, "text/plain"))
        self.assertNotIn(b"apple", denied.data)
        self.assertTrue(denied.cache_control.no_store)
        self.assertEqual(self.go(player, "GET", EXPLANATION + "?date=20261121").status_code, 400)
        self.assertEqual(self.go(player, "GET", PICTURE + "apple.jpg").status_code, 404)
        self.assertEqual(self.guess(player, token, "apple", count=0).json["status"], "won")
        self.assertEqual(self.explain(other, DAY).status_code, 403)
        finished = self.explain(player, DAY).json
        self.assertEqual(finished["word"], "apple")
        self.assertEqual(self.explain(player, DAY + timedelta(days=1)).status_code, 403)
        self.assertEqual(self.ready(player, DAY)["word"], "apple")
        self.assertEqual(self.fetcher.call_count, 3)

        for count, guess in enumerate(("about", "above", "acorn", "actor", "acute", "adapt")):
            result = self.guess(other, other_token, guess, count=count)
        self.assertEqual(result.json["status"], "lost")
        self.assertEqual(self.ready(other, DAY)["word"], "apple")
        self.assertEqual(self.fetcher.call_count, 3)

    def test_pending_deduplicates_and_completed_cache_survives_a_new_instance(self):
        self.apple_picture()
        player, _ = self.selected("sample-b")
        entered, release = Event(), Event()
        self.addCleanup(release.set)
        source = explanations.DICTIONARY + "apple"
        reply = self.sources[source]

        def stalled():
            entered.set()
            release.wait(4)
            return reply

        self.sources[source] = stalled
        first = self.explain(player)
        self.assertEqual((first.status_code, first.json["pending"], first.json["meanings"]), (200, True, []))
        self.assertTrue(entered.wait(4))
        self.assertTrue(self.explain(player).json["pending"])
        self.fetcher.assert_called_once()
        release.set()

        result = self.ready(player)
        self.assertEqual(result["phonetic"], "/test/")
        self.assertEqual(len(result["meanings"]), 3)
        self.assertEqual(result["meanings"][0], {"part_of_speech": "noun", "definition_en": "A common, round fruit.",
                                               "definition_hu": "Egy gyümölcs."})
        self.assertEqual(self.explain(player).json, result)
        reopened = explanations.Explanations(self.settings, self.fetcher, self.app.logger)
        self.assertEqual(reopened.get("apple", True)["meanings"], result["meanings"])
        self.assertEqual(self.fetcher.call_count, 3)
        url = result["picture"]["url"]
        self.assertEqual(url, PICTURE + "apple.jpg")
        self.assertEqual(result["picture"]["credit"], "Image: Wikipedia")
        self.assertEqual(self.go(self.app.test_client(), "GET", url).status_code, 401)
        photo = self.go(player, "GET", url)
        self.assertTrue(photo.cache_control.private)
        self.assertEqual(photo.cache_control.max_age, 30 * 86400)
        self.assertIn("Cookie", photo.vary)
        self.assertEqual(photo.data, reopened.cached_picture("apple")[0])
        self.assertEqual(self.go(player, "GET", url, headers={"If-None-Match": photo.headers["ETag"]}).status_code, 304)

    def test_free_play_word_meaning_and_picture_need_no_finished_day_but_only_answer_words(self):
        from music_web.wordgame import wordle_rules
        player, _ = self.selected("sample-b")
        word = "apple" if "apple" in wordle_rules.words("answers") else wordle_rules.words("answers")[0]
        self.sources.update({
            explanations.DICTIONARY + word: dictionary("noun", "A common, round fruit."),
            explanations.WIKIPEDIA + word: {"type": "standard", "thumbnail": {"source": THUMBNAIL}},
            THUMBNAIL: png(),
        })
        url = f"{EXPLANATION}/word?word={word}"
        self.assertEqual(self.go(self.app.test_client(), "GET", url).status_code, 401)
        for bad in ("zzzzz", "abc", "APPLE", ""):
            self.assertEqual(self.go(player, "GET", f"{EXPLANATION}/word?word={bad}").status_code, 400, bad)
        deadline = monotonic() + 4
        result = self.go(player, "GET", url).json
        while result["pending"] and monotonic() < deadline:
            sleep(0.01)
            result = self.go(player, "GET", url).json
        self.assertEqual((result["word"], result["date"], result["pending"]), (word, "practice", False))
        self.assertEqual(result["meanings"][0]["definition_en"], "A common, round fruit.")
        self.assertEqual(result["picture"]["url"], PICTURE + word + ".jpg")
        self.assertEqual(self.go(player, "GET", result["picture"]["url"]).status_code, 200)

    def test_extra_hard_words_have_a_word_page_too(self):
        # 29 Dec 2026: a rare word can be the answer in free play, so its page opens like any other.
        from music_web.wordgame import wordle_rules
        player, _ = self.selected("sample-b")
        rare = sorted(wordle_rules.hard_answers() - set(wordle_rules.words("answers")) - wordle_rules.accepted_guesses())[0]
        self.assertEqual(self.go(player, "GET", f"{EXPLANATION}/word?word={rare}").status_code, 200)
        self.assertEqual(self.go(player, "GET", f"{EXPLANATION}/word?word=offic").status_code, 400)

    def test_picture_requires_tangible_noun_standard_summary_and_safe_thumbnail(self):
        player, _ = self.selected("sample-b")
        cases = (
            ("worth", "noun", "The value of a thing.", "standard", THUMBNAIL, False),
            ("about", "adverb", "Approximately.", "standard", THUMBNAIL, False),
            ("trust", "noun", "A legal instrument.", "standard", THUMBNAIL, False),
            ("crane", "noun", "A large bird.", "disambiguation", THUMBNAIL, True),
            ("peach", "noun", "A sweet fruit.", "standard", None, True),
            ("lemon", "noun", "A yellow fruit.", "standard", "https://private.example/photo.jpg", True),
            ("berry", "noun", "A soft fruit.", "standard", THUMBNAIL + "?large", True),
            ("quilt", "noun", "A padded fabric.", "standard", THUMBNAIL, True),
        )
        self.sources[THUMBNAIL] = b"<html>an invalid image</html>"
        self.sources[THUMBNAIL + "?large"] = png() + b"x" * explanations.THUMBNAIL_LIMIT
        for index, (word, part, definition, kind, url, uses_wiki) in enumerate(cases):
            with self.subTest(word=word):
                day = OLD - timedelta(days=index)
                self.answers[day] = word
                self.sources[explanations.DICTIONARY + word] = dictionary(part, definition)
                wiki = explanations.WIKIPEDIA + word
                self.sources[wiki] = {"type": kind, "thumbnail": {"source": url} if url else None}
                self.fetcher.reset_mock()
                self.assertIsNone(self.ready(player, day)["picture"])
                self.assertEqual(wiki in [call.args[0] for call in self.fetcher.call_args_list], uses_wiki)
        self.assertEqual(self.fetcher.call_args.args, (THUMBNAIL, explanations.THUMBNAIL_LIMIT))

    def test_missing_source_retries_after_one_day_and_wiktionary_is_credited(self):
        player, _ = self.selected("sample-b")
        primary, fallback = explanations.DICTIONARY + "apple", explanations.WIKTIONARY + "apple"
        self.sources.update({url: HTTPError(url, 404, "Missing", {}, None) for url in (primary, fallback)})
        clock = self.enterContext(patch.object(explanations, "time", return_value=100_000))
        self.assertEqual(self.ready(player)["meanings"], [])
        self.assertEqual(self.explain(player).json["meanings"], [])
        clock.return_value += explanations.RETRY_SECONDS - 1
        self.assertFalse(self.explain(player).json["pending"])
        self.assertEqual(self.fetcher.call_count, 2)
        self.translate.assert_not_called()

        clock.return_value += 1
        self.sources[fallback] = {"en": [{"partOfSpeech": "verb", "definitions": [
            {"definition": "To <a>change</a> &amp; grow."},
        ]}]}
        result = self.ready(player)
        self.assertEqual(result["credit"], "Wiktionary")
        self.assertEqual(result["meanings"][0]["definition_en"], "To change & grow.")
        self.assertEqual(self.fetcher.call_count, 4)

    def test_thumbnail_failure_retries_without_refetching_meanings(self):
        self.apple_picture()
        player, _ = self.selected("sample-b")
        image = self.sources[THUMBNAIL]
        self.sources[THUMBNAIL] = HTTPError(THUMBNAIL, 503, "Unavailable", {}, None)
        clock = self.enterContext(patch.object(explanations, "time", return_value=100_000))
        before = self.ready(player)
        self.assertIsNone(before["picture"])
        self.assertEqual(self.explain(player).json, before)
        self.assertEqual(self.fetcher.call_count, 3)
        self.fetcher.reset_mock()
        self.translate.reset_mock()

        clock.return_value += explanations.RETRY_SECONDS
        self.sources[THUMBNAIL] = image
        after = self.ready(player)
        self.assertIsNotNone(after["picture"])
        self.assertEqual(after["meanings"], before["meanings"])
        self.assertEqual(self.fetcher.call_count, 2)
        self.translate.assert_not_called()

    def test_hungarian_words_come_from_english_translation_tables(self):
        player, _ = self.selected("sample-b")
        self.apple_picture()
        self.hungarian["apple"] = ("==English==\n===Noun===\n====Translations====\n* Hungarian: {{t+|hu|alma}}, "
                                   "{{t|hu|almafa}}\n* German: {{t+|de|Apfel}}\n----\n==French==\n* {{t|hu|nem}}")
        result = self.ready(player)
        self.assertEqual(result["hungarian"], ["alma", "almafa"])

    def test_saved_entries_get_hungarian_words_and_keep_their_picture(self):
        player, _ = self.selected("sample-b")
        self.apple_picture()
        with patch.object(wiktionary_hu, "hungarian_words", return_value=[]):
            first = self.ready(player)
        legacy = dict(first)
        store = explanations.Explanations(self.settings, self.fetcher, self.app.logger)
        payload = {key: first[key] for key in ("phonetic", "meanings", "picture")}
        with closing(store.connect()) as db, db:
            db.execute("UPDATE explanation SET payload = ? WHERE word = 'apple'", (json.dumps(payload),))
        picture = store.cached_picture("apple")[0]
        self.hungarian["apple/translations"] = "{{trans-top|fruit}}\n* Hungarian: {{t+|hu|alma}}"
        self.assertEqual(self.explain(player).json["meanings"], legacy["meanings"])
        deadline = monotonic() + 4
        while monotonic() < deadline and "hungarian" not in self.explain(player).json:
            sleep(0.01)
        self.assertEqual(self.explain(player).json["hungarian"], ["alma"])
        self.assertEqual(store.cached_picture("apple")[0], picture)

    def test_hungarian_wiktionary_fallback_reads_only_the_english_entry(self):
        page = "{{engfn}}\n# [[polgármester]]; [[elöljáró]]\n{{engl}}\n\n{{espmell}}\n# [[nagyobb]]"
        self.assertEqual(wiktionary_hu.from_hungarian(page), ["polgármester", "elöljáró"])
        self.assertEqual(wiktionary_hu.clean("alkalmazási [[terület]] (''informatika'')"), "alkalmazási terület")

    def test_translator_failure_keeps_english_and_caches_result(self):
        player, _ = self.selected("sample-b")
        self.sources[explanations.DICTIONARY + "apple"] = dictionary("verb", "First definition.", "Second definition.")
        self.translate.side_effect = [TimeoutExpired("translator", 20), CalledProcessError(1, "translator")]
        result = self.ready(player)
        self.assertEqual([row["definition_en"] for row in result["meanings"]], ["First definition.", "Second definition."])
        self.assertEqual([row["definition_hu"] for row in result["meanings"]], [None, None])
        self.assertEqual(self.explain(player).json, result)
        self.assertEqual(self.translate.call_count, 2)
        for call in self.translate.call_args_list:
            self.assertEqual(call.args[0], ["translator-python", str(explanations.TRANSLATE_SCRIPT)])
            self.assertLessEqual(call.kwargs["timeout"], 20)
        self.fetcher.assert_called_once()

    def test_special_text_picture_and_plain_legacy_override_stay_offline(self):
        admin, token = self.administrator()
        player, player_token = self.selected("sample-b")
        folder = Path(self.ws) / ".wordle-pictures"
        folder.mkdir()
        (folder / "lunda.png").write_bytes(png())
        self.assertEqual(self.put(player, player_token, date=DAY.isoformat(), word="lunda").status_code, 403)
        for bad in ({"picture": "../lunda.png"}, {"picture": "absent.png"}, {"meaning_en": "x" * 401}):
            self.assertEqual(self.put(admin, token, date=DAY.isoformat(), word="lunda", **bad).status_code, 400)
        details = dict(word="lunda", meaning_en="A family word.", meaning_hu="Családi szó.",
                       phonetic="/lunda/", picture="lunda.png")
        self.assertEqual(self.put(admin, token, date=DAY.isoformat(), **details).json["overrides"], {DAY.isoformat(): details})
        legacy_day = DAY + timedelta(days=1)
        self.assertEqual(self.put(admin, token, date=legacy_day.isoformat(), word="lunda").status_code, 200)
        guessable_url = PICTURE + f"lunda.jpg?date={DAY}"
        self.assertEqual(self.go(player, "GET", guessable_url).status_code, 404)
        self.assertEqual(self.guess(player, player_token, "lunda", count=0).json["status"], "won")
        result = self.explain(player, DAY).json
        self.assertEqual((result["word"], result["special"], result["pending"], result["phonetic"]),
                         ("lunda", True, False, "/lunda/"))
        self.assertEqual(result["meanings"], [dict(part_of_speech="", definition_en=details["meaning_en"],
                                                  definition_hu=details["meaning_hu"])])
        self.assertEqual(result["picture"]["url"], guessable_url)
        other = self.go(admin, "GET", guessable_url)
        self.assertEqual(other.status_code, 404)
        self.assertTrue(other.cache_control.no_store)
        photo = self.go(player, "GET", guessable_url)
        self.assertEqual((photo.mimetype, photo.data), ("image/png", png()))
        self.day.return_value = DAY + timedelta(days=2)
        legacy = self.explain(admin, legacy_day).json
        self.assertEqual((legacy["word"], legacy["special"], legacy["meanings"], legacy["picture"]),
                         ("lunda", True, [], None))
        self.assertEqual(self.go(admin, "GET", guessable_url).status_code, 200)
        self.fetcher.assert_not_called()
        self.translate.assert_not_called()

    def test_admin_picture_upload_boundaries_and_resize(self):
        admin, token = self.administrator()
        player, player_token = self.selected("sample-b")
        self.assertEqual(self.upload(player, player_token, DAY, png()).status_code, 403)
        self.assertEqual(self.upload(admin, token, OLD, png()).status_code, 400)
        self.assertEqual(self.upload(admin, token, DAY, b"not a picture").status_code, 400)
        self.assertEqual(self.upload(admin, token, DAY, b"x" * (WORDLE_PICTURE_LIMIT + 1)).status_code, 413)
        if explanations.Image is None:
            self.translate.side_effect = FileNotFoundError
            self.assertEqual(self.upload(admin, token, DAY, png()).status_code, 503)
            return
        uploaded = self.upload(admin, token, DAY, png(1000, 700))
        self.assertEqual(uploaded.status_code, 200)
        filename = uploaded.json["picture"]
        self.assertRegex(filename, rf"^{DAY}-[0-9a-f]{{8}}\.jpg$")
        self.assertEqual(self.put(admin, token, date=DAY.isoformat(), word="lunda", picture=filename).status_code, 200)
        self.assertEqual(self.guess(player, player_token, "lunda", count=0).json["status"], "won")
        photo = self.go(player, "GET", self.explain(player, DAY).json["picture"]["url"])
        with explanations.Image.open(BytesIO(photo.data)) as image:
            self.assertEqual((image.format, image.size), ("JPEG", (640, 448)))
        self.assertEqual(self.upload(admin, token, DAY, png()).status_code, 409)

    @skipUnless(which("ffmpeg"), "FFmpeg is unavailable")
    def test_picture_upload_resizes_with_ffmpeg_when_pillow_is_missing(self):
        admin, token = self.administrator()
        self.translate.side_effect = run
        image_library = explanations.Image
        with patch.object(explanations, "Image", None):
            response = self.upload(admin, token, DAY, png(1000, 700))
        self.assertEqual(response.status_code, 200, response.json)
        image = (Path(self.ws) / ".wordle-pictures" / response.json["picture"]).read_bytes()
        self.assertEqual(explanations.image_type(image), "image/jpeg")
        if image_library:
            with image_library.open(BytesIO(image)) as resized:
                self.assertEqual(resized.size, (640, 448))
