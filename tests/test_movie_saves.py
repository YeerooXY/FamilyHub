import struct
import tempfile
import threading
import shutil
import subprocess
import unittest
from pathlib import Path
from unittest.mock import patch

from flask import Flask, g, request, session

from music_web.library import audio_tracks
from music_web.movie import movie_saves

FILM = '5581b025e21b8bcd45eb8532408416d7'
VIDEO = {'format': {'format_name': 'matroska,webm'}, 'streams': [{'index': 0, 'codec_type': 'video'}]}


def attachment(name, kind):
    return {**VIDEO, 'streams': [*VIDEO['streams'], {'index': 1, 'codec_type': 'attachment', 'tags': {'filename': name, 'mimetype': kind}}]}


class FilmCheckTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.film = Path(folder.name) / 'Film (2026).mkv'
        self.film.write_bytes(b'start' + b'\0' * 100 + b'end')

    def check(self, found=VIDEO, scan=lambda data: None, attached=lambda path, streams: ()):
        return movie_saves.problem(self.film, scan=scan, probe=lambda path: found, attached=attached)

    def test_a_clean_film_passes_and_its_subtitles_are_scanned(self):
        self.film.with_suffix('.hun.srt').write_bytes(b'subtitle')
        (self.film.parent / 'Other film.srt').write_bytes(b'other')
        seen = []
        self.assertIsNone(self.check(scan=lambda data: seen.append(data)))
        self.assertEqual(seen, [self.film.read_bytes(), b'subtitle'])

    def test_programs_beside_and_inside_the_film_are_refused(self):
        self.assertIsNone(self.check(attachment('Arial.ttf', 'application/x-truetype-font')))
        self.assertEqual(self.check(attachment('setup.exe', 'image/png')), 'program')
        self.assertEqual(self.check(attachment('notes', 'application/octet-stream')), 'program')
        picture = attachment('setup.exe', 'image/png')
        picture['streams'][1].update(codec_type='video', disposition={'attached_pic': 1})
        self.assertEqual(self.check(picture), 'program')
        (self.film.parent / 'codec.exe').write_bytes(b'MZ')
        self.assertEqual(self.check(), 'program')

    def test_malware_and_files_that_are_not_videos_are_refused(self):
        self.assertEqual(self.check(scan=lambda data: 'Eicar'), 'malware')
        self.assertEqual(self.check(attachment('a.ttf', 'font/ttf'), attached=lambda path, streams: [b'bad'],
                                    scan=lambda data: 'Eicar' if data == b'bad' else None), 'malware')
        self.assertEqual(self.check({'format': {}, 'streams': []}), 'not_video')

    def test_a_large_film_is_scanned_at_both_ends(self):
        with patch.object(movie_saves, 'PIECE', 10):
            self.assertEqual(list(movie_saves.ends(self.film)), [self.film.read_bytes()[:10], self.film.read_bytes()[-10:]])

    def test_the_scanner_protocol(self):
        class Link:
            def __init__(self, reply): self.reply, self.sent = [reply, b''], b''
            def __enter__(self): return self
            def __exit__(self, *_): pass
            def settimeout(self, _): pass
            def connect(self, _): pass
            def sendall(self, data): self.sent += data
            def recv(self, _): return self.reply.pop(0)
        for reply, expected in ((b'stream: OK\0', None), (b'stream: Win.Test.EICAR FOUND\0', 'Win.Test.EICAR')):
            link = Link(reply)
            with patch.object(movie_saves.socket, 'AF_UNIX', 1, create=True), patch.object(movie_saves.socket, 'socket', return_value=link):
                self.assertEqual(movie_saves.scan(b'abc'), expected)
            self.assertEqual(link.sent, b'zINSTREAM\0' + struct.pack('!I', 3) + b'abc' + struct.pack('!I', 0))
        link = Link(b'INSTREAM size limit exceeded. ERROR\0')
        with patch.object(movie_saves.socket, 'AF_UNIX', 1, create=True), patch.object(movie_saves.socket, 'socket', return_value=link):
            self.assertRaises(movie_saves.ScannerDown, movie_saves.scan, b'abc')


