"""Past daily words and the family's results on each day (Wordle results screen, 11 Dec 2026)."""
from datetime import timedelta
from unittest.mock import patch

from music_web.wordgame import wordle
from tests import test_wordle
from tests.test_music_web import Base

DAY = test_wordle.DAY
HISTORY = "/api/wordle/history"
FAMILY = "/api/wordle/family"


class WordleHistoryTests(Base):
    extra = test_wordle.DailyWordTests.extra
    selected = test_wordle.DailyWordTests.selected
    guess = test_wordle.DailyWordTests.guess

    def setUp(self):
        super().setUp()
        self.day = self.enterContext(patch.object(wordle, "current_day", return_value=DAY))

    def test_today_is_listed_only_after_the_viewer_finishes(self):
        a, token = self.selected("sample-a")
        b, other = self.selected("sample-b")
        self.guess(a, token, "alley")
        self.assertEqual(self.go(a, "GET", HISTORY).json, {"days": [], "more": False})
        self.guess(a, token, "apple")
        days = self.go(a, "GET", HISTORY).json["days"]
        self.assertEqual([(row["date"], row["word"]) for row in days], [(DAY.isoformat(), "APPLE")])
        self.assertEqual(days[0]["you"], {"id": "sample-a", "name": days[0]["you"]["name"], "status": "won", "guesses": 2})
        self.assertEqual(self.go(b, "GET", HISTORY).json["days"], [], "b has not finished today")
        self.guess(b, other, "alley")
        self.assertEqual([row["id"] for row in self.go(a, "GET", HISTORY).json["days"][0]["family"]], ["sample-a"],
                         "an unfinished board stays out of today's list")

    def test_past_days_show_every_board_and_the_word(self):
        a, token = self.selected("sample-a")
        b, other = self.selected("sample-b")
        self.guess(a, token, "apple")
        self.guess(b, other, "alley")
        self.day.return_value = DAY + timedelta(days=1)
        self.assertEqual(self.go(b, "GET", HISTORY).json["days"], [], "b can still finish the word, so its answer stays hidden")
        days = self.go(a, "GET", HISTORY).json["days"]
        self.assertEqual(days[0]["date"], DAY.isoformat())
        self.assertEqual([(row["id"], row["status"]) for row in days[0]["family"]], [("sample-a", "won"), ("sample-b", "playing")])
        past = self.go(b, "GET", FAMILY + "?date=" + DAY.isoformat()).json
        self.assertEqual(past["word"], "APPLE")
        boards = {row["id"]: row for row in past["family"]}
        self.assertEqual(boards["sample-a"]["guesses"][0]["word"], "apple")
        self.assertIn("review", boards["sample-a"])
        self.assertEqual(self.go(b, "GET", FAMILY + "?date=" + (DAY + timedelta(days=2)).isoformat()).status_code, 400)
        self.assertEqual(self.go(b, "GET", FAMILY + "?date=2026-01-01").status_code, 404)
        self.assertEqual(self.go(b, "GET", HISTORY + "?before=nope").status_code, 400)
        self.assertEqual(self.go(b, "GET", HISTORY + "?before=" + DAY.isoformat()).json["days"], [])

    def test_family_results_for_today_keep_the_reveal_rule(self):
        a, token = self.selected("sample-a")
        b, other = self.selected("sample-b")
        self.guess(a, token, "alley")
        self.assertNotIn("word", self.go(b, "GET", FAMILY).json)
        self.assertEqual([row["id"] for row in self.go(b, "GET", FAMILY).json["family"]], ["sample-b"])
