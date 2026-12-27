"""Makes the sounds of a full row, column or box in Sudoku: one, two and all three at once, in three styles.

Usage: python scripts/make-sudoku-sounds.py OUTPUT_FOLDER. The game uses the marimba (owner, 28 December 2026).
"""
from pathlib import Path
import sys

from game_synth import bubble, chord, glass, glitter, marimba, mix, save, thump


# Nine steps up, one for each cell. C major without its two sharp-sounding neighbours, so any two notes fit together.
RUN = [64, 67, 69, 72, 74, 76, 79, 81, 84]


def run(voice, start, step, loud, up=0):
    return [(start + i * step, loud * (.55 + .05 * i), voice(note + up)) for i, note in enumerate(RUN)]


def marimba_style():
    yield mix(1.0, run(marimba, 0, .034, .7) + chord(marimba, .306, .75, [60, 72, 76, 84]), .16)
    yield mix(1.35, run(marimba, 0, .032, .6) + run(marimba, .13, .032, .5, 12) + [(.42, .5, thump())]
              + chord(marimba, .42, .75, [60, 67, 72, 76, 84, 88]) + glitter(.46, 6, .3, .16), .2)
    yield mix(1.9, run(marimba, 0, .03, .6) + run(marimba, .12, .03, .5, 12) + run(glass, .24, .028, .22, 12) + [(.02, .4, thump()), (.52, 1.0, thump())]
              + chord(marimba, .52, .8, [48, 60, 67, 72, 76, 79, 84, 88]) + chord(glass, .54, .22, [84, 88, 91, 96], .03) + glitter(.6, 14, .75, .2), .26)


def bubble_style():
    yield mix(.75, run(bubble, 0, .036, .8) + [(.33, 1, bubble(88)), (.33, .45, thump())], .07)
    yield mix(1.0, run(bubble, 0, .03, .8) + run(bubble, .15, .03, .65, 7) + [(.45, .8, thump())] + chord(bubble, .45, .8, [79, 84, 88, 91], .03), .09)
    yield mix(1.45, run(bubble, 0, .028, .8) + run(bubble, .13, .028, .65, 7) + run(bubble, .27, .026, .6, 12) + [(0, .4, thump()), (.52, 1.1, thump())]
              + chord(bubble, .52, .9, [72, 79, 84, 88, 91, 96], .035) + chord(marimba, .52, .45, [60, 67, 72, 76, 84]) + glitter(.68, 9, .4, .14), .12)


def glass_style():
    yield mix(1.2, run(glass, 0, .036, .5) + chord(glass, .324, .5, [84, 88, 91]), .24)
    yield mix(1.6, run(glass, 0, .032, .45) + run(glass, .14, .032, .35, 12) + [(.43, .4, thump())] + chord(glass, .43, .45, [72, 79, 84, 88, 91], .02) + glitter(.5, 8, .4, .18), .3)
    yield mix(2.2, run(glass, 0, .03, .45) + run(glass, .12, .03, .35, 12) + run(marimba, 0, .03, .3) + [(.5, .85, thump())]
              + chord(glass, .5, .45, [60, 67, 72, 76, 79, 84, 88, 91, 96], .018) + glitter(.58, 18, 1.0, .22), .36)


def main():
    folder = Path(sys.argv[1])
    folder.mkdir(parents=True, exist_ok=True)
    for style, sounds in (('marimba', marimba_style()), ('bubble', bubble_style()), ('glass', glass_style())):
        for level, sound in enumerate(sounds, 1):
            save(folder / f'{style}-{level}.wav', sound)


if __name__ == '__main__':
    main()
