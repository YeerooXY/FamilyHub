"""Strategies learned in a game's training sync like other fitness entries."""
import unittest
from music_web.fitness import CLEANERS
from music_web.training_kind import clean_training


class TrainingKind(unittest.TestCase):
    def test_accepts_a_strategy(self):
        self.assertIs(CLEANERS["training"], clean_training)
        good = {"game": "sudoku", "strategy": "x-wing"}
        self.assertEqual(clean_training(dict(good)), good)

    def test_rejects_bad_values(self):
        for bad in (None, {}, {"game": "sudoku"}, {"game": "wordle", "strategy": "x-wing"}, {"game": "sudoku", "strategy": "X"},
                    {"game": "sudoku", "strategy": "a" * 40}, {"game": ["sudoku"], "strategy": "x-wing"}, {"game": "sudoku", "strategy": "pairs", "more": 1}):
            self.assertIsNone(clean_training(bad), bad)


if __name__ == "__main__":
    unittest.main()
