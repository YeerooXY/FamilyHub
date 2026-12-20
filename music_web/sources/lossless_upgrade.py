"""Lossless upgrades: lossy songs in the library that a downloaded FLAC can replace.

The module finds matches by tags and length, lists them for an administrator, and on approval imports the FLAC,
moves the song's playlists, lyrics and statistics onto it, and removes the old recording. Importing and replacing
are supplied by the server, so this file holds only the decisions and the order of the steps.
"""
import json
import os
import re
import subprocess
import threading
import time
import unicodedata
from pathlib import Path

from ..library import text_repair
from ..library.audio_quality import is_lossless
from ..library.library_index import source_id
from .lossless_album import JUNK, album_folder, audio_files, fields, linked
from ..logs import swallowed

STATE = '.lossless-upgrades.json'
DURATION_TOLERANCE = 8.0          # a remaster can differ from the older master by a few seconds
LOSSY_LIMIT_KBPS = 160            # above this the difference is hard to hear
LOW_RATE = 32000                  # sample rates below this have lost treble whatever the bitrate
LOSSY_MIN_KBPS = 224              # a 320 kbps or V0 file is as good as YouTube's Opus; anything lower is not an upgrade
SCAN_SECONDS = 600
IMPORT_SECONDS = 2 * 3600


def normal(value):
    text = unicodedata.normalize('NFKD', str(value or '')).casefold().replace('’', "'")
    text = re.sub(r'\(.*?\)|\[.*?\]', ' ', text)
    return ' '.join(re.sub(r"[^\w']+", ' ', text).split())


def clean_field(value):
    return re.sub(r'[<>:"/\\|?*\x00-\x1f\x7f]', ' ', str(value)).strip()[:120]


