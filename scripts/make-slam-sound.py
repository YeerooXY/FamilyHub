"""Makes the blow of Topple's block at the bottom of the hole (owner, 29 Dec 2026: it has to feel that it hit hard).

Usage: python scripts/make-slam-sound.py OUTPUT_FOLDER. A deep stroke with the crack of stone on top, and a few loose stones after it.
"""
from pathlib import Path
import sys

import numpy as np

from game_synth import RATE, mix, modes, random, save, thump


def boom():
    """The body: a pitch that drops from the stroke to the floor. The overtones carry it on a phone's small speaker."""
    t = np.arange(int(.75 * RATE)) / RATE
    phase = 2 * np.pi * np.cumsum(44 + 120 * np.exp(-t / .045)) / RATE
    body = np.tanh(2.2 * np.sin(phase) * np.exp(-t / .2)) + .35 * np.sin(3 * phase) * np.exp(-t / .09)
    body[:30] *= np.linspace(0, 1, 30)
    return body


def crack(length, close):
    """Broken stone: noise that starts bright and closes at once."""
    count = int(length * RATE)
    t = np.arange(count) / RATE
    noise, low, out = random.normal(size=count), 0.0, np.empty(count)
    for i, open_by in enumerate(.08 + .75 * np.exp(-t / close)):
        low += open_by * (noise[i] - low)
        out[i] = low
    return out / np.abs(out).max() * np.exp(-t / (length * .22))


def main():
    folder = Path(sys.argv[1])
    folder.mkdir(parents=True, exist_ok=True)
    events = [(0, 1, boom()), (0, .55, thump()), (0, .6, crack(.32, .02)), (.004, .3, modes(45, .35, [(1, 1, .2), (2.7, .6, .12), (5.1, .35, .06)]))]
    for at in np.sort(random.uniform(.13, .62, 9)):
        events.append((at, .13 * (1 - at), modes(74 + random.uniform(-9, 12), .08, [(1, 1, .04), (2.3, .5, .02)])))
    save(folder / 'slam.wav', mix(1.15, events, .16))


if __name__ == '__main__':
    main()
