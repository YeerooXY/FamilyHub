"""Lining a subtitle up with made-up films: late, cut and at another speed, by the film's voices and by its own subtitles."""
import random
from statistics import median
import unittest

import test_music_web  # noqa: F401 (puts the package on the path)
from music_web.movie.subtitle_match import from_sound, from_times, line_up

try:
    import numpy as np
except ImportError:
    np = None


def dialogue(seed, count=300):
    """When the lines of a film are said, in seconds."""
    chance, at, lines = random.Random(seed), 30, []
    for _ in range(count):
        start = at + chance.choice((.2, .4, .8, 2, 5, 15))
        at = start + chance.uniform(.8, 4)
        lines.append((start, at))
    return lines


def sound_levels(lines, seed=9):
    """How loud a film is in each hundredth of a second: voices over music, noises and a loud last act."""
    chance, length = np.random.default_rng(seed), round(lines[-1][1] * 100) + 6000
    levels = np.repeat(chance.uniform(0, 3, length // 500 + 1), 500)[:length] + chance.normal(0, .6, length)
    for start, end in lines:
        levels[round(start * 100):round(end * 100)] += 2
    levels[length * 3 // 4:] += 3
    return levels.tolist()


def moved(lines, seconds, speed=1):
    return [(start * speed + seconds, end * speed + seconds) for start, end in lines]


@unittest.skipUnless(np, 'numpy')
class LineUp(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.film = dialogue(1)
        cls.sources = {'sound': from_sound(sound_levels(cls.film)), 'own subtitles': from_times(cls.film)}

    def assert_found(self, subtitle, enough=.97, within=.35):
        """The lines are back where the film says them, and it is sure that they belong there."""
        for name, speech in self.sources.items():
            with self.subTest(name):
                fit, times = line_up(speech, subtitle)
                close = sum(abs(start - right) <= within for (start, _), (right, _) in zip(times, self.film))
                self.assertGreaterEqual(close, enough * len(self.film))
                self.assertGreaterEqual(fit, 1)

    def test_a_late_and_an_early_subtitle(self):
        for seconds in (40, -25, 1.2, -.7):
            self.assert_found(moved(self.film, seconds))

    def test_parts_that_the_other_release_lacks(self):
        first, second, third = self.film[:120], self.film[120:200], self.film[200:]
        self.assert_found(moved(first, 3) + moved(second, -14) + moved(third, -52), .95)
        self.assert_found(first + moved(second, .8) + moved(third, -.6), .93)  # a slightly longer and a shorter pause

    def test_a_subtitle_for_a_film_at_another_speed(self):
        self.assert_found(moved(self.film, 2, 23.976 / 25))
        self.assert_found(moved(self.film, -4, 25 / 23.976))

    def test_other_words_in_other_lines(self):
        """A translation joins some lines and begins others a little earlier or later."""
        chance, lines = random.Random(5), []
        for start, end in self.film:
            if lines and start - lines[-1][1] < .3 and chance.random() < .5:
                lines[-1] = lines[-1][0], end
            else:
                lines.append((start + chance.uniform(-.2, .2), end + chance.uniform(-.5, .5)))
        for name, speech in self.sources.items():
            with self.subTest(name):
                fit, times = line_up(speech, moved(lines, 33))
                self.assertGreaterEqual(fit, 1)
                self.assertAlmostEqual(median(new - old for (new, _), (old, _) in zip(times, lines)), 0, delta=.2)

    def test_the_subtitle_of_another_film_or_a_few_lines_are_never_sure(self):
        for name, speech in self.sources.items():
            for seed in (2, 3, 4):
                with self.subTest(name, seed=seed):
                    for count in (300, 100, 41, 12):
                        self.assertLess(line_up(speech, dialogue(seed, count))[0], .9)
            for lines in (self.film[:30], []):
                self.assertEqual(line_up(speech, lines), (0, lines))

    def test_times_that_the_sound_cannot_improve_stay_as_they_are(self):
        for seconds in (0, .1, -.1):
            fit, times = line_up(self.sources['sound'], moved(self.film, seconds))
            self.assertEqual(times, moved(self.film, seconds))
            self.assertGreaterEqual(fit, 1)

    def test_a_silent_film_and_a_short_one_say_nothing(self):
        for levels in ([0] * 60_000, [0, 1] * 100, sound_levels(self.film)[:3000]):
            self.assertLess(line_up(from_sound(levels), self.film)[0], 1)


if __name__ == '__main__':
    unittest.main()
