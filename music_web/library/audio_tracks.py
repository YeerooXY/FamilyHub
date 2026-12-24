"""Add external movie audio from files already present on the server."""
from contextlib import contextmanager
from difflib import SequenceMatcher
from mmap import ACCESS_READ, mmap
from hashlib import sha256
import json
import logging
import math
import os
from pathlib import Path
import re
import stat
import subprocess
from tempfile import TemporaryDirectory

from .audio_track_routes import register
from .audio_track_sync import audio_features, convolution, estimate_sync, fft, fft_plan, match_features
from ..movie.movie_media import ITEM
from ..movie.movie_search import plain
from ..resources import background_command
from ..logs import swallowed


log = logging.getLogger(__name__)
DATA = Path('/srv/familyhub/data')
SOURCES = (DATA / 'downloads/complete', DATA / 'imports')
LIBRARIES = {kind: DATA / 'media' / kind for kind in ('movies', 'tv')}
FORMATS = {
    '.mkv': 'matroska', '.webm': 'matroska', '.mka': 'matroska',
    '.mp4': 'mov', '.m4v': 'mov', '.mov': 'mov', '.m4a': 'mov',
    '.avi': 'avi', '.ts': 'mpegts', '.m2ts': 'mpegts', '.mpg': 'mpeg', '.mpeg': 'mpeg',
    '.aac': 'aac', '.ac3': 'ac3', '.eac3': 'eac3', '.mp3': 'mp3',
    '.flac': 'flac', '.wav': 'wav', '.ogg': 'ogg', '.opus': 'ogg',
}
VIDEO = {ext for ext in FORMATS if ext in {
    '.mkv', '.webm', '.mp4', '.m4v', '.mov', '.avi', '.ts', '.m2ts', '.mpg', '.mpeg'}}
LANGUAGES = {
    'hu': ('hun', 'Hungarian'), 'en': ('eng', 'English'), 'de': ('deu', 'German'),
    'fr': ('fra', 'French'), 'it': ('ita', 'Italian'), 'es': ('spa', 'Spanish'),
    'pt': ('por', 'Portuguese'), 'ja': ('jpn', 'Japanese'), 'pl': ('pol', 'Polish'),
    'cs': ('ces', 'Czech'), 'sk': ('slk', 'Slovak'), 'ro': ('ron', 'Romanian'),
    'uk': ('ukr', 'Ukrainian'), 'ru': ('rus', 'Russian'), 'zh': ('zho', 'Chinese'),
}
EPISODE = re.compile(r'(?<![a-z0-9])s(\d{1,2})e(\d{1,3})(?!\d|e\d)', re.I)
SEASON = re.compile(r'(?<![a-z0-9])(?:s|season[ ._-]*)(\d{1,2})(?![a-z0-9])', re.I)
AUDIO_SUFFIX = re.compile(r'(?:[\W_]+(?:dub(?:bed)?|audio|hun|eng|hungarian|english|magyar))+$', re.I)
COMMENT = re.compile(r'comment|komment', re.I)
MAX_SECONDS = 6 * 3600
# Keep the sound where its time stamps put it: silence for a late start and for gaps.
TIMELINE = 'aresample=async=1:first_pts=0'
PATIENCE = 60  # seconds that background work gives FFprobe, because the disk may be busy
PAGE = 4
HISTORY = 32


def safe_name(name):
    return name not in ('', '.', '..') and not name.startswith('-') and not any(ord(c) < 32 for c in name)


@contextmanager
def opened(path, directory=False):
    """Walk from the root with no-follow directory descriptors, then pin the requested inode."""
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC
    # Folders on the way are only passed through (O_PATH needs search permission, not read permission): the service
    # may cross /srv/familyhub without being allowed to list it. The last component is opened for reading.
    walk = os.O_PATH | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_DIRECTORY
    handle = os.open(path.anchor, walk)
    try:
        for index, part in enumerate(path.parts[1:], 2):
            if not safe_name(part):
                raise ValueError('Invalid media name.')
            last = index == len(path.parts)
            if last:
                child = os.open(part, flags | (os.O_DIRECTORY if directory else os.O_NONBLOCK), dir_fd=handle)
            else:
                child = os.open(part, walk, dir_fd=handle)
            os.close(handle)
            handle = child
        if not directory and not stat.S_ISREG(os.fstat(handle).st_mode):
            raise ValueError('Select a regular media file.')
        yield handle
    finally:
        os.close(handle)


def fingerprint(info):
    return [info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns]


