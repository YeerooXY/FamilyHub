"""Draws room.svg, the layout sketch of the example room in README.md (kept as room.png): python docs/plans/three-heroes/room.py"""
import math
from pathlib import Path

T = 40  # one square; the room is 32 by 18 of them, the same on every screen
out = []
add = out.append


def block(x, y, w, h, fill='#39404d', edge='#596274'):
    add(f'<rect x="{x*T}" y="{y*T}" width="{w*T}" height="{h*T}" fill="{fill}"/><rect x="{x*T}" y="{y*T}" width="{w*T}" height="6" fill="{edge}"/>')


def pool(x, y, w, colour, light):
    waves = ''.join(f'q{T/4} -8 {T/2} 0 t{T/2} 0 ' for _ in range(int(w)))
    add(f'<path d="M{x*T} {y*T+10} {waves} V{(y+1)*T} H{x*T} Z" fill="{colour}"/><path d="M{x*T} {y*T+10} {waves}" fill="none" stroke="{light}" stroke-width="4"/>')


def eyes(cx, cy, gap=8, r=4.5):
    for side in (-1, 1):
        add(f'<circle cx="{cx+side*gap}" cy="{cy}" r="{r}" fill="#fff"/><circle cx="{cx+side*gap+1.5}" cy="{cy}" r="2.2" fill="#15171c"/>')


def spiky(cx, cy, r, colour, dark):
    points = [(cx + math.cos(i * math.pi / 11) * (r * 1.42 if i % 2 else r), cy + math.sin(i * math.pi / 11) * (r * 1.42 if i % 2 else r)) for i in range(22)]
    add(f'<polygon points="{" ".join(f"{x:.1f},{y:.1f}" for x, y in points)}" fill="{dark}"/><circle cx="{cx}" cy="{cy}" r="{r}" fill="{colour}"/>')
    eyes(cx, cy - 2, 6, 4)
    add(f'<path d="M{cx-6} {cy+9} q6 -5 12 0" fill="none" stroke="#15171c" stroke-width="2.5" stroke-linecap="round"/>')


def ember(x, y):
    cx, base = x * T, y * T
    add(f'<path d="M{cx} {base-52} C{cx+8} {base-38} {cx+20} {base-32} {cx+18} {base-14} Q{cx+16} {base} {cx} {base} Q{cx-16} {base} {cx-18} {base-14} C{cx-19} {base-26} {cx-10} {base-30} {cx} {base-52}Z" fill="#ff8a3c"/>')
    eyes(cx, base - 17)


def tide(x, y):
    cx, base = x * T, y * T
    add(f'<path d="M{cx} {base-50} C{cx+14} {base-34} {cx+20} {base-26} {cx+18} {base-14} Q{cx+16} {base} {cx} {base} Q{cx-16} {base} {cx-18} {base-14} C{cx-20} {base-26} {cx-14} {base-34} {cx} {base-50}Z" fill="#4aa8ff"/>')
    eyes(cx, base - 17)


def quartz(x, y):
    cx, base = x * T, y * T
    add(f'<path d="M{cx-12} {base} L{cx-22} {base-18} L{cx-12} {base-42} L{cx+12} {base-42} L{cx+22} {base-18} L{cx+12} {base}Z" fill="#b48cff"/><path d="M{cx-12} {base-42} L{cx-3} {base-28} L{cx+12} {base-42}Z" fill="#d9c6ff"/>')
    eyes(cx, base - 17)


def torch(x, y):
    add(f'<rect x="{x*T-4}" y="{y*T-30}" width="8" height="30" fill="#7b6a58"/><path d="M{x*T} {y*T-54} q13 14 0 26 q-13 -12 0 -26Z" fill="#ffb347"/>')


def button(x, y, colour, wide=1.4, down=False):
    add(f'<rect x="{x*T}" y="{y*T-(5 if down else 10)}" width="{wide*T}" height="{5 if down else 10}" rx="3" fill="{colour}"/>')


