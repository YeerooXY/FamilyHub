import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from music_web import load_intake
from music_web.library import mobile_audio
from music_web.library.finished_audio import FinishedAudio, measurement, prepare_record
from tests.test_music_intake import Base, HAVE_FFMPEG, mi


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "FFmpeg required")
class FinishedAudioTests(unittest.TestCase):
    def test_quiet_and_loud_sources_converge_preserve_original_and_reuse_output(self):
        intake = load_intake(str(Path(__file__).resolve().parents[1] / "scripts/music-intake.py"))
        with tempfile.TemporaryDirectory() as directory:
            store = FinishedAudio(directory, intake)
            for level in ("0.2", "3"):
                source = Path(directory) / (level + ".wav")
                subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i",
                    "sine=frequency=440:duration=8", "-af", "volume=" + level, str(source)],
                    check=True, capture_output=True)
                digest = intake.sha256_file(str(source))
                row, output = store.prepare(str(source), digest, 1, 7)
                self.assertAlmostEqual(row["duration"], 6, delta=.12)
                self.assertAlmostEqual(row["lufs"], -16, delta=1)
                self.assertLessEqual(row["true_peak"], -1)
                self.assertEqual(intake.sha256_file(str(source)), digest)
                with patch.object(intake, "run", side_effect=AssertionError("Cache must not re-encode")):
                    self.assertEqual(store.prepare(str(source), digest, 1, 7), (row, output))
                audio = Path(output)
                data = bytearray(audio.read_bytes())
                data[-1] ^= 1
                audio.write_bytes(data)
                with self.assertRaises(ValueError):
                    store.select(digest)

    def test_silence_never_publishes_finished_audio(self):
        intake = load_intake(str(Path(__file__).resolve().parents[1] / "scripts/music-intake.py"))
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "silence.wav"
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "anullsrc",
                            "-t", "5", str(source)], check=True, capture_output=True)
            store = FinishedAudio(directory, intake)
            digest = intake.sha256_file(str(source))
            with self.assertRaises(ValueError):
                store.prepare(str(source), digest)
            self.assertIsNone(store.select(digest))


@unittest.skipUnless(HAVE_FFMPEG, "FFmpeg required")
class ImportedSongs(Base):
    """Old MP3s, from the file through the import to the finished version."""

    def song(self, *sounds, coding=("-q:a", "4", "-write_xing", "0")):
        path = self.tmp / "song.mp3"
        inputs = [part for sound in sounds for part in ("-f", "lavfi", "-i", sound)]
        streams = "".join(f"[{number}]" for number in range(len(sounds)))
        subprocess.run(["ffmpeg", "-v", "error", "-y", *inputs, "-filter_complex",
            f"{streams}concat=n={len(sounds)}:v=0:a=1,volume=0.5", "-c:a", "libmp3lame", *coding, str(path)],
            check=True, capture_output=True)
        return path

    def finish(self, path, title="Tone", phone_copy=None):
        with patch.object(mi.CONTROL, "tolerate_glitches", True, create=True):
            item = mi.cmd_stage(SimpleNamespace(file=str(path), workspace=str(self.ws)))["item"]
            self.do_import(item, "--artist", "Sample Artist", "--album", "Sample Album", "--title", title)
        _, manifest, _ = mi.load_item(item)
        store = FinishedAudio(str(self.ws), mi)
        with patch("music_web.library.finished_audio.mobile_audio.prepare", side_effect=phone_copy):  # Phone copies have tests of their own.
            row, _ = prepare_record(store, SimpleNamespace(select=lambda *_: None), str(self.lib), item)
        self.assertEqual(store.select(manifest["import"]["library_sha256"])[0], row)
        return manifest["audio"]["duration"], row

    def test_the_whole_song_is_kept_when_the_file_announces_another_length(self):
        # 24 Dec 2026: such a song of 399 s announced 322 s, and its last 77 s would have been cut off. Others announced
        # more than they play and were refused.
        noise, tone = "anoisesrc=d=3:c=white:a=0.5:seed=1:r=44100", "sine=frequency=440:duration=7:sample_rate=44100"
        announced, row = self.finish(self.song(noise, tone))
        self.assertLess(announced, 7)
        self.assertAlmostEqual(row["duration"], 10, delta=.15)
        announced, row = self.finish(self.song(tone, noise), "Noise last")
        self.assertGreater(announced, 12)
        self.assertAlmostEqual(row["duration"], 10, delta=.15)

    def test_a_song_that_cannot_become_a_phone_copy_is_still_finished(self):
        _, row = self.finish(self.song("sine=frequency=440:duration=6:sample_rate=44100"), phone_copy=mobile_audio.Unsuitable("too peaky"))
        self.assertAlmostEqual(row["duration"], 6, delta=.15)

    def test_silence_at_the_end_is_found_when_the_file_announces_another_length(self):
        announced, row = self.finish(self.song("anoisesrc=d=3:c=white:a=0.5:seed=1:r=44100",
            "sine=frequency=440:duration=7:sample_rate=44100", "anullsrc=r=44100:cl=mono:d=2"))
        self.assertLess(announced, 8)
        self.assertAlmostEqual(row["duration"], 10.1, delta=.2)

    def test_a_song_with_damaged_pieces_is_finished_without_them(self):
        path = self.song("sine=frequency=440:duration=16:sample_rate=44100", coding=("-b:a", "128k"))
        data = bytearray(path.read_bytes())
        for part in range(8, 0, -1):  # Players skip each such piece and one frame, 26 ms.
            start = data.index(b"\xff\xfb", len(data) * part // 10)
            data[start:start] = b"junk" * 30
        path.write_bytes(data)
        announced, row = self.finish(path)
        self.assertAlmostEqual(announced, 16, delta=.05)
        self.assertAlmostEqual(row["duration"], 15.79, delta=.05)
        self.assertAlmostEqual(row["end"] - row["start"], row["duration"], delta=.05)
