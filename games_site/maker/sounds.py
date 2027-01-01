"""Makes the sounds of the games site from recordings: python games_site/maker/sounds.py [folder with new .wav recordings]

Each recording is cut to its sound, made mono and equally loud, and kept as sounds/<name>.mp3. Then all of them go into
public/sound-data.js as text, so the page also has its sounds when it is opened as a file. How loud each one plays is in public/sounds.js.
Needs numpy and ffmpeg."""
import base64
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np

SITE = Path(__file__).resolve().parent.parent
KEPT, DATA = SITE / 'sounds', SITE / 'public' / 'sound-data.js'
RATE = 32000
# The longest each sound may be, in seconds. Whatever is heard often is short.
LONGEST = {
    'jump-ember': .32, 'jump-tide': .36, 'jump-quartz': .32, 'jump-volt': .32, 'jump-gale': .36, 'land': .16, 'plate': .3, 'switch': .3, 'button': .1,
    'angry': .5, 'leap': .45, 'bump': .7, 'back': .7, 'gem': .8, 'key': .9, 'join': .7, 'leave': .7, 'lever': .7, 'thud': .7, 'reset': .8, 'start': 1.6, 'home': 4, 'push': 3,
}


def read(path):
    with wave.open(str(path)) as file:
        assert file.getsampwidth() == 2, path
        data = np.frombuffer(file.readframes(file.getnframes()), '<i2').reshape(-1, file.getnchannels()).mean(1) / 32768
        return data, file.getframerate()


def loudest(data, rate):
    """The level of the loudest 50 ms. A short sound may be shorter than that."""
    size = max(1, min(len(data), rate // 20))
    return float(np.sqrt(np.convolve(data ** 2, np.ones(size) / size, 'valid').max()))


def cut(name, data, rate):
    data = data - data.mean()
    if name != 'push':  # A loop has no beginning and no end.
        loud = np.flatnonzero(np.abs(data) > np.abs(data).max() * .06)
        end = np.flatnonzero(np.abs(data) > np.abs(data).max() * .012)[-1]
        data = data[max(0, loud[0] - rate // 250):end + rate // 50]
    most = int(LONGEST.get(name, 1.1) * rate)
    ends = len(data) > most
    data = data[:most].copy()
    first, last = rate // 500, min(len(data) // 2, int(rate * (.35 * most / rate if ends else .02)))
    data[:first] *= np.linspace(0, 1, first)
    if name != 'push':
        data[-last:] *= np.linspace(1, 0, last) ** 1.5
    gain = min(.16 / loudest(data, rate), .84 / np.abs(data).max())
    return data * gain


def main():
    KEPT.mkdir(exist_ok=True)
    for path in sorted(Path(sys.argv[1]).glob('*.wav')) if len(sys.argv) > 1 else []:
        data, rate = read(path)
        data = cut(path.stem, data, rate)
        raw = (data * 32767).astype('<i2').tobytes()
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(rate), '-ac', '1', '-i', '-', '-ar', str(RATE), '-b:a', '64k', '-map_metadata', '-1', str(KEPT / f'{path.stem}.mp3')], input=raw, check=True)
        print(f'{path.stem:14} {len(data) / rate:5.2f} s   loudest {20 * np.log10(loudest(data, rate)):6.1f} dB   peak {20 * np.log10(np.abs(data).max()):5.1f} dB')
    files = sorted(KEPT.glob('*.mp3'))
    lines = [f"    '{file.stem}': '{base64.b64encode(file.read_bytes()).decode()}'," for file in files]
    DATA.write_text('// Made by maker/sounds.py from sounds/*.mp3. Do not edit.\nglobalThis.SOUNDS = {\n' + '\n'.join(lines) + '\n};\n', encoding='utf-8', newline='\n')
    print(len(files), 'sounds,', DATA.stat().st_size // 1024, 'KB')


if __name__ == '__main__':
    main()
