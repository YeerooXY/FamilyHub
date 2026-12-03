"""Source checks and recoverable official recording replacements."""
import array
import cmath
import copy
import json
import logging
import math
import os
from pathlib import Path
import queue
import re
import subprocess
import sys
import threading
import time
from contextlib import nullcontext
from types import SimpleNamespace

from . import source_quality_routes
from ..library.catalogue_review import normal, seed
from ..playlist.playlists import preferred_match, rank_matches, source_tier
from ..resources import audio_command, background_command
from ..library.review_confidence import MATCH_DURATION_SECONDS, close_duration, presentation_title
from .source_replacement import SourceCheckError, replace_saved, undo_saved, write_json
from ..state import state_path
from ..worker_activity import WorkerActivity


FFMPEG_LOCK = threading.Lock()
SIZE = 4096
RATE = 48000
# Before download only: silence at either end can add this much; trimmed lengths must match within 3 s.
MAX_UNTRIMMED_DIFFERENCE = 15
SCAN_BATCH = 8
SEARCH_RETRY_SECONDS = (300, 1800, 7200)
BANDS = ((1000, 8000), (14000, 15500), (16000, 17000), (17500, 19000), (19000, 20500))
OFFICIAL_CHANNEL = re.compile(r'(.+?)(?:\s*[-\u2010-\u2015]\s*Topic|\s+Official|\s*VEVO)', re.I)


def official_replacement(track, candidates, search=None):
    artist = track['artist']
    title = normal(presentation_title(track['title'], artist))
    eligible = []
    for candidate in rank_matches(track, candidates, search=search):
        official = OFFICIAL_CHANNEL.fullmatch(candidate.get('channel') or '')
        if (candidate['source_tier'] <= 2 and candidate.get('id') != track['id']
                and normal(presentation_title(candidate.get('title') or '', artist)) == title
                and (not official or normal(official[1]) == normal(artist))):
            eligible.append(candidate)
    return preferred_match(eligible)


def manual_match(track, candidate):
    proposal = official_replacement(track, [candidate]) if candidate else None
    durations = (track.get('duration'), proposal.get('duration')) if proposal else ()
    if (not durations or not all(type(d) in (int, float) and math.isfinite(d) and d > 0 for d in durations)
            or abs(durations[0] - durations[1]) > MAX_UNTRIMMED_DIFFERENCE):
        return None
    return proposal


def automatic_match(track, candidate):
    if (not candidate or not re.fullmatch(r'[A-Za-z0-9_-]{11}', track.get('id') or '')
            or not re.fullmatch(r'[A-Za-z0-9_-]{11}', candidate.get('id') or '')
            or candidate['id'] == track['id'] or not close_duration(track.get('duration'), candidate.get('duration'))):
        return None
    artist = normal(track.get('artist'))
    channel = candidate.get('channel') or ''
    official = OFFICIAL_CHANNEL.fullmatch(channel)
    if not artist or not official or normal(official[1]) != artist:
        return None

    title = normal(presentation_title(track['title'], track['artist']))
    if not title or any(normal(presentation_title(value, track['artist'])) != title
                        for value in (candidate.get('title') or '', candidate.get('track_title') or track['title'])):
        return None
    if candidate.get('artist') and normal(candidate['artist']) != artist:
        return None
    return official_replacement(track, [candidate])


class ScanPaused(Exception):
    pass


