"""Makes the sound of every Wordle badge that has none from make-wordle-sounds.py (owner, 28 Dec 2026).

Usage: python scripts/make-wordle-badge-sounds.py OUTPUT_FOLDER. Good ones climb, weak ones step down and stay soft, and the badges
with a picture sound like it: a cat, a bouncing donut, a galloping zebra, piano keys, a rolling die.
"""
from pathlib import Path
import sys

import numpy as np

from game_synth import RATE, bubble, chord, click, glitter, marimba, mix, modes, pad, roll, save, thump


def piano(note):
    gone = 1.6 * 2 ** ((60 - note) / 30)
    sound = modes(note, 1.1, [(k * (1 + .0004 * k * k), 1 / k ** 1.35, gone / (1 + .45 * k)) for k in range(1, 11)])
    tick = click(.05)
    sound[:tick.size] += tick
    return sound


def meow():
    """A voice that opens from "mi" to "a" and closes to "ow", with a rise and a longer fall in pitch."""
    length = .62
    t = np.arange(int(length * RATE)) / RATE
    at = t / length
    pitch = np.interp(at, [0, .22, .5, 1], [520, 760, 700, 430]) * (1 + .012 * np.sin(2 * np.pi * 6.5 * t))
    first = np.interp(at, [0, .12, .4, .75, 1], [420, 600, 1250, 950, 520])
    second = np.interp(at, [0, .12, .4, .75, 1], [2900, 2700, 2000, 1500, 1000])
    phase = 2 * np.pi * np.cumsum(pitch) / RATE
    sound = np.zeros_like(t)
    for k in range(1, 15):
        tone = k * pitch
        loud = np.exp(-((tone - first) / 420) ** 2) + .55 * np.exp(-((tone - second) / 520) ** 2) + .05 / k
        sound += loud * np.sin(k * phase) * (tone < RATE * .45)
    return sound * np.interp(at, [0, .07, .35, .7, 1], [0, .75, 1, .6, 0])


def hoof(note):
    """A hollow wooden knock."""
    sound = modes(note, .16, [(1, 1, .09), (2.4, .5, .05), (4.7, .2, .03)])
    tick = click(.25)
    sound[:tick.size] += tick
    return sound


def badges():
    yield 'good', mix(.6, roll(marimba, 0, .085, .7, [67, 72]), .1)
    yield 'excellent', mix(.85, roll(marimba, 0, .07, .7, [67, 72, 76, 79]) + chord(marimba, .29, .5, [72, 84], .02) + glitter(.36, 4, .2, .12), .15)
    yield 'best', mix(.8, roll(marimba, 0, .08, .65, [72, 79]) + chord(marimba, .17, .55, [72, 76, 84], .015), .14)
    yield 'great', mix(1.0, roll(marimba, 0, .06, .65, [72, 76, 79, 84]) + chord(marimba, .26, .6, [72, 79, 84, 88], .015) + glitter(.36, 6, .3, .14), .18)
    # A known opening: two calm chords, like the first line of a book.
    yield 'book', mix(.9, chord(marimba, 0, .5, [60, 65, 69], .03) + chord(marimba, .24, .6, [60, 64, 67, 72], .03) + [(0, .25, pad([53, 60, 65], .35)), (.24, .3, pad([48, 60, 64], .6))], .16)
    yield 'opener', mix(.8, roll(marimba, 0, .11, .6, [72, 74, 79]) + [(0, .3, pad([60, 67, 72], .7))], .16)
    yield 'inaccuracy', mix(.5, roll(marimba, 0, .11, .55, [69, 67]), .08)
    yield 'mistake', mix(.6, [(0, .55, marimba(66)), (.13, .5, marimba(62))], .1)
    yield 'blunder', mix(.7, [(0, .6, marimba(61)), (.15, .65, marimba(55)), (.15, .5, marimba(54)), (.15, .55, thump())], .12)
    # Almost: it reaches for the note and slips under it.
    yield 'miss', mix(.7, [(0, .5, marimba(72)), (.1, .55, marimba(76)), (.24, .5, marimba(75)), (.38, .45, marimba(71))], .12)
    yield 'unlucky', mix(.85, [(0, .55, marimba(70)), (.14, .5, marimba(69)), (.28, .5, marimba(68)), (.42, .5, marimba(67)), (.44, .3, marimba(68))], .16)

    knocks = [0, .07, .15, .21, .3, .41, .54]
    yield 'dice', mix(.95, [(at, .75 - .06 * i, hoof([86, 81, 88, 79, 84, 80, 76][i])) for i, at in enumerate(knocks)] + chord(marimba, .66, .5, [72, 79], .03), .1)
    yield 'donut', mix(.95, [(at, loud, bubble(note)) for at, loud, note in ((0, 1, 55), (.2, .9, 60), (.35, .8, 64), (.46, .7, 67), (.54, .6, 72))]
                       + chord(marimba, .62, .5, [76, 79, 84], .02), .12)
    gallop = [(at + bar, loud, note) for bar in (0, .27, .54) for at, loud, note in ((0, .55, 67), (.075, .6, 71), (.15, .95, 62))]
    yield 'zebra', mix(1.05, [(at, loud, hoof(note)) for at, loud, note in gallop], .1)
    # Only the black keys.
    yield 'ebony', mix(1.2, roll(piano, 0, .075, .7, [66, 68, 70, 73, 75, 78]) + chord(piano, .47, .6, [54, 66, 70, 73, 82], .01), .16)
    yield 'bangi', mix(.75, [(0, 1, meow())], .1)


def main():
    folder = Path(sys.argv[1])
    folder.mkdir(parents=True, exist_ok=True)
    for name, sound in badges():
        save(folder / f'badge-{name}.wav', sound)


if __name__ == '__main__':
    main()
