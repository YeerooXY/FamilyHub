"""Select and publish one English or Hungarian subtitle for a completed release."""
from bisect import bisect_left
from functools import lru_cache
import json
import logging
import os
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory

from ..library.audio_tracks import FORMATS, media_command, opened
from .movie_subtitles import (LANGUAGES, MAX_FILE, TIMESTAMP, SubtitleError, sidecar_exists, subtitle_bytes,
                              subtitle_text, read_sidecar, write_sidecar)
from ..resources import background_command
from . import subtitle_sync
from .picture_times import picture_times
from ..logs import swallowed


log = logging.getLogger(__name__)
VARIANTS = {'forced', 'sdh', 'hi', 'cc'}
TEXT = {'.srt', '.ass', '.ssa'}
FORMATS_SUBTITLE = TEXT | {'.idx', '.sub'}
CUE_TIME = re.compile(rf'(?m)^([ \t]*)({TIMESTAMP})([ \t]+-->[ \t]+)({TIMESTAMP})([^\n]*)$')
MEDIA_ERRORS = (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError)


def words(name):
    return re.findall(r'[^\W_]+', name.casefold())


def language(tokens):
    matches = [code for code, names in LANGUAGES.items() if names.intersection(tokens)]
    return matches[0] if len(matches) == 1 else None


def subtitle_label(path, source):
    names = words(path.stem)
    video = words(source.stem)
    shared = next((index for index, (label, original) in enumerate(zip(names, video)) if label != original),
                  min(len(names), len(video)))
    names = names[shared:]
    code = language(names)
    parent_names = []
    for parent in path.parents:
        if parent == source.parent:
            break
        if source.parent not in parent.parents:
            break
        parent_names.extend(words(parent.name))
    return code or language(parent_names), bool(VARIANTS.intersection(names + parent_names))


def milliseconds(timestamp):
    hours, minutes, seconds, fraction = map(int, re.split(r'[:,.]', timestamp))
    return ((hours * 60 + minutes) * 60 + seconds) * 1000 + fraction * (10 if '.' in timestamp else 1)


def timestamp(value):
    seconds, fraction = divmod(value, 1000)
    minutes, seconds = divmod(seconds, 60)
    hours, minutes = divmod(minutes, 60)
    return f'{hours:02d}:{minutes:02d}:{seconds:02d},{fraction:03d}'


def ass_to_srt(raw, code):
    events, fields, cues = False, [], []
    clock = re.compile(r'\d{1,2}:[0-5]\d:[0-5]\d\.\d{2}')
    for line in subtitle_text(raw, code).splitlines():
        line = line.strip()
        if line.startswith('['):
            events = line.casefold() == '[events]'
            fields = []
        key, _, value = line.partition(':')
        if not events:
            continue
        if key.casefold() == 'format':
            fields = [field.strip().casefold() for field in value.split(',')]
        if key.casefold() != 'dialogue':
            continue
        columns = fields or ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text']
        if not {'start', 'end', 'text'}.issubset(columns):
            continue
        index = columns.index('text')
        parts = value.split(',', index)
        parts = parts[:-1] + parts[-1].rsplit(',', len(columns) - index - 1)
        if len(parts) != len(columns):
            continue
        cue = dict(zip(columns, parts))
        start, end = cue['start'].strip(), cue['end'].strip()
        if not clock.fullmatch(start) or not clock.fullmatch(end):
            continue
        start, end = milliseconds(start), milliseconds(end)
        body = re.sub(r'\{[^}]*\\p[1-9][^}]*\}.*?(?=\{[^}]*\\p0[^}]*\}|$)', '', cue['text'])
        body = re.sub(r'\{[^}]*\}|<[^>]*>', '', body).replace(r'\h', ' ')
        body = '\n'.join(line.strip() for line in re.split(r'\\[Nn]', body) if line.strip())
        if start < end and body:
            cues.append((start, end, body))
    return subtitle_bytes(''.join(f'{i}\n{timestamp(start)} --> {timestamp(end)}\n{body}\n\n'
                                  for i, (start, end, body) in enumerate(sorted(cues), 1)).encode(), code)


def read_file(path, limit):
    with opened(path) as fd, open(fd, 'rb', closefd=False) as file:
        if not 0 < os.fstat(fd).st_size <= limit:
            raise ValueError('Subtitle input size is out of range.')
        raw = file.read(limit + 1)
        if len(raw) > limit:
            raise ValueError('Subtitle input grew while reading.')
        return raw


def select_text(paths, source, wanted):
    best = {}
    for path in sorted(paths):
        extension = path.suffix.lower()
        if extension not in TEXT:
            continue
        code, variant = subtitle_label(path, source)
        if code not in wanted:
            continue
        try:
            raw = read_file(path, MAX_FILE)
            data = subtitle_bytes(raw, code) if extension == '.srt' else ass_to_srt(raw, code)
            blocks = re.split(r'\n[ \t]*\n', data.decode('utf-8').strip())
            lines = sum(len(block[cue.end():].splitlines()) - 1 for block in blocks
                        if (cue := CUE_TIME.search(block)))
            score = (not variant, extension == '.srt', lines)
            if code not in best or score > best[code][0]:
                best[code] = score, data
        except (OSError, ValueError, SubtitleError) as error:
            swallowed(__name__, "select_text", error)
            continue
    return {code: value[1] for code, value in best.items()}


