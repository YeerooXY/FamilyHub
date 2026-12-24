"""When a film shows its own subtitles, read from the index of a Matroska file."""
from io import BytesIO
import os
from pathlib import Path
import shutil
import struct
import subprocess
from tempfile import TemporaryDirectory
import unittest

import test_music_web  # noqa: F401 (puts the package on the path)
from music_web.movie import own_times as own
from music_web.movie.own_times import own_times

PGS, TEXT = 'S_HDMV/PGS', 'S_TEXT/UTF8'


def part(name, *content):
    body = b''.join(content)
    return name.to_bytes((name.bit_length() + 7) // 8, 'big') + (1 << 56 | len(body)).to_bytes(8, 'big') + body


def value(name, number):
    return part(name, number.to_bytes(8, 'big'))


def track(number, codec=PGS, name='', forced=0):
    details = [value(own.TRACK_NUMBER, number), value(0x83, 17), part(own.TRACK_CODEC, codec.encode())]
    details += [part(own.TRACK_NAME, name.encode())] if name else []
    return part(own.TRACK, *details, value(own.TRACK_FORCED, forced))


def film(tracks, blocks, scale=1_000_000):
    """A Matroska file with one cluster for each (track, time, size, how long it shows if the index says so) and an index at its end."""
    info, listed = part(own.INFO, value(own.SCALE, scale)), part(own.TRACKS, *tracks)

    def contents(place):
        return part(own.SEEK_HEAD, part(own.SEEK, part(own.SEEK_ID, own.CUES.to_bytes(4, 'big')), value(own.SEEK_POSITION, place)))
    place, clusters, points = len(contents(0) + info + listed), [], []
    for number, time, size, *shown in blocks:
        start = value(0xE7, time)
        points.append(part(own.CUE, value(own.CUE_TIME, time), part(
            own.CUE_POSITIONS, value(own.CUE_TRACK, number), value(own.CUE_CLUSTER, place), value(own.CUE_BLOCK, len(start)),
            *(value(own.CUE_SHOWN, length) for length in shown))))
        clusters.append(part(own.CLUSTER, start, part(0xA3, bytes(size))))
        place += len(clusters[-1])
    return BytesIO(part(0x1A45DFA3, b'header') + part(own.SEGMENT, contents(place), info, listed, *clusters, part(own.CUES, *points)))


def pictures(number, *times):
    """Pictures that each stay for a second and a half."""
    return [row for time in times for row in ((number, time, 5000), (number, time + 1500, 34))]


def times(*args, **options):
    return list(own_times(film(*args[:2], **options), args[2]))


class Index(unittest.TestCase):
    def test_a_picture_lasts_until_it_is_taken_away_or_replaced(self):
        blocks = [(1, 1000, 5000), (1, 2500, 34), (1, 4000, 5000), (1, 5000, 700), (1, 6000, 34), (1, 9000, 5000), (1, 60_000, 34),
                  (1, 70_000, 5000)]
        self.assertEqual(times([track(1)], blocks, 6), [[(1, 2.5), (4, 5), (5, 6), (9, 19), (70, 80)]])

    def test_the_index_says_how_long_a_text_line_shows(self):
        blocks = [(1, 1000, 30, 1500), (1, 4000, 30, 60_000), (1, 30_000, 30), (1, 33_000, 30)]
        self.assertEqual(times([track(1, TEXT)], blocks, 4), [[(1, 2.5), (4, 14), (30, 33), (33, 43)]])

    def test_the_index_may_be_out_of_order_and_in_another_unit(self):
        blocks = [(1, 8000, 5000), (1, 8500, 34), (1, 2000, 5000), (1, 2500, 34)]
        self.assertEqual(times([track(1)], blocks, 2, scale=500_000), [[(1, 1.25), (4, 4.25)]])

    def test_the_most_similar_number_of_lines_comes_first(self):
        blocks = [*pictures(1, *range(0, 90_000, 3000)), *pictures(2, *range(1, 60_000, 3000)), *pictures(3, *range(2, 75_000, 3000))]
        found = times([track(1), track(2), track(3)], blocks, 21)
        self.assertEqual([(len(shown), shown[0][0]) for shown in found], [(20, .001), (25, .002), (30, 0)])

    def test_tracks_that_do_not_follow_the_dialogue_are_left_out(self):
        blocks = [row for number in range(1, 5) for row in pictures(number, *range(0, 60_000, 3000))] + pictures(5, 1000)
        others = [track(1, 'S_VOBSUB'), track(2, name='English [Commentary]'), track(3, name='English [Forced]'), track(4, forced=1), track(5)]
        self.assertEqual(times(others, blocks, 20), [])
        self.assertEqual(times(others, blocks, 1), [[(1, 2.5)]])
        self.assertEqual(times(others, blocks, 0), [])

    def test_a_file_without_an_index_or_a_broken_one_is_refused(self):
        whole = film([track(1)], pictures(1, 1000, 5000)).getvalue()
        for data in (b'', b'not a film at all', whole[:40], whole[:-30], whole.replace(own.CUES.to_bytes(4, 'big'), b'\x1c\x53\xbb\x6c')):
            with self.subTest(size=len(data)), self.assertRaises((ValueError, LookupError)):
                list(own_times(BytesIO(data), 2))


def display(time, picture):
    """One display set of a .sup file: a small picture, or the empty one that takes it away."""
    screen = struct.pack('>HHBHBBB', 1920, 1080, 16, 0, 0x80 if picture else 0, 0, 0)
    window = struct.pack('>BBHHHH', 1, 0, 100, 900, 200, 50)
    line = b'\x00\xc0\xc8\x01\x00\x00'  # 200 pixels of colour 1 and the end of the line
    parts = [(0x16, screen + (struct.pack('>BHBBHH', 1, 0, 0, 0, 100, 900) if picture else b'\x00')), (0x17, window)]
    if picture:
        parts += [(0x14, b'\x00\x00' + bytes([1, 235, 128, 128, 255])),
                  (0x15, struct.pack('>HBB', 0, 0, 0xC0) + (len(line) * 50 + 4).to_bytes(3, 'big') + struct.pack('>HH', 200, 50) + line * 50)]
    return b''.join(b'PG' + struct.pack('>IIBH', time * 90, 0, kind, len(data)) + data for kind, data in [*parts, (0x80, b'')])


@unittest.skipUnless(shutil.which('ffmpeg'), 'FFmpeg')
class RealFile(unittest.TestCase):
    def test_a_file_that_ffmpeg_wrote(self):
        with TemporaryDirectory() as location:
            root = Path(location)
            shown = [(n * 4 + 1, n * 4 + 2.6) for n in range(12)]
            (root / 'own.sup').write_bytes(b''.join(display(round(start * 1000), True) + display(round(end * 1000), False) for start, end in shown))
            (root / 'own.srt').write_text(''.join(f'{n}\n00:00:{n * 4 + 2:02d},000 --> 00:00:{n * 4 + 3:02d},500\nLine\n\n' for n in range(11)))
            video = root / 'Film.mkv'
            subprocess.run([shutil.which('ffmpeg'), '-v', 'error', '-y', '-copyts', '-f', 'lavfi', '-i', 'testsrc=size=64x48:rate=5:duration=50',
                            '-i', str(root / 'own.sup'), '-i', str(root / 'own.srt'), '-map', '0', '-map', '1', '-map', '2', '-c:v', 'mpeg4',
                            '-c:s:0', 'copy', '-c:s:1', 'srt', str(video)], check=True, timeout=60)
            with video.open('rb', buffering=0) as file:
                self.assertEqual(list(own_times(file, 12)), [shown, [(n * 4 + 2, n * 4 + 3.5) for n in range(11)]])


if __name__ == '__main__':
    unittest.main()
