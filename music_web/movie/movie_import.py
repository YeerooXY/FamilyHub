"""Import completed FamilyHub torrents into the existing Jellyfin libraries."""
from contextlib import closing
from base64 import b32decode
import errno
import http.client
import http.cookiejar
from itertools import combinations
import logging
import os
from pathlib import Path
import re
import shutil
import sqlite3
import stat
from tempfile import NamedTemporaryFile
from threading import Thread
from time import sleep, time
import urllib.parse
import urllib.request

from ..sources import torrent_clients
from ..library.catalog_search import NoRedirect
from ..library import audio_tracks
from . import movie_sound
from . import movie_subtitle_import
from . import movie_subtitles
from . import release_safety
from .movie_import_paths import (EPISODE, SEASON, VIDEO, episode_code, plan, related_files, release_files, release_title,
                                 safe_parts)
from .movie_search import plain_title
from .movie_youtube_downloads import FREE_RESERVE
from .release_archives import forget, unpacked
from ..resources import lower_background_priority
from ..state import state_path
from ..logs import swallowed


log = logging.getLogger(__name__)
CATEGORY = 'familyhub'
DATABASE = '.movie-imports.sqlite3'
COMPLETE_STATES = {'uploading', 'stalledUP', 'forcedUP', 'queuedUP', 'pausedUP', 'stoppedUP'}
TORRENT_ERRORS = (OSError, http.client.HTTPException, ValueError, KeyError, TypeError, OverflowError)
REQUESTS = 'CREATE TABLE IF NOT EXISTS download_requests (key TEXT PRIMARY KEY, profile TEXT, expires INTEGER)'
LENGTHS = 'CREATE TABLE IF NOT EXISTS film_lengths (key TEXT PRIMARY KEY, minutes INTEGER)'  # of the films in REQUESTS
TORRENT_HASH = re.compile(r'[a-f0-9]{40}|[a-f0-9]{64}', re.I)


def release_hash(value, magnet):
    if isinstance(value, str) and TORRENT_HASH.fullmatch(value):
        return value.lower()
    if isinstance(magnet, str) and magnet.startswith('magnet:?') and len(magnet) <= 8192:
        try:
            query = urllib.parse.parse_qsl(urllib.parse.urlsplit(magnet).query, max_num_fields=64)
        except ValueError:
            return ''
        for key, target in query:
            if key != 'xt' or not target.lower().startswith('urn:btih:'):
                continue
            candidate = target[9:]
            if len(candidate) == 40 and TORRENT_HASH.fullmatch(candidate):
                return candidate.lower()
            if re.fullmatch(r'[A-Z2-7]{32}', candidate, re.I):
                return b32decode(candidate.upper()).hex()
    return ''


def job_key(title, ident):
    # Prowlarr adds the language to a title from nCore; the torrent keeps its own name.
    return ident or ('title:' + plain_title(title).casefold().removesuffix(' hun'))


def record_request(cfg, title, ident, profile, minutes=None):
    """Remembers who asked for a release until it is in the library. Returns a function that forgets it again."""
    settings = (cfg.get('MOVIE_DOWNLOADS') or {}).get('import') or {}
    if settings.get('enabled') is not True or settings.get('dry_run') is True:
        return
    path = state_path(cfg, DATABASE)
    if path.is_symlink():
        raise ValueError('The movie import database path is linked.')
    key, expires = job_key(title, ident), time() + 30 * 86400
    with closing(sqlite3.connect(path, timeout=2)) as db, db:
        db.execute(REQUESTS)
        db.execute(LENGTHS)
        db.execute('DELETE FROM download_requests WHERE expires <= ?', (time(),))
        db.execute('INSERT OR REPLACE INTO download_requests VALUES (?, ?, ?)', (key, profile, expires))
        db.execute('DELETE FROM film_lengths WHERE key = ? OR key NOT IN (SELECT key FROM download_requests)', (key,))
        if minutes:
            db.execute('INSERT INTO film_lengths VALUES (?, ?)', (key, minutes))

    def forget():
        if path.is_symlink():
            return
        try:
            with closing(sqlite3.connect(path, timeout=2)) as db, db:
                db.execute('DELETE FROM download_requests WHERE key = ? AND expires = ?', (key, expires))
        except sqlite3.Error:
            log.warning('Movie import could not forget a rejected release.')

    return forget


def library_records(cfg):
    """{file in the library: (who asked for it, name of its release)} for everything imported since 3.7.1."""
    path = state_path(cfg, DATABASE)
    if path.is_symlink() or not path.is_file():
        return {}
    with closing(sqlite3.connect(path.absolute().as_uri() + '?mode=ro', uri=True, timeout=2)) as db:
        if not db.execute("SELECT 1 FROM sqlite_master WHERE name = 'library_files'").fetchone():
            return {}
        return {Path(file): (profile, release) for file, profile, release in
                db.execute('SELECT path, profile, release FROM library_files')}


