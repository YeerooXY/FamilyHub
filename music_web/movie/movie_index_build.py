"""Nightly catalogue imports, durable enrichment priorities and TMDB pacing."""
from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
import gzip
import http.client
import json
import logging
import math
import re
import sqlite3
from threading import Lock, Thread
from time import monotonic, sleep
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, build_opener
from zoneinfo import ZoneInfo
from zlib import error as CompressionError

from ..library.catalog_search import NoRedirect
from .movie_index import MEDIA, WEIGHTS, MovieIndex


log = logging.getLogger(__name__)
EXPORTS = {'movie': 'movie_ids', 'tv': 'tv_series_ids'}
DISCOVER = {'with_original_language': 'hu', 'with_origin_country': 'HU'}
APPEND = 'alternative_titles,translations,external_ids'
BATCH = 5000
EXPORT_ROW_LIMIT = 16384
NETWORK_ERRORS = (OSError, ValueError, http.client.HTTPException)
TITLE_CONTROLS = re.compile(r'[\x00-\x1f\x7f-\x9f\ud800-\udfff]+')


def identifier(value):
    return type(value) is int and 0 < value < 10**10


def title(value):
    return ' '.join(TITLE_CONTROLS.sub(' ', value).split())[:250] if isinstance(value, str) else ''


def popularity(value):
    return value if type(value) in (float, int) and 0 <= value < 10**9 else 0


def records(value):
    return (row for row in value if isinstance(row, dict)) if isinstance(value, list) else ()


def block(value, key):
    nested = value.get(key)
    return nested if isinstance(nested, dict) else {}


def year(value):
    return int(value[:4]) if isinstance(value, str) and re.fullmatch(r'[1-9][0-9]{3}', value[:4]) else None


class TMDBClient:
    def __init__(self, cfg):
        token = (cfg.get('MOVIE_REQUESTS') or {}).get('tmdb_read_token')
        key = cfg.get('TMDB_API_KEY')
        self.token = token if isinstance(token, str) and token else None
        self.key = key if isinstance(key, str) and key else None

    def get(self, path, params):
        headers = {'Accept': 'application/json'}
        if self.token:
            headers['Authorization'] = 'Bearer ' + self.token
        else:
            params = {**params, 'api_key': self.key}
        request = Request('https://api.themoviedb.org/3/' + path + '?' + urlencode(params), headers=headers)
        with build_opener(NoRedirect).open(request, timeout=5) as reply:
            data = json.loads(reply.read(4 << 20))
        if not isinstance(data, dict):
            raise ValueError('Invalid TMDB response')
        return data

    def export(self, kind, day):
        return build_opener(NoRedirect).open(
            f'https://files.tmdb.org/p/exports/{EXPORTS[kind]}_{day:%m_%d_%Y}.json.gz', timeout=10)


class StopRun(Exception):
    pass


