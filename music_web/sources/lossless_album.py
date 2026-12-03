"""Files and tags in a completed audio release."""

import os
import re
import shutil
import stat
from pathlib import Path

SUFFIXES = {'.flac', '.mp3', '.m4a', '.opus'}
JUNK = re.compile(r'^(?:samples?|previews?|proof|bonus video)(?:\b|_)', re.I)
NUMBERED = re.compile(r'^(?:\d{1,2}[-.])?(\d{1,3})(?:\s*[-._]\s*|\s+)(.+)$')


def linked(path):
    return path.is_symlink() or getattr(path, 'is_junction', lambda: False)()


def album_folder(content, roots):
    """qBittorrent paths are accepted only below a configured download root."""
    if not content or not Path(content).is_absolute():
        return None
    raw = Path(content)
    if '..' in raw.parts:
        return None
    for location in roots:
        root = Path(location).absolute()
        if root in raw.parents and not any(linked(path) for path in (raw, *raw.parents) if path != root and root in path.parents):
            return raw if raw.is_dir() else None
    return None


def audio_files(folder):
    for parent, directories, files in os.walk(folder):
        directories[:] = sorted(name for name in directories
                                if not name.startswith('.') and not JUNK.match(name) and not linked(Path(parent, name)))
        for name in sorted(files):
            path = Path(parent, name)
            numbered = NUMBERED.match(path.stem)
            title = numbered[2] if numbered else path.stem
            if (path.suffix.lower() in SUFFIXES and not name.startswith('.') and not JUNK.match(title)
                    and not linked(path) and path.is_file()):
                yield path


def copy_audio(source, target):
    before = os.stat(source, follow_symlinks=False)
    if not stat.S_ISREG(before.st_mode):
        raise ValueError('The release audio is unavailable.')
    fd = os.open(source, os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0)
                 | getattr(os, 'O_BINARY', 0))
    with os.fdopen(fd, 'rb') as audio:
        if not os.path.samestat(before, os.fstat(audio.fileno())):
            raise ValueError('The release audio changed before import.')
        with open(target, 'xb') as output:
            shutil.copyfileobj(audio, output)


def track_number(value):
    number = str(value or '').split('/', 1)[0].strip()
    return int(number) if re.fullmatch(r'[0-9]{1,3}', number) and int(number) else None


def fields(path, info, artist, album):
    tags = info['tags']
    filename = NUMBERED.match(path.stem)
    return dict(artist=tags.get('artist') or tags.get('album_artist') or tags.get('albumartist') or artist,
                album=tags.get('album') or album,
                title=tags.get('title') or (filename[2] if filename else path.stem),
                track=track_number(tags.get('track') or tags.get('tracknumber')) or (track_number(filename[1]) if filename else None))
