"""Validate torrent paths and map release files to Jellyfin library destinations."""
import os
from pathlib import Path, PurePosixPath
import re

from . import movie_subtitle_import
from ..logs import swallowed


VIDEO = {'.mkv', '.mp4', '.m4v', '.avi', '.mov', '.ts', '.m2ts', '.mpg', '.mpeg', '.webm'}
EPISODE = re.compile(r'(?<![a-z0-9])(?:s(\d{1,2})[ ._-]*e(\d{1,3})|(\d{1,2})x(\d{2,3}))(?!\d)', re.I)
SEASON = re.compile(r'(?<![a-z0-9])(?:s\d{1,2}|season[ ._-]*\d{1,2})(?![a-z0-9])', re.I)
YEAR = re.compile(r'(?<![a-z0-9])((?:19|20)\d{2})(?![a-z0-9])', re.I)
QUALITY = re.compile(r'(?<![a-z0-9])(?:2160p|1080[pi]|720p|480p|4k|uhd|blu-?ray|bdrip|brrip|web[ ._-]?(?:dl|rip)|hdtv|dvdrip|remux|x26[45]|hevc|complete)(?![a-z0-9])', re.I)
EXTRAS = {'sample', 'samples', 'trailer', 'trailers', 'extras', 'featurettes'}


def episode_code(name):
    match = EPISODE.search(name)
    return tuple(int(part) for part in match.groups() if part is not None) if match else None


def release_title(name):
    suffix = PurePosixPath(name).suffix
    if suffix.lower() in VIDEO:
        name = name[:-len(suffix)]
    name = re.sub(r'^\s*(?:\[[^\]]+\]\s*)+', '', name)
    cuts = [match.start() for pattern in (EPISODE, SEASON, QUALITY) if (match := pattern.search(name))]
    stem = name[:min(cuts)] if cuts else name
    year = next((match for match in YEAR.finditer(stem) if match.start() > 0 and
                 re.fullmatch(r'[\s._()\[\]-]*', stem[match.end():])), None)
    if year:
        stem = stem[:year.start()]
    stem = re.sub(r'[<>:"/\\|?*\x00-\x1f\x7f._]+', ' ', stem)
    stem = ' '.join(stem.split()).strip(' -([.')
    stem = stem.encode('utf-8')[:180].decode('utf-8', errors='ignore').rstrip(' .')
    if re.fullmatch(r'(?i:con|prn|aux|nul|com[1-9]|lpt[1-9])', stem):
        stem = '_' + stem
    return stem, year[1] if year else None


def safe_parts(value, *, absolute=False):
    if not isinstance(value, str) or '\\' in value or '\x00' in value or ':' in value:
        raise ValueError('Invalid torrent path.')
    path = PurePosixPath(value)
    if path.is_absolute() != absolute or '..' in value.split('/') or not path.parts or path.anchor == '//':
        raise ValueError('Invalid torrent path.')
    return path


def is_extra(name):
    return name.stem.casefold() in EXTRAS or any(part.casefold() in EXTRAS for part in name.parts[:-1])


def release_videos(files):
    """(path, size) of each finished video of a release, without its samples, trailers and extras."""
    videos = []
    for file in files:
        name = safe_parts(file['name'])
        if name.suffix.lower() not in VIDEO or is_extra(name):
            continue
        if file.get('priority') == 0:
            continue
        size = file['size']
        if type(size) is not int or size <= 0 or file.get('progress') != 1:
            raise ValueError('A selected video is incomplete.')
        if re.search(r'[ ._-](?:sample|trailer)$', name.stem, re.I) and size < 150 * 1024 * 1024:
            continue
        videos.append((name, size))
    return videos