def candidates():
    count = 0
    for root in SOURCES:
        try:
            with opened(root, directory=True) as root_fd:
                for parent, dirs, files, fd in os.fwalk('.', dir_fd=root_fd):
                    relative = Path(parent)
                    directory = root / relative
                    dirs[:] = sorted(name for name in dirs if safe_name(name))
                    if len(relative.parts) >= 6:
                        dirs.clear()
                    count += len(files) + len(dirs) + 1
                    if count > 8000:
                        return
                    episodes = 0
                    for name in sorted(files):
                        path = directory / name
                        if not safe_name(name) or path.suffix.lower() not in FORMATS:
                            continue
                        try:
                            info = os.stat(name, dir_fd=fd, follow_symlinks=False)
                        except FileNotFoundError:
                            continue
                        if stat.S_ISREG(info.st_mode):
                            yield root, path, False
                            episodes += bool(EPISODE.search(path.stem))
                    if episodes > 1:
                        yield root, directory, True
        except (FileNotFoundError, NotADirectoryError, PermissionError) as error:
            swallowed(__name__, "candidates", error)
            continue


def source_id(path):
    return sha256(os.fsencode(path)).hexdigest()


def source_match(item, path, folder):
    from ..movie.movie_import import release_title

    kind = item.get('Type')
    if kind == 'Episode':
        code = EPISODE.search(path.stem)
        if folder or not code or (int(code[1]), int(code[2])) != (item.get('ParentIndexNumber'), item.get('IndexNumber')):
            return 0
    elif kind == 'Season':
        code = SEASON.search(path.name)
        if not folder or not code or int(code[1]) != item.get('IndexNumber'):
            return 0
    elif kind != 'Movie' or folder or EPISODE.search(path.stem):
        return 0

    label = path.name if folder else path.stem
    name, year = release_title(label)
    if not name and kind == 'Episode':
        name, _ = release_title(path.parent.name)
    titles = (item.get('Name'), item.get('OriginalTitle')) if kind == 'Movie' else (item.get('SeriesName'),)
    targets = [re.findall(r'[^\W_]+', plain(title[:250])) for title in titles if isinstance(title, str) and title.strip()]
    variants = [(name, year)]
    trimmed = AUDIO_SUFFIX.sub('', name)
    if trimmed and trimmed != name:
        title, trailing_year = release_title(trimmed)
        variants.append((title, year or trailing_year))
    score = 0
    for name, year in variants:
        if kind == 'Movie' and year and item.get('ProductionYear') and int(year) != item['ProductionYear']:
            continue
        candidate = re.findall(r'[^\W_]+', plain(name))
        for target in targets:
            if not candidate or len(candidate) != len(target):
                continue
            if [word for word in candidate if word.isdecimal()] != [word for word in target if word.isdecimal()]:
                continue
            similarity = SequenceMatcher(None, ' '.join(target), ' '.join(candidate)).ratio()
            if similarity >= 0.9:
                score = max(score, similarity + (0.05 if year and item.get('ProductionYear') else 0))
    return score


def target_path(item):
    raw = item.get('Path')
    if not isinstance(raw, str):
        raise ValueError('The library item has no video file.')
    path = Path(raw)
    for kind, root in LIBRARIES.items():
        mount = Path('/data') / kind
        for prefix in (mount, root):
            if path.is_relative_to(prefix) and path.suffix.lower() in VIDEO:
                return root / path.relative_to(prefix)
    raise ValueError('The library video is outside the movie and TV folders.')


def library_inodes(item):
    """The (device, inode) pairs of the title's own library files: its video, or a season folder's videos.

    Completed torrents are hard-linked into the library, so the title's own download is the same file as the library
    video. Offering it as a source only ends in "Choose a different source from the library video."."""
    raw = item.get('Path')
    if not isinstance(raw, str):
        return set()
    path = Path(raw)
    for kind, root in LIBRARIES.items():
        for prefix in (Path('/data') / kind, root):
            if path.is_relative_to(prefix):
                path = root / path.relative_to(prefix)
                break
        else:
            continue
        break
    else:
        return set()
    try:
        if path.is_dir():
            return {(info.st_dev, info.st_ino) for child in path.iterdir()
                    if child.suffix.lower() in VIDEO and stat.S_ISREG((info := child.stat(follow_symlinks=False)).st_mode)}
        info = path.stat(follow_symlinks=False)
        return {(info.st_dev, info.st_ino)} if stat.S_ISREG(info.st_mode) else set()
    except OSError:
        return set()


