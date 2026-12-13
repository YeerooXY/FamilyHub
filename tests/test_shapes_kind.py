"""Solved Shapes boards sync like other fitness entries, with strict validation."""
import unittest
from music_web.fitness import CLEANERS
from music_web.shapes_kind import clean_shapes

GOOD = {"seed": "daily-2026-12-13", "level": "Hard", "daily": True, "active_ms": 412000, "moves": 31, "turns": 18}


class ShapesKind(unittest.TestCase):
    def test_is_registered_as_a_fitness_kind(self):
        self.assertIs(CLEANERS["shapes"], clean_shapes)

    def test_accepts_a_daily_and_a_random_board(self):
        self.assertEqual(clean_shapes(dict(GOOD)), GOOD)
        free = {**GOOD, "seed": "a1b2c3d4e5f60718", "daily": False, "level": "Easy"}
        self.assertEqual(clean_shapes(dict(free)), free)

    def test_rejects_bad_values(self):
        for change in ({"level": "Expert"}, {"seed": "x"}, {"daily": False}, {"active_ms": 0}, {"moves": -1}, {"turns": 9999},
                       {"moves": "3"}, {"unknown": 1}):
            self.assertIsNone(clean_shapes({**GOOD, **change}), change)
        self.assertIsNone(clean_shapes({k: v for k, v in GOOD.items() if k != "turns"}))
        self.assertIsNone(clean_shapes(None))


if __name__ == "__main__":
    unittest.main()
