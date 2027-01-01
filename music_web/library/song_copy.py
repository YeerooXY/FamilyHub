"""A second copy of the songs on another disk, brought up to date every night.

Switched on with SONG_COPY in the server's settings; docs/SERVER_OPERATIONS.md explains each value. The folder holds:
songs/      the library as it is, file for file
items/      the manifest of every saved recording, which says what each song file is
pictures/   profile pictures and playlist covers
removed/    what left the library, under the day it left
status.json what the last night did
"""
from datetime import date, datetime, timedelta
import json
import logging
import os
from pathlib import Path
import shutil
from threading import Thread
import time

from ..resources import lower_background_priority

log = logging.getLogger(__name__)
DEFAULTS = {'folder': None, 'hour': 3, 'free_gb': 30, 'keep_removed_days': 30, 'speed_mb': 40}
LIMITS = {'hour': (0, 23), 'free_gb': (1, 100_000), 'keep_removed_days': (0, 3650), 'speed_mb': (1, 10_000)}
PICTURES = ('.profile-artwork', '.playlist-artwork')
PART = '.copying'
RETRY = 3600


class CopyStopped(Exception):
    """Something is wrong with one of the disks; what the copy already holds stays as it is."""


def settings(cfg):
    """The checked SONG_COPY settings, or None when the copy is off. A wrong value stops the server's start with its name."""
    given = cfg.get('SONG_COPY')
    if not given:
        return None
    if not isinstance(given, dict) or given.keys() - DEFAULTS.keys():
        raise ValueError('SONG_COPY takes these values: ' + ', '.join(DEFAULTS))
    found = {**DEFAULTS, **given}
    if not isinstance(found['folder'], str) or not os.path.isabs(found['folder']):
        raise ValueError('SONG_COPY folder must be a full path')
    for name, (low, high) in LIMITS.items():
        if type(found[name]) is not int or not low <= found[name] <= high:
            raise ValueError(f'SONG_COPY {name} must be a whole number from {low} to {high}')
    folder = Path(os.path.abspath(found['folder']))
    for name in ('LIBRARY', 'WORKSPACE'):
        other = Path(os.path.abspath(cfg[name]))
        if folder == other or folder in other.parents or other in folder.parents:
            raise ValueError(f'SONG_COPY folder must lie outside {name}')
    return {**found, 'folder': folder}


def _files(root):
    """{relative path: stat} of the ordinary files below root. Links and unfinished files are left out; an unreadable folder is an error."""
    found, folders = {}, [root]
    while folders:
        with os.scandir(folders.pop()) as entries:
            for entry in entries:
                if entry.is_symlink() or entry.name.endswith((PART, '.tmp', '.part')):
                    continue
                if entry.is_dir():
                    folders.append(entry.path)
                elif entry.is_file():
                    found[os.path.relpath(entry.path, root)] = entry.stat()
    return found


def _manifests(workspace):
    found = {}
    with os.scandir(workspace) as entries:
        for entry in entries:
            if not entry.name.startswith('.') and not entry.is_symlink() and entry.is_dir():
                path = os.path.join(entry.path, 'manifest.json')
                try:
                    found[os.path.join(entry.name, 'manifest.json')] = os.stat(path, follow_symlinks=False)
                except FileNotFoundError:
                    continue
    return found


