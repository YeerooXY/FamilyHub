"""The words each player has guessed, as a collection (owner, 17 Dec 2026)."""
from unittest.mock import patch

import music_web
from music_web.wordgame import wordle, wordle_collection, wordle_rules
from tests import test_wordle
from tests.test_music_web import Base

DAY = test_wordle.DAY
COLLECTION = "/api/wordle/collection"


class GuessedWordsTests(Base):
    extra = test_wordle.DailyWordTests.extra
    selected = test_wordle.DailyWordTests.selected
    guess = test_wordle.DailyWordTests.guess

    def setUp(self):
        super().setUp()
        self.day = self.enterContext(patch.object(wordle, "current_day", return_value=DAY))

    def practice(self, client, token, word, guesses, game):
        response = self.post(client, token, "/api/wordle/practice-review",
                             json={"word": word, "guesses": guesses, "game": game})
        self.assertEqual(response.status_code, 200)

    def test_daily_and_free_play_guesses_collect_once_each_in_the_order_found(self):
        a, token = self.selected("sample-a")
        self.assertEqual(self.go(a, "GET", COLLECTION).json["words"], [])
        self.guess(a, token, "alley")
        self.assertEqual(self.guess(a, token, "zzzzz").status_code, 400)
        answers = wordle_rules.words("answers")
        self.practice(a, token, answers[0], ["alley", "crane", answers[0]], "a" * 32)
        found = self.go(a, "GET", COLLECTION).json
        self.assertEqual(found["words"][:1], ["alley"], "the daily guess came first")
        self.assertEqual(sorted(found["words"]), sorted({"alley", "crane", answers[0]}))
        self.assertEqual(found["count"], len(found["words"]))
        self.assertGreater(found["total"], 10000)
        b, other = self.selected("sample-b")
        self.guess(b, other, "crane")
        self.guess(b, other, "pride")
        self.assertEqual(self.go(b, "GET", COLLECTION).json["words"], ["crane", "pride"], "each player has their own")
        self.assertEqual(self.go(b, "GET", COLLECTION).json["family"], len({"alley", "crane", answers[0], "pride"}))

    def test_a_word_dropped_from_the_list_stops_counting_and_returns_with_it(self):
        a, token = self.selected("sample-a")
        self.guess(a, token, "alley")
        self.guess(a, token, "crane")
        smaller = wordle_rules.allowed_guesses() - {"crane"}
        with patch.object(wordle_collection, "allowed_guesses", return_value=smaller), \
                patch.object(wordle_collection, "words", return_value=()):
            found = self.go(a, "GET", COLLECTION).json
            self.assertEqual((found["words"], found["count"], found["family"]), (["alley"], 1, 1))
        self.assertEqual(self.go(a, "GET", COLLECTION).json["words"], ["alley", "crane"])

    def test_the_collection_is_rebuilt_from_saved_games_after_a_restart(self):
        a, token = self.selected("sample-a")
        self.guess(a, token, "alley")
        self.practice(a, token, wordle_rules.words("answers")[0], [wordle_rules.words("answers")[0]], "b" * 32)
        before = self.go(a, "GET", COLLECTION).json
        self.app = music_web.create_app(self.settings)
        a, _ = self.selected("sample-a")
        self.assertEqual(self.go(a, "GET", COLLECTION).json, before)

    def test_a_special_day_word_counts_once_that_day_is_over(self):
        a, token = self.selected("sample-a")
        with patch.object(wordle.WordPuzzles, "overrides", return_value={DAY.isoformat(): "pigon"}):
            self.guess(a, token, "pigon")
        self.assertNotIn("pigon", self.go(a, "GET", COLLECTION).json["words"], "today's answer stays out")
        self.day.return_value = DAY + test_wordle.timedelta(days=1)
        self.assertIn("pigon", self.go(a, "GET", COLLECTION).json["words"])
