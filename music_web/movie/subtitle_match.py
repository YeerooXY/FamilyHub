"""Lines a subtitle up with a film, by its voices or by the times of the film's own subtitles.

Either way there is one value for each twentieth of a second, high while somebody speaks. Every line looks for the shift at
which it shows during speech and begins where a pause ends. Lines that follow each other share a shift, unless many of them
together ask for another one, as after a scene that the other release lacks. The aligner used before, alass, moved the lines
of films with loud music by minutes (24 Dec 2026).
"""
import math
from typing import NamedTuple


STEP = .05  # seconds from one value to the next
REACH = 120  # seconds that a subtitle may be early or late
FAR = 30  # seconds; a shift that differs by this much from the one before needs twice the proof
NEAR, SMALL = 3, .5  # smaller differences between parts of a film, in seconds, need less proof
RATES = 1, 25 / 23.976, 23.976 / 25, 24 / 23.976, 23.976 / 24, 25 / 24, 24 / 25  # subtitles made for a film at another speed
EDGE = 8  # values that count as just before or just after the beginning of a line
SHORTEST, USUAL, LONGEST = 6, 40, 120  # values that a line counts for
ENOUGH = .3  # how well the lines of the right subtitle fit on average
FEW_LINES, SURE_LINES = 40, 300  # a few lines fit somewhere in any film, and below 300 chance still helps


class Speech(NamedTuple):
    """When somebody speaks in a film."""
    values: object  # above 0 while somebody speaks, below 0 in a pause; the fit of one line varies by 1 from place to place
    change: float  # how much better some lines must fit before they get a shift of their own
    lead: float  # seconds that a line shows before its first word
    close: float  # seconds that say nothing, because the beginning of a word is no more exact


def speech(levels, change, lead=0, close=0):
    """What counts is how much louder a moment is than the ten seconds around it on either side.

    The scale makes the clear voices of one film comparable with the noisy ones of another."""
    import numpy as np

    window = min(round(20 / STEP), len(levels) - 1) | 1

    def around(signal):
        sums = np.concatenate(([0], np.cumsum(np.pad(signal, window // 2, mode='reflect'), dtype=np.float64)))
        return (sums[window:] - sums[:-window]) / window

    middle = around(levels)
    spread = np.sqrt(np.maximum(around(levels ** 2) - middle ** 2, 0))
    values = np.clip((levels - middle) / (spread + .3), -2, 2)
    total = np.concatenate(([0], np.cumsum(values, dtype=np.float64)))
    return Speech(values / max(gain(total, np.arange(len(values)), 0, USUAL).std(), 1e-6), change, lead, close)


def from_times(times):
    """The speech in a film whose own subtitles show at these times."""
    import numpy as np

    levels = np.zeros(round(max(end for _, end in times) / STEP) + 1, np.float32)
    for start, end in times:
        levels[round(start / STEP):round(end / STEP)] = 1
    return speech(levels, change=16)


def from_sound(levels):
    """The speech in a film whose voices are this loud, with a value for each hundredth of a second."""
    import numpy as np

    every = round(STEP * 100)
    return speech(np.asarray(levels[:len(levels) // every * every], np.float32).reshape(-1, every).mean(1), change=24, lead=.15, close=.35)


def settle(total, lines, reach, change):
    """(how well the lines fit together, the shift of each) for shifts up to `reach`, both counted in values."""
    import numpy as np

    shifts = np.arange(-reach, reach + 1)
    score, ways = np.zeros(len(shifts)), []
    for line in lines:
        top = int(score.argmax())
        moved = score[top] - change * (1 + np.abs(shifts - shifts[top]) * STEP / FAR)
        ways.append((top, moved > score))
        score = np.maximum(score, moved) + gain(total, shifts, *line)
    place = int(score.argmax())
    best, moves = score[place], []
    for top, jumps in reversed(ways):
        moves.append(int(shifts[place]))
        place = top if jumps[place] else place
    return best, moves[::-1]


def gain(total, shifts, start, length):
    """How well a line fits at each shift."""
    import numpy as np

    first = start + shifts
    before, begin, after, end = (total[np.clip(first + step, 0, len(total) - 1)] for step in (-EDGE, 0, EDGE, length))
    fits = (end - begin) / math.sqrt(length) + (after - 2 * begin + before) / 4
    return np.where((first < 0) | (first + length >= len(total)), -.3, fits)


def line_up(film, cues):
    """(how well the lines fit, their new times). From 1 on, it is surely the right subtitle."""
    import numpy as np

    if len(cues) < FEW_LINES:
        return 0, list(cues)
    total = np.concatenate(([0], np.cumsum(film.values, dtype=np.float64)))
    reach, near = round(REACH / STEP), round(NEAR / STEP)

    def lines(rate):
        return [(round(start * rate / STEP), min(max(round((end - start) * rate / STEP), SHORTEST), LONGEST)) for start, end in cues]

    everywhere = np.arange(-reach, reach + 1)
    rate = max(RATES, key=lambda rate: sum(gain(total, everywhere, *line) for line in lines(rate)).max())
    fit, moves = settle(total, lines(rate), reach, film.change)
    # Between two parts of a broadcast the pause for the commercials was a little longer or shorter.
    _, small = settle(total, [(start + move, length) for (start, length), move in zip(lines(rate), moves)], near, film.change * SMALL)
    fit /= len(cues) * ENOUGH * max(1, math.sqrt(SURE_LINES / len(cues)))
    shifts = [(move + more) * STEP - film.lead for move, more in zip(moves, small)]
    if rate == 1 and max(map(abs, shifts)) <= film.close:
        return float(fit), list(cues)
    return float(fit), [(start * rate + shift, end * rate + shift) for (start, end), shift in zip(cues, shifts)]