add('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" role="img"><rect width="1280" height="720" fill="#1b1e25"/>')
for x in range(0, 32, 4):
    add(f'<rect x="{x*T}" y="0" width="{2*T}" height="720" fill="#1e222a"/>')
# Walls, ground floor, middle floor with the step up to it, top floor.
block(0, 0, 32, 1); block(0, 0, 1, 18); block(31, 0, 1, 18)
block(0, 16, 32, 2)
block(8, 11, 19, 1); block(5.8, 13.4, 2.2, .5)
block(3.6, 6, .4, 1); block(5, 6, 22, 1)
# The light: from the lamp beside the gate to Quartz, who bends it up through the glass to the eye under the ceiling.
beam = f'M{7.4*T} {15.45*T} H{4.5*T} V{1.6*T}'
add(f'<path d="{beam}" fill="none" stroke="#ffe98a" stroke-opacity=".28" stroke-width="18"/><path d="{beam}" fill="none" stroke="#fff3bf" stroke-width="5"/>')
add(f'<rect x="{4*T}" y="{6*T}" width="{T}" height="{T}" fill="#8fd3e8" fill-opacity=".35"/>')
add(f'<rect x="{7.3*T}" y="{15.1*T}" width="22" height="28" rx="5" fill="#ffe98a"/><circle cx="{4.5*T}" cy="{1.35*T}" r="13" fill="#ffe98a"/><circle cx="{4.5*T}" cy="{1.35*T}" r="6" fill="#6b5a1c"/>')
# Ground floor: the gate the light keeps open, the water, the lever.
add(f'<rect x="{8.6*T}" y="{12*T}" width="16" height="30" fill="#ffe98a"/><rect x="{8.6*T}" y="{12*T+38}" width="16" height="{4*T-38}" fill="#ffe98a" fill-opacity=".13"/>')
pool(12, 16, 6, '#1f6fd0', '#8ccaff')
add(f'<rect x="{23.1*T}" y="{16*T-10}" width="26" height="10" rx="3" fill="#8b94a6"/><path d="M{23.4*T} {16*T-10} l16 -26" stroke="#c4cbd8" stroke-width="6" stroke-linecap="round"/><circle cx="{23.4*T+17}" cy="{16*T-38}" r="7" fill="#4aa8ff"/>')
# The two lifts the lever starts.
for x, w, y in ((1.2, 2.2, 14.2), (27.3, 3.4, 12.6)):
    add(f'<path d="M{x*T+6} {6*T} V{y*T} M{(x+w)*T-6} {6*T} V{y*T}" stroke="#4b5364" stroke-width="4" stroke-dasharray="10 8"/><rect x="{x*T}" y="{y*T}" width="{w*T}" height="14" rx="4" fill="#4aa8ff"/>')
# Middle floor: lava between two torches.
pool(14, 11, 6, '#d2481c', '#ffb37a')
torch(12.6, 11); torch(21.4, 11)
# Top floor: acid, the black pool nobody crosses with the bridge the torches bring, the heavy button, the exits.
pool(8.5, 6, 4, '#6f43c9', '#c9adff')
pool(15, 6, 4, '#07080a', '#565d6b')
add(f'<rect x="{15*T}" y="{5.72*T}" width="{4*T}" height="11" rx="4" fill="#ffb347"/>')
button(20.2, 6, '#64d17a', 1.6, True)
for i, colour in enumerate(('#ff8a3c', '#4aa8ff', '#b48cff')):
    x = (22.6 + i * 1.5) * T
    add(f'<path d="M{x} {6*T} v-50 a22 22 0 0 1 44 0 v50Z" fill="#0f1116" stroke="{colour}" stroke-width="5"/>')
# Everyone.
quartz(4.5, 16); tide(22.3, 16); ember(23.4, 11)
spiky(21 * T, 6 * T - 27, 17, '#64d17a', '#2f8a45')
spiky(10.4 * T, 11 * T - 24, 17, '#ff5a52', '#a3241f')
spiky(13.6 * T, 3.2 * T, 17, '#ffd23f', '#b58a10')
add('</svg>')
Path(__file__).with_name('room.svg').write_text('\n'.join(out), encoding='utf-8')
