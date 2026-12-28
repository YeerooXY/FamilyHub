"""Solved Topple boards sync like other fitness entries, with strict validation."""
import unittest
from music_web.fitness import CLEANERS
from music_web.topple_kind import clean_topple

GOOD = {"seed": "daily-2026-12-21", "level": "Easy", "daily": True, "active_ms": 41000, "best": 4, "path": "URDLU"}


class ToppleKind(unittest.TestCase):
    def test_accepts_a_daily_and_a_random_board(self):
        self.assertIs(CLEANERS["topple"], clean_topple)
        self.assertEqual(clean_topple(dict(GOOD)), GOOD)
        free = {**GOOD, "seed": "a1b2c3d4e5f60718", "daily": False, "level": "Hard"}
        self.assertEqual(clean_topple(dict(free)), free)

    def test_rejects_bad_values(self):
        self.assertIsNotNone(clean_topple({**GOOD, "level": "Impossible"}))
        for change in ({"level": "Expert"}, {"level": []}, {"seed": "x"}, {"seed": None}, {"daily": False}, {"active_ms": 0}, {"best": 6}, {"best": 0},
                       {"path": ""}, {"path": "URX"}, {"path": "U" * 2001}, {"path": ["U"]}, {"unknown": 1}):
            self.assertIsNone(clean_topple({**GOOD, **change}), change)
        self.assertIsNone(clean_topple({k: v for k, v in GOOD.items() if k != "best"}))
        self.assertIsNone(clean_topple(None))


if __name__ == "__main__":
    unittest.main()
