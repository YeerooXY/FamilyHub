"""Run and record the timing of FamilyHub movie subtitle sidecars."""
from datetime import datetime, timezone
import json
import logging
import os
from pathlib import Path
import signal
import subprocess
from threading import Lock, Thread

from .movie_subtitles import LANGUAGES, MAX_FILE, SubtitleError, read_sidecar, write_sidecar
from ..resources import lower_background_priority


log = logging.getLogger(__name__)
METADATA = '.familyhub-subtitles.json'
METHODS = {'audio', 'embedded', 'english', 'release', 'offset', 'pending', 'unknown'}
WAY = 2  # how subtitles are timed since 24 Dec 2026 (subtitle_match); alass did it before
SYNC_SLOT = Lock()
METADATA_LOCK = Lock()
JOBS_LOCK = Lock()
RUNNING = set()
FAILED = {}
BUSY = 'Another subtitle sync is in progress. Try again in a moment.'
TOOLS = Path('/usr/local/lib/familyhub/bin')
# Tools run inside the web service's systemd sandbox and share one memory limit with it, so this cap stops a runaway.
ADDRESS_LIMIT = 2 << 30
MISSING = Lock()
missing_logged = set()


def tool_path(path, installer):
    if path.is_file() and os.access(path, os.X_OK):
        return path
    with MISSING:
        if path not in missing_logged:
            missing_logged.add(path)
            log.error('%s is missing, so this subtitle step is off. Run scripts/server/%s on the server.', path, installer)
    return None


def run_tool(command, cwd, env, timeout):
    # A timeout ends the whole process group, so nothing that the tool started is left running.
    process = subprocess.Popen(command, cwd=cwd, env=env, start_new_session=True,
                               stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        code = process.wait(timeout=timeout)
    except subprocess.TimeoutExpired:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except OSError:
            pass
        process.wait()
        raise
    if code:
        raise subprocess.CalledProcessError(code, command[0])


def metadata(folder):
    try:
        data, info = read_sidecar(folder, METADATA)
    except FileNotFoundError:
        return {}, None
    entries = json.loads(data)
    if not isinstance(entries, dict):
        raise ValueError('Invalid subtitle timing metadata.')
    return entries, info


def timing_snapshot(video, folder):
    names = [f'{video.stem}.{code}.srt' for code in LANGUAGES]
    # Read state first so a job finishing during this read cannot pair idle with stale metadata.
    with JOBS_LOCK:
        states = {name: 'running' if (video, name) in RUNNING else FAILED.get((video, name)) for name in names}
    try:
        entries, _ = metadata(folder)
    except (OSError, ValueError, RecursionError):
        entries = {}
    return {name: timing_status(entries, name, states[name]) for name in names}


def record_timing(video, folder, owner, name, method):
    try:
        with METADATA_LOCK:
            entries, expected = metadata(folder)
            entries[name] = {'method': method, 'synced_at': datetime.now(timezone.utc).isoformat(), 'way': WAY}
            data = json.dumps(entries, sort_keys=True).encode('utf-8') + b'\n'
            if len(data) > MAX_FILE:
                raise ValueError('Subtitle timing metadata is too large.')
            write_sidecar(video, folder, owner, METADATA, data, expected=expected)
    except (OSError, ValueError, RecursionError, SubtitleError):
        log.warning('Could not save movie subtitle timing metadata.')
        return False
    return True


def timing_status(entries, name, state=None):
    entry = entries.get(name)
    method = entry.get('method') if isinstance(entry, dict) else None
    if not isinstance(method, str) or method not in METHODS:
        method = 'unknown'
    return {'method': method, 'state': state or ('failed' if method == 'pending' else 'idle')}


def sync_running(video, name):
    with JOBS_LOCK:
        return (video, name) in RUNNING


def start_job(video, name, work, *, queue=False, wait=False):
    key = video, name
    with JOBS_LOCK:
        if key in RUNNING or len(RUNNING) >= 16 or (not queue and not SYNC_SLOT.acquire(blocking=False)):
            return False
        RUNNING.add(key)
        FAILED.pop(key, None)

    def finish(success):
        with JOBS_LOCK:
            RUNNING.remove(key)
            if not success:
                FAILED[key] = 'failed'
                if len(FAILED) > 256:
                    del FAILED[next(iter(FAILED))]
            SYNC_SLOT.release()

    def run():
        lower_background_priority()  # whoever asked is probably watching the film that this reads
        if queue:
            SYNC_SLOT.acquire()
        success = False
        try:
            success = work()
        finally:
            finish(success)

    try:
        thread = Thread(target=run, name='movie-subtitle-sync', daemon=True)
        thread.start()
    except RuntimeError:
        if queue:
            with JOBS_LOCK:
                RUNNING.remove(key)
        else:
            finish(False)
        log.warning('Could not start movie subtitle sync.')
        return False
    if wait:
        thread.join()
    return True
