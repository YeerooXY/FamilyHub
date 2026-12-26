"""Finds the missing Hungarian or English sound of a film or a show in another copy on a private tracker.

MOVIE_DOWNLOADS.dubs switches it on:
    {"indexer_id": 12, "profiles": ["owner-id"], "older_from": "2027-01-01"}
Films that one of these profiles asked for come first. The films that were there before, and those nobody is known to have
asked for, follow from `older_from` on, one a day, and take turns with the seasons that one of these profiles watches. Films
that others asked for wait: the account belongs to one person. Every search keeps one of the day's downloads free for that
person.
"""
from dataclasses import dataclass, replace
from datetime import date
from hashlib import sha256
import logging
import os
from pathlib import Path
import re
from time import monotonic, time

from ..library.audio_tracks import COMMENT, DATA, LANGUAGES as NAMES, SEASON
from ..sources.torrent_clients import Prowlarr, Qbittorrent, torrent_info
from . import release_safety
from .movie_import import CATEGORY as FILMS, COMPLETE_STATES
from .movie_import_paths import EPISODE, VIDEO, YEAR, episode_code, release_videos, safe_parts
from .movie_sound import add_language, by_language
from .movie_subtitle_import import MEDIA_ERRORS, words
from .movie_subtitles import LANGUAGES
from .release_archives import forget, unpacked
from .server_library import imdb


log = logging.getLogger(__name__)
CATEGORY = 'familyhub-dubs'
# qBittorrent stops a copy at ratio 2 or after 14 days. The tracker asks for ratio 1, or 48 hours and 0.4 hours for each GB.
SEEDING = dict(ratioLimit=2, seedingTimeLimit=14 * 24 * 60, inactiveSeedingTimeLimit=-1, shareLimitAction='Stop')
STOPPED = {'stoppedUP', 'pausedUP'}
DOWNLOADING = {'downloading', 'forcedDL', 'metaDL', 'queuedDL'}
PATIENCE = 2 * 24 * 60 * 60  # a film that somebody asked for goes first for two days, also when it is slow
GB = 10 ** 9
DAY = 24 * 60 * 60
FILM, PACK, SINGLE = 12 * GB, 30 * GB, 4 * GB  # the largest copy of a film, a season and an episode
TRIES = 3
HD = re.compile(r'(?:720|1080|2160)[pi]', re.I)
# Recorded in a cinema, dubbed over a microphone or a line, 3D, or the image of a disc.
UNFIT = {'cam', 'camrip', 'hdcam', 'ts', 'hdts', 'telesync', 'tc', 'telecine', 'md', 'ld', 'scr', 'screener', 'dvdscr', 'workprint',
         '3d', 'dvdr', 'dvd5', 'dvd9', 'bd25', 'bd50', 'iso', 'bdmv'}
DISCS = {2070, 5050}
EDITIONS = {'extended', 'unrated', 'uncut', 'director', 'directors', 'theatrical', 'redux', 'ultimate', 'special', 'alternate'}


@dataclass
class Wanted:
    kind: str       # 'new', 'show' or 'older'
    key: str        # the file of a film or an episode, or a show and its season
    code: str
    stamp: str
    imdb: str
    largest: int
    place: tuple = ()               # a season, or a season and an episode
    edition: frozenset = frozenset()
    episodes: tuple = ()            # what the season lacks, the next one to watch first


@dataclass
class Copy:
    guid: str
    hash: str
    key: str
    code: str
    kind: str
    state: str      # 'loading', then 'added', 'unmatched' or 'lost'; 'refused' while the tracker did not hand it out
    at: float
    release: str


def lacking(title):
    """The languages a title does not speak, or none while its tracks do not say what they are."""
    speaks = by_language([dict(language=stream.get('Language'), comment=COMMENT.search(stream.get('Title') or ''))
                          for stream in title.streams if stream.get('Type') == 'Audio'])
    if not speaks or None in speaks:
        return []
    return [code for code in ('hu', 'en') if code not in speaks and not os.path.lexists(title.beside(f'.{code}.mka'))]


def names_language(release, code):
    return bool(LANGUAGES[code] & set(words(release)))