class MovieIndexBuilder:
    def __init__(self, index, client, *, clock=lambda: datetime.now(timezone.utc),
                 steady=monotonic, wait=sleep, configured=True, idle=None):
        self.index, self.client = index, client
        self.idle = idle
        self.clock, self.steady, self.wait = clock, steady, wait
        self.configured = configured
        self.budapest = ZoneInfo('Europe/Budapest')
        self.run_lock, self.rate_lock = Lock(), Lock()
        self.detail_locks = [Lock() for _ in range(32)]
        self.failures = int(index.state('failure_streak') or 0)
        stored = float(index.state('pause_until') or 0) - clock().timestamp()
        self.pause_until = steady() + max(0, stored)
        self.next_token = steady()

    def local(self):
        return self.clock().astimezone(self.budapest)

    def window_open(self):
        # Free at night, and by day whenever nobody is using the server.
        return self.local().hour < 6 or bool(self.idle and self.idle())

    def failure(self, error):
        code = error.code if isinstance(error, HTTPError) else None
        retry = 0
        if code:
            header = error.headers.get('Retry-After') if error.headers else None
            if header:
                try:
                    retry = float(header)
                except ValueError:
                    try:
                        retry = (parsedate_to_datetime(header).timestamp() - self.clock().timestamp())
                    except (ValueError, TypeError, OverflowError):
                        pass
            error.close()
        with self.rate_lock:
            self.failures += 1
            streak = self.failures
            delay = 600 if streak >= 4 else 2 ** (streak - 1)
            if math.isfinite(retry):
                delay = max(delay, retry)
            now = self.steady()
            self.pause_until = max(self.pause_until, now + delay)
            try:
                self.index.set_state(last_error=f'TMDB HTTP {code}' if code else 'TMDB data unavailable',
                                     failure_streak=streak, pause_until=self.clock().timestamp() + self.pause_until - now)
            except sqlite3.Error:
                log.warning('Could not save movie index retry state')
            return streak

    def succeeded(self):
        with self.rate_lock:
            if self.failures and self.steady() >= self.pause_until:
                self.failures = 0
                self.index.set_state(last_error='', failure_streak=0, pause_until=0)

    def request(self, fetch, active=None, spend=None, *, streamed=False):
        """Share one token bucket and retry deadline across night and foreground lookups."""
        deadline = self.steady() + 0.3 if active is None else None
        while True:
            with self.rate_lock:
                now = self.steady()
                pause = max(self.next_token, self.pause_until) - now
                if (active is not None and not active()) or (deadline is not None and now + max(pause, 0) > deadline):
                    raise StopRun
                if pause <= 0:
                    if spend is not None:
                        spend()
                    self.next_token = now + 0.1
            if pause > 0:
                self.wait(min(1, pause))
                continue
            try:
                result = fetch()
            except NETWORK_ERRORS as error:
                missing = isinstance(error, HTTPError) and error.code == 404
                if missing:
                    error.close()
                    result = None
                elif self.failure(error) >= 4 or active is None:
                    raise StopRun from None
                else:
                    continue
            if not streamed:
                self.succeeded()
            return result

    def import_names(self, kind, day, active):
        prefix = f'export_{kind}'
        if self.index.state(prefix + '_checked') == day.isoformat():
            return True
        for source in (day, day - timedelta(days=1)):
            stamp = source.isoformat()
            if self.index.state(prefix + '_complete') == stamp:
                self.index.set_state(**{prefix + '_checked': day.isoformat()})
                return True
            raw = self.request(lambda: self.client.export(kind, source), active, streamed=True)
            if raw is not None:
                break
        else:
            self.index.set_state(last_error='TMDB exports unavailable')
            return False
        checkpoint = prefix + '_line'
        batch, number = [], 0
        with raw, gzip.GzipFile(fileobj=raw) as stream:
            if self.index.state(prefix + '_source') != stamp:
                self.index.set_state(**{prefix + '_source': stamp, checkpoint: 0})
            saved = int(self.index.state(checkpoint) or 0)
            lines = iter(lambda: stream.readline(EXPORT_ROW_LIMIT + 1), b'')
            for number, line in enumerate(lines, 1):
                if not active():
                    raise StopRun
                if len(line) > EXPORT_ROW_LIMIT:
                    raise ValueError('TMDB export row too large')
                if number <= saved:
                    continue
                row = json.loads(line)
                name = title(row.get('original_title' if kind == 'movie' else 'original_name'))
                if name and identifier(row.get('id')) and not (row.get('adult') or row.get('video')):
                    batch.append(dict(kind=kind, id=row['id'], title=name, popularity=popularity(row.get('popularity'))))
                if len(batch) == BATCH:
                    self.index.load_export(kind, batch, checkpoint, number)
                    batch.clear()
        if not active():
            raise StopRun
        if batch:
            self.index.load_export(kind, batch, checkpoint, number)
        self.index.set_state(**{prefix + '_complete': stamp, prefix + '_checked': day.isoformat()})
        self.succeeded()
        return True

    def enrich(self, kind, ident, active=None, spend=None):
        if kind not in MEDIA or not identifier(ident) or not self.configured:
            return
        lock = self.detail_locks[hash((kind, ident)) % len(self.detail_locks)]
        if not lock.acquire(blocking=active is not None):
            return
        try:
            if self.index.rejected(kind, ident):
                return
            film = self.index.film(kind, ident)
            if film and film['enriched_at']:
                return

            name_field = 'title' if kind == 'movie' else 'name'
            def fetch():
                row = self.client.get(f'{kind}/{ident}', {'language': 'en-US', 'append_to_response': APPEND})
                if row is not None and not (row.get('adult') or row.get('video')) and not title(row.get(name_field)):
                    raise ValueError('Missing TMDB title')
                return row

            row = self.request(fetch, active, spend)
            if row is None or row.get('adult') or row.get('video'):
                self.index.reject(kind, ident)
                return
            official = title(row[name_field])
            original = title(row.get('original_' + name_field)) or official
            language = row.get('original_language')
            language = language if isinstance(language, str) and re.fullmatch(r'[a-z]{2}', language) else ''
            countries = row.get('origin_country')
            countries = countries if isinstance(countries, list) else []
            countries = {*[code for code in countries if isinstance(code, str)],
                         *(country.get('iso_3166_1', '') for country in records(row.get('production_countries'))
                           if isinstance(country.get('iso_3166_1'), str))}
            countries = sorted(code for code in countries if re.fullmatch(r'[A-Z]{2}', code))
            names = [(official, 'title', 'en', WEIGHTS['title']), (original, 'original', language, WEIGHTS['original'])]
            for translation in records(block(row, 'translations').get('translations')):
                if translation.get('iso_639_1') == 'hu':
                    names.append((title(block(translation, 'data').get(name_field)), 'translation', 'hu', WEIGHTS['translation']))
            alternatives = block(row, 'alternative_titles').get('titles' if kind == 'movie' else 'results')
            for alternative in records(alternatives):
                names.append((title(alternative.get('title')), 'alternative',
                              'hu' if alternative.get('iso_3166_1') == 'HU' else '', WEIGHTS['alternative']))
            collection = block(row, 'belongs_to_collection') if kind == 'movie' else {}
            collection_id = collection.get('id')
            imdb = block(row, 'external_ids').get('imdb_id') or row.get('imdb_id')
            runtime = row.get('runtime')
            if kind == 'tv':
                times = row.get('episode_run_time')
                times = times if isinstance(times, list) else []
                runtime = next((time for time in times if type(time) is int and 0 < time < 1000),
                               block(row, 'last_episode_to_air').get('runtime'))
            poster = row.get('poster_path')
            self.index.save_details(dict(
                kind=kind, tmdb_id=ident, title=official, original_title=original, language=language,
                year=year(row.get('release_date' if kind == 'movie' else 'first_air_date')),
                runtime=runtime if type(runtime) is int and 0 < runtime < 1000 else None,
                imdb_id=imdb if isinstance(imdb, str) and re.fullmatch(r'tt[0-9]{5,12}', imdb) else None,
                popularity=popularity(row.get('popularity', film['popularity'] if film else None)),
                collection_id=collection_id if identifier(collection_id) else None,
                collection_name=title(collection.get('name')) or None,
                poster_path=poster if isinstance(poster, str) and re.fullmatch(r'/[\w.-]{4,80}', poster) else None,
                genres=[name for genre in records(row.get('genres')) if (name := title(genre.get('name')))],
                country=countries, domestic=int(language == 'hu' or 'HU' in countries),
                enriched_at=self.clock().isoformat()), names)
        finally:
            lock.release()

    def touch(self, items):
        items = list(dict.fromkeys((kind, ident) for kind, ident in items if kind in MEDIA and identifier(ident)))
        if not items:
            return
        self.index.mark_seen(items)
        for kind, ident in items:
            try:
                self.enrich(kind, ident)
            except StopRun:
                break

    def collection(self, ident, active, spend):
        row = self.request(lambda: self.client.get(f'collection/{ident}', {'language': 'en-US'}), active, spend) or {}
        parts = []
        for part in records(row.get('parts')):
            name = title(part.get('title') or part.get('original_title'))
            if identifier(part.get('id')) and name and not (part.get('adult') or part.get('video')):
                released = part.get('release_date')
                parts.append(dict(id=part['id'], title=name, popularity=popularity(part.get('popularity')),
                                  released=released if year(released) else '9999'))
        parts.sort(key=lambda part: (part['released'], part['id']))
        self.index.save_collection(ident, title(row.get('name')), parts)

    def discover(self, day, active, spend):
        for kind in MEDIA:
            for field, value in DISCOVER.items():
                key = f'discover_{kind}_{field}'
                done = self.index.state(key + '_done')
                if done and day < date.fromisoformat(done) + timedelta(days=7):
                    continue
                page = int(self.index.state(key) or 1)
                response = self.request(lambda: self.client.get(f'discover/{kind}', {
                    field: value, 'page': page, 'include_adult': 'false', 'language': 'en-US'}), active, spend) or {}
                total = response.get('total_pages')
                more = type(total) is int and page < min(total, 500)
                ids = [row['id'] for row in records(response.get('results'))
                       if identifier(row.get('id')) and not (row.get('adult') or row.get('video'))]
                state = {key: page + 1} if more else {key: 1, key + '_done': day.isoformat()}
                self.index.enqueue(kind, ids, 3, **state)
                return True
        return False

    def run(self, limit=None):
        if not self.run_lock.acquire(blocking=False):
            return False
        self._run(limit)
        return True

    def _run(self, limit):
        remaining = limit

        def active():
            return self.window_open() if remaining is None else remaining > 0

        def spend():
            nonlocal remaining
            if remaining is not None:
                remaining -= 1

        try:
            if not active():
                return
            day = self.local().date()
            self.index.set_state(last_run=self.clock().isoformat())
            if limit is None:
                exported = [self.import_names(kind, day, active) for kind in MEDIA]
                if all(exported):
                    self.index.set_state(ready=1)
            while self.configured and active():
                if item := self.index.pending(1):
                    self.enrich(*item, active, spend)
                elif collection := self.index.pending_collection():
                    self.collection(collection, active, spend)
                elif item := self.index.pending(2) or self.index.pending(3):
                    self.enrich(*item, active, spend)
                elif self.discover(day, active, spend):
                    continue
                elif item := self.index.popular():
                    self.enrich(*item, active, spend)
                else:
                    break
        except StopRun:
            pass
        except (EOFError, CompressionError, TypeError, AttributeError, *NETWORK_ERRORS) as error:
            self.failure(error)
        except sqlite3.Error:
            log.warning('Movie index database unavailable')
        finally:
            self.run_lock.release()

    def run_now(self, limit):
        if not self.run_lock.acquire(blocking=False):
            return False
        try:
            Thread(target=self._run, args=(limit,), daemon=True, name='movie-index-manual').start()
        except RuntimeError:
            self.run_lock.release()
            raise
        return True

    def nightly(self):
        while True:
            if self.window_open():
                self.run()
            self.wait(60)


def start(cfg, production, idle=None):
    index = MovieIndex(cfg)
    client = TMDBClient(cfg)
    builder = MovieIndexBuilder(index, client, configured=bool(production and (client.token or client.key)), idle=idle)
    if production and cfg.get('JELLYFIN_PROFILES'):
        Thread(target=builder.nightly, daemon=True, name='movie-index-nightly').start()
    return index, builder
