"""Makes the sounds of a full row, column or box in Sudoku: one, two and all three at once, in three styles.

Usage: python scripts/make-sudoku-sounds.py OUTPUT_FOLDER. Mono, 32 kHz, peak -8 dB, like the other game sounds. Needs numpy.
"""
from pathlib import Path
import sys
import wave

import numpy as np

RATE = 32000
random = np.random.default_rng(9)


def hertz(note):
    return 440 * 2 ** ((note - 69) / 12)


def modes(note, length, partials):
    """A struck bar or glass: each partial is (ratio, loudness, seconds until it is almost gone)."""
    t = np.arange(int(length * RATE)) / RATE
    sound = np.zeros_like(t)
    for ratio, loud, gone in partials:
        if hertz(note) * ratio < RATE * .45:
            sound += loud * np.sin(2 * np.pi * hertz(note) * ratio * t) * np.exp(-t * 5 / gone)
    sound[:32] *= np.linspace(0, 1, 32)
    return sound


def click(loud, gone=.006):
    t = np.arange(int(.03 * RATE)) / RATE
    noise = random.normal(size=t.size)
    return loud * (noise - np.convolve(noise, np.ones(6) / 6, 'same')) * np.exp(-t / gone)


def marimba(note):
    body = modes(note, .9, [(1, 1, .55 * 2 ** ((60 - note) / 24)), (3.93, .32, .14), (9.2, .1, .05)])
    tick = click(.10)
    body[:tick.size] += tick
    return body


def bubble(note):
    """A drop: the pitch bends up while it fades."""
    t = np.arange(int(.16 * RATE)) / RATE
    phase = 2 * np.pi * np.cumsum(hertz(note) * (1 + .75 * (1 - np.exp(-t / .03)))) / RATE
    sound = (np.sin(phase) + .22 * np.sin(2 * phase)) * np.exp(-t / .032)
    sound[:48] *= np.linspace(0, 1, 48)
    return sound


def glass(note, gone=.9):
    return modes(note, gone, [(1, 1, gone), (2.76, .35, gone * .45), (5.4, .16, gone * .2), (8.93, .06, gone * .1)])


def thump(loud=1):
    """The weight under a big one. The second and third partial carry it on a phone's small speaker."""
    t = np.arange(int(.32 * RATE)) / RATE
    phase = 2 * np.pi * np.cumsum(70 + 110 * np.exp(-t / .03)) / RATE
    sound = (np.sin(phase) + .5 * np.sin(2 * phase) + .3 * np.sin(3 * phase)) * np.exp(-t / .075)
    sound[:40] *= np.linspace(0, 1, 40)
    return loud * sound


def mix(length, events, room):
    out = np.zeros(int(length * RATE))
    for at, loud, sound in events:
        start = int(at * RATE)
        part = sound[:max(0, out.size - start)]
        out[start:start + part.size] += loud * part
    t = np.arange(int(.7 * RATE)) / RATE
    echo = np.convolve(random.normal(size=t.size) * np.exp(-t / .16), np.ones(5) / 5, 'same')
    echo /= np.sqrt((echo ** 2).sum())
    size = 2 ** int(np.ceil(np.log2(out.size + echo.size)))
    out += room * np.fft.irfft(np.fft.rfft(out, size) * np.fft.rfft(echo, size), size)[:out.size]
    out = np.tanh(1.3 * out / np.abs(out).max())
    fade = int(.25 * RATE)
    out[-fade:] *= np.linspace(1, 0, fade) ** 2
    return out * 10 ** (-8 / 20) / np.abs(out).max()


# Nine steps up, one for each cell. C major without its two sharp-sounding neighbours, so any two notes fit together.
RUN = [64, 67, 69, 72, 74, 76, 79, 81, 84]


def run(voice, start, step, loud, up=0):
    return [(start + i * step, loud * (.55 + .05 * i), voice(note + up)) for i, note in enumerate(RUN)]


def chord(voice, at, loud, notes, spread=.012):
    return [(at + i * spread, loud, voice(note)) for i, note in enumerate(notes)]


def glitter(at, count, span, loud):
    notes = [96, 98, 100, 103, 105, 108]
    return [(at + span * i / count + random.uniform(0, .02), loud * (1 - .6 * i / count), glass(int(random.choice(notes)), .5)) for i in range(count)]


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
            with wave.open(str(folder / f'{style}-{level}.wav'), 'wb') as file:
                file.setnchannels(1)
                file.setsampwidth(2)
                file.setframerate(RATE)
                file.writeframes((sound * 32767).astype('<i2').tobytes())


if __name__ == '__main__':
    main()