def same_as_library(path, folder, own):
    """True when a source (a file, or a folder of episodes) is a hard link of the title's own library files."""
    if not own:
        return False
    try:
        files = [child for child in path.iterdir() if child.suffix.lower() in FORMATS] if folder else [path]
        for file in files[:40]:
            info = file.stat(follow_symlinks=False)
            if (info.st_dev, info.st_ino) in own:
                return True
    except OSError:
        return False
    return False


def media_command(tool, path, args, timeout, probe=False, expected=None, diagnostics=False):
    with opened(path) as fd:
        if expected is not None and fingerprint(os.fstat(fd)) != expected:
            raise ValueError('The media file changed while matching.')
        command = [tool, '-v', 'info' if diagnostics else 'error']
        if probe:
            command += ['-max_alloc', '67108864', '-probesize', '5000000', '-analyzeduration', '3000000']
        else:
            command += ['-nostdin', '-y', '-filter_threads', '1', '-threads', '1', '-max_alloc', '67108864']
        command += ['-protocol_whitelist', 'file', '-f', FORMATS[path.suffix.lower()]]
        if not probe:
            command += ['-i']
        command = [*command, f'/proc/self/fd/{fd}', *args]
        if diagnostics:
            command = background_command(command, nice=19)
        result = subprocess.run(command, pass_fds=(fd,), timeout=timeout, stdin=subprocess.DEVNULL,
                                stdout=subprocess.PIPE if probe else subprocess.DEVNULL,
                                stderr=subprocess.PIPE if diagnostics else subprocess.DEVNULL, check=True)
        return result.stderr if diagnostics else result.stdout


def duration(value):
    try:
        seconds = float(value)
        return round(seconds, 2) if math.isfinite(seconds) and seconds > 0 else None
    except (TypeError, ValueError):
        return None


def probe_audio(tool, path, expected=None, timeout=4):
    raw = media_command(tool, path, ['-select_streams', 'a', '-show_entries',
                         'stream=index,codec_name,channels,start_time,duration:stream_tags=language,title:'
                         'stream_disposition=comment:format=start_time,duration',
                         '-of', 'json'], timeout=timeout, probe=True, expected=expected)
    result = json.loads(raw)
    file = result.get('format', {})
    total, begins = duration(file.get('duration')), duration(file.get('start_time')) or 0
    return [dict(index=s['index'], codec=s.get('codec_name'), channels=s.get('channels'),
                 language=str(s.get('tags', {}).get('language', 'und'))[:16].lower(),
                 comment=bool(s.get('disposition', {}).get('comment') or COMMENT.search(str(s.get('tags', {}).get('title', '')))),
                 late=max(0, round((duration(s.get('start_time')) or 0) - begins, 3)),
                 duration=duration(s.get('duration')) or total) for s in result.get('streams', [])[:64]]


def english(streams):
    return next((s['index'] for s in streams if s['language'].split('-')[0] in ('en', 'eng') and not s.get('comment')), None)


def read_features(ffmpeg, path, index, output, smooth, expected, mix='', timeout=1800):
    media_command(ffmpeg, path, ['-map', f'0:{index}', '-vn', '-sn', '-dn', '-t', str(MAX_SECONDS), '-af', TIMELINE + mix,
                                 '-ac', '1', '-ar', '8000', '-f', 's16le', str(output)], timeout=timeout, expected=expected)
    with output.open('rb') as file, mmap(file.fileno(), 0, access=ACCESS_READ) as raw:
        with memoryview(raw).cast('h') as pcm:
            features = audio_features(pcm, smooth)
    output.unlink()
    return features


def match_track(ffmpeg, video, source, target_index, reference, selected_index, original, video_stamp):
    with opened(video.parent, directory=True) as folder, TemporaryDirectory(
            prefix='.audio-match-', dir=f'/proc/{os.getpid()}/fd/{folder}') as temp:
        temp = Path(temp)
        smooth = reference is None
        target = read_features(ffmpeg, video, target_index, temp / 'target.pcm', smooth, video_stamp)
        origin = read_features(ffmpeg, source, selected_index if smooth else reference, temp / 'source.pcm', smooth, original)
        return match_features(target, origin, smooth)


