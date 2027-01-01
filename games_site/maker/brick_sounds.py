"""Makes the sounds of the block game from recordings: python games_site/maker/brick_sounds.py [folder with new .wav recordings]

Works like sounds.py, for public/bricks. The music becomes a loop of 28 seconds: its end is blended into its beginning, and
a little of the loop stands before and after it, so public/bricks/sounds.js can jump back without a gap."""
import base64
import subprocess
import sys
from pathlib import Path

import numpy as np

import sounds

KEPT, DATA = sounds.SITE / 'sounds' / 'bricks', sounds.SITE / 'public' / 'bricks' / 'sound-data.js'
LOOP, BLEND, AROUND = 28, 1.2, .25
sounds.LONGEST.update({'vortex': 2.5, 'won': 2.2, 'blast': .9})


def loop(data, rate):
    long, blend, around = int(LOOP * rate), int(BLEND * rate), int(AROUND * rate)
    whole = data[:long].copy()
    part = np.linspace(0, 1, blend)
    whole[:blend] = whole[:blend] * np.sqrt(part) + data[long:long + blend] * np.sqrt(1 - part)
    whole = np.concatenate([whole[-around:], whole, whole[:around]])
    return whole * min(.12 / float(np.sqrt((whole ** 2).mean())), .84 / np.abs(whole).max())


KEPT.mkdir(parents=True, exist_ok=True)
for path in sorted(Path(sys.argv[1]).glob('*.wav')) if len(sys.argv) > 1 else []:
    data, rate = sounds.read(path)
    data = loop(data, rate) if path.stem == 'music' else sounds.cut(path.stem, data, rate)
    raw = (data * 32767).astype('<i2').tobytes()
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(rate), '-ac', '1', '-i', '-', '-ar', str(sounds.RATE), '-b:a', '64k', '-map_metadata', '-1', str(KEPT / f'{path.stem}.mp3')], input=raw, check=True)
lines = [f"    '{path.stem}': '{base64.b64encode(path.read_bytes()).decode()}'," for path in sorted(KEPT.glob('*.mp3'))]
DATA.write_text('// Made by maker/brick_sounds.py from sounds/bricks/*.mp3. Do not edit.\nglobalThis.SOUNDS = {\n' + '\n'.join(lines) + '\n};\n', encoding='utf-8', newline='\n')
print(len(lines), 'sounds,', DATA.stat().st_size // 1024, 'KB')
