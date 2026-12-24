"""The badge of every guess on a finished board (rules: wordle_rules.grade_guess)."""
import json
from pathlib import Path
from unittest import TestCase

from music_web.wordgame import wordle_rules as rules

SHARED = Path(__file__).parent / "fixtures" / "wordle-grades.json"
MARKED_DOWN = {"inaccuracy", "mistake", "blunder"}


def badges(guesses, answer, opener=None):
    return " ".join(grade["kind"] for grade in rules.review(guesses.split(), answer, opener=opener)["grades"])


class WordleGradeTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.games = json.loads(SHARED.read_text(encoding="utf-8"))

    def test_the_games_the_app_is_checked_with_have_the_servers_badges(self):
        """A failure here after a change to the rules: run scripts/make-wordle-grades.py, then match WordleGrades.cs."""
        for game in self.games:
            review = rules.review(game["guesses"], game["answer"], opener=game["opener"])
            with self.subTest(game["answer"]):
                self.assertEqual([list(grade.values()) for grade in review["grades"]], game["badges"])
                self.assertEqual(list(review["remaining"]), game["left"])

    def test_every_right_letter_in_the_wrong_order_is_unlucky(self):
        # The owner's game of 24 Dec 2026: ADOBE for ABODE was called Excellent.
        self.assertEqual(badges("patch slare adobe abode", "abode"), "good excellent unlucky best")
        self.assertEqual(rules.review("patch slare adobe abode".split(), "abode")["remaining"], (2153, 49, 1, 0))
        # A word that no longer fitted is a mistake of the player's, whatever its letters: it had a grey one.
        self.assertNotIn("unlucky", badges("adobe adobe", "abode").split()[1:])

    def test_a_guess_is_marked_down_only_when_another_word_was_clearly_better(self):
        wide = ("crane", "crate", "grate", "irate", "orate", "plate", "prate", "skate", "slate", "state")
        # CRANE left four of these ten words, but on average the best word does only 0.16 guesses better.
        self.assertEqual(rules.grade_guess(wide, "crane", "slate", 3), ("unlucky", None))
        # A word that could not be the answer and told them no further apart was a wasted guess.
        kind, better = rules.grade_guess(wide, "fuzzy", "slate", 3)
        self.assertEqual(kind, "blunder")
        self.assertIn(better, rules.accepted_guesses())
        for game in self.games:
            pool = rules.allowed_guesses() | {game["answer"]}
            for turn, (guess, left, (kind, better)) in enumerate(zip(game["guesses"], game["left"], game["badges"]), 1):
                before, fitted = len(pool), guess in pool
                marks = rules.marks_for(guess, game["answer"])
                pool = {word for word in pool if rules.marks_for(guess, word) == marks}
                with self.subTest(game["answer"], guess=guess, kind=kind):
                    if kind == "blunder":
                        self.assertFalse(fitted and left < before, "a word that could be the answer is never a blunder")
                    if kind in MARKED_DOWN and turn < rules.MAX_GUESSES:
                        self.assertNotEqual(left, 1, "a guess that found the word is never marked down")
                    if better and kind != "miss":
                        self.assertIn(better, rules.accepted_guesses(), "only words people know are suggested")

    def test_four_words_left_and_a_fair_pick_among_them(self):
        four = ("idiot", "inlet", "pivot", "quiet")
        for answer in ("inlet", "pivot", "quiet"):
            kind, better = rules.grade_guess(four, "idiot", answer, 4)
            self.assertIsNone(better)
            self.assertNotIn(kind, MARKED_DOWN)

    def test_the_first_word_the_app_picks_is_not_the_players_fault(self):
        # MUMMY tells almost nothing apart, and the app offered it as the family's word of the day.
        self.assertEqual(badges("mummy crate", "crate", opener="mummy"), "opener legendary")
        self.assertEqual(badges("mummy crate", "crate").split()[0], "mistake")
        # A good result keeps its better badge, and only the first guess counts as the family's word.
        self.assertEqual(badges("slate crate", "crate", opener="slate").split()[0], "brilliant")
        self.assertNotIn("opener", badges("slate mummy crate", "crate", opener="mummy"))

    def test_the_last_guess(self):
        # Nothing can be saved for later on the last guess: it either fitted the clues or it did not.
        two = ("bakes", "bingo")
        self.assertEqual(rules.grade_guess(two, "bingo", "bakes", 1), ("unlucky", None))
        self.assertEqual(rules.grade_guess(two, "zzzzz", "bakes", 1), ("blunder", None))
        self.assertEqual(rules.grade_guess(("bakes", "cakes"), "cakes", "bakes", 1), ("dice", None))
        self.assertEqual(rules.grade_guess(("bakes",), "cakes", "bakes", 1), ("blunder", "bakes"))
        self.assertEqual(rules.grade_guess(("bakes",), "cakes", "bakes", 3), ("miss", "bakes"))

    def test_wins_are_graded_by_the_odds_they_beat(self):
        pool = tuple(f"{a}{b}ke{c}" for a in "bcdfghjklm" for b in "aeiou" for c in "sdr")
        win = lambda words: rules.grade_guess(words, words[0], words[0], 3)[0]
        self.assertEqual([win(pool), win(pool[:12]), win(pool[:4])], ["brilliant", "great", "best"])
        # More than 200 words still possible makes a win legendary (DIODE in two, 13 Dec 2026).
        many = tuple(f"{a}{b}k{d}{c}" for a in "bcdfghjklm" for b in "aeiou" for d in "ei" for c in "sdr")
        self.assertEqual(win(many), "legendary")
        self.assertEqual(rules.words_before_win(("slate", "diode"), "diode"), 499)
        self.assertEqual(rules.words_before_win(("diode",), "diode"), len(rules.allowed_guesses() | {"diode"}))
        # Cutting four digits of words down to single digits is brilliant even without a win.
        big = tuple(f"{x}{y}ke{c}" for x in "bcdfghjklmnpqrstvwxyz" for y in "aeiou" for c in "bcdfghjklmnpqrstvwxyz")
        self.assertGreaterEqual(len(big), 1000)
        self.assertEqual(rules.grade_guess(big, "bakes", "bikes", 3), ("brilliant", None))

    def test_a_coin_flip_and_the_familys_words_have_their_own_badges(self):
        # Words that differ in one letter are a dice roll, never a blunder (owner, 13 Dec 2026).
        iver = ("diver", "fiver", "giver", "liver", "river")
        self.assertEqual(rules.grade_guess(iver, "river", "diver", 3), ("dice", None))
        self.assertNotEqual(rules.grade_guess(iver + ("dives",), "river", "diver", 3)[0], "dice")
        self.assertNotEqual(rules.grade_guess(iver, "zzzzz", "diver", 3)[0], "dice")
        for word in ("bangi", "donut", "zebra", "ebony"):
            self.assertIn(word, rules.allowed_guesses())
            self.assertEqual(rules.grade_guess(iver, word, "diver", 3), (word, None))
