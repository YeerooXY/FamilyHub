"""Validate, read, and publish subtitle sidecars."""
import os
from pathlib import Path
import re
import stat
from tempfile import TemporaryDirectory

from ..library.audio_tracks import fingerprint


MAX_FILE = 2 << 20
TIMESTAMP = r'[0-9]{2}:[0-5][0-9]:[0-5][0-9],[0-9]{3}'
SRT_START = re.compile(rf'[ \t]*[0-9]+[ \t]*\n[ \t]*({TIMESTAMP})[ \t]+-->[ \t]+({TIMESTAMP})[^\n]*\n[ \t]*\S')


class SubtitleError(Exception):
    def __init__(self, message, status, retry_after=None):
        super().__init__(message)
        self.status = status
        self.retry_after = retry_after


def subtitle_text(raw, language):
    if raw.startswith((b'\xff\xfe', b'\xfe\xff')):
        text = raw.decode('utf-16')
    else:
        try:
            text = raw.decode('utf-8-sig')
        except UnicodeDecodeError:
            text = raw.decode('cp1250' if language in {'hu', 'pl', 'cs', 'sk', 'sl', 'hr', 'ro'} else 'cp1252')
    return text.replace('\r\n', '\n').replace('\r', '\n').strip()


def subtitle_bytes(raw, language):
    try:
        text = subtitle_text(raw, language)
        if SRT_START.match(text) and not re.search(r'[\x00-\x08\x0b-\x1f\x7f]', text):
            return (text + '\n').encode('utf-8')
    except UnicodeError:
        pass
    raise SubtitleError('The provider returned an unreadable subtitle. Try another language or try again later.', 502)


def sidecar_exists(folder, name):
    try:
        info = os.stat(name, dir_fd=folder, follow_symlinks=False)
    except FileNotFoundError:
        return False
    if not stat.S_ISREG(info.st_mode) or not info.st_size:
        raise SubtitleError('A subtitle file already uses this name. Ask an admin to check the library folder.', 409)
    return True


def read_sidecar(folder, name, limit=MAX_FILE):
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK, dir_fd=folder)
    with open(fd, 'rb') as file:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= limit:
            raise ValueError('Invalid subtitle file.')
        data = file.read(limit + 1)
        if len(data) > limit or fingerprint(os.fstat(fd)) != fingerprint(info):
            raise ValueError('The subtitle changed while reading.')
        return data, info


def write_sidecar(video, folder, owner, name, data, *, expected=None):
    # Stage in the pinned directory and publish exclusively unless replacing a known file.
    parent = Path(f'/proc/{os.getpid()}/fd/{folder}')
    with TemporaryDirectory(prefix='.subtitle-', dir=parent) as temporary:
        staging = Path(temporary) / name
        with staging.open('xb') as output:
            output.write(data)
            output.flush()
            fd = output.fileno()
            info = os.fstat(fd)
            if (info.st_uid, info.st_gid) != (owner.st_uid, owner.st_gid):
                os.fchown(fd, owner.st_uid, owner.st_gid)
            os.fchmod(fd, 0o660)
            os.fsync(fd)
            if fingerprint(os.stat(video.name, dir_fd=folder, follow_symlinks=False)) != fingerprint(owner):
                raise SubtitleError('The video changed while fetching subtitles. Reopen the title and try again.', 409)
            if expected is not None:
                if fingerprint(os.stat(name, dir_fd=folder, follow_symlinks=False)) != fingerprint(expected):
                    raise SubtitleError('The subtitle changed while syncing. Try again.', 409)
                os.replace(staging, name, dst_dir_fd=folder)
            else:
                os.link(staging, name, dst_dir_fd=folder, follow_symlinks=False)
            os.fsync(folder)
            return os.fstat(fd)
