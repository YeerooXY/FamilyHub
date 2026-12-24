"""The tools that read subtitles, and the record of how each one was timed, with local files."""
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from music_web.library import audio_tracks
from music_web.movie import subtitle_sync


class Tools(unittest.TestCase):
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

    def test_a_missing_tool_is_logged_once(self):
        with patch.object(subtitle_sync, 'missing_logged', set()), self.assertLogs(subtitle_sync.log, 'ERROR') as logs:
            for _ in range(2):
                self.assertIsNone(subtitle_sync.tool_path(Path('/nonexistent/tool'), 'install-tool.sh'))
        self.assertEqual(len(logs.output), 1)
        self.assertIn('install-tool.sh', logs.output[0])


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
                self.assertTrue(all(item['synced_at'].endswith('+00:00') and item['way'] == subtitle_sync.WAY for item in data.values()))
                self.assertEqual(path.stat().st_mode & 0o777, 0o660)
                self.assertEqual((path.stat().st_uid, path.stat().st_gid), (owner.st_uid, owner.st_gid))
                outside = root / 'untouched.json'
                path.rename(outside)
                path.symlink_to(outside)
                self.assertFalse(subtitle_sync.record_timing(video, folder, owner, 'Film.en.srt', 'offset'))
                self.assertEqual(json.loads(outside.read_bytes()), data)
