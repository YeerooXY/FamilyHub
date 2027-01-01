"""Plays songs from the nightly copy (song_copy) while the disk with the library gives no answer.

The apps already know how to play a recording's original file while its finished version is being prepared, so a song
from the copy is offered the same way and no app has to change."""
import hashlib
import json
import logging
import mmap
import os
from pathlib import Path
import random
from threading import Lock, Thread
import time

from .review_confidence import recording_labels
from .song_copy import settings

log = logging.getLogger(__name__)
WAIT = 3  # seconds a test read may take; a healthy disk needs a hundredth of one
STEADY, AGAIN = 5, 15  # how long an answer counts: the disk answered, or it did not


def read_past_memory(path):
    """A few bytes straight from the disk. What the system still remembers of a file says nothing about the disk."""
    direct = getattr(os, 'O_DIRECT', 0)
    try:
        handle = os.open(path, os.O_RDONLY | direct | getattr(os, 'O_CLOEXEC', 0) | getattr(os, 'O_BINARY', 0))
    except OSError as error:
        if not direct or isinstance(error, FileNotFoundError):
            raise
        direct, handle = 0, os.open(path, os.O_RDONLY)  # some file systems have no direct reads
    try:
        if direct:
            with mmap.mmap(-1, 4096) as room:
                os.preadv(handle, [room], 0)
        else:
            os.read(handle, 4096)
    finally:
        os.close(handle)


class SongFallback:
    def __init__(self, cfg, read=read_past_memory, clock=time.monotonic, wait=WAIT):
        self.folder = settings(cfg)['folder']
        self.library, self.workspace = Path(cfg['LIBRARY']), Path(cfg['WORKSPACE'])
        self.read, self.clock, self.wait = read, clock, wait
        self.items, self.stamp, self.checked = {}, None, set()
        self.lock, self.probe, self.until, self.down = Lock(), None, 0, False

    def refresh(self):
        """Reads the copy's manifests again after each night, away from any listener."""
        try:
            stamp = (self.folder / 'status.json').stat().st_mtime_ns
        except OSError:
            return
        if stamp == self.stamp:
            return
        items = {}
        with os.scandir(self.folder / 'items') as entries:
            for entry in entries:
                try:
                    manifest = json.loads(Path(entry.path, 'manifest.json').read_text(encoding='utf-8'))
                    record, source = manifest['import'], manifest['source']
                    if manifest['edit'] is None and record:
                        items[manifest['id'] if source['kind'] == 'local' else source['id']] = entry.name, manifest
                except (OSError, ValueError, KeyError, TypeError):
                    continue
        self.items, self.stamp, self.checked = items, stamp, set()

    def _answers(self, result):
        # Three songs, in case one has just been removed; each with its manifest, which may lie on another disk.
        for name, manifest in random.sample(list(self.items.values()), min(3, len(self.items))):
            try:
                self.read(self.library / manifest['import']['path'])
                self.read(self.workspace / name / 'manifest.json')
            except FileNotFoundError:
                continue
            except OSError:
                return
            result.append(True)
            return

    def needed(self):
        """Whether the library's disk is silent right now. A read that never returns keeps its one thread, not a listener's."""
        if not self.items:
            return False
        with self.lock:
            if self.clock() < self.until:
                return self.down
            if self.probe and self.probe[0].is_alive():
                self.probe[0].join(0.1)
            else:
                result = []
                self.probe = Thread(target=self._answers, args=(result,), name='library-disk-check', daemon=True), result
                self.probe[0].start()
                self.probe[0].join(self.wait)
            thread, result = self.probe
            down = thread.is_alive() or not result
            if down != self.down:
                log.warning('The library disk %s', 'does not answer; songs play from the copy' if down else 'answers again')
            self.down, self.until = down, self.clock() + (AGAIN if down else STEADY)
            return down

    def file(self, source_id, digest=None):
        """(manifest, path) of a song in the copy, checked against its manifest once, or None."""
        _, manifest = self.items.get(source_id, (None, None))
        if not manifest:
            return None
        record = manifest['import']
        root = (self.folder / 'songs').resolve()
        path = root.joinpath(*record['path'].split('/'))
        try:
            if digest not in (None, record['library_sha256']) or not path.resolve().is_relative_to(root) or path.is_symlink():
                return None
            if source_id not in self.checked:
                with path.open('rb') as song:
                    if hashlib.file_digest(song, 'sha256').hexdigest() != record['library_sha256']:
                        log.warning('A song in the copy differs from its manifest')
                        return None
                self.checked.add(source_id)
        except OSError:
            return None
        return manifest, path

    def track(self, source_id, overrides=lambda *_: {}):
        """What the app needs to play the song, in the form of a recording whose finished version is still being prepared."""
        found = self.file(source_id)
        if not found:
            return None
        manifest, path = found
        record, source, digest = manifest['import'], manifest['source'], manifest['import']['library_sha256']
        title, artist = recording_labels(source, record)
        reviewed = overrides(source_id, digest)
        return {'id': source_id, 'url': source.get('url', ''), 'title': reviewed.get('title', title), 'channel': reviewed.get('artist', artist),
                'library_album': reviewed.get('album', record['album']), 'genre': reviewed.get('genre'), 'duration': manifest['audio']['duration'], 'saved': True,
                'added_at': record.get('added_at'), 'download_url': f'/api/library/{source_id}/playback-source/{digest}', 'download_size': path.stat().st_size,
                'download_sha256': digest, 'download_extension': path.suffix.lower(), 'playback_info_url': f'/api/library/{source_id}/playback-info',
                'preparing': True, 'lufs': None, 'true_peak': None, 'over_peak': False, 'playback_gain_db': 0}


def start(cfg):
    if not settings(cfg):
        return None
    fallback = SongFallback(cfg)

    def follow():
        while True:
            try:
                fallback.refresh()
            except OSError:
                log.warning('The song copy could not be read')
            time.sleep(60)

    Thread(target=follow, name='song-copy-index', daemon=True).start()
    return fallback
