"""Align and record the timing of FamilyHub movie subtitle sidecars."""
from datetime import datetime, timezone
import json
import logging
import math
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
from tempfile import TemporaryDirectory
from threading import Lock, Thread

from ..library.audio_tracks import FORMATS, media_command
from .movie_subtitles import (LANGUAGES, MAX_FILE, SRT_START, SubtitleError, read_sidecar,
                              subtitle_bytes as parse_subtitle, write_sidecar)
from ..resources import background_command


log = logging.getLogger(__name__)
METADATA = '.familyhub-subtitles.json'
METHODS = {'audio', 'embedded', 'english', 'release', 'offset', 'pending', 'unknown'}
SYNC_SLOT = Lock()
METADATA_LOCK = Lock()
JOBS_LOCK = Lock()
RUNNING = set()
FAILED = {}
BUSY = 'Another subtitle sync is in progress. Try again in a moment.'
SLOWEST = 40_000_000  # bytes a second that a film is read at while the disk has other work


def cue_end_times(data):
    ends = []
    for block in re.split(r'\n[ \t]*\n', data.decode('utf-8').strip()):
        match = SRT_START.match(block)
        if not match or match[1] >= match[2]:
            raise ValueError('Invalid subtitle cue.')
        ends.append(match[2])
    return ends


TOOLS = Path('/usr/local/lib/familyhub/bin')
# alass 2.0.0 (GPL-3.0, github.com/kaegi/alass), the official static Linux build, installed by
# scripts/server/install-alass.sh with a pinned checksum. Tools run inside the web service's systemd sandbox.
ALASS = TOOLS / 'alass'
# The web service shares one memory limit with its tools; a film peaks near 100 MB, so this cap only stops a runaway.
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


def alass_path():
    return tool_path(ALASS, 'install-alass.sh')


def run_tool(command, cwd, env, timeout):
    # alass starts ffmpeg; a timeout ends the whole process group so no decoder is left running.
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


def align(video, subtitle_bytes, reference_bytes=None):
    if not 0 < len(subtitle_bytes) <= MAX_FILE:
        return None
    if reference_bytes is not None and (len(reference_bytes) > MAX_FILE or reference_bytes == subtitle_bytes):
        return None
    video = Path(video)
    ffmpeg, probe, prlimit = shutil.which('ffmpeg'), shutil.which('ffprobe'), shutil.which('prlimit')
    if not ffmpeg or not probe or not prlimit or video.suffix.lower() not in FORMATS:
        return None
    alass = alass_path()
    if alass is None:
        return None
    try:
        duration = float(media_command(probe, video, ['-show_entries', 'format=duration', '-of',
                                 'default=noprint_wrappers=1:nokey=1'], timeout=4, probe=True))
        if not math.isfinite(duration) or duration <= 0:
            return None
        expected = len(cue_end_times(subtitle_bytes))
        with TemporaryDirectory(prefix='movie-alass-') as directory:
            scratch = Path(directory)
            (scratch / 'incorrect.srt').write_bytes(subtitle_bytes)
            if reference_bytes is None:
                reference = str(video.resolve(strict=True))
            else:
                reference = 'reference.srt'
                (scratch / reference).write_bytes(reference_bytes)
            command = background_command([prlimit, f'--as={ADDRESS_LIMIT}', '--', str(alass), reference,
                                          'incorrect.srt', 'out.srt'], nice=19)
            env = {'PATH': os.environ.get('PATH', '/usr/bin:/bin'), 'ALASS_FFMPEG_PATH': ffmpeg, 'ALASS_FFPROBE_PATH': probe}
            run_tool(command, directory, env, max(600, os.path.getsize(video) / SLOWEST) if reference_bytes is None else 120)
            from .movie_subtitle_import import read_file
            output = parse_subtitle(read_file(scratch / 'out.srt', MAX_FILE), 'en')
            cues = cue_end_times(output)
            hours, minutes, seconds = cues[0].replace(',', '.').split(':')
            if len(cues) == expected and int(hours) * 3600 + int(minutes) * 60 + float(seconds) <= duration:
                return output
    except (OSError, ValueError, SubtitleError, subprocess.SubprocessError):
        log.warning('Could not align movie subtitles.')
    return None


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
            entries[name] = {'method': method, 'synced_at': datetime.now(timezone.utc).isoformat()}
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
