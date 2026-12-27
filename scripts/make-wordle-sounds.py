"""Makes the endings of Wordle in three styles: five wins from ordinary to legendary, a win with the last guess, a loss, and the small ones.

Usage: python scripts/make-wordle-sounds.py OUTPUT_FOLDER. A win starts when its tiles start to bounce, 100 ms apart, and its big
moment falls where the tiles glow brightest, about half a second in.
"""
from pathlib import Path
import sys

import numpy as np

from game_synth import RATE, chord, glass, glitter, hertz, marimba, mix, modes, save, thump

HIT = .56


def harp(note):
    """A plucked string: every overtone in tune, the high ones gone first."""
    gone = 1.5 * 2 ** ((60 - note) / 30)
    return modes(note, 1.8, [(k, np.sin(k * np.pi * .21) / k ** 1.1, gone / (1 + .3 * k)) for k in range(1, 13)])


def music_box(note):
    return modes(note, 1.3, [(1, 1, 1.2), (2, .12, .7), (4.1, .1, .3), (6.27, .16, .12), (11, .05, .04)])


def pad(notes, length, swell=.12):
    """A soft held chord underneath, so a big ending has a body between the strokes."""
    t = np.arange(int(length * RATE)) / RATE
    sound = sum(np.sin(2 * np.pi * hertz(n) * (1 + off) * t) * loud + .3 * np.sin(4 * np.pi * hertz(n) * (1 + off) * t) * loud
                for n in notes for off, loud in ((-.0018, .5), (.0021, .5)))
    return sound / len(notes) * np.minimum(1, t / swell) * np.minimum(1, (length - t) / (length * .7)) ** 1.5


def roll(voice, start, step, loud, notes):
    return [(start + i * step, loud * (.6 + .4 * i / len(notes)), voice(note)) for i, note in enumerate(notes)]


FIVE = [60, 64, 67, 72, 76]  # one note for each tile
LADDER = [60, 64, 67, 69, 72, 74, 76, 79, 81, 84, 86, 88, 91, 93, 96]


def endings(voice):
    five = roll(voice, 0, .1, .75, FIVE)
    yield 'win-1', mix(1.5, five + chord(voice, HIT, .6, [60, 72, 76, 79]), .16)

    yield 'win-2', mix(1.9, five + roll(voice, .05, .1, .4, [72, 76, 79, 84, 88]) + [(HIT, .45, thump())]
                       + chord(voice, HIT, .65, [48, 60, 67, 72, 76, 84], .016) + glitter(HIT + .08, 7, .45, .13), .2)

    # Up through the scale, the blow, and one more reach to the top.
    yield 'win-3', mix(2.5, roll(voice, 0, .036, .65, LADDER) + [(HIT, .9, thump())] + chord(voice, HIT, .7, [48, 60, 67, 72, 76, 84, 88])
                       + [(HIT, .35, pad([48, 60, 64, 67], 1.6))] + roll(voice, HIT + .24, .09, .5, [79, 84, 88, 91]) + glitter(HIT + .6, 12, .8, .16), .24)

    # The blow comes twice: a warm surprise (A flat), then home.
    yield 'win-4', mix(3.2, roll(voice, 0, .036, .6, LADDER) + roll(glass, .1, .032, .16, [n + 12 for n in LADDER[:13]])
                       + [(HIT, 1, thump()), (HIT + .5, 1.1, thump())] + chord(voice, HIT, .7, [44, 56, 63, 68, 72, 75, 80, 84])
                       + [(HIT, .4, pad([44, 56, 60, 63], .7)), (HIT + .5, .45, pad([48, 55, 60, 64, 67], 1.9))]
                       + roll(voice, HIT + .16, .055, .45, [75, 80, 84, 87, 92]) + chord(voice, HIT + .5, .8, [48, 60, 67, 72, 76, 79, 84, 88, 91])
                       + roll(voice, HIT + .74, .07, .45, [79, 84, 88, 91, 96]) + glitter(HIT + 1.05, 16, 1.0, .18), .28)

    # The rarest one is a small piece of its own: A flat, B flat, C, each step with its blow, and a long fall of glass.
    steps = [(HIT, [44, 56, 63, 68, 72, 75, 80], [68, 72, 75, 80, 84, 87]), (HIT + .56, [46, 58, 65, 70, 74, 77, 82], [70, 74, 77, 82, 86, 89])]
    top = HIT + 1.12
    events = roll(voice, 0, .036, .6, LADDER) + roll(glass, .06, .034, .18, [n + 12 for n in LADDER[:13]]) + [(0, .4, thump())]
    for at, low, high in steps:
        events += [(at, 1, thump()), (at + .28, .45, thump()), (at, .45, pad(low[1:5], .75))] + chord(voice, at, .65, low) + roll(voice, at + .1, .07, .42, high)
    events += [(top, 1.4, thump()), (top, .65, pad([48, 55, 60, 64, 67, 72], 3.0))] + chord(voice, top, .95, [36, 48, 60, 67, 72, 76, 79, 84, 88, 91, 96], .014)
    events += roll(voice, top + .26, .06, .45, [72, 76, 79, 84, 88, 91, 96, 100]) + chord(voice, top + .84, .6, [72, 79, 84, 88, 96], .03) + [(top + .84, .6, thump())]
    events += roll(glass, top + 1.1, .075, .2, [108, 103, 100, 96, 91, 88, 84, 79, 76, 72]) + glitter(top + .3, 26, 2.0, .18)
    yield 'win-5', mix(4.8, events, .32)

    # The last guess: two heartbeats, a held breath, and the chord that lets it go.
    yield 'last', mix(2.3, [(0, .75, thump()), (.16, .5, thump()), (0, .4, pad([55, 60, 65, 67], .7))] + chord(voice, .02, .45, [55, 60, 65])
                      + chord(voice, HIT, .75, [48, 60, 64, 67, 72, 76], .045) + [(HIT, .5, pad([48, 60, 64, 67], 1.6))] + roll(voice, HIT + .42, .13, .45, [79, 84]), .24)

    # Down, softly, and a last note that looks up again.
    yield 'lost', mix(1.9, [(at, .6 - .05 * i, voice(note)) for i, (at, note) in enumerate([(0, 67), (.17, 63), (.34, 60), (.55, 56)])]
                      + chord(voice, .85, .5, [48, 55, 60], .05) + [(.55, .35, pad([44, 56, 60], .6)), (1.15, .32, voice(67))], .22)

    yield 'land', mix(1.1, [(0, .35, thump())] + chord(voice, 0, .7, [60, 67, 72, 76], .035), .18)
    yield 'badge', mix(.8, chord(voice, 0, .6, [84, 91], .07) + glitter(.12, 3, .15, .12), .16)
    yield 'badge-top', mix(1.4, chord(voice, 0, .6, [79, 84, 88, 91, 96], .06) + [(.3, .3, thump())] + glitter(.32, 9, .5, .2), .22)
    yield 'new-word', mix(.45, chord(voice, 0, .6, [76, 83], .06), .08)


def main():
    folder = Path(sys.argv[1])
    folder.mkdir(parents=True, exist_ok=True)
    for style, voice in (('marimba', marimba), ('musicbox', music_box), ('harp', harp)):
        for name, sound in endings(voice):
            save(folder / f'{style}-{name}.wav', sound)


if __name__ == '__main__':
    main()