class TrafficTests(unittest.TestCase):
    def setUp(self):
        self.now, self.slept = 1000.0, []
        self.traffic = movie_saves.Traffic(clock=lambda: self.now, sleep=self.slept.append)

    def test_saving_slows_down_only_while_others_use_the_server(self):
        self.traffic.pace(1 << 20)
        self.assertEqual(self.slept, [])
        self.traffic.other()
        self.traffic.pace(1 << 20)
        self.assertEqual(self.slept, [1.0])
        self.now += movie_saves.BUSY
        self.traffic.pace(1 << 20)
        self.assertEqual(self.slept, [1.0])

    def test_one_device_saves_at_a_time(self):
        self.assertTrue(self.traffic.claim('phone'))
        self.assertFalse(self.traffic.claim('tablet'))
        self.now += movie_saves.TURN - 1
        self.assertTrue(self.traffic.claim('phone'))
        self.assertFalse(self.traffic.claim('tablet'))
        self.traffic.release('tablet')
        self.assertFalse(self.traffic.claim('tablet'))
        self.traffic.release('phone')
        self.assertTrue(self.traffic.claim('tablet'))
        self.now += movie_saves.TURN
        self.assertTrue(self.traffic.claim('phone'))


@unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'needs ffmpeg')
class CoverTests(unittest.TestCase):
    def test_a_cover_is_read_whole(self):
        with tempfile.TemporaryDirectory() as folder:
            cover, film = Path(folder) / 'cover.jpg', Path(folder) / 'film.mkv'
            make = ['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i']
            subprocess.run([*make, 'testsrc=s=300x200', '-frames:v', '1', str(cover)], check=True)
            subprocess.run([*make, 'testsrc=d=2:s=320x180', '-attach', str(cover), '-metadata:s:t', 'mimetype=image/jpeg', str(film)], check=True)
            covers = [stream for stream in movie_saves.probe(film)['streams'] if stream['disposition']['attached_pic']]
            self.assertEqual(list(movie_saves.attached(film, covers)), [cover.read_bytes()])


class SaveRouteTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        film = Path(folder.name) / 'Film.mkv'
        film.write_bytes(b'film')
        self.answer, self.finished = 'clean', threading.Event()
        path = patch.object(audio_tracks, 'target_path', return_value=film)
        path.start()
        self.addCleanup(path.stop)
        app = Flask(__name__)
        app.secret_key = 'test'

        @app.before_request
        def person():
            g.user, session['sid'] = request.headers['X-User'], request.headers['X-User']

        def check(path):
            self.finished.set()
            if isinstance(self.answer, Exception):
                raise self.answer
            return None if self.answer == 'clean' else self.answer

        self.traffic = movie_saves.Traffic()
        movie_saves.register(app, {'JELLYFIN_PROFILES': {'anna': {}, 'bela': {}}}, lambda: request.get_json(), lambda *_: True,
                             lambda ticket: lambda resource, params: {'MediaSources': [{'Path': 'x'}]}, self.traffic, check)
        self.client = app.test_client()

    def ask(self, user='anna', item=FILM):
        return self.client.post('/api/movies/saves/check', json={'item': item, 'ticket': 't'}, headers={'X-User': user})

    def settled(self, user='anna'):
        for _ in range(200):
            reply = self.ask(user).json
            if reply['state'] != 'checking':
                return reply
            self.finished.wait(.02)
        self.fail('the check never finished')

    def test_the_second_device_waits_until_the_first_is_done(self):
        self.assertEqual(self.ask().json, {'state': 'checking'})
        self.assertEqual(self.settled(), {'state': 'ready'})
        self.assertEqual(self.ask('bela').json, {'state': 'waiting'})
        self.client.post('/api/movies/saves/done', json={}, headers={'X-User': 'anna'})
        self.assertEqual(self.ask('bela').json, {'state': 'ready'})

    def test_a_refused_film_says_why_and_takes_no_turn(self):
        self.answer = 'malware'
        reply = self.settled()
        self.assertEqual(reply['state'], 'refused')
        self.assertIn('virus check', reply['error'])
        self.assertIsNone(self.traffic.owner)

    def test_nothing_is_saved_without_the_scanner_and_the_check_runs_again_later(self):
        self.answer = movie_saves.ScannerDown('ConnectionRefusedError')
        self.assertEqual(self.settled()['state'], 'unavailable')
        self.answer = 'clean'
        self.assertEqual(self.settled()['state'], 'ready')

    def test_unknown_people_and_items_are_refused(self):
        self.assertEqual(self.ask('eve').status_code, 404)
        self.assertEqual(self.ask(item='../x').status_code, 400)

    def test_music_counts_as_someone_using_the_server(self):
        self.client.get('/api/library/abc/lyrics', headers={'X-User': 'anna'})
        self.assertEqual(self.traffic.others, float('-inf'))
        self.client.get('/api/library/abc/playback/123/audio.m4a', headers={'X-User': 'anna'})
        self.assertGreater(self.traffic.others, 0)


if __name__ == '__main__':
    unittest.main()
