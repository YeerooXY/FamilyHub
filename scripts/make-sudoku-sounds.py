"""Makes the sounds of a full row, column or box in Sudoku: one, two and all three at once, in three styles,
and the finished board: easy, medium, hard and a new best time.

Usage: python scripts/make-sudoku-sounds.py OUTPUT_FOLDER. The game uses the marimba (owner, 28 December 2026).
"""
from pathlib import Path
import sys

from game_synth import bubble, chord, glass, glitter, marimba, mix, pad, roll, save, thump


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


CHORDS = {'F': [41, 53, 60, 65, 69, 72, 77], 'G': [43, 55, 62, 67, 71, 74, 79], 'Am': [45, 57, 64, 69, 72, 76, 81],
          'Ab': [44, 56, 63, 68, 72, 75, 80], 'Bb': [46, 58, 65, 70, 74, 77, 82], 'C': [36, 48, 60, 67, 72, 76, 79, 84, 88, 91]}


def stroke(at, name, loud=1, hold=.6):
    """One step of a finish: the blow, its chord, the held body and a quick figure on top."""
    notes = CHORDS[name]
    return ([(at, loud, thump()), (at, .45 * loud, pad(notes[1:5], hold))] + chord(marimba, at, .75 * loud, notes)
            + roll(marimba, at + .1, .06, .4 * loud, [note + 12 for note in notes[-4:]]))


def finishes():
    """Each starts with the run of a full row, box and column and goes on from there."""
    climb = run(marimba, 0, .03, .6) + run(marimba, .12, .03, .5, 12) + run(glass, .24, .028, .2, 12) + [(.02, .4, thump())]
    top = [72, 76, 79, 84, 88, 91, 96]
    yield 'easy', mix(3.0, climb + stroke(.52, 'F', .8, .5) + stroke(1.0, 'C', 1.15, 1.8) + roll(marimba, 1.3, .06, .4, top) + glitter(1.4, 14, .9, .17), .27)
    yield 'medium', mix(3.7, climb + stroke(.52, 'F', .85, .5) + stroke(.98, 'G', .95, .5) + stroke(1.44, 'C', 1.25, 2.1)
                        + roll(marimba, 1.76, .06, .42, top) + roll(glass, 2.2, .07, .16, [96, 91, 88, 84, 79]) + glitter(1.8, 18, 1.2, .18), .29)
    yield 'hard', mix(4.7, climb + stroke(.52, 'Am', .85, .5) + stroke(.98, 'F', .95, .5) + stroke(1.44, 'G', 1.05, .55) + [(1.72, .5, thump()), (1.84, .6, thump())]
                      + stroke(1.98, 'C', 1.45, 2.6) + roll(marimba, 2.3, .055, .45, top + [100]) + chord(marimba, 2.86, .6, [72, 79, 84, 88, 96], .03) + [(2.86, .6, thump())]
                      + roll(glass, 3.1, .07, .18, [103, 100, 96, 91, 88, 84, 79, 76]) + glitter(2.4, 24, 1.8, .18), .31)
    # A new best time: home is reached, and then it goes up once more.
    yield 'best', mix(5.6, climb + stroke(.52, 'F', .85, .5) + stroke(.98, 'G', .95, .5) + stroke(1.44, 'C', 1.1, .9) + roll(marimba, 1.8, .032, .5, RUN + [note + 12 for note in RUN[3:]])
                      + stroke(2.3, 'Ab', 1.1, .55) + stroke(2.76, 'Bb', 1.2, .6) + [(3.0, .5, thump()), (3.12, .65, thump())] + stroke(3.26, 'C', 1.6, 2.3)
                      + roll(marimba, 3.56, .05, .48, top + [100, 103]) + roll(glass, 4.1, .065, .2, [108, 103, 100, 96, 91, 88, 84, 79, 76, 72]) + glitter(3.5, 28, 1.7, .2), .33)


def main():
    folder = Path(sys.argv[1])
    folder.mkdir(parents=True, exist_ok=True)
    for style, sounds in (('marimba', marimba_style()), ('bubble', bubble_style()), ('glass', glass_style())):
        for level, sound in enumerate(sounds, 1):
            save(folder / f'{style}-{level}.wav', sound)

    for name, sound in finishes():
        save(folder / f'finish-{name}.wav', sound)


if __name__ == '__main__':
    main()
