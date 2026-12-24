"""One language from another copy of a film, with real files: only a sure match is added, and it lands in place."""
from array import array
import os
from pathlib import Path
import random
import shutil
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import wave

import test_music_web  # noqa: F401 (puts the package on the path)
from music_web.library import audio_tracks
from music_web.library.audio_track_sync import estimate_sync
from music_web.movie import movie_sound

RATE = 8000
SECONDS = 100


def mixed(language):
    """The same music and effects under every language. A dub says its lines where the original does, in another voice."""
    music, lines, voice = random.Random(1), random.Random(2), random.Random(language)
    levels = []
    while len(levels) < SECONDS * 100:
        levels += [music.choice((0, .3, .6, 1)) * 5000] * music.randint(8, 60)
    at = 0
    while (at := at + lines.randint(20, 220)) < SECONDS * 100:
        length, start, loud = lines.randint(15, 120), max(0, at + voice.randint(-12, 12)), voice.uniform(1500, 4500)
        for index in range(start, min(SECONDS * 100, start + length + voice.randint(-10, 10))):
            levels[index] += loud
        at += length
    noise = random.Random(9)
    grain = [noise.uniform(-1, 1) for _ in range(RATE // 100)]
    return array('h', (int(level * value) for level in levels[:SECONDS * 100] for value in grain))


@unittest.skipUnless(hasattr(os, 'O_PATH') and shutil.which('ffmpeg') and shutil.which('ffprobe'), 'Linux media paths and FFmpeg')
class AddLanguage(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.english, cls.hungarian = mixed(2), mixed(3)

    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.film = self.root / 'Film (2024).mkv'
        self.build(self.film, eng=self.english)

    def build(self, path, late=0, **tracks):
        """A Matroska file with one track for each language; `und` stands for a track without a label."""
        inputs, options = [], []
        for index, (language, samples) in enumerate(tracks.items()):
            sound = self.root / f'{path.stem}-{index}.wav'
            with wave.open(str(sound), 'wb') as out:
                out.setparams((1, 2, RATE, 0, 'NONE', None))
                out.writeframes(samples.tobytes())
            inputs += ['-itsoffset', str(late if index else 0), '-i', str(sound)]
            options += ['-map', str(index)] + ([] if language == 'und' else [f'-metadata:s:a:{index}', 'language=' + language])
        if late:  # beside a picture FFprobe reads only the first seconds
            inputs += ['-f', 'lavfi', '-i', f'testsrc2=s=640x360:d={SECONDS}']
            options += ['-map', str(len(tracks)), '-c:v', 'libx264', '-preset', 'ultrafast']
        subprocess.run([shutil.which('ffmpeg'), '-v', 'error', '-y', *inputs, *options, '-c:a', 'ac3', '-ar', '48000', str(path)],
                       check=True, timeout=60)
        return path

    def add(self, source, code='hu', **options):
        return movie_sound.add_language(shutil.which('ffmpeg'), shutil.which('ffprobe'), self.film, source, code, **options)

    def heard(self, path):
        """How far the written track is from its place, in milliseconds."""
        raw = subprocess.run([shutil.which('ffmpeg'), '-v', 'error', '-i', str(path), '-ac', '1', '-ar', str(RATE), '-f', 's16le', '-'],
                             check=True, timeout=30, stdout=subprocess.PIPE).stdout
        report = estimate_sync(self.hungarian, array('h', raw[:len(raw) // 2 * 2]))
        self.assertTrue(report['matched'])
        return report['offset_ms']

    def test_a_shifted_copy_with_both_languages_is_added_in_place(self):
        lead = array('h', bytes(2 * int(1.4 * RATE)))
        copy = self.build(self.root / 'copy.mkv', eng=lead + self.english, hun=lead + self.hungarian)
        self.assertEqual(self.add(copy), 'added')
        written = self.film.with_name('Film (2024).hu.mka')
        track, = audio_tracks.probe_audio(shutil.which('ffprobe'), written)
        self.assertEqual((track['language'], track['codec']), ('hun', 'eac3'))
        self.assertLessEqual(abs(self.heard(written)), 40)
        self.assertEqual(self.add(copy), 'present')
        self.assertEqual([path.name for path in self.root.iterdir() if path.name.startswith('.')], [])

    def test_a_track_that_starts_late_keeps_its_silence(self):
        written = self.film.with_name('Film (2024).hu.mka')
        for late in (.8, 20):
            with self.subTest(late):
                copy = self.build(self.root / 'copy.mkv', late=late, eng=self.english, hun=self.hungarian[int(late * RATE):])
                self.assertEqual(self.add(copy), 'added')
                self.assertLessEqual(abs(self.heard(written)), 40)
                written.unlink()

    def test_a_copy_without_the_original_language_matches_by_its_music(self):
        copy = self.build(self.root / 'copy.mkv', und=self.hungarian)
        self.assertEqual(self.add(copy), 'missing')
        self.assertEqual(self.add(copy, assume=True), 'added')

    def test_another_cut_and_another_film_are_refused(self):
        for name, samples in (('cut', lambda sound: sound[:60 * RATE] + sound[63 * RATE:]), ('other', lambda sound: sound[::-1])):
            with self.subTest(name):
                copy = self.build(self.root / 'copy.mkv', eng=samples(self.english), hun=samples(self.hungarian))
                self.assertEqual(self.add(copy), 'uncertain')
        self.assertFalse(self.film.with_name('Film (2024).hu.mka').exists())

    def test_answers_that_need_no_matching(self):
        half = self.build(self.root / 'half.mkv', eng=self.english[:50 * RATE], hun=self.hungarian[:50 * RATE])
        linked = self.root / 'linked.mkv'
        os.link(self.film, linked)
        with patch.object(audio_tracks, 'match_track') as match:
            self.assertEqual(self.add(half), 'uncertain')
            self.assertEqual(self.add(linked), 'same')
            self.assertEqual(self.add(self.build(self.root / 'english.mkv', eng=self.english)), 'missing')
            self.assertEqual(self.add(half, 'en'), 'present')
        match.assert_not_called()


class Languages(unittest.TestCase):
    def test_labels_and_the_single_unlabelled_track(self):
        self.assertEqual([movie_sound.spoken(value) for value in ('hun', 'eng', 'en-US', 'ger', 'deu', 'und', None)],
                         ['hu', 'en', 'en', 'deu', 'deu', None, None])
        track = lambda language, comment=False: dict(language=language, comment=comment)
        self.assertEqual(list(movie_sound.by_language([track('und')])), ['en'])
        self.assertEqual(list(movie_sound.by_language([track('und'), track('eng', True)])), ['en'])
        self.assertEqual(list(movie_sound.by_language([track('und'), track('hun')])), [None, 'hu'])
        self.assertEqual(movie_sound.by_language([]), {})


if __name__ == '__main__':
    unittest.main()