def write_sidecar(ffmpeg, ffprobe, source, video, stream, language, title, report, source_stamp=None, video_stamp=None):
    with opened(video.parent, directory=True) as folder, opened(video) as video_fd:
        owner = os.fstat(video_fd)
        if video_stamp is None:
            video_stamp = fingerprint(owner)
        name = f'{video.stem}.{language}.mka'
        # Keep the output tied to the opened library directory even if a parent is renamed.
        parent = Path(f'/proc/{os.getpid()}/fd/{folder}')
        with TemporaryDirectory(prefix='.audio-', dir=parent) as temporary:
            output = Path(temporary) / name
            speed, offset = report['speed_ratio'], report['offset_ms']
            filters = []
            if speed != 1:
                filters.append(f'atempo={speed}')
            if offset > 0:
                filters.append(f'adelay={offset}:all=1')
            elif offset < 0:
                filters.extend((f'atrim=start={-offset / 1000}', 'asetpts=PTS-STARTPTS'))
            args = ['-map', f"0:{stream['index']}", '-map_metadata', '-1', '-map_chapters', '-1',
                    '-metadata:s:a:0', 'language=' + LANGUAGES.get(language, (language, title))[0],
                    '-metadata:s:a:0', 'title=' + title, '-disposition:a:0', '0']
            # A player starts a file of its own at its first sound, so a track that begins late is written with its silence.
            if filters or stream.get('late', 0) > .02:
                filters.insert(0, TIMELINE)
                channels = 6 if (stream['channels'] or 2) >= 6 else max(1, min(stream['channels'] or 2, 2))
                args += ['-af', ','.join(filters), '-c:a', 'eac3', '-ac', str(channels),
                         '-b:a', '448k' if channels == 6 else '192k']
            else:
                args += ['-c:a', 'copy']
            media_command(ffmpeg, source, [*args, '-t', str(MAX_SECONDS), '-fs', str(2 << 30),
                                           '-f', 'matroska', str(output)], timeout=3600, expected=source_stamp)
            # The staging directory is private and anchored by the open directory descriptor.
            with output.open('rb+') as out:
                info = os.fstat(out.fileno())
                if info.st_size >= (2 << 30) - (1 << 20):
                    raise ValueError('The audio track is too large.')
                # Probe via the pinned fd path since the staging path itself traverses /proc.
                verified = subprocess.run([ffprobe, '-v', 'error', '-protocol_whitelist', 'file', '-f', 'matroska',
                                           '-select_streams', 'a', '-show_entries', 'stream=start_time',
                                           '-of', 'csv=p=0', f'/proc/self/fd/{out.fileno()}'],
                                          pass_fds=(out.fileno(),), timeout=4, stdout=subprocess.PIPE,
                                          stderr=subprocess.DEVNULL, check=True).stdout.strip()
                if not verified:
                    raise ValueError('The written audio could not be read.')
                late = duration(verified) or 0
                if not filters and late > .02:  # beside a picture FFprobe sees a late start only in the first seconds
                    return write_sidecar(ffmpeg, ffprobe, source, video, {**stream, 'late': late}, language, title, report,
                                         source_stamp, video_stamp)
                if (info.st_uid, info.st_gid) != (owner.st_uid, owner.st_gid):
                    os.fchown(out.fileno(), owner.st_uid, owner.st_gid)
                os.fchmod(out.fileno(), 0o660)
                os.fsync(out.fileno())
                if fingerprint(os.stat(video.name, dir_fd=folder, follow_symlinks=False)) != video_stamp:
                    raise ValueError('The library video changed while matching.')
                # Publish atomically with exclusive creation so two writers cannot replace an existing track.
                os.link(output, name, dst_dir_fd=folder, follow_symlinks=False)
                os.fsync(folder)
                return video.with_name(name), fingerprint(os.fstat(out.fileno()))


def episode_pairs(library, item, choice, rows):
    root, path, folder = choice
    if not folder:
        return [(item, root, path)]
    if item.get('Type') == 'Season':
        series, season = item.get('SeriesId'), item.get('IndexNumber')
    else:
        series, season = item.get('SeriesId'), item.get('ParentIndexNumber')
    if not isinstance(series, str) or not re.fullmatch(ITEM, series, re.I) or type(season) is not int:
        raise ValueError('Choose a season folder for an episode or season.')
    episodes = library(f'Shows/{series}/Episodes', dict(season=season, fields='Path', limit=101)).get('Items', [])
    if len(episodes) > 100:
        raise ValueError('This season has too many episodes for one batch.')
    matched = {}
    for _, file, group in rows:
        key = EPISODE.search(file.stem)
        if not group and file.parent == path and key and int(key[1]) == season:
            number = int(key[2])
            if number in matched:
                raise ValueError('The source folder contains duplicate episode numbers.')
            matched[number] = file
    return [(episode, root, matched[episode['IndexNumber']]) for episode in episodes
            if episode.get('ParentIndexNumber') == season and episode.get('IndexNumber') in matched]
