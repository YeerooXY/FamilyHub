"""Finished Word Families games sync like other fitness entries, with strict validation."""
import unittest
from music_web.fitness import CLEANERS
from music_web.wordfamilies_kind import clean_wordfamilies

WON = {"seed": "daily-2026-12-13", "daily": True, "won": True, "mistakes": 2, "active_ms": 151000, "order": "1243"}
LOST = {"seed": "0123456789abcdef", "daily": False, "won": False, "mistakes": 4, "active_ms": 90000, "order": "2"}


class WordFamiliesKind(unittest.TestCase):
    def test_is_registered_as_a_fitness_kind(self):
        self.assertIs(CLEANERS["wordfamilies"], clean_wordfamilies)

    def test_accepts_a_won_daily_and_a_lost_free_game(self):
        self.assertEqual(clean_wordfamilies(dict(WON)), WON)
        self.assertEqual(clean_wordfamilies(dict(LOST)), LOST)
        self.assertEqual(clean_wordfamilies({**LOST, "order": ""}), {**LOST, "order": ""})

    def test_rejects_bad_values(self):
        for change in ({"seed": "x"}, {"daily": False}, {"won": "yes"}, {"mistakes": 5}, {"mistakes": -1}, {"active_ms": 0},
                       {"active_ms": 10 ** 9}, {"order": "1123"}, {"order": "12345"}, {"order": "1250"}, {"order": "124"},
                       {"mistakes": 4}, {"unknown": 1}):
            self.assertIsNone(clean_wordfamilies({**WON, **change}), change)
        # A loss has made all four mistakes; it cannot have found all four groups.
        self.assertIsNone(clean_wordfamilies({**LOST, "mistakes": 3}))
        self.assertIsNone(clean_wordfamilies({**LOST, "order": "1234"}))
        self.assertIsNone(clean_wordfamilies(None))
        self.assertIsNone(clean_wordfamilies({k: v for k, v in WON.items() if k != "order"}))


if __name__ == "__main__":
    unittest.main()