# VobSub2SRT (GPL-3.0) at a pinned commit, built and installed by scripts/server/install-vobsub2srt.sh.
VOBSUB2SRT = subtitle_sync.TOOLS / 'vobsub2srt'


def ocr_english(paths, source):
    pairs = {(path.parent, path.stem.casefold()): path for path in sorted(paths) if path.suffix.lower() == '.sub'}
    if not pairs:
        return None
    prlimit = shutil.which('prlimit')
    tool = subtitle_sync.tool_path(VOBSUB2SRT, 'install-vobsub2srt.sh')
    if not prlimit or tool is None:
        return None
    for idx in sorted((path for path in paths if path.suffix.lower() == '.idx'),
                      key=lambda path: (subtitle_label(path, source)[1], path)):
        sub = pairs.get((idx.parent, idx.stem.casefold()))
        if sub is None:
            continue
        try:
            index = read_file(idx, MAX_FILE)
            tracks = re.findall(rb'(?im)^id:\s*([a-z]+)\s*,', index)
            if not any(track.lower() in (b'en', b'eng') for track in tracks):
                continue
            bitmap = read_file(sub, 64 << 20)
        except (OSError, ValueError) as error:
            swallowed(__name__, "ocr_english", error)
            continue
        try:
            with TemporaryDirectory(prefix='movie-vobsub-') as directory:
                scratch = Path(directory)
                (scratch / 'subtitle.idx').write_bytes(index)
                (scratch / 'subtitle.sub').write_bytes(bitmap)
                command = background_command([prlimit, f'--as={subtitle_sync.ADDRESS_LIMIT}', '--', str(tool),
                                              '--lang', 'en', 'subtitle'], nice=19)
                subtitle_sync.run_tool(command, directory, {'PATH': os.environ.get('PATH', '/usr/bin:/bin')}, 90)
                return subtitle_bytes(read_file(scratch / 'subtitle.srt', MAX_FILE), 'en')
        except (OSError, ValueError, SubtitleError, subprocess.SubprocessError):
            log.warning('Movie import could not OCR the English subtitle.')
            return None
    return None


def text_tracks(ffprobe, video):
    """The English and Hungarian text subtitles inside a video, in their order."""
    if not ffprobe or video.suffix.lower() not in FORMATS:
        return []
    result = media_command(ffprobe, video, ['-select_streams', 's', '-show_entries',
                           'stream=index,codec_name:stream_tags=language,title:stream_disposition=forced,hearing_impaired,comment',
                           '-of', 'json'], timeout=4, probe=True)
    tracks = []
    for stream in json.loads(result)['streams']:
        tags, flags = stream.get('tags') or {}, stream.get('disposition') or {}
        code, label = language(words(tags.get('language', ''))), set(words(tags.get('title', '')))
        if (code and stream.get('codec_name') in {'subrip', 'ass', 'ssa', 'mov_text', 'webvtt', 'text'}
                and type(stream.get('index')) is int and stream['index'] >= 0):
            tracks.append(dict(index=stream['index'], language=code, codec=stream['codec_name'],
                               forced=bool(flags.get('forced') or 'forced' in label),
                               described=bool(flags.get('hearing_impaired') or flags.get('comment') or label & (VARIANTS | {'commentary'}))))
    return tracks


def embedded_text(ffprobe, video):
    try:
        tracks = {}
        for track in text_tracks(ffprobe, video):
            if not track['forced']:
                tracks.setdefault(track['language'], track['index'])
        return tracks
    except MEDIA_ERRORS:
        return {}


def extract_english(ffmpeg, video, index):
    if not ffmpeg or index is None:
        return None
    try:
        with TemporaryDirectory(prefix='movie-embedded-') as directory:
            output = Path(directory) / 'reference.srt'
            media_command(ffmpeg, video, ['-map', f'0:{index}', '-c:s', 'srt', '-fs', str(MAX_FILE), str(output)], timeout=30)
            return subtitle_bytes(read_file(output, MAX_FILE), 'en')
    except MEDIA_ERRORS + (SubtitleError,):
        log.warning('Could not extract the embedded English subtitle.')
        return None


def picture_reference(video, code, data):
    """The times of the video's own picture subtitles as an SRT file without words, or None."""
    if video.suffix.lower() != '.mkv':
        return None
    try:
        with opened(video) as fd, open(fd, 'rb', buffering=0, closefd=False) as file:
            shown = picture_times(file, code, len(CUE_TIME.findall(data.decode('utf-8'))))
    except (OSError, ValueError, LookupError) as error:
        swallowed(__name__, 'picture_reference', error)
        return None
    return ''.join(f'{n}\n{timestamp(start)} --> {timestamp(end)}\n{n}\n\n' for n, (start, end) in enumerate(shown, 1)).encode() or None


