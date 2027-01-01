"""Songs keep playing from the nightly copy while the disk with the library is silent."""
from pathlib import Path
import shutil
import tempfile
from threading import Event
import unittest
from unittest.mock import patch

from test_music_web import Base
import test_native_music_api as native
from music_web.library.song_copy import SongCopy
from music_web.library.song_fallback import SongFallback

ACTION = 'b' * 32
FIRST, SECOND = native.FIRST, native.SECOND


class SongFallbackTests(Base):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.extra = {'REQUIRE_FINISHED_AUDIO': True, 'SONG_COPY': {'folder': str(Path(folder.name).resolve() / 'copy')}}
        for name in ('song_copy.start', 'song_fallback.start'):
            kept = patch('music_web.' + name, side_effect=SongFallback if 'fallback' in name else None)
            kept.start()
            self.addCleanup(kept.stop)
        super().setUp()
        native.NativeMusicApi.recording(self)
        self.cfg = {'LIBRARY': self.lib, 'WORKSPACE': self.ws, **self.extra}
        self.assertEqual(SongCopy(self.cfg, sleep=lambda _: None, free=lambda _: 1e15).run()['state'], 'done')
        self.fallback = self.app.extensions['music'].song_fallback
        self.now, self.fails = 0, None
        self.fallback.clock, self.fallback.wait = lambda: self.now, .2
        self.real = self.fallback.read
        self.fallback.read = self.read
        self.fallback.refresh()
        self.client, _ = self.signed_in()

    def read(self, path):
        if isinstance(self.fails, Event):
            self.fails.wait(5)
        elif self.fails:
            raise self.fails
        self.real(path)

    def play(self, source_id=FIRST, more='&stream=1'):
        return self.go(self.client, 'GET', f'/api/library/{source_id}/playback-info?play_action={ACTION}{more}')

    def hide(self):
        for folder in (self.lib, self.ws):
            shutil.move(folder, folder + '-away')
            self.addCleanup(shutil.rmtree, folder + '-away', True)

    def test_a_song_plays_from_the_copy_and_from_the_library_again(self):
        usual = self.play().json
        song = self.go(self.app.test_client(), 'GET', usual['stream_url']).data
        self.assertEqual(self.fallback.down, False)
        self.fails, self.now = OSError(5, 'Input/output error'), 100
        with patch.object(self.fallback, 'file', wraps=self.fallback.file) as asked:
            info = self.play()
            self.assertEqual(info.status_code, 200, info.json)
            for name in ('id', 'title', 'channel', 'library_album', 'duration', 'download_url', 'download_sha256', 'download_size', 'download_extension', 'preparing'):
                self.assertEqual(info.json[name], usual[name], name)
            stream = self.go(self.app.test_client(), 'GET', info.json['stream_url'], headers={'Range': 'bytes=10-19'})
            self.assertEqual((stream.status_code, stream.data, stream.headers['ETag']), (206, song[10:20], f'"{usual["download_sha256"]}"'))
            self.assertGreaterEqual(asked.call_count, 2)
        self.fails, self.now = None, 110
        self.assertTrue(self.fallback.needed(), 'a silent disk is not asked again at once')
        self.now = 120
        self.assertFalse(self.fallback.needed())
        self.assertEqual(self.play().json['download_sha256'], usual['download_sha256'])

    def test_a_disk_that_is_gone(self):
        self.hide()
        info = self.play()
        self.assertEqual(info.status_code, 200, info.json)
        self.assertEqual(self.go(self.app.test_client(), 'GET', info.json['stream_url']).status_code, 200)

    def test_a_read_that_never_ends_holds_one_thread_only(self):
        self.fails = Event()
        self.assertEqual(self.play().status_code, 200)
        probe = self.fallback.probe[0]
        self.assertTrue(probe.is_alive())
        self.now = 100
        self.assertEqual(self.play().status_code, 200)
        self.assertIs(self.fallback.probe[0], probe)
        self.fails.set()
        probe.join(3)
        self.now = 200
        self.assertFalse(self.fallback.needed())

    def test_what_the_copy_cannot_play_says_so(self):
        self.fails = OSError(5, 'Input/output error')
        for answer in (self.play(SECOND), self.play(more='')):
            self.assertEqual((answer.status_code, 'few minutes' in answer.json['error']), (503, True))
        digest = self.play().json['download_sha256']
        self.assertIsNone(self.fallback.file(FIRST, '0' * 64))
        song = self.fallback.file(FIRST, digest)[1]
        song.write_bytes(b'x' * song.stat().st_size)
        self.fallback.checked.clear()
        self.assertEqual(self.play().status_code, 503)

    def test_without_a_copy_the_disk_is_not_asked(self):
        self.fallback.items = {}
        self.fails = AssertionError
        self.assertFalse(self.fallback.needed())
        self.assertEqual(self.play().status_code, 200)


if __name__ == '__main__':
    unittest.main()
