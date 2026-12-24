"""Select and publish one English or Hungarian subtitle for a completed release."""
import json
import logging
import os
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory

from ..library.audio_tracks import FORMATS, PATIENCE, media_command, opened
from .movie_subtitles import (LANGUAGES, MAX_FILE, TIMESTAMP, SubtitleError, sidecar_exists, subtitle_bytes,
                              subtitle_text, write_sidecar)
from ..resources import background_command
from . import subtitle_sync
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


def subtitle_cues(data):
    """[(start, end, text)] of an SRT file, in seconds."""
    cues = []
    for block in re.split(r'\n[ \t]*\n', data.decode('utf-8').strip()):
        if match := CUE_TIME.search(block):
            cues.append((milliseconds(match[2]) / 1000, milliseconds(match[4]) / 1000, block[match.end():].strip('\n')))
        elif cues:  # an empty line inside a line's text
            cues[-1] = *cues[-1][:2], (cues[-1][2] + '\n' + block).strip('\n')
    return [cue for cue in cues if cue[2].strip()]


def srt(cues):
    """An SRT file from [(start, end, text)] in seconds. What would show before the film begins is left out."""
    cues = sorted((max(0, round(start * 1000)), round(end * 1000), text) for start, end, text in cues)
    return ''.join(f'{n}\n{timestamp(start)} --> {timestamp(end)}\n{text}\n\n'
                   for n, (start, end, text) in enumerate((cue for cue in cues if cue[1] > cue[0]), 1)).encode()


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
        start, end = milliseconds(start) / 1000, milliseconds(end) / 1000
        body = re.sub(r'\{[^}]*\\p[1-9][^}]*\}.*?(?=\{[^}]*\\p0[^}]*\}|$)', '', cue['text'])
        body = re.sub(r'\{[^}]*\}|<[^>]*>', '', body).replace(r'\h', ' ')
        body = '\n'.join(line.strip() for line in re.split(r'\\[Nn]', body) if line.strip())
        if start < end and body:
            cues.append((start, end, body))
    return subtitle_bytes(srt(cues), code)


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
                           '-of', 'json'], timeout=PATIENCE, probe=True)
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


def import_subtitles(video, source, paths, ffprobe):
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
        for code, text in data.items():
            try:
                write_sidecar(video, folder, owner, names[code], text)
                subtitle_sync.record_timing(video, folder, owner, names[code], 'release')
            except FileExistsError:
                pass  # A concurrent writer published the sidecar first.
            except (OSError, SubtitleError):
                log.warning('Movie import could not save the %s subtitle sidecar.', code)