torrent_login, torrent_rows = torrent_clients.login, torrent_clients.rows


def source_info(source, size):
    try:
        resolved = source.resolve(strict=True)
    except RuntimeError as error:
        raise ValueError('A source path contains a symlink loop.') from error
    if resolved != source:
        raise ValueError('A source path contains a symlink.')
    info = source.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_size != size:
        raise ValueError('A source file is missing or its size has changed.')
    return info


def place(source, target, info):
    # Preserve the seeding inode and its permissions. Copy files with other ownership or modes.
    if (os.name == 'nt' or (info.st_uid, info.st_gid, stat.S_IMODE(info.st_mode)) ==
            (os.geteuid(), os.getegid(), 0o660)):
        try:
            os.link(source, target, follow_symlinks=os.name == 'nt')
            return
        except OSError as error:
            if error.errno not in {errno.EXDEV, errno.EPERM, errno.EACCES, errno.EMLINK, errno.EOPNOTSUPP}:
                raise
    if shutil.disk_usage(target.parent).free - info.st_size < FREE_RESERVE:
        raise ValueError('Insufficient free space to copy the video.')
    temporary = None
    try:
        with source.open('rb') as origin, NamedTemporaryFile(dir=target.parent, prefix='.familyhub-import-',
                                                             suffix='.part', delete=False) as copy:
            temporary = Path(copy.name)
            remaining = info.st_size
            while remaining:
                chunk = origin.read(min(remaining, 1024 * 1024))
                if not chunk:
                    break
                copy.write(chunk)
                remaining -= len(chunk)
            if remaining or origin.read(1):
                raise ValueError('The source file size changed while copying.')
            copy.flush()
            if os.name != 'nt':
                if os.fstat(copy.fileno()).st_gid != os.getegid():
                    os.fchown(copy.fileno(), -1, os.getegid())
                os.fchmod(copy.fileno(), 0o660)
            os.fsync(copy.fileno())
        # Publish the complete copy atomically without replacing an existing library file.
        os.link(temporary, target)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def import_plan(entries, dry_run, known=(), remember=None):
    ready = []
    for source, target, size, code in entries:
        info = source_info(source, size)
        folder = target.parent
        try:
            resolved = folder.resolve()
        except RuntimeError as error:
            raise ValueError('A library path contains a symlink loop.') from error
        if resolved != folder or target.is_symlink():
            raise ValueError('A library path contains a symlink.')
        ready.append((source, target, info, code))
    imported = []
    for source, target, info, code in ready:
        folder = target.parent
        if folder.is_dir() and any(path.is_file() and not path.is_symlink() and path.suffix.lower() in VIDEO
                                   and (code is None or episode_code(path.name) == code) for path in folder.iterdir()):
            if dry_run:
                log.info('Movie import already in library: %s', target)
            elif target.is_file() and (str(target) in known or source.samefile(target)):
                if remember:
                    remember(source, target, code)
                imported.append((source, target, code))
            continue  # Covers earlier manual imports here and recovery after a partial import.
        if dry_run:
            log.info('Movie import plan: %s -> %s', source, target)
            continue
        folder.mkdir(mode=0o770, parents=True, exist_ok=True)
        place(source, target, info)
        if remember:
            remember(source, target, code)
        imported.append((source, target, code))
    return imported


def import_sound(video, source, files, ffmpeg, ffprobe):
    """English and Hungarian sound that came with the release in a file of its own."""
    if not ffmpeg or not ffprobe or video.suffix.lower() not in audio_tracks.FORMATS:
        return
    title = release_title(source.name)[0]
    for path in sorted(files):
        if path.suffix.lower() not in audio_tracks.FORMATS:
            continue
        named = movie_subtitle_import.subtitle_label(path, source)[0]
        whole = path.suffix.lower() in VIDEO and release_title(path.name)[0] == title
        for code in movie_subtitles.LANGUAGES if whole and not named else filter(None, [named]):
            try:
                movie_sound.add_language(ffmpeg, ffprobe, video, path, code, assume=bool(named))
            except movie_subtitle_import.MEDIA_ERRORS as error:
                swallowed(__name__, "import_sound", error)


