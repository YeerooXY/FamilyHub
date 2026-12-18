from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from unittest import TestCase
from unittest.mock import patch

from music_web import ApiError
from music_web.wordgame import wordle
from music_web.wordgame import wordle_rules
from tests.test_music_web import Base


DAY = date(2026, 11, 21)
TODAY = "/api/wordle/today"
GUESS = "/api/wordle/guess"
STATS = "/api/wordle/stats"


class DailyWordTests(Base):
    extra = {"FAMILY_PROFILES": True, "WORDLE_DAILY_ANSWER": lambda day: "apple"}

    def setUp(self):
        super().setUp()
        self.day = self.enterContext(patch.object(wordle, "current_day", return_value=DAY))

    def selected(self, name):
        client = self.app.test_client()
        token = self.go(client, "GET", "/api/connect").json["csrf_token"]
        response = self.post(client, token, "/api/profile/select", json={"profile_id": name})
        self.assertEqual(response.status_code, 200)
        return client, response.json["csrf_token"]

    def guess(self, client, token, word, day=DAY, count=None):
        if count is None:
            count = len(self.go(client, "GET", TODAY).json["guesses"])
        return self.post(client, token, GUESS, json={"date": day.isoformat(), "word": word,
                                                   "guess_count": count})

    def test_new_words_only_skips_answers_anyone_in_the_family_guessed(self):
        from unittest.mock import patch
        from music_web.wordgame import wordle as W
        a, token_a = self.selected("sample-a")
        b, token_b = self.selected("sample-b")
        real = W.words
        with patch.object(W, "words", lambda name: ["crane", "slate", "lunda"] if name == "answers" else real(name)):
            review = lambda client, token, word, guesses: self.post(client, token, "/api/wordle/practice-review",
                                                                    json={"word": word, "guesses": guesses})
            self.assertEqual(review(a, token_a, "crane", ["slate", "crane"]).status_code, 200)
            picks = [self.go(b, "GET", "/api/wordle/random?new=1").json for _ in range(6)]
            self.assertEqual({(pick["word"], pick["new"]) for pick in picks}, {("lunda", True)})
            self.assertEqual(review(b, token_b, "lunda", ["lunda"]).status_code, 200)
            spent = self.go(a, "GET", "/api/wordle/random?new=1").json
            self.assertFalse(spent["new"])
            self.assertIn(spent["word"], ["crane", "slate", "lunda"])

    def test_private_progress_and_family_results(self):
        a, token = self.selected("sample-a")
        b, _ = self.selected("sample-b")
        self.assertEqual(self.go(self.app.test_client(), "GET", TODAY).status_code, 401)
        self.assertNotIn("answer", self.go(a, "GET", TODAY).json)
        first = self.guess(a, token, "ALLEY").json
        self.assertEqual(first["guesses"], [
            {"word": "alley", "marks": ["correct", "present", "absent", "present", "absent"]},
        ])
        self.assertNotIn("answer", first)
        self.assertEqual(self.guess(a, token, "alley", count=0).json, first)
        self.assertEqual(self.go(b, "GET", TODAY).json["guesses"], [])
        self.assertEqual(self.go(a, "GET", STATS).json["personal"]["played"], 0)
        reconnect, _ = self.selected("sample-a")
        self.assertEqual(self.go(reconnect, "GET", TODAY).json, first)
        self.assertEqual(self.guess(a, token, "Apple").json["status"], "won")
        self.assertEqual(self.go(a, "GET", TODAY).json["answer"], "apple")
        self.assertNotIn("answer", self.go(b, "GET", TODAY).json)
        stats = self.go(b, "GET", STATS).json
        # Today's result of the other profile stays out; earlier days are open to everyone.
        self.assertEqual([row["profile_id"] for row in stats["family"]], ["sample-a", "sample-b"])
        self.assertEqual({row["profile_id"]: row["played"] for row in stats["family"]}, {"sample-a": 0, "sample-b": 0})
        self.assertIsNone(stats["family_totals"]["today"])
        self.assertEqual(stats["history"], [])
        self.assertNotIn("apple", str(stats))

    def test_finished_results_unlock_only_after_all_profiles_win_or_lose(self):
        a, token = self.selected("sample-a")
        b, other_token = self.selected("sample-b")
        created = self.post(a, token, "/api/profiles", json={"name": "Third Player"})
        self.assertEqual(created.status_code, 201)
        # A profile that never plays (a TV) does not hold back everyone's results.
        self.assertEqual(self.post(a, token, "/api/profiles", json={"name": "Living room TV"}).status_code, 201)
        c, third_token = self.selected(created.json["profile"]["id"])
        first = self.guess(a, token, "alley").json["guesses"][0]
        last = self.guess(a, token, "apple").json["guesses"][-1]
        self.guess(b, other_token, "apple")
        self.guess(c, third_token, "about")
        family = "/api/wordle/family"
        for client, owner in ((a, "sample-a"), (b, "sample-b"), (c, created.json["profile"]["id"])):
            with self.subTest(owner=owner):
                snapshot = self.go(client, "GET", family).json
                self.assertFalse(snapshot["family_revealed"])
                # Whoever has finished sees every started board, finished or still being played (owner, 12 Dec 2026);
                # the player still guessing sees only their own.
                third = created.json["profile"]["id"]
                visible = [owner] if owner == third else ["sample-a", "sample-b", third]
                self.assertEqual([row["id"] for row in snapshot["family"]], visible)
                self.assertEqual([row["finished"] for row in snapshot["family"]],
                                 [False] if owner == third else [True, True, False])
                self.assertEqual(self.go(client, "GET", TODAY + "?local=1").json["family"], snapshot["family"])
                stats = self.go(client, "GET", STATS).json
                everyone = ("sample-a", "sample-b", created.json["profile"]["id"])
                self.assertEqual({row["profile_id"]: row["played"] for row in stats["family"] if row["profile_id"] in everyone},
                                 {person: int(person == owner and person != everyone[2]) for person in everyone})
                self.assertIsNone(stats["family_totals"]["today"])
                self.assertIsNone(stats["insights"]["recap"])
        for word in ("above", "acorn", "actor", "acute", "adapt"):
            failure = self.guess(c, third_token, word).json
        self.assertEqual(failure["status"], "lost")
        after = self.go(b, "GET", family).json
        self.assertTrue(after["family_revealed"])
        self.assertEqual(len(after["family"]), 3)
        opponent = next(row for row in after["family"] if row["id"] == "sample-a")
        self.assertEqual(opponent["guesses"], [first, last])
        self.assertEqual(opponent["review"]["remaining"][-1], 0)
        stats = self.go(b, "GET", STATS).json
        player = next(row for row in stats["family"] if row["profile_id"] == "sample-a")
        self.assertEqual(player["distribution"], [0, 1, 0, 0, 0, 0])
        self.assertEqual(stats["family_totals"], {
            "played": 3, "won": 2, "distribution": [1, 1, 0, 0, 0, 0],
            "today": {"completed": 3, "won": 2, "members": 3},
        })

    def test_local_scoring_requires_profile_and_explicit_request(self):
        url = TODAY + "?local=1"
        self.assertEqual(self.go(self.app.test_client(), "GET", url).status_code, 401)
        client, _ = self.selected("sample-a")
        self.assertNotIn("local_solution", self.go(client, "GET", TODAY).json)
        response = self.go(client, "GET", url)
        self.assertEqual(response.json["local_solution"], "apple")
        self.assertTrue(response.cache_control.no_store)

    def test_family_board_does_not_share_unfinished_progress(self):
        family = "/api/wordle/family"
        self.assertEqual(self.go(self.app.test_client(), "GET", family).status_code, 401)
        a, token = self.selected("sample-a")
        b, _ = self.selected("sample-b")
        guess = self.guess(a, token, "alley").json["guesses"][0]
        snapshot = self.go(b, "GET", family).json
        self.assertEqual(snapshot["date"], DAY.isoformat())
        boards = {p["id"]: p for p in snapshot["family"]}
        self.assertEqual(set(boards), {"sample-b"})
        self.assertEqual(boards["sample-b"]["rows"], [])
        self.assertEqual(self.go(a, "GET", family).json["family"][0]["rows"], [guess["marks"]])
        self.assertNotIn("alley", str(snapshot))
        self.assertNotIn("apple", str(snapshot))
        self.assertEqual(self.go(b, "GET", TODAY + "?local=1").json["family"], snapshot["family"])

    def test_active_time_excludes_closed_views_and_stale_heartbeats(self):
        puzzles = wordle.WordPuzzles(self.ws, lambda day: "apple", ApiError)
        key = DAY.isoformat()
        profile = "sample-a"
        puzzles.play(profile, DAY)
        with patch.object(wordle, "monotonic", return_value=10) as clock:
            puzzles.set_activity(profile, "one", key, 0, 0)
            clock.return_value = 14
            puzzles.set_activity(profile, "one", key, 0, 1)
            clock.return_value = 16
            puzzles.set_activity(profile, "two", key, 0, 0)
            puzzles.set_activity(profile, "one", key, None, 0)
            clock.return_value = 17
            puzzles.set_activity(profile, "two", key, None, 0)
            clock.return_value = 70
            puzzles.set_activity(profile, "two", key, 0, 0)
            clock.return_value = 72
            puzzles.set_activity(profile, "two", key, 0, 1)
            clock.return_value = 90
            puzzles.set_activity(profile, "two", key, 0, 2)
            clock.return_value = 93
            result = puzzles.play(profile, DAY, "apple", 0)
            self.assertRegex(result["opener"], "^[a-z]{5}$")
            self.assertEqual(result["active_ms"], 12000)
            self.assertEqual(result["review"]["guess_times_ms"], [12000])
            self.assertEqual(puzzles.play(profile, DAY, "apple", 0), result)
            snapshot = puzzles.family_boards(profile, DAY, [{"id": profile, "name": "Alex"}])
            self.assertEqual(snapshot["family"][0]["active_ms"], 12000)

    def test_remaining_words_and_luck_use_cumulative_duplicate_letter_marks(self):
        with patch.object(wordle_rules, "accepted_guesses", return_value=frozenset({"alley", "ample", "angle", "apply"})),                 patch.object(wordle_rules, "extra_guesses", return_value=frozenset()):
            self.assertEqual(wordle.review(("alley", "angle", "apple"), "apple")["remaining"], (3, 2, 0))
        # The extra words count as possible words too, so a rare word that fits the clues is still left.
        with patch.object(wordle_rules, "accepted_guesses", return_value=frozenset({"alley", "ample", "angle", "apply"})),                 patch.object(wordle_rules, "extra_guesses", return_value=frozenset({"apqle"})):
            wordle_rules.analyze_guesses.cache_clear()
            self.assertEqual(wordle.review(("alley", "angle", "apple"), "apple")["remaining"], (4, 3, 0))
        lucky = wordle.review(("apple",), "apple")
        self.assertEqual(lucky["remaining"], (0,))
        self.assertEqual(lucky["outcome"], "lucky")
        self.assertEqual(lucky["final_options"], len(wordle.allowed_guesses() | {"apple"}))
        words = ("frost", "shine", "chord", "whisk", "sight", "ample")
        with patch.object(wordle_rules, "accepted_guesses", return_value=frozenset(words)),                 patch.object(wordle_rules, "extra_guesses", return_value=frozenset()):
            unlucky = wordle.review(words, "apple")
            self.assertEqual((unlucky["outcome"], unlucky["final_options"], unlucky["remaining"][-1]),
                             ("unlucky", 2, 1))

    def test_guess_times_survive_pause_rejection_and_retry(self):
        puzzles = wordle.WordPuzzles(self.ws, lambda day: "apple", ApiError)
        puzzles.play("sample-a", DAY)
        with patch.object(wordle, "monotonic", return_value=10) as clock:
            key = DAY.isoformat()
            puzzles.set_activity("sample-a", "one", key, 0, 0)
            clock.return_value = 14
            with self.assertRaises(ApiError):
                puzzles.play("sample-a", DAY, "zzzzz", 0)
            clock.return_value = 16
            puzzles.play("sample-a", DAY, "alley", 0)
            clock.return_value = 18
            puzzles.set_activity("sample-a", "one", key, None, 0)
            clock.return_value = 60
            puzzles.set_activity("sample-a", "two", key, 1, 0)
            clock.return_value = 63
            result = puzzles.play("sample-a", DAY, "apple", 1)
            self.assertEqual(result["review"]["guess_times_ms"], [6000, 5000])
            self.assertEqual(result["active_ms"], 11000)
            self.assertEqual(result, puzzles.play("sample-a", DAY, "apple", 1))

    def test_queued_guess_time_keeps_local_measurement(self):
        puzzles = wordle.WordPuzzles(self.ws, lambda day: "apple", ApiError)
        puzzles.play("sample-a", DAY, "alley", 0, 3400)
        result = puzzles.play("sample-a", DAY, "apple", 1, 2700)
        self.assertEqual(result["review"]["guess_times_ms"], [3400, 2700])
        self.assertEqual(result["active_ms"], 6100)
        self.assertEqual(puzzles.play("sample-a", DAY, "apple", 1, 9000), result)

    def test_the_family_opener_is_one_fair_word_a_day(self):
        days = [date(2026, 12, 1) + timedelta(days=n) for n in range(120)]
        for day in days:
            answer = wordle_rules.choose_answer(day, "family")
            word = wordle_rules.family_opener(day, answer)
            self.assertEqual(word, wordle_rules.family_opener(day, answer))
            self.assertNotEqual(word, answer)
            self.assertFalse(set("xj") & set(word))
            self.assertLess(max(word.count(letter) for letter in word), 3)
            self.assertLessEqual(sum(a == b for a, b in zip(word, answer)), 2)
            self.assertIn(word, wordle_rules.allowed_guesses() | set(wordle_rules.words("answers")))
        self.assertGreater(len({wordle_rules.family_opener(day, "zzzzz") for day in days}), 100)

    def test_grades_follow_the_odds_beaten_and_the_words_left(self):
        pool = tuple(f"{a}{b}ke{c}" for a in "bcdfghjklm" for b in "aeiou" for c in "sdr")
        grade = lambda guess, answer, turns=3, candidates=pool: wordle.grade_guess(candidates, guess, answer, turns)[0]
        self.assertEqual(len(pool), 150)
        self.assertEqual(grade("bakes", "bakes"), "brilliant")
        # More than 200 words still possible makes a win legendary (DIODE in two, 13 Dec 2026).
        many = tuple(f"{a}{b}k{d}{c}" for a in "bcdfghjklm" for b in "aeiou" for d in "ei" for c in "sdr")
        self.assertGreater(len(many), 200)
        self.assertEqual(grade(many[0], many[0], candidates=many), "legendary")
        self.assertEqual(grade("bakes", "bakes", candidates=pool[:12]), "great")
        self.assertEqual(grade("bakes", "bakes", candidates=pool[:4]), "best")
        # Cutting four digits of words down to single digits is brilliant even without a win.
        big = tuple(f"{x}{y}ke{c}" for x in "bcdfghjklmnpqrstvwxyz" for y in "aeiou" for c in "bcdfghjklmnpqrstvwxyz")
        self.assertGreaterEqual(len(big), 1000)
        self.assertEqual(grade("bakes", "bikes", candidates=big), "brilliant")
        # A guess that leaves almost every word is a blunder, one that leaves few is excellent.
        self.assertEqual(grade("zzzzz", "bakes"), "blunder")
        wide = tuple(sorted({"crane", "crate", "grate", "irate", "orate", "prate", "plate", "slate", "state", "skate"}))
        self.assertIn(grade("crane", "slate", candidates=wide), {"inaccuracy", "mistake"})
        # Four words left and a guess among them as informative as any word: a lucky miss, never a suggestion.
        four = ("idiot", "inlet", "pivot", "quiet")
        for answer in ("inlet", "pivot", "quiet"):
            kind, better = wordle.grade_guess(four, "idiot", answer, 4)
            self.assertIsNone(better)
            self.assertNotIn(kind, {"inaccuracy", "mistake", "blunder"})
        self.assertEqual(wordle.grade_guess(("bakes",), "cakes", "bakes", 3), ("miss", "bakes"))
        self.assertEqual(wordle.grade_guess(("bakes", "cakes"), "cakes", "bakes", 1), ("dice", None))
        # A coin flip among words that differ in one letter is a dice roll, never a blunder (owner, 13 Dec 2026).
        iver = ("diver", "fiver", "giver", "liver", "river")
        self.assertEqual(wordle.grade_guess(iver, "river", "diver", 3), ("dice", None))
        self.assertNotEqual(wordle.grade_guess(iver + ("dives",), "river", "diver", 3)[0], "dice")
        self.assertNotEqual(wordle.grade_guess(iver, "zzzzz", "diver", 3)[0], "dice")
        # The family's cat word has its own badge, and the game accepts it.
        self.assertEqual(wordle.grade_guess(iver, "bangi", "diver", 3), ("bangi", None))
        for word in ("donut", "zebra", "ebony"):
            self.assertEqual(wordle.grade_guess(iver, word, "diver", 3), (word, None))
        self.assertEqual(wordle_rules.words_before_win(("slate", "diode"), "diode"), 499)
        self.assertEqual(wordle_rules.words_before_win(("diode",), "diode"), len(wordle_rules.allowed_guesses() | {"diode"}))
        self.assertIn("bangi", wordle.allowed_guesses())
        self.assertEqual(wordle.grade_guess(("bakes", "cakes"), "zzzzz", "bakes", 1), ("blunder", None))

    def test_rare_words_are_accepted_but_not_counted_as_possible_answers(self):
        self.assertIn("donut", wordle.allowed_guesses())
        self.assertIn("phasm", wordle.allowed_guesses())
        self.assertNotIn("donut", wordle.accepted_guesses())

    def test_hard_rules_inferred_from_greens_yellows_and_duplicate_counts(self):
        words = ("level", "speed", "steer")
        self.assertTrue(wordle.review(words, "steer")["hard_rules"])
        self.assertNotIn("hard_rules", wordle.review(("level", "screw", "steer"), "steer"))
        self.assertNotIn("hard_rules", wordle.review(("level", "eerie", "steer"), "steer"))
        self.assertNotIn("hard_rules", wordle.review(("steer",), "steer"))
        self.assertNotIn("hard_rules", wordle.review(("black", "steer"), "steer"))

    def test_a_finished_player_watches_boards_still_being_played(self):
        # Owner, 12 Dec 2026: after finishing, the family boards still being played fill in live.
        family = "/api/wordle/family"
        a, token = self.selected("sample-a")
        b, other = self.selected("sample-b")
        self.guess(b, other, "alley")
        self.go(b, "PUT", "/api/wordle/activity", headers={"X-CSRFToken": other},
                json={"date": DAY.isoformat(), "view": "b" * 32, "row": 1, "draft_count": 2, "draft": "CR"})
        before = {p["id"]: p for p in self.go(a, "GET", family).json["family"]}
        self.assertNotIn("draft", before["sample-a"])
        self.assertEqual(set(before), {"sample-a"})
        self.guess(a, token, "apple")
        boards = {p["id"]: p for p in self.go(a, "GET", family).json["family"]}
        watched = boards["sample-b"]
        self.assertFalse(watched["finished"])
        self.assertEqual([g["word"] for g in watched["guesses"]], ["alley"])
        self.assertEqual((watched["playing_now"], watched["draft_count"], watched["draft"]), (True, 2, "CR"))
        self.assertNotIn("review", watched)
        self.assertNotIn("playing_now", boards["sample-a"])
        # The player still on the puzzle sees only their own board.
        self.assertEqual([p["id"] for p in self.go(b, "GET", family).json["family"]], ["sample-b"])
        self.go(b, "PUT", "/api/wordle/activity", headers={"X-CSRFToken": other},
                json={"date": DAY.isoformat(), "view": "b" * 32, "row": None, "draft_count": 0})
        self.assertNotIn("playing_now", {p["id"]: p for p in self.go(a, "GET", family).json["family"]}["sample-b"])

    def test_live_activity_is_only_shared_by_online_now(self):
        a, token = self.selected("sample-a")
        b, _ = self.selected("sample-b")
        activity = "/api/wordle/activity"
        view = "a" * 32

        def publish(count, row=0, view_id=view):
            return self.go(a, "PUT", activity, headers={"X-CSRFToken": token},
                           json={"date": DAY.isoformat(), "view": view_id, "row": row, "draft_count": count})

        self.assertEqual(self.go(a, "PUT", activity, json={}).status_code, 400)
        self.assertEqual(publish(True).status_code, 400)
        for letters in ("cr", "CRA", "C1", 5):
            reply = self.go(a, "PUT", activity, headers={"X-CSRFToken": token},
                            json={"date": DAY.isoformat(), "view": view, "row": 0, "draft_count": 2, "draft": letters})
            self.assertEqual(reply.status_code, 400, letters)
        self.assertEqual(publish(3).status_code, 200)
        for client in (a, b):
            board = self.go(client, "GET", "/api/wordle/family").json["family"][0]
            self.assertNotIn("playing", board)
            self.assertNotIn("draft_count", board)
        online = self.go(b, "GET", "/api/activity/online").json["members"]
        self.assertEqual(next(row["kind"] for row in online if row["id"] == "sample-a"), "wordle")

    def test_settings_profile_scope_and_favorite_guess_spoilers(self):
        settings = "/api/wordle/settings"
        family = "/api/wordle/family"
        a, token = self.selected("sample-a")
        b, other_token = self.selected("sample-b")
        self.assertEqual(self.go(self.app.test_client(), "GET", settings).status_code, 401)
        self.assertEqual(self.go(b, "GET", settings).json, {"hide_family_until_finished": False})
        self.assertEqual(self.go(b, "PUT", settings, json={"hide_family_until_finished": True}).status_code, 400)
        self.assertEqual(self.go(b, "PUT", settings, headers={"X-CSRFToken": other_token},
                                 json={"hide_family_until_finished": "yes"}).status_code, 400)
        self.assertEqual(self.go(b, "PUT", settings, headers={"X-CSRFToken": other_token},
                                 json={"hide_family_until_finished": True}).status_code, 200)
        self.assertEqual(self.go(a, "GET", settings).json, {"hide_family_until_finished": False})
        reconnect, _ = self.selected("sample-b")
        self.assertEqual(self.go(reconnect, "GET", settings).json, {"hide_family_until_finished": True})
        self.guess(a, token, "alley")
        self.guess(a, token, "apple")
        self.assertEqual([item["id"] for item in self.go(b, "GET", family).json["family"]], ["sample-b"])
        self.assertIsNone(self.go(b, "GET", STATS).json["family_totals"]["today"])
        self.day.return_value = DAY + timedelta(days=1)
        self.guess(a, token, "alley", day=self.day.return_value)
        self.guess(a, token, "crane", day=self.day.return_value)
        stats = self.go(b, "GET", STATS).json
        favorite_words = lambda result: next(row for row in result["family"] if row["profile_id"] == "sample-a")["favorite_guesses"]
        self.assertEqual({row["profile_id"] for row in stats["family"]}, {"sample-a", "sample-b", *(row["profile_id"] for row in stats["family"])})
        self.guess(b, other_token, "apple", day=self.day.return_value)
        self.guess(a, token, "apple", day=self.day.return_value)
        stats = self.go(b, "GET", STATS).json
        self.assertEqual(favorite_words(stats), [{"word": "alley", "count": 2}, {"word": "apple", "count": 2},
                                                 {"word": "crane", "count": 1}])
        self.assertEqual(len(self.go(b, "GET", family).json["family"]), 2)

    def test_wordle_leaderboard_keeps_todays_results_private_until_finished(self):
        a, token = self.selected("sample-a")
        b, other_token = self.selected("sample-b")
        leaderboard = "/api/activity/stats"
        self.guess(a, token, "apple")
        self.guess(b, other_token, "alley")
        self.assertEqual(self.go(b, "GET", leaderboard).json["wordle"], [])
        self.guess(b, other_token, "apple")
        rows = self.go(a, "GET", leaderboard).json["wordle"]
        self.assertEqual([(r["id"], r["won"], r["current_streak"], r["average_guesses"], r["today"]) for r in rows],
                         [("sample-a", 1, 1, 1.0, "won"), ("sample-b", 1, 1, 2.0, "won")])
        day = self.day.return_value = DAY + timedelta(days=1)
        self.guess(a, token, "apple", day=day)
        rows = self.go(b, "GET", leaderboard).json["wordle"]
        self.assertEqual([(r["won"], r["today"]) for r in rows], [(1, None), (1, None)])

    def test_yesterdays_recap_is_claimed_once_per_profile_across_sessions(self):
        a, token = self.selected("sample-a")
        b, other_token = self.selected("sample-b")
        self.guess(a, token, "apple")
        self.guess(a, token, "apple", count=0)
        self.guess(b, other_token, "apple")
        day = self.day.return_value = DAY + timedelta(days=1)
        recap = "/api/wordle/recap"
        payload = {"date": DAY.isoformat()}
        self.assertEqual(self.go(self.app.test_client(), "POST", recap, json=payload).status_code, 401)
        self.assertEqual(self.go(a, "POST", recap, json=payload).status_code, 400)
        # Yesterday's group result is open the next day, even before everyone has played today.
        self.guess(a, token, "apple", day=day)
        rows = self.go(a, "GET", STATS).json["insights"]["recap"]["results"]
        self.assertCountEqual([row["profile_id"] for row in rows], ["sample-a", "sample-b"])
        other_a = self.selected("sample-a")
        with ThreadPoolExecutor(max_workers=2) as pool:
            shown = list(pool.map(lambda session: self.post(*session, recap, json=payload).json["show"],
                                  [(a, token), other_a]))
        self.assertCountEqual(shown, [True, False])
        self.assertIsNone(self.go(a, "GET", STATS).json["insights"]["recap"])
        self.assertIsNotNone(self.go(b, "GET", STATS).json["insights"]["recap"])
        self.assertTrue(self.post(b, other_token, recap, json=payload).json["show"])
        self.assertFalse(self.post(a, token, recap, json={"date": day.isoformat()}).json["show"])
        reopened = wordle.WordPuzzles(self.ws, lambda _: "apple", ApiError)
        profiles = [{"id": "sample-a"}, {"id": "sample-b"}]
        self.assertFalse(reopened.claim_recap("sample-a", day, DAY.isoformat(), profiles))

    def test_loss_and_daily_rollover(self):
        client, token = self.selected("sample-a")
        self.assertEqual(self.guess(client, token, "zzzzz").status_code, 400)
        for word in ("about", "above", "acorn", "actor", "acute", "adapt"):
            result = self.guess(client, token, word).json
        self.assertEqual(result["status"], "lost")
        self.assertEqual(result["answer"], "apple")
        self.assertEqual(self.guess(client, token, "apple").status_code, 409)
        self.day.return_value = date(2026, 11, 22)
        self.assertEqual(self.guess(client, token, "apple").status_code, 409)
        self.assertEqual(self.go(client, "GET", TODAY).json["guesses"], [])
        self.assertEqual(self.go(client, "GET", STATS).json["history"],
                         [{"date": DAY.isoformat(), "status": "lost", "guesses": 6}])

    def test_repeated_daily_lookup_persists_answer(self):
        client, token = self.selected("sample-a")
        self.go(client, "GET", TODAY)
        replacement = wordle.WordPuzzles(self.ws, lambda day: "other", ValueError)
        self.assertEqual(replacement.answer(DAY, DAY.isoformat()), "apple")
        self.assertEqual(self.guess(client, token, "apple").json["status"], "won")

    def test_unavailable_provider_never_uses_household_answer(self):
        missing = wordle.WordPuzzles(self.ws, lambda day: None, RuntimeError)
        with self.assertRaisesRegex(RuntimeError, "unavailable"):
            missing.answer(DAY, DAY.isoformat())

    def test_concurrent_guesses_preserve_each_update(self):
        puzzles = wordle.WordPuzzles(self.ws, lambda day: "apple", ApiError)

        def submit(guess):
            try:
                return puzzles.play("sample-a", DAY, guess, 0)
            except ApiError as error:
                self.assertEqual(error.code, 409)
                return None

        with ThreadPoolExecutor(max_workers=4) as pool:
            submitted = list(pool.map(submit, ("about", "above", "acorn", "actor")))
        self.assertEqual(sum(result is not None for result in submitted), 1)
        result = puzzles.play("sample-a", DAY)
        self.assertEqual(len(result["guesses"]), 1)
        self.assertEqual(puzzles.play("sample-a", DAY, result["guesses"][0]["word"], 0), result)
        with self.assertRaisesRegex(ApiError, "Already guessed"):
            puzzles.play("sample-a", DAY, result["guesses"][0]["word"], 1)
        self.assertEqual(puzzles.play("sample-a", DAY), result)

    def test_repairs_repeated_rows_in_current_unfinished_round(self):
        puzzles = wordle.WordPuzzles(self.ws, lambda day: "apple", ApiError)
        puzzles.play("sample-a", DAY, "about", 0)
        with closing(puzzles.connect()) as db, db:
            db.execute("UPDATE progress SET guesses = ?, guess_count = 3", ('["about","about","above"]',))
        reopened = wordle.WordPuzzles(self.ws, lambda day: "apple", ApiError)
        state = reopened.play("sample-a", DAY, "alley", 2)
        self.assertEqual([row["word"] for row in state["guesses"]], ["about", "above", "alley"])