def spectrum(samples):
    """Radix-two FFT; no additional server dependency."""
    values = [complex(x * (.5 - .5 * math.cos(2 * math.pi * i / (SIZE - 1))))
              for i, x in enumerate(samples)]
    j = 0
    for i in range(1, SIZE):
        bit = SIZE >> 1
        while j & bit:
            j ^= bit
            bit >>= 1
        j ^= bit
        if i < j:
            values[i], values[j] = values[j], values[i]
    width = 2
    while width <= SIZE:
        roots = [cmath.exp(-2j * math.pi * k / width) for k in range(width // 2)]
        for start in range(0, SIZE, width):
            for k, root in enumerate(roots):
                a, b = start + k, start + k + width // 2
                even, odd = values[a], values[b] * root
                values[a], values[b] = even + odd, even - odd
        width *= 2
    return [sum(abs(values[k]) ** 2 for k in range(math.ceil(lo * SIZE / RATE), math.ceil(hi * SIZE / RATE)))
            for lo, hi in BANDS]


def classify(energies):
    usable = [row for row in energies if row[0] > 1e-6]
    if not usable:
        return dict(verdict='unknown', bands_db=[])
    # Use the strongest high-frequency evidence across windows, avoiding quiet intros.
    ratios = [max(10 * math.log10(max(row[i], 1e-30) / row[0]) for row in usable)
              for i in range(1, len(BANDS))]
    if len(usable) >= 2 and ratios[0] > -40 and ratios[2] < -55 and ratios[3] < -60 and ratios[0] - ratios[2] > 30:
        verdict = 'suspect'
    elif ratios[3] > -45:
        verdict = 'clean'
    else:
        verdict = 'unknown'
    return dict(verdict=verdict, bands_db=[round(value, 2) for value in ratios])


def analyze(path, duration, idle=lambda: True, ffmpeg='ffmpeg', governor=None):
    """Measure three three-second windows, decoding one bounded buffer at a time."""
    if not math.isfinite(duration) or duration < 3:
        return dict(verdict='unknown', bands_db=[])
    energies = []
    try:
        for fraction in (.2, .5, .8):
            if not idle():
                raise ScanPaused()
            start = max(0, (duration - 3) * fraction)
            command = [ffmpeg, '-nostdin', '-v', 'error', '-threads', '1',
                       '-protocol_whitelist', 'file,pipe', '-ss', str(start), '-i', str(path),
                       '-map', '0:a:0', '-t', '3', '-ac', '1', '-ar', str(RATE), '-f', 'f32le', 'pipe:1']
            command = background_command(audio_command(command))
            permit = governor.compute(True, start_offline=True) if governor else nullcontext(True)
            with FFMPEG_LOCK, permit as granted:
                if not granted or not idle():
                    raise ScanPaused()
                options = {'creationflags': subprocess.BELOW_NORMAL_PRIORITY_CLASS} if os.name == 'nt' else {}
                with subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, **options) as process:
                    elapsed = 0
                    interval = 30 if governor else .2
                    while True:
                        try:
                            output, _ = process.communicate(timeout=interval)
                            break
                        except subprocess.TimeoutExpired:
                            elapsed += interval
                            if (governor is None and not idle()) or elapsed >= 30:
                                process.kill()
                                process.communicate()
                                if not idle():
                                    raise ScanPaused()
                                raise TimeoutError('Audio measurement timed out')
                    if process.returncode:
                        return dict(verdict='suspect', issue='decode_failed', bands_db=[])
            samples = array.array('f')
            samples.frombytes(output)
            if sys.byteorder != 'little':
                samples.byteswap()
            energy = [0.] * len(BANDS)
            # Six spaced FFT frames cover each window without analysing every sample.
            for offset in range(0, max(0, len(samples) - SIZE + 1), max(SIZE, (len(samples) - SIZE) // 5)):
                if not idle():
                    raise ScanPaused()
                for i, value in enumerate(spectrum(samples[offset:offset + SIZE])):
                    energy[i] += value
            energies.append(energy)
        return classify(energies)
    except (OSError, ValueError, TimeoutError):
        return dict(verdict='unknown', bands_db=[])


class SourceQuality:
    def __init__(self, workspace, intake, idle=lambda: True, review=None, limit_search=False, candidate_ready=lambda: None, *, state=None):
        self.workspace = Path(workspace)
        self.path = state_path(state or workspace, '.source-quality.json')
        self.intake, self.idle, self.review = intake, idle, review
        self.limit_search = limit_search
        self.candidate_ready = candidate_ready
        self.lock = threading.RLock()
        self.scan_lock = threading.Lock()
        self.replace_lock = threading.Lock()
        self.activity = WorkerActivity('source-quality', 'Source-quality scan')
        self.replacement_activity = WorkerActivity('source-replace', 'Source replacement')
        self.active_keys = None
        self.stop = threading.Event()
        try:
            self.rows = json.loads(self.path.read_text(encoding='utf-8'))
            if not isinstance(self.rows, dict):
                self.rows = {}
        except (OSError, ValueError):
            self.rows = {}
        journal = self.replacements()
        for row in self.rows.values():
            event = journal.get(row['id'], {})
            if event.get('old_sha256') == row.get('sha256') and event.get('state') == 'undone':
                row.update(replacing=False, queued=False, replaced_by=None, automatic_skipped=True, replacement_error=None)
            if row.get('replacing') and row.get('queued'):
                row.update(replacing=False, queued=False)
            elif row.get('replacing'):
                row.update(replacing=False, automatic_skipped=True,
                           replacement_error='Replacement interrupted. Check the replacement archive before retrying.')
            if row.get('proposed_replacement') and not official_replacement(row, [row['proposed_replacement']]):
                row.update(proposed_replacement=None, replacement_checked=False)

    def replacements(self):
        journal = state_path(self.path.parent, '.replacements.json')
        # Windows may block journal replacement while another thread has its file open.
        with self.review.lock if self.review else nullcontext():
            try:
                return json.loads(journal.read_text(encoding='utf-8'))
            except FileNotFoundError:
                return {}

    def save(self, key, row):
        with self.lock:
            self.rows[key] = row
            temporary = self.path.with_suffix('.tmp')
            temporary.write_text(json.dumps(self.rows, ensure_ascii=False), encoding='utf-8')
            temporary.replace(self.path)

    def scan_once(self):
        if not self.scan_lock.acquire(blocking=False):
            return
        try:
            active_keys = set()
            deferred = False
            work = 0
            governor = getattr(self.intake, "RESOURCES", None)
            for item in sorted(self.workspace.iterdir()):
                if governor is not None:
                    governor.yield_to_requests(self.stop.is_set)
                if not self.idle() or self.stop.is_set():
                    return
                if not self.intake.ID_RE.fullmatch(item.name) or not item.name.startswith(('yt-', 'local-')):
                    continue
                try:
                    directory, manifest = self.intake.read_manifest(str(item))
                    if not manifest.get('import') or manifest.get('edit'):
                        continue
                    stat = self.intake.regular_file(os.path.join(directory, manifest['audio']['file']), 'staged audio')
                    stamp = [stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns, stat.st_ino]
                    source = manifest['source']
                    identifier = source['id'] if source['kind'] == 'youtube' else manifest['id']
                    digest = manifest['audio']['sha256']
                    key = identifier + ':' + digest
                    active_keys.add(key)
                    with self.lock:
                        row = copy.deepcopy(self.rows.get(key))
                        if self.active_keys is not None:
                            self.active_keys.add(key)
                    if row is not None and any(row.get(flag) for flag in ('dismissed', 'replaced_by', 'replacing')):
                        continue
                    if row is not None and not row.get('channel'):
                        row['channel'] = source.get('channel') or manifest['import']['artist']
                        self.save(key, row)
                    if row is None or row.get('stamp', stamp) != stamp:
                        if self.limit_search and work >= SCAN_BATCH:
                            return True
                        work += 1
                        _, checked, audio = self.intake.load_item(str(item))
                        if checked != manifest:
                            continue
                        record = manifest['import']
                        metadata = self.review.overrides(identifier, record['library_sha256']) if self.review else {}
                        track = seed(source, dict(title=metadata.get('title', record['title']), channel=metadata.get('artist', record['artist']),
                                                  duration=manifest['audio']['duration']))
                        tier = source_tier(source, track['artist']) if source['kind'] == 'youtube' else None
                        with self.activity.track(record['title']):
                            result = analyze(audio, manifest['audio']['duration'], self.idle,
                                             governor=getattr(self.intake, 'RESOURCES', None))
                        row = dict(id=identifier, sha256=digest, stamp=stamp, channel=source.get('channel', record['artist']), **track, **result, source_tier=tier,
                                   proposed_replacement=None, replacement_checked=False)
                        with self.lock:
                            current = self.rows.get(key, {})
                            if current.get('replacing'):
                                continue
                            if current.get('explicit'):
                                row.update(explicit=True, automatic_skipped=True,
                                           replacement_error=current.get('replacement_error'))
                            self.save(key, row)
                    if (row['verdict'] == 'suspect' or row['source_tier'] == 3) and not row.get('replacement_checked'):
                        if not self.idle():
                            return
                        if row.get('retry_at', 0) > time.time():
                            deferred = True
                            continue
                        if self.limit_search:
                            if work >= SCAN_BATCH:
                                return True
                            if not self.review.reserve_automatic('source search'):
                                deferred = True
                                continue
                        work += 1
                        query = (row['artist'].split(',')[0] + ' ' + row['title'])[:200]
                        with self.activity.track(row['title']):
                            def search(args):
                                args.youtube_caller = 'quality'
                                args.youtube_background = True
                                args.main_only = self.limit_search
                                return self.intake.cmd_search(args)
                            try:
                                found = search(SimpleNamespace(query=query, limit=30, offset=0))['results']
                            except (OSError, ValueError, KeyError, self.intake.IntakeError):
                                attempts = row.get('search_attempts', 0)
                                with self.lock:
                                    current = self.rows[key]
                                    retry = (dict(retry_at=time.time() + SEARCH_RETRY_SECONDS[attempts],
                                                  retry_reason='Source search unavailable') if attempts < len(SEARCH_RETRY_SECONDS)
                                             else dict(retry_at=0, retry_reason='Source search unavailable', replacement_checked=True))
                                    self.save(key, dict(current, search_attempts=attempts+1, **retry))
                                deferred |= bool(retry['retry_at'])
                                continue
                            if not self.idle():
                                return
                            if self.limit_search:
                                strict = [match for candidate in found if (match := automatic_match(row, candidate))]
                                row['proposed_replacement'] = preferred_match(strict) or official_replacement(row, found)
                            else:
                                row['proposed_replacement'] = official_replacement(row, found, search=search)
                        row['replacement_checked'] = True
                        with self.lock:
                            current = self.rows[key]
                            self.save(key, dict(current, proposed_replacement=row['proposed_replacement'], replacement_checked=True,
                                                retry_at=0, retry_reason=''))
                        if self.limit_search and strict:
                            self.candidate_ready()
                except ScanPaused:
                    return
                except (OSError, ValueError, KeyError, self.intake.IntakeError) as error:
                    logging.getLogger(__name__).warning('Source quality %s: %s', item.name, type(error).__name__)
            with self.lock:
                self.active_keys = active_keys
            return deferred
        finally:
            self.scan_lock.release()

    def report_status(self, reports):
        identifiers = {report['id'] for report in reports}
        with self.lock:
            status = {row['id']: row for key, row in self.rows.items()
                      if row['id'] in identifiers and (self.active_keys is None or key in self.active_keys or row.get('explicit'))}
            for report in reports:
                row = status.get(report['id'], {})
                report.update(replacing=bool(row.get('replacing')), replacement_error=row.get('replacement_error'))
        return reports

    def snapshot(self):
        with self.lock:
            journal = self.replacements()
            rows = copy.deepcopy([row for key, row in self.rows.items()
                                  if self.active_keys is None or key in self.active_keys])
        counts = {verdict: sum(r['verdict'] == verdict for r in rows) for verdict in ('clean', 'suspect', 'unknown')}
        counts['tier_3'] = sum(r['source_tier'] == 3 for r in rows)
        counts['total'] = len(rows)
        songs = []
        reported = set()
        if self.review is not None:
            with self.review.lock:
                reported = {entry['id'] for entry in self.review.data['reports'].values()}
        retry = self.review.automatic_retry('source search') if self.limit_search else 0
        for row in rows:
            event = journal.get(row['id'], {})
            if row.get('dismissed') or row.get('replaced_by') or (
                    event.get('state') in ('done', 'undoing') and event.get('old_sha256') == row.get('sha256')):
                continue
            candidate = row.get('proposed_replacement')
            row['proposed_replacement'] = manual_match(row, candidate)
            row.pop('stamp', None)
            if not row.get('replacement_checked'):
                if retry and retry > row.get('retry_at', 0):
                    row.update(retry_at=retry, retry_reason='Hourly catalogue limit')
                elif retry is None:
                    row.update(retry_at=0, retry_reason='Automatic source search is off')
            source_review = (row['proposed_replacement'] or row.get('replacing') or row.get('explicit')
                             or row.get('replacement_checked') and row['id'] in reported)
            if row['verdict'] == 'suspect' or row['source_tier'] == 3 and source_review:
                songs.append(row)
        counts['damaged'] = sum(row['verdict'] == 'suspect' for row in songs)
        counts['unofficial'] = len(songs) - counts['damaged']
        fixed = []
        for identifier, event in journal.items():
            details = event.get('explicit') or event.get('automatic')
            if details and event.get('state') in ('done', 'undoing'):
                fixed.append(dict(id=identifier, replaced_by=event['new_id'], title=details['title'],
                                  artist=details['artist'], fixed_at=details['fixed_at']))
        return dict(counts=counts, songs=songs, fixed=sorted(fixed, key=lambda row: row['fixed_at'], reverse=True))


def register(app, workspace, intake, idle, admin, review, enabled=True, replace=None, busy=lambda identifier: False,
             automatic_user=None, undo=None, *, body, report_source, state=None):
    automatic_user = automatic_user if enabled and review.automatic_limit > 0 else None
    review.source_automation = bool(automatic_user)
    pending = queue.Queue()
    scanner = SourceQuality(workspace, intake, idle, review, limit_search=enabled, state=state,
                            candidate_ready=lambda: pending.put(None) if automatic_user else None)
    app.extensions['music'].source_quality = scanner
    source_quality_routes.register(app, scanner, pending, review, intake, admin, idle, busy, replace, undo, body,
                                   report_source, enabled, automatic_user)


if __name__ == '__main__':
    import argparse
    from .. import load_intake
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('workspace')
    parser.add_argument('--intake', required=True)
    args = parser.parse_args()
    scanner = SourceQuality(args.workspace, load_intake(args.intake))
    scanner.scan_once()
    print(json.dumps(scanner.snapshot(), ensure_ascii=False, indent=2))
