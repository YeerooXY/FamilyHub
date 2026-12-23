"""Releases that hold their video in RAR volumes, as many scene releases on private trackers do."""
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
from time import time

from ..resources import background_command
from .movie_import_paths import VIDEO, episode_code, is_extra, release_videos, safe_parts
from .movie_youtube_downloads import FREE_RESERVE


FOLDER = 'unpacked'
VOLUME = re.compile(r'(.+?)(?:\.part(\d+))?\.rar', re.I)
RETRY = 6 * 3600
broken = {}  # torrents whose archive failed, and when to try them again


def tool():
    found = shutil.which('7z') or shutil.which('7zz')
    if not found:
        raise ValueError('A RAR release needs 7z on the server.')
    return found


def video_inside(archive):
    """(name, size) of the only file in the volumes that start at `archive`, or None when it is not one plain video."""
    listed = subprocess.run([tool(), 'l', '-slt', '-ba', '--', str(archive)], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL, timeout=120, check=True).stdout.decode('utf-8', errors='surrogateescape')
    entries = []
    for line in listed.splitlines():
        key, _, value = line.partition(' = ')
        if key == 'Path':
            entries.append({})
        if entries:
            entries[-1][key.strip()] = value
    if len(entries) != 1 or entries[0].get('Folder') == '+' or entries[0].get('Encrypted') == '+':
        return None
    name, size = entries[0]['Path'], entries[0].get('Size', '')
    return (name, int(size)) if size.isdecimal() and int(size) and PurePosixPath(name).suffix.lower() in VIDEO else None


def unpack(archive, size, target):
    if target.is_file() and target.stat().st_size == size:
        return
    target.parent.mkdir(mode=0o770, parents=True, exist_ok=True)
    if shutil.disk_usage(target.parent).free - size < FREE_RESERVE:
        raise ValueError('Insufficient free space to unpack the video.')
    partial = target.with_name(target.name + '.part')
    try:
        with partial.open('wb') as output:
            subprocess.run(background_command([tool(), 'e', '-so', '-y', '-p', '-bd', '--', str(archive)], nice=19),
                           stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.DEVNULL, timeout=3 * 3600, check=True)
            output.flush()
            if os.name != 'nt':
                os.fchmod(output.fileno(), 0o660)
            os.fsync(output.fileno())
            if output.tell() != size:
                raise ValueError('The unpacked video is incomplete.')
        partial.replace(target)
    finally:
        partial.unlink(missing_ok=True)


def unpacked(row, files, root):
    """The release with the video of its RAR volumes beside its own files, or as it is when it holds a plain video."""
    first = [name for file in files if (name := safe_parts(file['name'])).suffix.lower() == '.rar' and not is_extra(name)
             and int((VOLUME.fullmatch(name.name) or [0, 0, 2])[2] or 1) == 1]
    if not first or release_videos(files):
        return row, files
    ident = str(row['hash']).lower()
    if broken.get(ident, 0) > time():
        raise ValueError('The archive could not be unpacked. It is tried again later.')
    save = safe_parts(row['save_path'], absolute=True).relative_to('/data/downloads')
    listed = [dict(file, name=(save / safe_parts(file['name'])).as_posix()) for file in files]
    try:
        for volume in first:
            archive = root.joinpath(*save.parts, *volume.parts)
            if archive.resolve(strict=True) != archive:
                raise ValueError('A source path contains a symlink.')
            if not (found := video_inside(archive)):
                continue  # subtitles, or something this server does not unpack
            inner, own = PurePosixPath(found[0]), VOLUME.fullmatch(volume.name)[1]
            stem = next((name for name in (inner.stem, volume.parent.name) if episode_code(name)), own)
            name = PurePosixPath(FOLDER, ident, stem + inner.suffix.lower())
            unpack(archive, found[1], root / name)
            listed.append(dict(name=name.as_posix(), size=found[1], progress=1, priority=1))
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        broken[ident] = time() + RETRY
        raise ValueError(f'The archive could not be unpacked: {type(error).__name__}.') from error
    return dict(row, save_path='/data/downloads'), listed


def forget(root, ident):
    """Removes the unpacked copy once the library or the sound finder has what it needs."""
    shutil.rmtree(Path(root) / FOLDER / ident.lower(), ignore_errors=True)