def probe(path, ffprobe='ffprobe'):
    out = subprocess.run([ffprobe, '-v', 'error', '-protocol_whitelist', 'file,pipe',
                          '-format_whitelist', 'flac,mp3,mov,ogg', '-select_streams', 'a:0', '-show_entries',
                          'stream=codec_name,sample_rate,bits_per_raw_sample:format=duration,bit_rate:format_tags',
                          '-of', 'json=string_validation=ignore', str(path)], capture_output=True, stdin=subprocess.DEVNULL, timeout=30)
    if out.returncode:
        return None
    data = json.loads(out.stdout.decode('utf-8', 'surrogateescape'))
    tags = text_repair.tag_names({key.casefold(): value for key, value in (data.get('format', {}).get('tags') or {}).items()})
    stream = (data.get('streams') or [{}])[0]
    rate = str(data['format'].get('bit_rate') or '')
    return dict(tags=tags, duration=float(data['format']['duration']), rate=stream.get('sample_rate'),
                bits=stream.get('bits_per_raw_sample'), codec=stream.get('codec_name'),
                kbps=int(rate) // 1000 if rate.isdecimal() else 0)


def weak(audio):
    """True for a lossy recording that is worth replacing."""
    if is_lossless(audio.get('codec')) or audio.get('codec') == 'opus':
        return False
    kbps = (audio.get('bit_rate') or 0) // 1000
    rate = audio.get('sample_rate') or 44100
    return 0 < kbps <= LOSSY_LIMIT_KBPS or int(rate) < LOW_RATE


def library_records(workspace):
    for manifest in Path(workspace).glob('*/manifest.json'):
        try:
            if linked(manifest.parent) or linked(manifest) or manifest.stat().st_size > 1 << 20:
                continue
            data = json.loads(manifest.read_text(encoding='utf-8'))
        except (OSError, ValueError) as error:
            swallowed(__name__, "library_records", error)
            continue
        if (isinstance(data, dict) and not data.get('edit') and isinstance(data.get('import'), dict)
                and isinstance(data.get('audio'), dict)):
            yield source_id(manifest.parent.name) or manifest.parent.name, data


def song_record(identifier, manifest):
    audio, record = manifest.get('audio') or {}, manifest.get('import') or {}
    if not record.get('title') or not audio.get('sha256') or not audio.get('duration'):
        return None
    album = record.get('album') or ''
    if normal(album).startswith('unknown') or normal(album) == 'selected recordings':
        album = ''
    return dict(id=identifier, title=record['title'], artist=record.get('artist') or '', album=album,
                owner=record.get('added_by'), digest=audio['sha256'], codec=audio.get('codec'),
                kbps=(audio.get('bit_rate') or 0) // 1000, rate=audio.get('sample_rate'), duration=audio['duration'])


def song_key(record):
    return normal(record.get('artist')), normal(record.get('title'))


def library_songs(workspace):
    """Weak songs by (artist, title), read from the saved items' manifests."""
    songs = {}
    for identifier, manifest in library_records(workspace):
        if weak(manifest.get('audio') or {}) and (song := song_record(identifier, manifest)):
            songs.setdefault(song_key(song), []).append(song)
    return songs


def release_files(folder, probe_file, seen):
    for path in audio_files(folder):
        try:
            stat = path.stat()
            stamp = (stat.st_mtime_ns, stat.st_size)
            if seen.get(str(path), (None,))[0] != stamp:
                seen[str(path)] = (stamp, probe_file(path))
            info = seen[str(path)][1]
        except (OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
            swallowed(__name__, "release_files", error)
            continue
        if info and info.get('duration', 0) > 0:
            yield path, info


def find(workspace, folders, probe_file=probe, seen=None, target=None):
    """One proposal per weak song that a FLAC in the folders matches. `seen` caches probe results by path and time."""
    songs = {song_key(target): [target]} if target else library_songs(workspace)
    seen = {} if seen is None else seen
    best = {}
    for folder in folders:
        for path, info in release_files(folder, probe_file, seen):
            tags = info['tags']
            key = (normal(tags.get('artist') or tags.get('album_artist') or tags.get('albumartist')), normal(tags.get('title')))
            lossless = is_lossless(info.get('codec')) or not info.get('codec') and path.suffix.lower() == '.flac'
            for old in songs.get(key, ()):
                if not lossless and (target or not (info.get('kbps', 0) >= LOSSY_MIN_KBPS and info['kbps'] >= 1.4 * (old['kbps'] or 0))):
                    continue   # a lossy file only counts when it is clearly better than the song it would replace
                gap = round(info['duration'] - old['duration'], 1)
                wanted_album, release_album = normal(old['album']), normal(tags.get('album'))
                album = wanted_album and release_album and (wanted_album in release_album or release_album in wanted_album)
                eligible = abs(gap) <= DURATION_TOLERANCE and bool(album or target and not wanted_album)
                row = dict(id=old['id'], owner=old['owner'], digest=old['digest'], artist=old['artist'], title=old['title'],
                           album=old['album'], old=f"{old['codec']} {old['kbps']} kbps"
                           + (f", {int(old['rate']) // 1000} kHz" if old['rate'] and int(old['rate']) < LOW_RATE else ''),
                           new=(f"flac {info['bits'] or '?'}-bit, {int(info['rate']) // 1000 if info['rate'] else '?'} kHz" if lossless
                                else f"{info.get('codec')} {info['kbps']} kbps"),
                           file=str(path), duration_gap=gap, same_album=bool(album), eligible=eligible,
                           release_album=tags.get('album'),
                           rip_verified=any(name.startswith(('accuraterip', 'ctdb')) for name in tags))
                if old['id'] not in best or (eligible, -abs(gap)) > (best[old['id']]['eligible'], -abs(best[old['id']]['duration_gap'])):
                    best[old['id']] = row
    return list(best.values())


def wait_for_import(job, lock, tmp, seconds=IMPORT_SECONDS):
    """The new file's name once the import job is done. After `seconds` the job is cancelled, so it cannot land later
    as a second copy, and TimeoutError says the server was too busy; the upgrade queue then tries again."""
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        with lock:
            state, item = job['state'], job.get('item')
        if state == 'done' and item:
            return os.path.basename(item)
        if state in ('error', 'cancelled'):
            raise ValueError(job.get('message') or 'The import failed.')
        time.sleep(2)
    with job['publish'], lock:
        state, item = job['state'], job.get('item')
        if item and (state == 'done' or job.get('committed')):
            return os.path.basename(item)
        if state in ('error', 'cancelled'):
            raise ValueError(job.get('message') or 'The import failed.')
        job['cancel'].set()
        if state not in ('error', 'cancelled'):
            job.update(state='cancelled', message='Cancelled')
    try:
        os.unlink(tmp)
    except OSError as error:
        swallowed(__name__, "wait_for_import", error)
    raise TimeoutError('The import is waiting for the server.')


RETRY_SECONDS = 600     # an import that waited for the server is tried again after this long
MAX_WAITS = 2


class Upgrades:
    """The list of proposals and the order of the steps an approval runs.

    stage(owner, path) imports the FLAC and returns the new item's id; replace(old_id, new_id, digest, user) moves
    the song onto it; purge(old_id) removes what the replacement archived; log(text) writes a line to the journal.
    """

    def __init__(self, workspace, state_dir, folders, stage, replace, purge, log, probe_file=probe, stage_album=None):
        self.workspace, self.folders = workspace, list(folders)
        self.path = Path(state_dir) / STATE
        self.stage, self.replace, self.purge, self.log = stage, replace, purge, log
        self.stage_album = stage_album
        self.probe_file = probe_file
        self.lock = threading.RLock()
        self.queue, self.running = [], False      # queue entries: (row, user, not before, times it had to wait)
        self.retry_seconds = RETRY_SECONDS
        self.cache, self.found, self.scanned_at, self.scanning = {}, [], 0.0, False
        try:
            self.decisions = json.loads(self.path.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            self.decisions = {}
        for decision in self.decisions.values():
            if decision.get('status') in ('queued', 'working'):
                decision.update(status='failed', error='The server restarted during the upgrade.')

    def release(self, content):
        return album_folder(content, self.folders)

    def release_proposals(self, folder, target=None):
        return find(self.workspace, [folder], self.probe_file, self.cache, target)

    def add_album(self, folder, artist, album, owner, lossless_only=False):
        known = {song_key(data['import']) for _, data in library_records(self.workspace)}
        failures = False
        for path, info in release_files(folder, self.probe_file, self.cache):
            if lossless_only and not is_lossless(info.get('codec')):
                continue
            if not info['tags'].get('title') and path.stem.isdecimal() and len(path.stem) <= 3:
                continue
            metadata = fields(path, info, artist, album)
            key = song_key(metadata)
            if not all(key) or key in known or JUNK.match(metadata['title']):
                continue
            tagged_album, expected = normal(info['tags'].get('album')), normal(album)
            if tagged_album and expected and tagged_album not in expected and expected not in tagged_album:
                continue
            try:
                self.stage_album(owner, path, metadata)
            except (OSError, ValueError):
                failures = True
            else:
                known.add(key)
        if failures:
            raise ValueError('Some tracks could not be imported.')

    def _save(self):
        temporary = self.path.with_suffix('.tmp')
        temporary.write_text(json.dumps(self.decisions), encoding='utf-8')
        os.replace(temporary, self.path)

    def scan(self, force=False):
        with self.lock:
            if self.scanning or (not force and time.time() - self.scanned_at < SCAN_SECONDS):
                return
            self.scanning = True
        try:
            found = find(self.workspace, self.folders, self.probe_file, self.cache)
        except OSError:
            found = None
        with self.lock:
            if found is not None:
                self.found, self.scanned_at = found, time.time()
            self.scanning = False

    def start_scan(self, force=False):
        threading.Thread(target=self.scan, args=(force,), daemon=True, name='lossless-scan').start()

    def snapshot(self):
        with self.lock:
            rows = []
            for row in self.found:
                state = self.decisions.get(row['id'], {})
                if state.get('status') == 'done' and state.get('digest') != row['digest']:
                    continue
                public = {key: value for key, value in row.items() if key not in ('owner', 'digest', 'file', 'release_album')}
                public.update(status=state.get('status', 'proposed'), error=state.get('error'))
                rows.append(public)
            return dict(proposals=rows, scanned_at=self.scanned_at, scanning=self.scanning,
                        working=self.running)

    def _row(self, old_id):
        with self.lock:
            return next((row for row in self.found if row['id'] == old_id), None)

    def skip(self, old_id):
        with self.lock:
            if self._row(old_id) is None:
                return False
            self.decisions[old_id] = dict(status='skipped', digest=self._row(old_id)['digest'])
            self._save()
            return True

    def approve(self, old_id, user, *, proposal=None):
        """Queue the replacement. Returns an error message, or None when it is queued."""
        row = proposal if proposal is not None else self._row(old_id)
        if row is None:
            return 'This song has no upgrade waiting.'
        if not row['eligible']:
            return 'This file is a different edition. Check it by hand.'
        with self.lock:
            previous = self.decisions.get(old_id, {})
            if previous.get('status') in ('queued', 'working') or (previous.get('status') == 'done' and previous.get('digest') == row['digest']):
                return 'This song is already being upgraded.'
            attempts = previous.get('attempts', 0) if previous.get('digest') == row['digest'] else 0
            self.decisions[old_id] = dict(status='queued', digest=row['digest'], attempts=attempts)
            self._save()
            self.queue.append((row, user, 0, 0))
            if self.running:
                return None
            self.running = True
        threading.Thread(target=self._drain, daemon=True, name='lossless-upgrade').start()
        return None

    def _drain(self):
        while True:
            with self.lock:
                if not self.queue:
                    self.running = False
                    return
                now = time.time()
                ready = next((index for index, item in enumerate(self.queue) if item[2] <= now), None)
                if ready is None:
                    pause = min(item[2] for item in self.queue) - now
                else:
                    row, user, _, waits = self.queue.pop(ready)
                    attempts = self.decisions.get(row['id'], {}).get('attempts', 0)
                    self.decisions[row['id']] = dict(status='working', digest=row['digest'], attempts=attempts)
                    self._save()
            if ready is None:
                time.sleep(min(max(pause, 0.01), 30))
                continue
            self._run(row, user, waits)

    def _run(self, row, user, waits=0):
        old_id = row['id']
        attempts = self.decisions.get(old_id, {}).get('attempts', 0)
        try:
            new_id = self.stage(row['owner'] or user, row['file'])
            self.replace(old_id, new_id, row['digest'], user)
            self.purge(old_id)
            result = dict(status='done', digest=row['digest'], new_id=new_id, finished_at=int(time.time()))
            self.log(f'lossless upgrade done: {old_id} -> {new_id}')
        except TimeoutError:
            # The import queue gives way to listeners, so a busy evening can keep an import waiting: try again later.
            if waits < MAX_WAITS:
                with self.lock:
                    self.decisions[old_id] = dict(status='queued', digest=row['digest'], attempts=attempts, waits=waits + 1)
                    self._save()
                    self.queue.append((row, user, time.time() + self.retry_seconds, waits + 1))
                self.log(f'lossless upgrade waiting for the server: {old_id}, try {waits + 1}')
                return
            result = dict(status='failed', digest=row['digest'], attempts=attempts + 1,
                          error='The server stayed busy. Try this song again later.')
            self.log(f'lossless upgrade gave up waiting for {old_id}')
        except Exception as error:  # the reason is shown to the administrator; the song stays as it was
            result = dict(status='failed', digest=row['digest'], attempts=attempts + 1,
                          error=str(error)[:300] or type(error).__name__)
            self.log(f'lossless upgrade failed for {old_id}: {type(error).__name__}')
        with self.lock:
            self.decisions[old_id] = result
            self._save()
