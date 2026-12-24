"""The quiet worker reaches every song, whatever the songs before it do."""

from contextlib import nullcontext
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from threading import Event
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from music_web.wiring import library_index_worker as worker


class IntakeError(Exception):
    pass


class Library:
    """Stands in for the saved index and the clock: every wait and every piece of work moves the time on."""
    songs, passes = [], 0

    def __init__(self, *_):
        self.wake = SimpleNamespace(clear=lambda: None, is_set=lambda: False, wait=self.rest)

    def rest(self, seconds):
        Library.now += seconds
        Library.passes -= 1
        if Library.passes <= 0 or Library.finished():
            Library.stop.set()

    def read(self, _sql):
        return [(song, json.dumps([song]), json.dumps([[song, 'a.mp3', song + '.mp3', self.digest(song), 'Someone']])) for song in self.songs]

    @staticmethod
    def digest(song):
        return song[6:].rjust(64, '0')

    def reconcile(self, _proceed):
        return True

    def update(self, _songs):
        pass


class QuietWorker(unittest.TestCase):
    def run_worker(self, songs, *, measure, prepare, finished, passes=400):
        """Runs the worker until finished() or the passes are used up. measure and prepare return the seconds the work
        takes, and whether it succeeds."""
        songs = [f'local-{number:016x}' for number in range(songs)]
        Library.songs, Library.passes, Library.stop, Library.now, Library.finished = songs, passes, Event(), 1000.0, staticmethod(finished)
        self.measured, self.prepared, self.tries = {}, set(), 0

        def work(kind, song):
            seconds, fine = kind(songs.index(song))
            Library.now += seconds
            self.tries += not fine
            if not fine:
                raise ValueError('This song always fails')

        def measured(_intake, path, _target):
            work(measure, path_song(path))
            self.measured[Library.digest(path_song(path))] = {'lufs': -9.0, 'true_peak': 0.1}

        def prepared(_store, _editions, _lib, item, _manifest, background):
            self.assertTrue(background())
            work(prepare, item)
            self.prepared.add(item)
            (Path(folder) / 'finished' / (Library.digest(item) + '.json')).write_text('{}', encoding='utf-8')

        path_song = lambda path: Path(path).stem
        with TemporaryDirectory() as folder:
            (Path(folder) / 'finished').mkdir()
            app = SimpleNamespace(intake=SimpleNamespace(ID_RE=re.compile('local-.*'), IntakeError=IntakeError, CONTROL=SimpleNamespace()),
                                  extensions={'music': SimpleNamespace()}, app_context=nullcontext)
            ctx = SimpleNamespace(
                background_idle=lambda: True, catalogue_review=SimpleNamespace(flush=lambda: None),
                cfg=dict(PUBLIC_ORIGIN='https://hub.test', REQUIRE_FINISHED_AUDIO=True, WORKSPACE=folder, STATE_DIR=folder),
                finished_audio=SimpleNamespace(directory=str(Path(folder) / 'finished'), key=lambda digest: digest),
                index_stop=Library.stop, lib=folder, library_dependencies=None, library_dependency_stamp=None,
                library_measurement=self.measured.get, listening_versions=SimpleNamespace(versions={}), log=SimpleNamespace(warning=lambda *_: None),
                loudness_directory=Path(folder) / 'loudness', playlist_recordings=set, prepare_record=prepared,
                project_library_record=None, resources=SimpleNamespace(yield_to_requests=lambda _: None),
                saved_source=lambda song, candidates: dict(item=song, manifest={'import': dict(
                    library_sha256=Library.digest(song), path=song + '.mp3')}), ws=folder)
            with patch.object(worker, 'LibraryIndex', Library), patch.object(worker.library_loudness, 'measure', measured), \
                    patch.object(worker, 'time', SimpleNamespace(monotonic=lambda: Library.now)), \
                    patch.object(worker, 'lower_background_priority'), patch.object(worker, 'swallowed'):
                thread, _ = worker.start(app, ctx)
                thread.join(60)
                self.assertFalse(thread.is_alive())

    def test_songs_that_cannot_be_measured_hold_nobody_back(self):
        # The live library on 24 Dec 2026: 517 songs that were refused every time stood before all others, and a round of
        # tries took longer than the ten minutes after which the first of them came round again.
        songs = 600
        self.run_worker(songs, measure=lambda number: (2, number >= 517), prepare=lambda number: (22, True), passes=2000,
                        finished=lambda: len(self.measured) == songs - 517 and len(self.prepared) == songs)
        self.assertEqual(len(self.measured), songs - 517)
        self.assertEqual(len(self.prepared), songs)
        self.assertLess(self.tries, 517 * 8)

    def test_songs_that_cannot_be_prepared_hold_nobody_back(self):
        songs = 420
        self.run_worker(songs, measure=lambda number: (1, True), prepare=lambda number: (15, number >= 400), passes=2000,
                        finished=lambda: len(self.prepared) == 20)
        self.assertEqual(len(self.prepared), 20)

    def test_a_failure_waits_longer_each_time(self):
        retries, waits = {}, []
        with patch.object(worker, 'time', SimpleNamespace(monotonic=lambda: 50.0)):
            self.assertTrue(worker.due(retries, 'song'))
            for _ in range(9):
                worker.put_off(retries, 'song', 600, 86400)
                self.assertFalse(worker.due(retries, 'song'))
                waits.append(retries['song'][1] - 50)
        self.assertEqual(waits, [600, 1200, 2400, 4800, 9600, 19200, 38400, 76800, 86400])


if __name__ == '__main__':
    unittest.main()