def edition(release):
    """Words such as "extended" after the year. Another cut of the film would not match."""
    names = words(release)
    year = next((index for index, name in enumerate(names) if index and YEAR.fullmatch(name)), 0)
    return frozenset(EDITIONS & set(names[year:]))


def label(release):
    """A result's own number, without the address of the tracker."""
    return sha256(str(release.get('guid')).encode()).hexdigest()


class SoundFinder:
    def __init__(self, subtitles, limits, torrents, prowlarr, downloads, settings, viewers, clock=time):
        self.subtitles, self.library, self.attempts = subtitles, subtitles.library, subtitles.attempts
        self.limits, self.torrents, self.prowlarr, self.downloads, self.clock = limits, torrents, prowlarr, downloads, clock
        self.indexer, self.profiles, self.viewers = settings['indexer_id'], set(settings['profiles']), viewers
        self.older_from = settings.get('older_from') or '9999-12-31'
        self.titles, self.copies, self.db = [], [], subtitles.attempts.db
        self.db.execute('CREATE TABLE IF NOT EXISTS copies (guid TEXT PRIMARY KEY, hash TEXT, key TEXT, code TEXT, kind TEXT, '
                        'state TEXT, at REAL, release TEXT)')

    def save(self, copy, state):
        copy.state = state
        self.db.execute('INSERT OR REPLACE INTO copies VALUES (?, ?, ?, ?, ?, ?, ?, ?)', tuple(vars(copy).values()))

    def run(self, until):
        there = {str(row['hash']).lower(): row for row in self.torrents.torrents(category=CATEGORY)}
        self.titles = self.library.titles()
        self.copies = [Copy(*row) for row in self.db.execute('SELECT * FROM copies ORDER BY at')]
        waiting = False
        for copy in self.copies:
            row = there.get(copy.hash)
            if copy.state != 'loading':
                if row and row.get('state') in STOPPED and self.shared(row):
                    self.torrents.delete(copy.hash)
                    log.info('Removed a copy that was used and shared long enough: %s', copy.release)
            elif row is None:
                self.save(copy, 'lost')
            elif row.get('progress') == 1 and row.get('state') in COMPLETE_STATES:
                if not self.add(copy, row, until):
                    return
            else:
                waiting |= copy.at > self.clock() - 4 * DAY  # a copy that nobody shares any more does not hold up the rest
        if not waiting and monotonic() < until:
            self.search()

    @staticmethod
    def shared(row):
        return row.get('ratio', 0) >= 1 or row.get('seeding_time', 0) >= (48 + .4 * row['size'] / GB) * 3600

    def add(self, copy, row, until):
        """Adds the sound of a finished download to every title that waits for it. False when a later round has to go on."""
        titles = [title for title in self.titles if copy.key in (str(title.video), f'{title.series}/{title.season}')]
        try:
            row, files = unpacked(row, self.torrents.files(copy.hash), self.downloads)
            save = self.downloads.joinpath(*safe_parts(row['save_path'], absolute=True).relative_to('/data/downloads').parts)
            videos = [(save.joinpath(*name.parts), size) for name, size in release_videos(files)]
        except ValueError as error:
            log.warning('A copy with sound could not be read: %s', error)
            videos = []
        for title in titles:
            job, stamp, source = 'sound ' + copy.hash, title.stamp(), self.source(title, videos)
            if not stamp or not source or copy.code not in lacking(title) or not self.attempts.due(title.video, job, stamp):
                continue
            if monotonic() >= until or self.library.watching():
                return False
            self.subtitles.write_own(title, stamp)
            try:
                answer = add_language(self.subtitles.ffmpeg, self.subtitles.ffprobe, title.video, source, copy.code,
                                      assume=names_language(copy.release, copy.code))
            except MEDIA_ERRORS as error:
                answer = type(error).__name__
            self.attempts.finished(title.video, job, stamp)
            log.info('%s sound for %s from another copy: %s', NAMES[copy.code][1], title, answer)
            if answer == 'added':
                self.library.refresh(title)
        forget(self.downloads, copy.hash)
        self.save(copy, 'added' if any(os.path.lexists(title.beside(f'.{copy.code}.mka')) for title in titles) else 'unmatched')
        return True

    @staticmethod
    def source(title, videos):
        if title.episode:
            return next((path for path, _ in videos if episode_code(path.name) == title.place), None)
        return max(videos, key=lambda video: video[1])[0] if videos else None

    def search(self):
        """Looks up the first title that lacks a language and downloads the best copy, if there is one."""
        if (any(copy.state == 'refused' and copy.at > self.clock() - DAY for copy in self.copies)
                or any(row.get('state') in DOWNLOADING and row.get('added_on', 0) > self.clock() - PATIENCE
                       for row in self.torrents.torrents(category=FILMS))):
            return  # the tracker said no today, or a person waits for a film
        wanted = next(self.wanted(), None)
        ticket = wanted and self.limits.reserve(self.indexer, spare=1)
        if wanted is None or ticket is None:
            return
        handed_out = False
        try:
            handed_out = self.download(wanted)
        finally:
            if not handed_out:
                self.limits.release(ticket)

    def due(self, key, code, stamp):
        """False while a copy is on its way, after three that did not help, and until the next search is due."""
        states = [copy.state for copy in self.copies if (copy.key, copy.code) == (key, code)]
        used = sum(state in ('added', 'unmatched') for state in states)
        return 'loading' not in states and used < TRIES and self.attempts.due(key, 'sound ' + code, stamp)

    def wanted(self):
        """What lacks a language, the most urgent first."""
        records = self.subtitles.records()
        films = [(title, *records.get(title.video, (None, title.video.stem))) for title in self.titles if not title.episode]
        for title, person, release in films:
            if person in self.profiles:
                yield from self.film('new', title, release)
        last = {kind: max((copy.at for copy in self.copies if copy.kind == kind), default=0) for kind in ('show', 'older')}
        for kind in sorted(last, key=last.get):
            if kind == 'show':
                yield from self.seasons()
            elif date.fromtimestamp(self.clock()).isoformat() >= self.older_from and last[kind] <= self.clock() - DAY:
                for title, person, release in films:
                    if person is None:
                        yield from self.film(kind, title, release)

    def film(self, kind, title, release):
        number, stamp = imdb(title.item), title.stamp()
        for code in lacking(title) if number and stamp else ():
            if self.due(str(title.video), code, stamp):
                yield Wanted(kind, str(title.video), code, stamp, number, FILM, edition=edition(release))

    def seasons(self):
        """The season somebody watches, and the one after it once at most two episodes are left."""
        for person, item in self.library.upcoming():
            series, place = item.get('SeriesId'), (item.get('ParentIndexNumber') or 0, item.get('IndexNumber') or 0)
            if person.casefold() not in self.viewers:
                continue
            episodes = sorted((title for title in self.titles if title.episode and title.series == series), key=lambda title: title.place)
            left = sum(title.season == place[0] and title.place >= place for title in episodes)
            number = None
            for season in (place[0], place[0] + 1) if left <= 2 else place[:1]:
                part = [title for title in episodes if title.season == season]
                key, stamp = f'{series}/{season}', str(len(part))
                for code in ('hu', 'en'):
                    ahead = tuple(title for title in part if title.place >= place and code in lacking(title))
                    if ahead and self.due(key, code, stamp):
                        number = number or imdb(self.library.item(f'Items/{series}', dict(fields='ProviderIds')))
                        if number:
                            yield Wanted('show', key, code, stamp, number, PACK, (season,), episodes=ahead)

    def download(self, wanted):
        """Fetches the best copy. True when the tracker handed out a torrent."""
        kind, query = ('tvsearch', f'{{Season:{wanted.place[0]}}}') if wanted.place else ('movie', '')
        rows = self.prowlarr.find(kind, f'{{ImdbId:{wanted.imdb}}}' + query, self.indexer)
        release = self.choose(rows, wanted)
        for title in () if release else wanted.episodes:  # no season in one piece: the next episode by itself
            single = replace(wanted, key=str(title.video), stamp=title.stamp(), largest=SINGLE, place=title.place)
            if self.due(single.key, wanted.code, single.stamp) and (release := self.choose(rows, single)):
                wanted = single
                break
        if not release:
            self.attempts.failed(wanted.key, 'sound ' + wanted.code, wanted.stamp)
            return False
        copy = Copy(label(release), '', wanted.key, wanted.code, wanted.kind, '', self.clock(), release['title'])
        try:
            torrent = self.prowlarr.torrent(str(release.get('downloadUrl')))
            copy.hash, files = torrent_info(torrent)
        except (OSError, ValueError) as error:
            log.warning('The tracker did not hand out a copy with sound (%s). The next try is tomorrow.', type(error).__name__)
            self.attempts.failed(copy.guid, 'download', '')  # this one again in a few days, and another one meanwhile
            self.save(copy, 'refused')
            return False
        if release_safety.program(files) or not any(Path(file['name']).suffix.lower() in VIDEO | {'.rar'} for file in files):
            self.save(copy, 'unmatched')
            return True
        self.save(copy, 'loading')  # before it is sent, so a restart in between cannot fetch it twice
        try:
            self.torrents.add_file(torrent, category=CATEGORY, **SEEDING)
        except (OSError, ValueError) as error:
            log.warning('qBittorrent did not take a copy with sound (%s): %s', type(error).__name__, copy.release)
            self.save(copy, 'lost')
        else:
            log.info('Downloading a copy with %s sound: %s', NAMES[wanted.code][1], copy.release)
        return True

    def choose(self, rows, wanted):
        """The best copy that names the language and is no other cut: HD first, then one that also has the original sound,
        which matches more surely, then the smallest."""
        tried, fitting = {copy.guid for copy in self.copies if copy.state != 'refused'}, []
        for row in rows:
            title, size, number = str(row.get('title')), row.get('size') or 0, int(wanted.imdb[2:])
            names, seasons = set(words(title)), {int(season) for season in SEASON.findall(title)}
            if len(wanted.place) == 2:
                right = episode_code(title) == wanted.place
            elif wanted.place:
                right = seasons == set(wanted.place) and not EPISODE.search(title)
            else:
                right = not seasons and not EPISODE.search(title) and edition(title) == wanted.edition
            if (right and row.get('indexerId') == self.indexer and names_language(title, wanted.code) and not names & UNFIT
                    and label(row) not in tried and self.attempts.due(label(row), 'download', '')
                    and self.limits.ripe(row) and (row.get('seeders') or 0) > 0
                    and 0 < size <= wanted.largest and (row.get('imdbId') or number) == number
                    and not DISCS & {category.get('id') for category in row.get('categories') or []}):
                both = bool(names & (LANGUAGES['hu' if wanted.code == 'en' else 'en'] | {'dual'}))
                fitting.append(((not HD.search(title), not both, size, title), row))
        return min(fitting, key=lambda fit: fit[0])[1] if fitting else None


def sound_finder(cfg, subtitles, limits):
    """The finder that MOVIE_DOWNLOADS.dubs describes, or None without one."""
    downloads, search = cfg.get('MOVIE_DOWNLOADS') or {}, cfg.get('MOVIE_RELEASE_SEARCH') or {}
    settings, account = downloads.get('dubs'), downloads.get('qbittorrent') or {}
    if not settings:
        return None
    if not (type(settings.get('indexer_id')) is int and isinstance(settings.get('profiles'), list) and search.get('api_key')
            and all(account.get(name) for name in ('url', 'user', 'password'))):
        log.error('Automatic sound needs an indexer_id and profiles in MOVIE_DOWNLOADS.dubs, a Prowlarr key and qBittorrent credentials.')
        return None
    people = cfg.get('JELLYFIN_PROFILES') or {}
    viewers = {people[profile]['username'].casefold() for profile in settings['profiles'] if profile in people}
    folder = Path((downloads.get('import') or {}).get('downloads_dir', DATA / 'downloads')).resolve(strict=True)
    return SoundFinder(subtitles, limits, Qbittorrent(account), Prowlarr(search), folder, settings, viewers)
