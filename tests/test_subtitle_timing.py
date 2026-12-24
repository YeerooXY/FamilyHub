"""A downloaded subtitle gets the times of its film, with real files: from the film's own subtitles, its English ones or its sound."""
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import wave

from test_subtitle_match import dialogue, moved, np, sound_levels
from music_web.library import audio_tracks
from music_web.movie import subtitle_sync, subtitle_timing
from music_web.movie.movie_subtitle_import import srt, subtitle_cues

RATE = 8000
LINES = dialogue(1, 150)


def text(lines):
    return srt([(start, end, f'Line {number}\nand more') for number, (start, end) in enumerate(lines)])


@unittest.skipUnless(np and hasattr(os, 'O_PATH') and shutil.which('ffmpeg') and shutil.which('ffprobe'), 'numpy, Linux media paths and FFmpeg')
class RealFilms(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.shared = Path(cls.enterClassContext(TemporaryDirectory())).resolve()
        noise = np.random.default_rng(3).normal(0, 1, RATE // 100)
        voices = (noise * 40 * (np.exp(np.maximum(sound_levels(LINES), 0))[:, None] - 1)).clip(-30_000, 30_000).astype(np.int16).ravel()
        music = np.random.default_rng(4).normal(0, 6000, len(voices)).clip(-30_000, 30_000).astype(np.int16)
        for name, channels in (('mono', [voices]), ('surround', [music, music, voices, music, music, music]),
                               ('no centre', [voices, voices, voices, voices, voices, voices])):
            with wave.open(str(cls.shared / f'{name}.wav'), 'wb') as out:
                out.setparams((len(channels), 2, RATE, 0, 'NONE', None))
                out.writeframes(np.stack(channels, 1).tobytes())

    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.film = self.root / 'Film.mkv'
        self.addCleanup(subtitle_timing.heard.cache_clear)

    def build(self, sound='mono', own=None, layout=None):
        inputs, options = ['-i', str(self.shared / f'{sound}.wav')], ['-map', '0', '-metadata:s:a:0', 'language=eng', '-c:a', 'flac']
        if layout:
            options += ['-channel_layout', layout]
        if own:
            (self.root / 'own.srt').write_bytes(text(own))
            inputs += ['-i', str(self.root / 'own.srt')]
            options += ['-map', '1', '-metadata:s:s:0', 'language=ger', '-c:s', 'srt']
        subprocess.run([shutil.which('ffmpeg'), '-v', 'error', '-y', *inputs, *options, str(self.film)], check=True, timeout=60)

    def time(self, code, lines):
        """(how, the times that a subtitle with these lines gets)"""
        with audio_tracks.opened(self.root, directory=True) as folder:
            data, method = subtitle_timing.time_subtitle(self.film, folder, code, text(lines), shutil.which('ffmpeg'), shutil.which('ffprobe'))
        self.assertEqual(sorted(path.name for path in self.root.iterdir() if path.name.startswith('.audio')), [])
        cues = subtitle_cues(data)
        self.assertEqual([cue[2] for cue in cues[:2]], ['Line 0\nand more', 'Line 1\nand more'])
        return method, [cue[:2] for cue in cues]

    def assert_right(self, times):
        self.assertGreater(sum(abs(start - right) < .35 for (start, _), (right, _) in zip(times, LINES)), .95 * len(LINES))

    def test_by_the_sound(self):
        self.build()
        method, times = self.time('en', moved(LINES, 17))
        self.assertEqual(method, 'audio')
        self.assert_right(times)
        with patch.object(subtitle_timing, 'read_features') as read:
            self.assertEqual(self.time('hu', moved(LINES, -9))[0], 'audio')  # the Hungarian one does not read the film again
        read.assert_not_called()

    def test_by_the_centre_of_a_surround_mix(self):
        self.build('surround', layout='5.1')
        method, times = self.time('en', moved(LINES, 17))
        self.assertEqual(method, 'audio')
        self.assert_right(times)
        self.build('no centre', layout='6.0(front)')
        self.assertEqual(self.time('en', moved(LINES, 17))[0], 'audio')

    def test_by_the_films_own_subtitles(self):
        self.build(own=LINES)
        with patch.object(subtitle_timing, 'heard') as heard:
            method, times = self.time('en', moved(LINES, 17))
        heard.assert_not_called()
        self.assertEqual(method, 'embedded')
        self.assert_right(times)

    def test_own_subtitles_that_show_something_else(self):
        self.build(own=dialogue(7, 150))
        method, times = self.time('en', moved(LINES, 5))
        self.assertEqual(method, 'audio')
        self.assert_right(times)

    def test_hungarian_follows_the_english_one_that_came_with_the_film(self):
        self.build()
        english = self.root / 'Film.en.srt'
        english.write_bytes(text(LINES))
        with patch.object(subtitle_timing, 'heard') as heard:
            method, times = self.time('hu', moved(LINES, 30))
        heard.assert_not_called()
        self.assertEqual(method, 'english')
        self.assert_right(times)
        english.write_bytes(text(moved(LINES, 60)))
        with audio_tracks.opened(self.root, directory=True) as folder:
            subtitle_sync.record_timing(self.film, folder, self.film.stat(), english.name, 'audio')
        method, times = self.time('hu', moved(LINES, 30))
        self.assertEqual(method, 'audio')
        self.assert_right(times)

    def test_the_subtitle_of_another_film_keeps_its_times(self):
        self.build(own=LINES)
        for lines in (dialogue(2, 150), LINES[:20]):
            method, times = self.time('en', lines)
            self.assertIsNone(method)
            for (start, _), (before, _) in zip(times, lines, strict=True):
                self.assertAlmostEqual(start, before, delta=.001)

    def test_a_film_that_cannot_be_read(self):
        for data in (b'not a film', b''):
            self.film.write_bytes(data)
            self.assertIsNone(self.time('hu', LINES)[0])


class Text(unittest.TestCase):
    def test_a_subtitle_is_written_in_order_and_from_the_start_of_the_film(self):
        data = b'1\n00:00:01,000 --> 00:00:02,000\nFirst\n\nstill first\n\n7\n00:00:09,000 --> 00:00:10,500 X1:1\n<i>Second</i>\n\n8\n00:00:03,000 --> 00:00:04,000\n \n'
        cues = subtitle_cues(data)
        self.assertEqual(cues, [(1, 2, 'First\nstill first'), (9, 10.5, '<i>Second</i>')])
        self.assertEqual(srt([(start - 1.5, end - 1.5, words) for start, end, words in reversed(cues)] + [(-9, -8, 'Gone')]),
                         b'1\n00:00:00,000 --> 00:00:00,500\nFirst\nstill first\n\n2\n00:00:07,500 --> 00:00:09,000\n<i>Second</i>\n\n')


if __name__ == '__main__':
    unittest.main()
