"""Gives a downloaded subtitle the times of its film: from the film's own subtitles, or from its sound."""
from functools import lru_cache
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from ..library.audio_tracks import PATIENCE, fingerprint, opened, probe_audio, read_features
from ..logs import swallowed
from . import subtitle_sync
from .movie_sound import by_language
from .movie_subtitle_import import srt, subtitle_cues
from .movie_subtitles import read_sidecar
from .own_times import own_times
from .subtitle_match import from_sound, from_times, line_up


SLOWEST = 40_000_000  # bytes a second that a film is read at while the disk has other work
CENTRE = ',pan=mono|c0=FC'  # the voices have the centre of a 5.1 mix almost to themselves
ERRORS = OSError, ValueError, LookupError, ImportError, subprocess.SubprocessError


@lru_cache(maxsize=2)  # the English and the Hungarian subtitle of a film come one after the other
def heard(ffmpeg, ffprobe, video, stamp):
    tracks = by_language(probe_audio(ffprobe, video, list(stamp), PATIENCE))
    track = tracks.get('en') or [*tracks.values()][0]
    seconds = max(1800, stamp[2] / SLOWEST)
    with opened(video.parent, directory=True) as folder, TemporaryDirectory(
            prefix='.audio-match-', dir=f'/proc/{os.getpid()}/fd/{folder}') as temp:
        for mix in (CENTRE, '') if (track['channels'] or 0) >= 6 else ('',):
            levels = read_features(ffmpeg, video, track['index'], Path(temp) / 'voices.pcm', False, list(stamp), mix, seconds)
            if any(levels):
                break  # a layout without a centre gives silence
    return from_sound(levels)


def voices(video, ffmpeg, ffprobe):
    """The speech in the sound of a film, or None when it cannot be read."""
    try:
        with opened(video) as fd:
            stamp = tuple(fingerprint(os.fstat(fd)))
        return heard(ffmpeg, ffprobe, video, stamp)
    except ERRORS as error:
        swallowed(__name__, 'voices', error)
        return None


def speeches(video, folder, code, lines, ffmpeg, ffprobe):
    """(how the times are called, when somebody speaks) from each source, the fastest and most exact one first."""
    if code != 'en':
        try:  # an English subtitle that was inside the film, or came with it
            name = f'{video.stem}.en.srt'
            entries, _ = subtitle_sync.metadata(folder)
            if entries.get(name, {}).get('method', 'release') == 'release':
                yield 'english', from_times([cue[:2] for cue in subtitle_cues(read_sidecar(folder, name)[0])])
        except FileNotFoundError:
            pass
        except ERRORS as error:
            swallowed(__name__, 'speeches', error)
    if video.suffix.lower() == '.mkv':
        try:
            with opened(video) as fd, open(fd, 'rb', buffering=0, closefd=False) as file:
                for _, times in zip(range(3), own_times(file, lines)):
                    yield 'embedded', from_times(times)
        except ERRORS as error:
            swallowed(__name__, 'speeches', error)
    if sound := voices(video, ffmpeg, ffprobe):
        yield 'audio', sound


def in_place(data, timed):
    """Whether no line of a subtitle had to move by more than a second."""
    return all(abs(new[0] - old[0]) <= 1 for old, new in zip(subtitle_cues(data), subtitle_cues(timed)))


def time_subtitle(video, folder, code, data, ffmpeg, ffprobe):
    """(the subtitle with the times of the film, how it got them), or (the subtitle as it is, None) when nothing surely fits."""
    cues = subtitle_cues(data)
    for method, speech in speeches(video, folder, code, len(cues), ffmpeg, ffprobe):
        fit, times = line_up(speech, [cue[:2] for cue in cues])
        if fit >= 1:
            return srt([(*time, text) for time, (_, _, text) in zip(times, cues)]), method
    return data, None