def plan(row, files, roots):
    downloads, movies, shows = roots
    save = safe_parts(row['save_path'], absolute=True).relative_to('/data/downloads')
    videos = release_videos(files)
    if not videos:
        raise ValueError('No video files found.')

    name = row['name']
    if not isinstance(name, str):
        raise ValueError('Invalid torrent name.')
    videos.sort(key=lambda video: (-video[1], video[0].as_posix()))
    primary = videos[0][0].name
    title, year = release_title(name)
    file_title, file_year = release_title(primary)
    title = title or file_title
    year = year or (file_year if file_title.casefold() == title.casefold() else None)
    if not title:
        raise ValueError('No title found.')
    serial = EPISODE.search(name) or SEASON.search(name) or any(episode_code(video.name) for video, _ in videos)
    if not serial:
        title = f'{title} ({year})' if year else title
        video, size = videos[0]
        return [(downloads.joinpath(*save.parts, *video.parts), movies / title / (title + video.suffix.lower()), size, None)]
    show = shows / title
    if not show.is_dir():
        pattern = re.compile(re.escape(title) + r' \((\d{4})\)', re.I)
        matches = [folder for folder in shows.iterdir() if folder.is_dir()
                   and (match := pattern.fullmatch(folder.name)) and (not year or match[1] == year)]
        if len(matches) > 1:
            raise ValueError('Multiple library folders match the series.')
        if matches:
            show = matches[0]
    episodes = {}
    for video, size in videos:
        code = episode_code(video.name)
        if code is None:
            raise ValueError('An episode filename has no season and episode number.')
        season, number = code
        target = show / f'Season {season:02d}' / f'{show.name} - S{season:02d}E{number:02d}{video.suffix.lower()}'
        episodes.setdefault(code, (downloads.joinpath(*save.parts, *video.parts), target, size, code))
    return list(episodes.values())


def release_files(row, files, root):
    save = safe_parts(row['save_path'], absolute=True).relative_to('/data/downloads')
    return {root.joinpath(*save.parts, *safe_parts(file['name']).parts):
            file.get('progress') == 1 and file.get('priority') != 0 for file in files}


def related_files(source, code, listed, release_folder):
    words = movie_subtitle_import.words
    stem = words(source.stem)
    title, year = release_title(source.name)
    title = words(title)
    labels = set().union(*movie_subtitle_import.LANGUAGES.values(), movie_subtitle_import.VARIANTS)
    single = not code and sum(complete and path.suffix.lower() in VIDEO
                              and not any(part.casefold() in EXTRAS for part in path.parts)
                              for path, complete in listed.items()) == 1

    def matches(path, listed_file):
        if path == source or any(part.casefold() in EXTRAS for part in path.parts):
            return False
        if code:
            return next((number for part in (path.stem, *reversed(path.parent.parts))
                         if (number := episode_code(part)) is not None), None) == code
        if episode_code(path.stem):
            return False
        name = words(path.stem)
        if name[:len(stem)] == stem:
            return True
        if title and name[:len(title)] == title:
            rest = name[len(title):]
            if rest and YEAR.fullmatch(rest[0]):
                return year is None or rest[0] == year
            return bool(rest and (movie_subtitle_import.language(rest) or path.suffix.lower() in VIDEO))
        if not listed_file and (release_folder is None or not path.is_relative_to(release_folder)):
            return False
        if single and path.suffix.lower() in movie_subtitle_import.FORMATS_SUBTITLE:
            return True
        return all(token.isdecimal() or token in labels for token in name)

    paths = {path for path, complete in listed.items() if complete and matches(path, True)}
    folders = [(source.parent, 0)]
    if release_folder is not None and release_folder != source.parent:
        folders.append((release_folder, 0))
    remaining = 512
    while folders and remaining:
        folder, depth = folders.pop()
        try:
            with os.scandir(folder) as entries:
                for entry in entries:
                    remaining -= 1
                    if not remaining:
                        break
                    path = Path(entry.path)
                    if (depth < 3 and (depth or entry.name.casefold() in {'subs', 'subtitles'})
                            and entry.is_dir(follow_symlinks=False)):
                        folders.append((path, depth + 1))
                    elif (path not in listed and path.suffix.lower() in movie_subtitle_import.FORMATS_SUBTITLE
                          and entry.is_file(follow_symlinks=False) and matches(path, False)):
                        paths.add(path)
        except OSError as error:
            swallowed(__name__, "matches", error)
            continue
    return paths
