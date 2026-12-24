"""When a film shows its own picture subtitles, read from the index of a Matroska file."""
from io import BytesIO
import os
from pathlib import Path
import shutil
import struct
import subprocess
from tempfile import TemporaryDirectory
import unittest

import test_music_web  # noqa: F401 (puts the package on the path)
from music_web.movie import movie_subtitle_import as importer
from music_web.movie import picture_times as pictures
from music_web.movie.picture_times import picture_times

PGS, TEXT = 'S_HDMV/PGS', 'S_TEXT/UTF8'


def part(name, *content):
    body = b''.join(content)
    return name.to_bytes((name.bit_length() + 7) // 8, 'big') + (1 << 56 | len(body)).to_bytes(8, 'big') + body


def value(name, number):
    return part(name, number.to_bytes(8, 'big'))


def track(number, codec=PGS, language='eng', name='', forced=0, newer=''):
    details = [value(pictures.TRACK_NUMBER, number), value(0x83, 17), part(pictures.TRACK_CODEC, codec.encode())]
    details += [part(pictures.TRACK_LANGUAGE, language.encode())] if language else []
    details += [part(pictures.TRACK_LANGUAGE_NEW, newer.encode())] if newer else []
    details += [part(pictures.TRACK_NAME, name.encode())] if name else []
    return part(pictures.TRACK, *details, value(pictures.TRACK_FORCED, forced))


def film(tracks, blocks, scale=1_000_000):
    """A Matroska file with one cluster for each (track, time, size) and an index at its end."""
    info, listed = part(pictures.INFO, value(pictures.SCALE, scale)), part(pictures.TRACKS, *tracks)

    def contents(place):
        return part(pictures.SEEK_HEAD, part(pictures.SEEK, part(pictures.SEEK_ID, pictures.CUES.to_bytes(4, 'big')),
                                             value(pictures.SEEK_POSITION, place)))
    place, clusters, points = len(contents(0) + info + listed), [], []
    for number, time, size in blocks:
        start = value(0xE7, time)
        points.append(part(pictures.CUE, value(pictures.CUE_TIME, time), part(
            pictures.CUE_POSITIONS, value(pictures.CUE_TRACK, number), value(pictures.CUE_CLUSTER, place), value(pictures.CUE_BLOCK, len(start)))))
        clusters.append(part(pictures.CLUSTER, start, part(0xA3, bytes(size))))
        place += len(clusters[-1])
    return BytesIO(part(0x1A45DFA3, b'header') + part(pictures.SEGMENT, contents(place), info, listed, *clusters, part(pictures.CUES, *points)))


def shown(number, *times):
    """Pictures that each stay for a second and a half."""
    return [row for time in times for row in ((number, time, 5000), (number, time + 1500, 34))]


class Pictures(unittest.TestCase):
    def test_each_picture_lasts_until_it_is_taken_away_or_replaced(self):
        blocks = [(1, 1000, 5000), (1, 2500, 34), (1, 4000, 5000), (1, 5000, 700), (1, 6000, 34), (1, 9000, 5000), (1, 60_000, 34),
                  (1, 70_000, 5000)]
        self.assertEqual(picture_times(film([track(1)], blocks), 'en', 6),
                         [(1000, 2500), (4000, 5000), (5000, 6000), (9000, 19_000), (70_000, 80_000)])

    def test_the_index_may_be_out_of_order_and_in_another_unit(self):
        blocks = [(1, 8000, 5000), (1, 8500, 34), (1, 2000, 5000), (1, 2500, 34)]
        self.assertEqual(picture_times(film([track(1)], blocks, scale=500_000), 'en', 2), [(1000, 1250), (4000, 4250)])

    def test_the_wanted_language_then_english_then_any(self):
        tracks = [track(1, language='ger'), track(2, language='', newer='en-GB'), track(3, language='hun'), track(4)]
        blocks = [row for number in (1, 2, 3, 4) for row in shown(number, number * 100, number * 100 + 5000)]
        first = lambda tracks, code: picture_times(film(tracks, blocks), code, 2)[0][0]
        self.assertEqual((first(tracks, 'en'), first(tracks, 'hu')), (200, 300))
        self.assertEqual((first(tracks[:2], 'hu'), first(tracks[:1], 'hu'), first(tracks[:1], 'en')), (200, 100, 100))

    def test_tracks_that_do_not_follow_the_dialogue_are_left_out(self):
        blocks = [row for number in range(1, 6) for row in shown(number, *range(0, 60_000, 3000))] + shown(6, 1000)
        others = [track(1, codec=TEXT), track(2, name='English [Commentary]'), track(3, name='English [Forced]'), track(4, forced=1), track(6)]
        self.assertEqual(picture_times(film(others, blocks), 'en', 20), [])
        self.assertEqual(len(picture_times(film([*others, track(5)], blocks), 'en', 20)), 20)
        self.assertEqual(len(picture_times(film(others, blocks), 'en', 2)), 1)

    def test_a_file_without_an_index_or_a_broken_one_is_refused(self):
        whole = film([track(1)], shown(1, 1000, 5000)).getvalue()
        for data in (b'', b'not a film at all', whole[:40], whole[:-30], whole.replace(pictures.CUES.to_bytes(4, 'big'), b'\x1c\x53\xbb\x6c')):
            with self.subTest(size=len(data)), self.assertRaises((ValueError, LookupError)):
                picture_times(BytesIO(data), 'en', 2)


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


@unittest.skipUnless(hasattr(os, 'O_PATH') and shutil.which('ffmpeg'), 'Linux media paths and FFmpeg')
class RealFile(unittest.TestCase):
    def test_a_file_that_ffmpeg_wrote(self):
        with TemporaryDirectory() as location:
            root = Path(location).resolve()
            times = [(n * 4000 + 1000, n * 4000 + 2600) for n in range(12)]
            (root / 'own.sup').write_bytes(b''.join(display(start, True) + display(end, False) for start, end in times))
            video = root / 'Film.mkv'
            subprocess.run([shutil.which('ffmpeg'), '-v', 'error', '-y', '-copyts', '-f', 'lavfi', '-i', 'testsrc=size=64x48:rate=5:duration=50', '-i',
                            str(root / 'own.sup'), '-map', '0', '-map', '1', '-c:v', 'mpeg4', '-c:s', 'copy', '-metadata:s:s:0', 'language=eng',
                            str(video)], check=True, timeout=60)
            text = b''.join(f'{n}\n00:00:{n:02d},000 --> 00:00:{n:02d},900\nLine\n\n'.encode() for n in range(1, 13))
            reference = importer.picture_reference(video, 'hu', text).decode()
            self.assertEqual([(importer.milliseconds(cue[2]), importer.milliseconds(cue[4])) for cue in importer.CUE_TIME.finditer(reference)], times)
            self.assertIsNone(importer.picture_reference(video, 'hu', text * 4))
            video.write_bytes(b'not a film')
            self.assertIsNone(importer.picture_reference(video, 'en', text))