class CalendarTests(TestCase):
    def test_budapest_day(self):
        with patch.object(wordle_rules, "datetime", wraps=datetime) as clock:
            clock.now.side_effect = lambda zone: datetime(2026, 7, 1, 22, tzinfo=timezone.utc).astimezone(zone)
            self.assertEqual(wordle.current_day(), date(2026, 7, 2))
        self.assertEqual(wordle.next_reset(date(2026, 7, 1)), "2026-07-01T22:00:00+00:00")
        self.assertEqual(wordle.next_reset(date(2026, 11, 21)), "2026-11-21T23:00:00+00:00")

    def test_streak_resets_on_loss_and_preserves_best(self):
        dates = [("2026-11-19", "won", 2), ("2026-11-20", "won", 3)]
        self.assertEqual(wordle.summarize(dates, DAY)["current_streak"], 2)
        summary = wordle.summarize([*dates, ("2026-11-21", "lost", 6)], DAY)
        self.assertEqual(summary, {"played": 3, "won": 2, "current_streak": 0, "best_streak": 2,
                                   "distribution": [0, 1, 1, 0, 0, 0]})


class ChosenWordTests(Base):
    selected, guess = DailyWordTests.selected, DailyWordTests.guess

    def setUp(self):
        super().setUp()
        self.day = self.enterContext(patch.object(wordle, "current_day", return_value=DAY))
    extra = {"FAMILY_PROFILES": True, "WORDLE_DAILY_ANSWER": lambda day: "apple", "ADMIN_USERS": ["sample-a"]}
    OVERRIDES = "/api/wordle/overrides"

    def administrator(self):
        client = self.app.test_client()
        token = self.go(client, "GET", "/api/connect").json["csrf_token"]
        response = self.post(client, token, "/api/profile/select", json=self.profile_credentials("sample-a"))
        self.assertEqual(response.status_code, 200)
        return client, response.json["csrf_token"]

    def put(self, client, token, body):
        return self.go(client, "PUT", self.OVERRIDES, headers={"X-CSRFToken": token}, json=body)

    def test_only_an_administrator_chooses_the_word_and_it_becomes_that_days_answer(self):
        a, token = self.administrator()
        b, other_token = self.selected("sample-b")
        tomorrow = DAY + timedelta(days=1)
        self.assertEqual(self.go(b, "GET", self.OVERRIDES).status_code, 403)
        self.assertEqual(self.put(b, other_token, {"date": tomorrow.isoformat(), "word": "lunda"}).status_code, 403)
        for bad in ("lun", "lunda1", "lun da", 5):
            self.assertEqual(self.put(a, token, {"date": tomorrow.isoformat(), "word": bad}).status_code, 400, bad)
        self.assertEqual(self.put(a, token, {"date": (DAY - timedelta(days=1)).isoformat(), "word": "lunda"}).status_code, 400)
        saved = self.put(a, token, {"date": tomorrow.isoformat(), "word": "Lunda"})
        self.assertEqual(saved.status_code, 200)
        self.assertEqual(saved.json["overrides"], {tomorrow.isoformat(): "lunda"})
        self.assertEqual(self.go(b, "GET", TODAY).json["guesses"], [])  # Today keeps its normal word.
        self.day.return_value = tomorrow
        won = self.guess(b, other_token, "lunda", day=tomorrow, count=0).json
        self.assertEqual(won["status"], "won")
        # A day that has started cannot change under the players.
        self.assertEqual(self.put(a, token, {"date": tomorrow.isoformat(), "word": "crane"}).status_code, 409)

    def test_preview_scores_a_later_day_for_administrators_without_saving_or_locking_the_word(self):
        a, token = self.administrator()
        b, other_token = self.selected("sample-b")
        tomorrow = DAY + timedelta(days=1)
        preview = "/api/wordle/preview"
        def send(client, csrf, body):
            return self.go(client, "POST", preview, headers={"X-CSRFToken": csrf}, json=body)
        self.assertEqual(send(b, other_token, {"date": tomorrow.isoformat(), "guesses": []}).status_code, 403)
        for bad in ({"date": DAY.isoformat(), "guesses": []}, {"date": (DAY + timedelta(days=61)).isoformat(), "guesses": []},
                    {"date": "tomorrow", "guesses": []}, {"date": tomorrow.isoformat(), "guesses": ["zzzzz"]},
                    {"date": tomorrow.isoformat(), "guesses": ["alley", "alley"]}, {"date": tomorrow.isoformat(), "guesses": ["alley"] * 7}):
            self.assertEqual(send(a, token, bad).status_code, 400, bad)
        self.put(a, token, {"date": tomorrow.isoformat(), "word": "lunda"})
        first = send(a, token, {"date": tomorrow.isoformat(), "guesses": ["alley"]}).json
        self.assertEqual((first["status"], len(first["guesses"])), ("playing", 1))
        self.assertNotIn("answer", first)
        won = send(a, token, {"date": tomorrow.isoformat(), "guesses": ["alley", "lunda"]}).json
        self.assertEqual((won["status"], won["answer"]), ("won", "lunda"))
        self.assertIn("review", won)
        lost = send(a, token, {"date": tomorrow.isoformat(), "guesses": ["alley", "about", "acorn", "actor", "acute", "adapt"]}).json
        self.assertEqual((lost["status"], lost["answer"]), ("lost", "lunda"))
        # Nothing was saved: tomorrow still has no puzzle, so the word can still change.
        self.assertEqual(self.put(a, token, {"date": tomorrow.isoformat(), "word": "crane"}).status_code, 200)
        self.assertEqual(send(a, token, {"date": tomorrow.isoformat(), "guesses": ["crane"]}).json["status"], "won")

    def test_free_play_word_is_a_fresh_answer_word_for_any_member_and_saves_nothing(self):
        from music_web.wordgame import wordle_rules
        b, _ = self.selected("sample-b")
        deck = set(wordle_rules.words("answers"))
        seen = {self.go(b, "GET", "/api/wordle/random").json["word"] for _ in range(12)}
        self.assertTrue(seen <= deck)
        self.assertGreater(len(seen), 1)
        self.assertEqual(self.go(b, "GET", TODAY).json["guesses"], [])

    def test_free_play_review_grades_a_finished_game_and_rejects_anything_else(self):
        from music_web.wordgame import wordle_rules
        b, token = self.selected("sample-b")
        answers = wordle_rules.words("answers")
        word, other, third = answers[0], answers[1], answers[2]
        def review(body):
            return self.go(b, "POST", "/api/wordle/practice-review", headers={"X-CSRFToken": token}, json=body)
        done = review({"word": word, "guesses": [other, word]})
        self.assertEqual(done.status_code, 200)
        self.assertEqual(len(done.json["review"]["grades"]), 2)
        for bad in ({"word": "zzzzz", "guesses": [word]}, {"word": word, "guesses": []},
                    {"word": word, "guesses": [other]}, {"word": word, "guesses": [word, other]},
                    {"word": word, "guesses": [other, other, word]}, {"word": word, "guesses": ["qqqqq", word]}):
            self.assertEqual(review(bad).status_code, 400, bad)
        self.assertEqual(self.go(self.app.test_client(), "POST", "/api/wordle/practice-review", json={}).status_code, 401)

    def test_free_play_results_are_kept_per_profile_and_apart_from_daily_stats(self):
        from music_web.wordgame import wordle_rules
        b, token = self.selected("sample-b")
        answers = wordle_rules.words("answers")
        word, other = answers[0], answers[1]
        def review(body):
            return self.go(b, "POST", "/api/wordle/practice-review", headers={"X-CSRFToken": token}, json=body)
        self.assertEqual(review({"word": word, "guesses": [other, word], "game": "a" * 32}).status_code, 200)
        self.assertEqual(review({"word": word, "guesses": [other, word], "game": "a" * 32}).status_code, 200)
        self.assertEqual(review({"word": word, "guesses": [word], "game": "b" * 32}).status_code, 200)
        self.assertEqual(review({"word": word, "guesses": [word]}).status_code, 200)
        self.assertEqual(review({"word": word, "guesses": [word], "game": "nope"}).status_code, 400)
        stats = self.go(b, "GET", "/api/wordle/practice-stats").json
        self.assertEqual((stats["played"], stats["won"], stats["distribution"][:2]), (2, 2, [1, 1]))
        self.assertEqual((stats["current_streak"], stats["average_guesses"], len(stats["recent"])), (2, 1.5, 2))
        self.assertEqual(self.go(b, "GET", "/api/wordle/stats").json["personal"]["played"], 0)
        a, _ = self.administrator()
        self.assertEqual(self.go(a, "GET", "/api/wordle/practice-stats").json["played"], 0)

    def test_removing_the_chosen_word_restores_the_normal_one(self):
        a, token = self.administrator()
        tomorrow = DAY + timedelta(days=1)
        self.put(a, token, {"date": tomorrow.isoformat(), "word": "lunda"})
        cleared = self.put(a, token, {"date": tomorrow.isoformat(), "word": None})
        self.assertEqual(cleared.json["overrides"], {})
        self.day.return_value = tomorrow
        self.assertEqual(self.guess(a, token, "apple", day=tomorrow, count=0).json["status"], "won")
