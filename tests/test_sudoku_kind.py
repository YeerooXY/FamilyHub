"""Solved Sudoku results sync like other fitness entries, with strict validation."""
import unittest
from music_web.fitness import CLEANERS
from music_web.sudoku_kind import clean_sudoku

GOOD = {"seed": "daily-2026-12-10", "level": "Medium", "daily": True, "active_ms": 412000, "moves": 51, "mistakes": 2,
        "undos": 3, "note_toggles": 14, "units": {"row": 4, "col": 3, "box": 2}, "unit_order": "r3 b1 c4"}


class SudokuKind(unittest.TestCase):
    def test_is_registered_as_a_fitness_kind(self):
        self.assertIs(CLEANERS["sudoku"], clean_sudoku)

    def test_accepts_a_solved_daily_and_a_random_puzzle(self):
        self.assertEqual(clean_sudoku(dict(GOOD)), GOOD)
        random_puzzle = {"seed": "a1b2c3d4e5f60718", "level": "Hard", "daily": False, "active_ms": 90000}
        self.assertEqual(clean_sudoku(dict(random_puzzle)), random_puzzle)

    def test_rejects_bad_values(self):
        self.assertIsNotNone(clean_sudoku({**GOOD, "level": "Impossible"}))
        for change in ({"level": "Expert"}, {"seed": "x"}, {"daily": False}, {"active_ms": 0}, {"active_ms": 10 ** 9},
                       {"moves": -1}, {"units": {"row": 10}}, {"units": {"diagonal": 1}}, {"unit_order": "z1"}, {"unit_order": "r1;r2"},
                       {"unknown": 1}, {"seed": "daily-2026-12-10 "}):
            self.assertIsNone(clean_sudoku({**GOOD, **change}), change)
        self.assertIsNone(clean_sudoku(None))
        self.assertIsNone(clean_sudoku({k: v for k, v in GOOD.items() if k != "active_ms"}))


if __name__ == "__main__":
    unittest.main()