class MovieImport:
    def __init__(self, path, roots, torrents, files, refresh, ffmpeg=None, ffprobe=None, delete=None):
        self.path, self.roots = path, roots
        self.torrents, self.files, self.refresh = torrents, files, refresh
        self.ffmpeg, self.ffprobe, self.delete = ffmpeg, ffprobe, delete

    def refuse(self, db, row, ident, request, reason):
        """Removes a fake with its files. The record comes first, so the person hears of it and nobody picks it again."""
        log.warning('Movie import refused %s: %s', ident, reason)
        release_safety.refuse(db, ident, row['name'], request[2], reason)
        if self.delete is None:
            return
        self.delete(ident)
        forget(self.roots[0], ident)
        with db:
            db.execute('DELETE FROM download_requests WHERE key = ? AND expires = ?', request[:2])

    def import_tracks(self, row, files, entries):
        if not hasattr(os, 'O_PATH') or not hasattr(os, 'O_NOFOLLOW'):
            return
        listed = release_files(row, files, self.roots[0])
        save = safe_parts(row['save_path'], absolute=True).relative_to('/data/downloads')
        save = self.roots[0].joinpath(*save.parts)
        for source, video, episode in entries:
            relative = source.relative_to(save)
            release_folder = save / relative.parts[0] if len(relative.parts) > 1 else None
            paths = related_files(source, episode, listed, release_folder)
            try:
                movie_subtitle_import.import_subtitles(video, source, paths, self.ffprobe)
            except movie_subtitle_import.MEDIA_ERRORS + (movie_subtitles.SubtitleError,):
                log.warning('Movie import could not save a subtitle sidecar.')
            import_sound(video, source, paths, self.ffmpeg, self.ffprobe)

    def show(self):
        """Shows a new film while its subtitles are still on their way. The poll refreshes the library again at its end."""
        try:
            self.refresh()
        except TORRENT_ERRORS as error:
            if isinstance(error, urllib.error.HTTPError):
                error.close()
            log.info('The library will show the new film after the import: %s', type(error).__name__)

    def poll(self, dry_run=False):
        if self.path.is_symlink():
            raise ValueError('The movie import database path is linked.')
        if dry_run and not self.path.exists():
            connection = sqlite3.connect(':memory:')
        elif dry_run:
            connection = sqlite3.connect(self.path.as_uri() + '?mode=ro', uri=True, timeout=2)
        else:
            connection = sqlite3.connect(self.path, timeout=2)
        with closing(connection) as db:
            if not dry_run or not self.path.exists():
                db.execute('CREATE TABLE IF NOT EXISTS imported (hash TEXT PRIMARY KEY, refresh_pending INTEGER NOT NULL)')
            if not dry_run:
                db.execute('DROP TABLE IF EXISTS download_options')  # the two switches of 3.7.0 and earlier
                db.execute(REQUESTS)
                db.execute(LENGTHS)
                db.execute(release_safety.REFUSED)
                db.execute('CREATE TABLE IF NOT EXISTS library_files (path TEXT PRIMARY KEY, profile TEXT, release TEXT)')
                db.execute('CREATE TABLE IF NOT EXISTS subtitle_imports (path TEXT, language TEXT, torrent TEXT, '
                           'PRIMARY KEY (path, language))')
            try:
                rows = self.torrents()
            except TORRENT_ERRORS as error:
                if isinstance(error, urllib.error.HTTPError):
                    error.close()
                log.warning('Movie import could not read qBittorrent. The next poll will retry.')
                rows = []
            for row in rows:
                ident = row.get('hash') if isinstance(row, dict) else None
                if not isinstance(ident, str) or not TORRENT_HASH.fullmatch(ident):
                    continue
                state = row.get('state')
                if row.get('category') != CATEGORY:
                    continue
                complete = (row.get('progress') == 1 and row.get('amount_left') == 0 and
                            isinstance(state, str) and state in COMPLETE_STATES)
                if dry_run and not complete:
                    continue
                ident = ident.lower()
                try:
                    if db.execute('SELECT 1 FROM imported WHERE hash = ?', (ident,)).fetchone():
                        continue
                    files = self.files(ident)
                    request = (None, None, None, None) if dry_run else db.execute(
                        'SELECT key, expires, profile, (SELECT minutes FROM film_lengths f WHERE f.key = r.key) '
                        'FROM download_requests r WHERE key IN (?, ?) AND expires > ? '
                        'ORDER BY key = ? DESC LIMIT 1', (ident, job_key(row['name'], ''), time(), ident)
                    ).fetchone() or (None, None, None, None)
                    # The list of files is known long before they are here, so a program is stopped while it downloads.
                    if found := release_safety.program(files):
                        if dry_run:
                            log.info('Movie import would refuse %s: it holds a program.', ident)
                        else:
                            self.refuse(db, row, ident, request, 'it contained a program, ' + found[-60:])
                        continue
                    if not complete:
                        continue
                    if not dry_run:
                        row, files = unpacked(row, files, self.roots[0])
                    entries = plan(row, files, self.roots)
                    if dry_run:
                        import_plan(entries, True)
                        continue
                    if len(entries) == 1 and entries[0][3] is None and (
                            reason := release_safety.wrong_length(self.ffprobe, entries[0][0], request[3])):
                        self.refuse(db, row, ident, request, reason)
                        continue
                    known = {str(video) for _, video, _, _ in entries if db.execute(
                        'SELECT 1 FROM subtitle_imports WHERE path = ? AND language = ? AND torrent = ?',
                        (str(video), '', ident)).fetchone()}

                    def remember(source, video, code):
                        # A season's episodes keep their own names; a film's file often has a short one.
                        release = source.stem if code or row['name'] == source.name else row['name']
                        with db:
                            db.execute('INSERT OR IGNORE INTO subtitle_imports VALUES (?, ?, ?)', (str(video), '', ident))
                            db.execute('INSERT OR REPLACE INTO library_files VALUES (?, ?, ?)', (str(video), request[2], release))

                    placed = import_plan(entries, False, known, remember)
                    if placed and self.refresh is not None:
                        self.show()
                    self.import_tracks(row, files, placed)
                    with db:
                        db.execute('INSERT OR IGNORE INTO imported VALUES (?, ?)', (ident, int(self.refresh is not None)))
                        db.execute('DELETE FROM download_requests WHERE key = ? AND expires = ?', request[:2])
                    forget(self.roots[0], ident)
                    log.info('Movie import recorded %s with %d library entries.', ident, len(entries))
                except TORRENT_ERRORS as error:
                    if isinstance(error, urllib.error.HTTPError):
                        error.close()
                    log.warning('Movie import %s will retry: %s', ident, error)
            if not dry_run and self.refresh is not None:
                pending = db.execute('SELECT hash FROM imported WHERE refresh_pending = 1').fetchall()
                if pending:
                    self.refresh()
                    with db:
                        db.executemany('UPDATE imported SET refresh_pending = 0 WHERE hash = ?', pending)


