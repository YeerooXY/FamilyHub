"""Makes the sound of a new game, the same for every game (owner, 28 Dec 2026: the old one was not exciting).

Usage: python scripts/make-new-game-sound.py OUTPUT_FOLDER. A breath of air lifts it, the tiles run up, and a bright chord opens the board.
"""
from pathlib import Path
import sys

import numpy as np

from game_synth import RATE, chord, glass, glitter, marimba, mix, pad, random, roll, save, thump

OPEN = .46  # the new board has slid in


def rush(length):
    """Air that rises: noise through a band that climbs and closes as the board lands."""
    count = int(length * RATE)
    at = np.arange(count) / count
    noise, low, band = random.normal(size=count), 0.0, 0.0
    out = np.empty(count)
    for i, tune in enumerate(2 * np.sin(np.pi * (300 + 3800 * at ** 1.6) / RATE)):
        low += tune * band
        band += tune * (noise[i] - low - .45 * band)
        out[i] = band
    return out / np.abs(out).max() * at ** 1.5 * np.minimum(1, (1 - at) / .12)


def main():
    folder = Path(sys.argv[1])
    folder.mkdir(parents=True, exist_ok=True)
    events = [(0, .4, rush(OPEN + .06))] + roll(marimba, .04, .052, .7, [55, 60, 64, 67, 72, 76, 79, 84])
    events += [(OPEN, .75, thump()), (OPEN, .35, pad([48, 55, 60, 64, 67], .9))] + chord(marimba, OPEN, .75, [60, 67, 72, 76, 79, 88], .012)
    events += [(OPEN + .15, .45, marimba(84)), (OPEN + .25, .5, marimba(91))] + roll(glass, OPEN + .27, .07, .16, [96, 100, 103]) + glitter(OPEN + .3, 8, .5, .13)
    save(folder / 'new-game.wav', mix(1.55, events, .2))


if __name__ == '__main__':
    main()
