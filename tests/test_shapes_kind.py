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
        self.assertIsNotNone(clean_shapes({**GOOD, "level": "Impossible"}))
        for change in ({"level": "Expert"}, {"seed": "x"}, {"daily": False}, {"active_ms": 0}, {"moves": -1}, {"turns": 9999},
                       {"moves": "3"}, {"unknown": 1}):
            self.assertIsNone(clean_shapes({**GOOD, **change}), change)
        self.assertIsNone(clean_shapes({k: v for k, v in GOOD.items() if k != "turns"}))
        self.assertIsNone(clean_shapes(None))

    def test_steps_are_optional_and_checked(self):
        steps = [[2, 5, 0, 1, 4200], [0, 0, 3, 3, 9000]]
        self.assertEqual(clean_shapes({**GOOD, "steps": steps}), {**GOOD, "steps": steps})
        for bad in ([], None, "2,5,0,1,4200", [[2, 5, 0, 1]], [[2, 8, 0, 1, 4200]], [[2, 5, -1, 1, 4200]], [[2, 5, 0, 1, 4.2]],
                    [[2, 5, 0, 1, 4200], [2, 0, 3, 3, 9000]], [[piece, 0, 0, 0, 0] for piece in range(25)]):
            self.assertIsNone(clean_shapes({**GOOD, "steps": bad}), bad)

    def test_hints_are_optional_and_counted_from_one(self):
        self.assertEqual(clean_shapes({**GOOD, "hints": 2}), {**GOOD, "hints": 2})
        for bad in (0, -1, 5001, "2", 1.5, True, None):
            self.assertIsNone(clean_shapes({**GOOD, "hints": bad}), bad)


if __name__ == "__main__":
    unittest.main()
