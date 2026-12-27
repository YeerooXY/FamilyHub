"""Struck bars, drops, glass and room for the game sounds that scripts make. Mono, 32 kHz, peak -8 dB. Needs numpy."""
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


def chord(voice, at, loud, notes, spread=.012):
    return [(at + i * spread, loud, voice(note)) for i, note in enumerate(notes)]


def glitter(at, count, span, loud):
    notes = [96, 98, 100, 103, 105, 108]
    return [(at + span * i / count + random.uniform(0, .02), loud * (1 - .6 * i / count), glass(int(random.choice(notes)), .5)) for i in range(count)]


def pad(notes, length, swell=.12):
    """A soft held chord underneath, so a big ending has a body between the strokes."""
    t = np.arange(int(length * RATE)) / RATE
    sound = sum(np.sin(2 * np.pi * hertz(n) * (1 + off) * t) * loud + .3 * np.sin(4 * np.pi * hertz(n) * (1 + off) * t) * loud
                for n in notes for off, loud in ((-.0018, .5), (.0021, .5)))
    return sound / len(notes) * np.minimum(1, t / swell) * np.minimum(1, (length - t) / (length * .7)) ** 1.5


def roll(voice, start, step, loud, notes):
    return [(start + i * step, loud * (.6 + .4 * i / len(notes)), voice(note)) for i, note in enumerate(notes)]


def save(path, sound):
    with wave.open(str(path), 'wb') as file:
        file.setnchannels(1)
        file.setsampwidth(2)
        file.setframerate(RATE)
        file.writeframes((sound * 32767).astype('<i2').tobytes())
