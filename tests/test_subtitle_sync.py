"""Subtitle alignment and timing metadata tests with local fixtures."""
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from music_web.library import audio_tracks
from music_web.movie import movie_subtitle_import as importer
from music_web.movie import subtitle_sync


REAL_ALASS_PATH = subtitle_sync.alass_path


def srt(seconds, text=b'Fixture'):
    return f'1\n00:00:{seconds:02},000 --> 00:00:{seconds + 1:02},000\n'.encode() + text + b'\n'


class AlignmentTests(unittest.TestCase):
    video = Path('/library/Film, part 1.mkv')

    def setUp(self):
        self.enterContext(patch.object(subtitle_sync.shutil, 'which', side_effect=lambda name: '/usr/bin/' + name))
        self.enterContext(patch.object(subtitle_sync, 'alass_path', return_value=Path('/opt/alass')))
        self.enterContext(patch.object(Path, 'resolve', lambda path, strict=False: path))
        self.enterContext(patch.object(subtitle_sync, 'media_command', return_value=b'20.0\n'))
        self.size = self.enterContext(patch.object(subtitle_sync.os.path, 'getsize', return_value=5_000_000_000))
        self.priority = self.enterContext(patch.object(subtitle_sync, 'background_command', side_effect=lambda command, **_: command))
        self.enterContext(patch.object(importer, 'read_file', side_effect=lambda path, size: path.read_bytes()))

    def output(self, data):
        def run(command, cwd, env, timeout):
            scratch = Path(cwd)
            (scratch / 'out.srt').write_bytes(data)
            self.assertEqual((scratch / 'incorrect.srt').read_bytes(), srt(1))
            if command[-3] == 'reference.srt':
                self.assertEqual((scratch / 'reference.srt').read_bytes(), srt(2))
        return patch.object(subtitle_sync, 'run_tool', side_effect=run)

    def test_native_alass_limits_and_reference(self):
        for reference, size, timeout in ((None, 5_000_000_000, 600), (None, 72_000_000_000, 1800), (srt(2), 72_000_000_000, 120)):
            self.size.return_value = size
            with self.subTest(timeout=timeout), self.output(srt(3)) as run:
                self.assertEqual(subtitle_sync.align(self.video, srt(1), reference), srt(3))
                command, cwd, env, limit = run.call_args.args
                self.assertEqual(command[:3], ['/usr/bin/prlimit', f'--as={2 << 30}', '--'])
                self.assertEqual(command[3:], [str(Path('/opt/alass')), 'reference.srt' if reference else str(self.video),
                                               'incorrect.srt', 'out.srt'])
                self.assertEqual(env['ALASS_FFMPEG_PATH'], '/usr/bin/ffmpeg')
                self.assertEqual(env['ALASS_FFPROBE_PATH'], '/usr/bin/ffprobe')
                self.assertEqual(limit, timeout)
                self.assertEqual(self.priority.call_args.kwargs, {'nice': 19})

    def test_unavailable_alass_failure_and_invalid_output(self):
        with patch.object(subtitle_sync, 'alass_path', return_value=None), \
                patch.object(subtitle_sync, 'run_tool') as run:
            self.assertIsNone(subtitle_sync.align(self.video, srt(1)))
            run.assert_not_called()
        for error in (subprocess.CalledProcessError(1, 'alass'), subprocess.TimeoutExpired('alass', 600)):
            with patch.object(subtitle_sync, 'run_tool', side_effect=error):
                self.assertIsNone(subtitle_sync.align(self.video, srt(1)))
        for invalid in (b'not a subtitle', srt(19).replace(b'20,000', b'21,000'),
                        srt(2) + b'\n' + srt(3), srt(2) + b'\nnot a cue'):
            with self.subTest(invalid=invalid), self.output(invalid):
                self.assertIsNone(subtitle_sync.align(self.video, srt(1)))
        with patch.object(subtitle_sync, 'run_tool') as run:
            self.assertIsNone(subtitle_sync.align(self.video, srt(1), srt(1)))
            run.assert_not_called()

    @unittest.skipUnless(os.name == 'posix', 'process groups are POSIX only')
    def test_timeout_ends_the_whole_process_group(self):
        with TemporaryDirectory() as directory:
            marker = Path(directory) / 'child'
            script = f'sleep 30 & echo $! > "{marker}"; wait'
            with self.assertRaises(subprocess.TimeoutExpired):
                subtitle_sync.run_tool(['sh', '-c', script], directory, None, 1)
            child = int(marker.read_text())
            with self.assertRaises(ProcessLookupError):
                for _ in range(50):
                    os.kill(child, 0)
                    __import__('time').sleep(0.05)

    def test_missing_alass_is_logged_once(self):
        with patch.object(subtitle_sync, 'ALASS', Path('/nonexistent/alass')), \
                patch.object(subtitle_sync, 'missing_logged', set()), \
                self.assertLogs(subtitle_sync.log, 'ERROR') as logs:
            self.assertIsNone(REAL_ALASS_PATH())
            self.assertIsNone(REAL_ALASS_PATH())
        self.assertEqual(len(logs.output), 1)
        self.assertIn('install-alass.sh', logs.output[0])


