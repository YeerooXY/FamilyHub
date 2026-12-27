"""Makes typing, deleting and the answer that lands after a lost word in Wordle, three takes of each.

Usage: python scripts/make-wordle-keys.py OUTPUT_FOLDER. Typing and deleting are recorded for the first tile; the game raises them tile by tile.
"""
from pathlib import Path
import sys

import numpy as np

from game_synth import RATE, bubble, chord, click, glass, glitter, marimba, mix, modes, save, thump


def dry(length, events):
    """Close and without a room, so quick typing stays clear."""
    out = np.zeros(int(length * RATE))
    for at, loud, sound in events:
        start = int(at * RATE)
        part = sound[:max(0, out.size - start)]
        out[start:start + part.size] += loud * part
    fade = int(.03 * RATE)
    out[-fade:] *= np.linspace(1, 0, fade)
    return out * 10 ** (-8 / 20) / np.abs(out).max()


def wood(note):
    return modes(note, .2, [(1, 1, .16), (3.93, .38, .05), (9.2, .16, .02)])


def key(body, loud=1):
    """A typewriter key: the strike, the hollow of the case and a small click as it comes back."""
    return [(0, .9 * loud, click(1, .0025)), (.001, .8 * loud, modes(body, .07, [(1, 1, .05), (2.7, .6, .03), (5.9, .5, .018)]))]


def sounds():
    yield 'type-wood', dry(.2, [(0, 1, wood(72)), (0, .22, click(1, .003))])
    yield 'delete-wood', dry(.2, [(0, .8, wood(67)), (.045, .7, wood(60))])
    yield 'type-key', dry(.13, key(64) + [(.058, .22, click(1, .002))])
    yield 'delete-key', dry(.15, key(57, .8) + [(.03, .4, click(1, .006))])
    yield 'type-pop', dry(.14, [(0, 1, bubble(72))])
    drop = bubble(65)[::-1].copy()
    yield 'delete-pop', dry(.16, [(0, 1, drop[-int(.11 * RATE):] * np.linspace(0, 1, int(.11 * RATE)) ** .5)])

    # The reel stops on the first stroke, so every take starts at once.
    yield 'land-chord', mix(1.6, [(0, .7, thump())] + chord(marimba, 0, .8, [48, 60, 67, 72, 76, 79], .03) + chord(marimba, .3, .4, [84], 0), .2)
    yield 'land-settle', mix(1.7, [(at, loud, marimba(48)) for at, loud in ((0, .9), (.19, .55), (.31, .35), (.385, .22))] + [(0, .6, thump()), (.19, .3, thump())]
                             + chord(marimba, .52, .7, [60, 64, 67, 72], .05), .2)
    yield 'land-shine', mix(2.0, [(0, .8, thump())] + chord(marimba, 0, .75, [48, 60, 64, 67, 72], .02)
                            + [(.12 + i * .07, .4, marimba(note)) for i, note in enumerate([76, 79, 84, 88])] + chord(glass, .4, .2, [84, 91, 96], .03) + glitter(.45, 9, .6, .13), .26)


def main():
    folder = Path(sys.argv[1])
    folder.mkdir(parents=True, exist_ok=True)
    for name, sound in sounds():
        save(folder / f'{name}.wav', sound)


if __name__ == '__main__':
    main()
