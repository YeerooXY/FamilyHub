"""Add one language of a film's sound from another copy of the same film, only when the two surely match."""
import os

from ..library import audio_tracks
from .movie_subtitle_import import language as known_language, words


# Other codes for one language, as Matroska files carry them.
SAME = {'ger': 'deu', 'fre': 'fra', 'cze': 'ces', 'slo': 'slk', 'rum': 'ron', 'chi': 'zho', 'dut': 'nld'}
UNKNOWN = {'', 'und', 'mis', 'mul', 'zxx', 'none'}
SHORTER = .86  # a copy with less than this lacks a part; one made for 25 pictures a second runs 4 % faster


def spoken(value):
    """'en', 'hu', another language's code, or None when the track does not say."""
    code = str(value or '').casefold().split('-')[0]
    return None if code in UNKNOWN else known_language(words(code)) or SAME.get(code, code)


def by_language(streams):
    """The first main track of each language. One unlabelled track alone is the original English sound."""
    main = [stream for stream in streams if not stream.get('comment')] or streams
    found = {}
    for stream in main:
        found.setdefault(spoken(stream['language']), stream)
    return {'en': main[0]} if len(main) == 1 and None in found else found


def add_language(ffmpeg, ffprobe, video, source, code, *, assume=False):
    """Writes `code` from `source` beside `video`. Answers with 'added'; 'present' when the film already speaks it; 'same' when
    both names lead to one file; 'missing' when the other copy lacks it; 'uncertain' when the two do not surely match.
    `assume` says that the only track of `source` speaks `code`, for a file that does not label it."""
    if os.path.lexists(video.with_name(f'{video.stem}.{code}.mka')):
        return 'present'
    with audio_tracks.opened(video) as film_fd, audio_tracks.opened(source) as copy_fd:
        video_stamp, stamp = (audio_tracks.fingerprint(os.fstat(fd)) for fd in (film_fd, copy_fd))
    if stamp[:2] == video_stamp[:2]:
        return 'same'
    film = by_language(audio_tracks.probe_audio(ffprobe, video, video_stamp, audio_tracks.PATIENCE))
    if code in film:
        return 'present'
    tracks = audio_tracks.probe_audio(ffprobe, source, stamp, audio_tracks.PATIENCE)
    unlabelled = assume and len(tracks) == 1 and spoken(tracks[0]['language']) is None
    copy = {code: tracks[0]} if unlabelled else by_language(tracks)
    track = copy.get(code)
    if not film or track is None:
        return 'missing'
    # The same language in both copies matches best. Without one, the music and effects under the voices have to do.
    shared = next((known for known in ('en', *film) if known and known in film and known in copy), None)
    target = film[shared] if shared else film.get('en') or next(iter(film.values()))
    lengths = target['duration'], track['duration']
    if max(length or 0 for length in lengths) > audio_tracks.MAX_SECONDS or all(lengths) and lengths[1] < lengths[0] * SHORTER:
        return 'uncertain'
    report = audio_tracks.match_track(ffmpeg, video, source, target['index'], copy[shared]['index'] if shared else None,
                                      track['index'], stamp, video_stamp)
    if not report['certain']:
        return 'uncertain'
    audio_tracks.write_sidecar(ffmpeg, ffprobe, source, video, track, code, audio_tracks.LANGUAGES[code][1], report,
                               stamp, video_stamp)
    return 'added'