class SongCopy:
    def __init__(self, cfg, sleep=time.sleep, free=lambda folder: shutil.disk_usage(folder).free):
        self.set = settings(cfg)
        self.folder = self.set['folder']
        self.library, self.workspace = Path(cfg['LIBRARY']), Path(cfg['WORKSPACE'])
        self.sleep, self.free = sleep, free

    def _copy(self, source, target, stat):
        """One file under another name until it is whole and on the disk, at no more than the chosen speed."""
        if self.free(self.folder) - stat.st_size < self.set['free_gb'] * 1e9:
            raise CopyStopped(f"less than {self.set['free_gb']} GB would stay free")
        target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        part = target.with_name(target.name + PART)
        try:
            with open(source, 'rb') as original, open(part, 'wb') as copy:
                while chunk := original.read(1 << 20):
                    began = time.monotonic()
                    copy.write(chunk)
                    self.sleep(max(0, len(chunk) / (self.set['speed_mb'] * 1e6) - (time.monotonic() - began)))
                copy.flush()
                os.fsync(copy.fileno())
                size = copy.tell()
            if size != stat.st_size:
                raise OSError('The file changed while it was copied')
            os.utime(part, ns=(stat.st_atime_ns, stat.st_mtime_ns))
            os.replace(part, target)
        finally:
            part.unlink(missing_ok=True)

    def _bring(self, wanted, source, name, done, today, keep=True):
        """Makes the copy's folder `name` hold what `wanted` lists. What is gone moves to removed/, never straight away."""
        root = self.folder / name
        root.mkdir(mode=0o700, parents=True, exist_ok=True)
        have = _files(root)
        gone = have.keys() - wanted.keys()
        if len(have) >= 20 and len(gone) > len(have) / 2:
            # An empty or half-read folder is a disk that is not there, not a family that deleted its music.
            raise CopyStopped(f'{len(gone)} of {len(have)} files in {name} are missing from the original')
        for path, stat in sorted(wanted.items()):
            old = have.get(path)
            if old and (old.st_size, old.st_mtime_ns // 1_000_000) == (stat.st_size, stat.st_mtime_ns // 1_000_000):
                continue
            try:
                if old and keep:
                    self._remove(root / path, name, path, today)
                self._copy(source / path, root / path, stat)
            except FileNotFoundError:
                continue  # it was removed or renamed since the folder was read
            except OSError as error:
                done['failed'] += 1
                log.warning('Song copy: %s could not be copied (%s)', type(error).__name__, name)
                if done['failed'] >= 20:
                    raise CopyStopped('20 files could not be read or written') from error
                continue
            done['copied'] += 1
            done['bytes'] += stat.st_size
        for path in sorted(gone):
            self._remove(root / path, name, path, today)
            done['removed'] += 1

    def _remove(self, file, name, path, today):
        target = self.folder / 'removed' / str(today) / name / path
        target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        os.replace(file, target)

    def _forget(self, today):
        """Ends what left the library longer ago than keep_removed_days."""
        root = self.folder / 'removed'
        for day in sorted(root.iterdir()) if root.is_dir() else ():
            try:
                old = date.fromisoformat(day.name) < today - timedelta(days=self.set['keep_removed_days'])
            except ValueError:
                continue
            if old and not day.is_symlink():
                shutil.rmtree(day)

    def run(self, today=None):
        today = today or date.today()
        done = {'started': datetime.now().astimezone().isoformat(timespec='seconds'), 'copied': 0, 'bytes': 0, 'removed': 0, 'failed': 0, 'state': 'running'}
        self.folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        if os.stat(self.folder).st_dev == os.stat(self.library).st_dev:
            log.warning('The song copy is on the same disk as the songs, so it does not help when that disk fails')
        self._note(done)
        try:
            self._forget(today)
            # The small things first: they are soon done and cannot be downloaded again.
            for name in PICTURES:
                if (self.workspace / name).is_dir():
                    self._bring(_files(self.workspace / name), self.workspace / name, f"pictures/{name.strip('.')}", done, today)
            self._bring(_manifests(self.workspace), self.workspace, 'items', done, today, keep=False)
            songs = _files(self.library)
            self._bring(songs, self.library, 'songs', done, today)
            done.update(state='done' if not done['failed'] else 'incomplete', songs=len(songs), songs_bytes=sum(stat.st_size for stat in songs.values()))
        except (CopyStopped, OSError) as error:
            done.update(state='stopped', reason=str(error) if isinstance(error, CopyStopped) else type(error).__name__)
            log.warning('Song copy stopped: %s', done['reason'])
        done['finished'] = datetime.now().astimezone().isoformat(timespec='seconds')
        self._note(done)
        log.info('Song copy %s: %d files copied (%.1f GB), %d removed, %d failed', done['state'], done['copied'], done['bytes'] / 1e9, done['removed'], done['failed'])
        return done

    def _note(self, done):
        try:
            part = self.folder / ('status.json' + PART)
            part.write_text(json.dumps(done, indent=2) + '\n', encoding='utf-8')
            os.replace(part, self.folder / 'status.json')
        except OSError:
            log.warning('Song copy: the status could not be written')

    def last(self):
        try:
            return json.loads((self.folder / 'status.json').read_text(encoding='utf-8'))
        except (OSError, ValueError):
            return {}


def due(now, hour, last):
    """Whether tonight's copy is still to be made: after the chosen hour, once a day, also when the server was off at that hour."""
    night = now.replace(hour=hour, minute=0, second=0, microsecond=0)
    if now < night:
        night -= timedelta(days=1)
    try:
        return last.get('state') not in ('done', 'incomplete') or datetime.fromisoformat(last['started']) < night
    except (KeyError, TypeError, ValueError):
        return True


def start(cfg):
    if not settings(cfg):
        return None
    copy = SongCopy(cfg)

    def nightly():
        lower_background_priority()
        while True:
            pause = 60
            try:
                if due(datetime.now().astimezone(), copy.set['hour'], copy.last()) and copy.run()['state'] == 'stopped':
                    pause = RETRY
            except Exception:
                log.exception('Song copy failed')
                pause = RETRY
            time.sleep(pause)

    thread = Thread(target=nightly, name='song-copy', daemon=True)
    thread.start()
    return thread


def main():
    """Brings the copy up to date once, outside the server: python -m music_web.library.song_copy"""
    logging.basicConfig(level=logging.INFO, format='%(asctime)s %(message)s')
    from ..wiring.app_settings import DEFAULTS as server
    cfg = {**server, **json.loads(Path(os.environ['FAMILYHUB_MUSIC_CONFIG']).read_text(encoding='utf-8'))}
    if not settings(cfg):
        raise SystemExit('SONG_COPY is not set')
    lower_background_priority()
    raise SystemExit(0 if SongCopy(cfg).run()['state'] == 'done' else 1)


if __name__ == '__main__':
    main()