class ReferenceTests(unittest.TestCase):
    def setUp(self):
        self.pictures = self.enterContext(patch.object(importer, 'picture_reference', return_value=None))

    def test_the_films_own_picture_times_come_before_other_files_and_audio(self):
        video, data, aligned = Path('/library/Film.mkv'), srt(1), srt(3)
        self.pictures.return_value = srt(2)
        with patch.object(importer, 'embedded_text', return_value={}), patch.object(importer, 'read_sidecar') as read, \
                patch.object(subtitle_sync, 'align', return_value=aligned) as align:
            for code in ('en', 'hu'):
                self.assertEqual(importer.time_subtitle(video, 0, code, data, 'ffmpeg', 'ffprobe'), (aligned, 'embedded'))
                align.assert_called_with(video, data, srt(2))
                self.pictures.assert_called_with(video, code, data)
            read.assert_not_called()

    def test_embedded_reference_precedes_audio_and_is_never_aligned_to_itself(self):
        video = Path('/library/Film.mkv')
        data, embedded, aligned = srt(1), srt(2), srt(3)
        with patch.object(importer, 'embedded_text', return_value={'en': 2}), \
                patch.object(importer, 'extract_english', return_value=embedded) as extract, \
                patch.object(subtitle_sync, 'align', return_value=aligned) as align:
            self.assertEqual(importer.time_subtitle(video, 0, 'en', data, 'ffmpeg', 'ffprobe'), (aligned, 'embedded'))
            align.assert_called_once_with(video, data, embedded)
            extract.assert_called_once_with('ffmpeg', video, 2)
            align.reset_mock()
            self.assertEqual(importer.time_subtitle(video, 0, 'en', embedded, 'ffmpeg', 'ffprobe'), (embedded, 'release'))
            align.assert_not_called()
            extract.return_value = None
            self.assertEqual(importer.time_subtitle(video, 0, 'en', data, 'ffmpeg', 'ffprobe'), (aligned, 'audio'))
            align.assert_called_once_with(video, data, None)

    def test_hungarian_uses_final_english_sidecar_then_audio(self):
        video = Path('/library/Film.mkv')
        hungarian, english, aligned = srt(1, b'Hungarian'), srt(2), srt(3, b'Hungarian')
        with patch.object(importer, 'read_sidecar', return_value=(english, None)) as read, \
                patch.object(subtitle_sync, 'align', return_value=aligned) as align:
            self.assertEqual(importer.time_subtitle(video, 0, 'hu', hungarian, None, None), (aligned, 'english'))
            read.assert_called_once_with(0, 'Film.en.srt')
            align.assert_called_once_with(video, hungarian, english)
            align.reset_mock()
            read.side_effect = FileNotFoundError
            self.assertEqual(importer.time_subtitle(video, 0, 'hu', hungarian, None, None), (aligned, 'audio'))
            align.assert_called_once_with(video, hungarian, None)
            read.reset_mock()
            align.reset_mock()
            with patch.object(subtitle_sync, 'sync_running', return_value=True):
                self.assertEqual(importer.time_subtitle(video, 0, 'hu', hungarian, None, None), (aligned, 'audio'))
            read.assert_not_called()
            align.assert_called_once_with(video, hungarian, None)


@unittest.skipUnless(hasattr(os, 'O_PATH') and hasattr(os, 'O_NOFOLLOW'), 'Linux media paths')
class MetadataTests(unittest.TestCase):
    def test_metadata_merges_entries_and_does_not_follow_symlinks(self):
        with TemporaryDirectory() as location:
            root = Path(location)
            video = root / 'Film.mkv'
            video.touch()
            path = root / subtitle_sync.METADATA
            with audio_tracks.opened(root, directory=True) as folder:
                owner = video.stat()
                self.assertTrue(subtitle_sync.record_timing(video, folder, owner, 'Film.en.srt', 'audio'))
                with path.open('rb') as previous:
                    self.assertTrue(subtitle_sync.record_timing(video, folder, owner, 'Film.hu.srt', 'english'))
                    self.assertEqual(set(json.load(previous)), {'Film.en.srt'})
                data, _ = subtitle_sync.metadata(folder)
                self.assertEqual({name: item['method'] for name, item in data.items()},
                                 {'Film.en.srt': 'audio', 'Film.hu.srt': 'english'})
                self.assertTrue(all(item['synced_at'].endswith('+00:00') for item in data.values()))
                self.assertEqual(path.stat().st_mode & 0o777, 0o660)
                self.assertEqual((path.stat().st_uid, path.stat().st_gid), (owner.st_uid, owner.st_gid))
                outside = root / 'untouched.json'
                path.rename(outside)
                path.symlink_to(outside)
                self.assertFalse(subtitle_sync.record_timing(video, folder, owner, 'Film.en.srt', 'offset'))
                self.assertEqual(json.loads(outside.read_bytes()), data)