def start(config, qb_url, jellyfin_url):
    downloads = config.get('MOVIE_DOWNLOADS') or {}
    settings = downloads.get('import') or {}
    if settings.get('enabled') is not True:
        return
    dry_run = settings.get('dry_run') is True
    qb = downloads.get('qbittorrent') or {}
    key = config.get('JELLYFIN_API_KEY')
    valid_key = isinstance(key, str) and bool(key) and not any(c.isspace() for c in key)
    if not (qb_url and qb.get('user') and qb.get('password') and (dry_run or jellyfin_url)):
        log.error('Movie import needs qBittorrent credentials and a Jellyfin URL for live imports.')
        return
    if not dry_run and key and not valid_key:
        log.error('Movie import has an invalid Jellyfin refresh key.')
        return
    data = Path('/srv/familyhub/data')
    try:
        roots = tuple(Path(settings.get(option, default)).resolve(strict=True)
                      for option, default in [('downloads_dir', data / 'downloads'), ('movies_dir', data / 'media/movies'),
                                              ('shows_dir', data / 'media/tv')])
    except (OSError, RuntimeError, TypeError, ValueError):
        log.error('Movie import could not open the configured media roots.')
        return
    if not all(root.is_dir() for root in roots) or any(left == right or left in right.parents or right in left.parents
                                                       for left, right in combinations(roots, 2)):
        log.error('Movie import needs three separate existing folders for downloads, movies and shows.')
        return
    database = state_path(config, DATABASE).absolute()
    ffmpeg, ffprobe = shutil.which('ffmpeg'), shutil.which('ffprobe')
    if not dry_run and not valid_key:
        log.info('Movie import uses Jellyfin real-time monitoring for library updates.')

    def watch():
        lower_background_priority()
        while True:
            try:
                opener = None

                def read(path):
                    nonlocal opener
                    if opener is None:
                        opener = torrent_login(qb_url, qb, timeout=5)
                    return torrent_rows(opener, qb_url + '/api/v2/torrents/' + path, 5)

                def refresh():
                    request = urllib.request.Request(jellyfin_url + '/Library/Refresh', method='POST', data=b'',
                                                     headers={'Authorization': 'MediaBrowser Token="' + key + '"'})
                    with urllib.request.build_opener(NoRedirect).open(request, timeout=8):
                        pass

                def delete(ident):
                    request = urllib.request.Request(qb_url + '/api/v2/torrents/delete', headers={'Referer': qb_url + '/'},
                                                     data=urllib.parse.urlencode(dict(hashes=ident, deleteFiles='true')).encode())
                    with opener.open(request, timeout=15):
                        pass

                importer = MovieImport(database, roots,
                    lambda: read('info?category=' + CATEGORY),
                    lambda ident: read('files?hash=' + ident),
                    refresh if valid_key else None, ffmpeg, ffprobe, delete)
                importer.poll(dry_run)
            except urllib.error.HTTPError as error:
                error.close()
                log.warning('Movie import request failed. The next poll will retry.')
            except TORRENT_ERRORS + (sqlite3.Error,):
                log.exception('Movie import poll failed. The next poll will retry.')
            sleep(120)

    Thread(target=watch, name='movie-import', daemon=True).start()