def sync_offset(data, report):
    gaps = []
    start = None
    for kind, value in re.findall(rb'\[(?:Parsed_)?silencedetect[^\]\n]*\]\s+silence_(start|end):\s*(-?\d{1,4}(?:\.\d+)?)', report):
        point = round(float(value) * 1000)
        if kind == b'start':
            start = point
        elif start is not None and -250 <= start < point < 900000:
            gaps.append((start, point))
            start = None
    cues = sorted({milliseconds(match[2]) for match in CUE_TIME.finditer(data.decode('utf-8'))})
    if not gaps or gaps[0][0] > 250 or not cues or cues[0] >= 900000:
        return 0
    offset = gaps[0][1] - cues[0]
    if abs(offset) <= 2000:
        return 0
    anchors = [end for start, end in gaps[1:] if end - start >= 2000 and end <= cues[-1] + offset + 750]

    def count_matches(shift):
        matched = set()
        for end in anchors:
            index = bisect_left(cues, end - shift - 750)
            if index < len(cues) and cues[index] <= end - shift + 750:
                matched.add(index)
        return len(matched)

    matches, unshifted = count_matches(offset), count_matches(0)
    return offset if matches >= 2 and matches * 3 >= len(anchors) * 2 and matches > unshifted else 0


def shift_srt(data, offset):
    def shift(match):
        start, end = (timestamp(max(0, milliseconds(match[group]) + offset)) for group in (2, 4))
        return match[1] + start + match[3] + end + match[5]

    return CUE_TIME.sub(shift, data.decode('utf-8')).encode('utf-8')


def silence_report(ffmpeg, video):
    if ffmpeg and video.suffix.lower() in FORMATS:
        try:
            return media_command(ffmpeg, video, ['-nostats', '-map', '0:a:0', '-vn', '-sn', '-dn', '-t', '900',
                                 '-af', 'silencedetect=noise=-35dB:d=0.6', '-f', 'null', '-'],
                                 timeout=120, diagnostics=True)
        except MEDIA_ERRORS as error:
            swallowed(__name__, "silence_report", error)
    return b''


def time_subtitle(video, folder, code, data, ffmpeg, ffprobe, *, embedded=None, report=None):
    reference, method = None, 'audio'
    if code == 'en':
        tracks = embedded_text(ffprobe, video) if embedded is None else embedded
        reference = extract_english(ffmpeg, video, tracks.get('en'))
        if reference == data:
            return data, 'release'
    reference = reference or picture_reference(video, code, data)
    if reference:
        method = 'embedded'
    elif code != 'en':
        name = f'{video.stem}.en.srt'
        if not subtitle_sync.sync_running(video, name):
            try:
                english, _ = read_sidecar(folder, name)
                english = subtitle_bytes(english, 'en')
                if english != data:
                    reference, method = english, 'english'
            except (OSError, ValueError, SubtitleError) as error:
                swallowed(__name__, "time_subtitle", error)
    if aligned := subtitle_sync.align(video, data, reference):
        return aligned, method
    diagnostics = report() if report is not None else silence_report(ffmpeg, video)
    if diagnostics and (offset := sync_offset(data, diagnostics)):
        log.info('Shifted %s movie subtitles by %d ms.', code, offset)
        return shift_srt(data, offset), 'offset'
    return data, None


def import_subtitles(video, source, paths, ffmpeg, ffprobe):
    """Subtitles that came with the release as files of their own. The rest is up to subtitle_fill."""
    with opened(video.parent, directory=True) as folder, opened(video) as video_fd:
        owner = os.fstat(video_fd)
        names = {}
        for code in LANGUAGES:
            name = f'{video.stem}.{code}.srt'
            try:
                if not sidecar_exists(folder, name):
                    names[code] = name
            except (OSError, SubtitleError):
                log.warning('Movie import could not use the %s subtitle destination.', code)
        data = select_text(paths, source, names)
        embedded = embedded_text(ffprobe, video) if names else {}
        ocr = ocr_english(paths, source) if 'en' in names and 'en' not in data and 'en' not in embedded else None
        if ocr:
            data['en'] = ocr

        @lru_cache(maxsize=1)
        def report():
            return silence_report(ffmpeg, video)

        for code in LANGUAGES:
            if code not in data:
                continue
            try:
                with subtitle_sync.SYNC_SLOT:
                    if ocr is not None and code == 'en':
                        subtitle, method = ocr, 'release'
                    else:
                        subtitle, method = time_subtitle(video, folder, code, data[code], ffmpeg, ffprobe,
                                                         embedded=embedded, report=report)
                    write_sidecar(video, folder, owner, names[code], subtitle)
                    subtitle_sync.record_timing(video, folder, owner, names[code], method or 'release')
            except FileExistsError:
                pass  # A concurrent writer published the sidecar first.
            except (OSError, SubtitleError):
                log.warning('Movie import could not save the %s subtitle sidecar.', code)
