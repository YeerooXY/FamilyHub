"""Movie collection endpoints backed by the local film index and cached library ownership."""
from contextlib import closing
import http.client
import json
import logging
from pathlib import Path
import re
import sqlite3
from threading import Lock
import time
import urllib.error
import urllib.parse
import urllib.request

from flask import g, jsonify, request

from . import movie_import
from . import tmdb
from ..library.catalog_search import NoRedirect
from .movie_aliases import fold
from .movie_download_items import read_downloads
from .movie_index_routes import clean, integer
from .movie_sources import service_url
from ..state import state_path
from ..logs import swallowed


log = logging.getLogger('music_web.movie.movies')

DEFAULT_LIMIT, MAX_LIMIT, MAX_OFFSET = 24, 100, 10000
OWNED_TTL = 60
OWNED_RANK_BONUS = 100.0
DEFAULT_DAILY_CAP, MAX_DAILY_CAP = 5, 100
REQUEST_WINDOW = 30 * 86400
REQUESTS_DB = '.movie-collection-requests.sqlite3'
TMDB_ID = re.compile(r'[1-9][0-9]{0,9}')
IMDB_ID = re.compile(r'tt[0-9]{5,12}')
PENDING_STATES = ('pending', 'approved', 'requested')
ORDERS = ('release', 'story')
JELLYFIN_KINDS = {'Movie': 'movie', 'Series': 'tv'}


def _clock():
    return time.time()


def _parse_genres(raw):
    try:
        items = json.loads(raw) if isinstance(raw, str) else ()
    except ValueError:
        return ()
    return tuple(item for item in items if isinstance(item, str) and item) if isinstance(items, list) else ()


def _provider_value(providers, target):
    return next((v for k, v in providers.items() if isinstance(k, str) and k.casefold() == target), None)


def _fetch_jellyfin_owned(base, api_key):
    """Fetch owned TMDB/IMDb/title+year identifiers from Jellyfin using the server API key."""
    if not base or not isinstance(api_key, str) or not api_key:
        return frozenset(), frozenset(), frozenset()
    tmdb_ids, imdb_ids, title_years = set(), set(), set()
    opener = urllib.request.build_opener(NoRedirect)
    start, deadline = 0, time.monotonic() + 6
    try:
        while start < 20000:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError()
            query = urllib.parse.urlencode(dict(recursive='true', includeItemTypes='Movie,Series',
                fields='ProviderIds', sortBy='SortName', startIndex=start, limit=500,
                enableImages='false', enableUserData='false'))
            lookup = urllib.request.Request(base + '/Items?' + query,
                headers={'Authorization': f'MediaBrowser Token="{api_key}"', 'Accept': 'application/json'})
            with opener.open(lookup, timeout=remaining) as reply:
                raw = reply.read((8 << 20) + 1)
            if len(raw) > 8 << 20:
                raise ValueError('Jellyfin library response too large')
            page = json.loads(raw)
            rows = page.get('Items') if isinstance(page, dict) else None
            total = page.get('TotalRecordCount') if isinstance(page, dict) else None
            if not isinstance(rows, list):
                raise ValueError('Invalid Jellyfin library response')
            for row in rows:
                if not isinstance(row, dict):
                    continue
                kind = JELLYFIN_KINDS.get(row.get('Type'))
                if not kind:
                    continue
                providers, matched_id = row.get('ProviderIds'), False
                if isinstance(providers, dict):
                    raw_tmdb = _provider_value(providers, 'tmdb')
                    raw_tmdb = str(raw_tmdb) if type(raw_tmdb) is int else raw_tmdb
                    if isinstance(raw_tmdb, str) and TMDB_ID.fullmatch(raw_tmdb.strip()):
                        tmdb_ids.add((kind, int(raw_tmdb.strip())))
                        matched_id = True
                    raw_imdb = _provider_value(providers, 'imdb')
                    if isinstance(raw_imdb, str) and IMDB_ID.fullmatch(raw_imdb.strip()):
                        imdb_ids.add((kind, raw_imdb.strip()))
                        matched_id = True
                if not matched_id:
                    name, year = row.get('Name'), row.get('ProductionYear')
                    folded = fold(name) if isinstance(name, str) else ''
                    if folded and type(year) is int and 1880 <= year <= 2100:
                        title_years.add((kind, folded, year))
            start += len(rows)
            if not rows or (type(total) is int and start >= total):
                break
        return frozenset(tmdb_ids), frozenset(imdb_ids), frozenset(title_years)
    except urllib.error.HTTPError as error:
        error.close()
        log.warning('movie collections Jellyfin lookup failed cause=http_%s', error.code)
    except (OSError, http.client.HTTPException, ValueError, KeyError, TypeError, AttributeError) as error:
        log.warning('movie collections Jellyfin lookup failed cause=%s', type(error).__name__)
    return None


def _add_release_title(target, raw_name):
    if not isinstance(raw_name, str) or not raw_name.strip():
        return
    title, year = movie_import.release_title(raw_name)
    folded = fold(title)
    if folded:
        target.add((folded, int(year) if year else None))


def _import_titles(cfg):
    """Read active/pending import titles from the local movie-imports SQLite state."""
    path = state_path(cfg, movie_import.DATABASE)
    if path.is_symlink() or not path.is_file():
        return frozenset()
    titles = set()
    try:
        with closing(sqlite3.connect(path.absolute().as_uri() + '?mode=ro', uri=True, timeout=0.1)) as db:
            tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if 'download_requests' in tables:
                for (key,) in db.execute('SELECT key FROM download_requests WHERE expires > ?', (_clock(),)):
                    if isinstance(key, str) and key.startswith('title:'):
                        _add_release_title(titles, key[6:])
            if 'subtitle_imports' in tables:
                sql = ("SELECT s.path FROM subtitle_imports s LEFT JOIN imported i ON i.hash = s.torrent "
                       "WHERE s.language = '' AND (i.hash IS NULL OR i.refresh_pending = 1)"
                       if 'imported' in tables else "SELECT path FROM subtitle_imports WHERE language = ''")
                for (file_path,) in db.execute(sql):
                    if isinstance(file_path, str) and file_path:
                        _add_release_title(titles, Path(file_path).name)
    except (OSError, sqlite3.Error):
        return frozenset()
    return frozenset(titles)


def _qb_titles(qb):
    snapshot = read_downloads(qb)
    if not snapshot.get('available'):
        return frozenset()
    titles = set()
    for item in snapshot.get('items', ()):
        if item.get('state') != 'Problem' and item.get('progress', 0) < 1:
            _add_release_title(titles, item.get('name'))
    return frozenset(titles)


class CollectionRequestStore:
    """Durable per-profile daily request tracking and pending state for collection items."""

    def __init__(self, cfg):
        self.path = state_path(cfg, REQUESTS_DB)
        self.lock = Lock()
        self.in_flight = {}

    def _connect(self):
        if self.path.is_symlink():
            raise sqlite3.OperationalError('The collection requests path is linked.')
        self.path.parent.mkdir(parents=True, exist_ok=True)
        db = sqlite3.connect(self.path, timeout=5)
        try:
            db.execute('PRAGMA journal_mode=WAL')
            db.execute('CREATE TABLE IF NOT EXISTS requests ('
                       'profile TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, tmdb_id INTEGER NOT NULL, '
                       'requested_at REAL NOT NULL, state TEXT NOT NULL, PRIMARY KEY (profile, day, kind, tmdb_id))')
            return db
        except BaseException:
            db.close()
            raise

    @staticmethod
    def _day(now=None):
        return time.strftime('%Y-%m-%d', time.gmtime(_clock() if now is None else now))

    @staticmethod
    def daily_limit(cfg):
        limit = (cfg.get('MOVIE_REQUESTS') or {}).get('daily_limit')
        return limit if type(limit) is int and 1 <= limit <= MAX_DAILY_CAP else DEFAULT_DAILY_CAP

    def _used(self, db, profile, day):
        return db.execute('SELECT count(*) FROM requests WHERE profile=? AND day=?', (profile, day)).fetchone()[0]

    def reserve(self, profile, limit):
        day = self._day()
        with self.lock:
            with closing(self._connect()) as db:
                used = self._used(db, profile, day)
            pending = self.in_flight.get((profile, day), 0)
            if used + pending >= limit:
                return False, day, used
            self.in_flight[(profile, day)] = pending + 1
            return True, day, used

    def release(self, profile, day):
        with self.lock:
            remaining = self.in_flight.get((profile, day), 0) - 1
            if remaining > 0:
                self.in_flight[(profile, day)] = remaining
            else:
                self.in_flight.pop((profile, day), None)

    def record(self, profile, day, kind, tmdb_id, state):
        now = _clock()
        with self.lock:
            with closing(self._connect()) as db, db:
                db.execute('INSERT OR REPLACE INTO requests VALUES (?, ?, ?, ?, ?, ?)',
                           (profile, day, kind, tmdb_id, now, state))
                db.execute('DELETE FROM requests WHERE requested_at < ?', (now - REQUEST_WINDOW,))
                return self._used(db, profile, day)

    def pending_ids(self):
        if self.path.is_symlink() or not self.path.is_file():
            return frozenset()
        cutoff = _clock() - REQUEST_WINDOW
        marks = ','.join('?' for _ in PENDING_STATES)
        try:
            with closing(self._connect()) as db:
                rows = db.execute(f'SELECT kind, tmdb_id FROM requests WHERE requested_at >= ? AND state IN ({marks})',
                                  (cutoff, *PENDING_STATES)).fetchall()
            return frozenset((row[0], row[1]) for row in rows)
        except sqlite3.Error:
            return frozenset()


def _matches_downloading(dl_years_by_name, film_names, year):
    return any((years := dl_years_by_name.get(folded)) and (None in years or year is None or year in years)
               for folded in film_names)


def _item_state(row, film_names, ownership, dl_years_by_name):
    kind, tmdb_id, imdb_id, year = row['kind'], row['tmdb_id'], row['imdb_id'], row['year']
    title_key, orig_key = fold(row['title']), fold(row['original_title'])
    if ((kind, tmdb_id) in ownership['available_tmdb']
            or (imdb_id and (kind, imdb_id) in ownership['available_imdb'])
            or (year is not None and (kind, title_key, year) in ownership['available_titles'])
            or (year is not None and orig_key and (kind, orig_key, year) in ownership['available_titles'])):
        return 'available'
    if (kind, tmdb_id) in ownership['pending_requests'] or _matches_downloading(dl_years_by_name, film_names, year):
        return 'downloading'
    return 'missing'


def load_collections(index, ownership, *, q='', order='release'):
    """Build ranked franchise collections from the local film index and cached ownership sets."""
    tokens = fold(q).split()
    dl_years_by_name = {}
    for name, dl_year in ownership['downloading_titles']:
        dl_years_by_name.setdefault(name, set()).add(dl_year)

    with index.connect() as db:
        db.execute('BEGIN')
        rows = db.execute(
            'SELECT id, kind, tmdb_id, imdb_id, title, original_title, year, popularity, '
            'collection_id, collection_name, collection_order, poster_path, genres '
            'FROM films WHERE collection_id IS NOT NULL AND hidden=0'
        ).fetchall()
        names_by_film = {}
        if rows and tokens:
            found = db.execute(
                'SELECT n.film_id, n.folded FROM names n JOIN films f ON f.id = n.film_id '
                'WHERE f.collection_id IS NOT NULL AND f.hidden=0'
            )
        elif rows:
            # Without a search only the names of running downloads matter: reading all 1.4 million took 20 seconds.
            found = (row for name in dl_years_by_name for row in db.execute('SELECT film_id, folded FROM names WHERE folded=?', (name,)))
        else:
            found = ()
        for film_id, folded in found:
            names_by_film.setdefault(film_id, set()).add(folded)

    grouped = {}
    for row in rows:
        name = row['collection_name']
        if row['collection_id'] and isinstance(name, str) and name.strip():
            grouped.setdefault(row['collection_id'], []).append(row)

    collections = []
    for cid, members in grouped.items():
        if len(members) < 2:
            continue
        collection_name = members[0]['collection_name'].strip()
        if tokens:
            haystacks = [fold(collection_name)]
            for row in members:
                haystacks.extend((fold(row['title']), fold(row['original_title'] or ''), *names_by_film.get(row['id'], ())))
            if not any(all(token in hay for token in tokens) for hay in haystacks if hay):
                continue

        items, genres, summed_pop = [], set(), 0.0
        for row in members:
            film_names = set(names_by_film.get(row['id'], ()))
            film_names.update((fold(row['title']), fold(row['original_title'] or '')))
            film_names.discard('')
            state = _item_state(row, film_names, ownership, dl_years_by_name)
            poster = tmdb.image_url(tmdb.IMAGE, row['poster_path'])
            items.append(dict(
                tmdb_id=row['tmdb_id'], kind=row['kind'], title=row['title'], year=row['year'],
                poster_path=row['poster_path'] if poster else None, poster=poster,
                collection_order=row['collection_order'], owned=state in ('available', 'downloading'), state=state,
            ))
            summed_pop += row['popularity'] or 0.0
            genres.update(_parse_genres(row['genres']))

        items.sort(key=lambda item: (
            (item['collection_order'] is None, item['collection_order'] or 0, item['year'] is None, item['year'] or 0, item['tmdb_id'])
            if order == 'story' else
            (item['year'] is None, item['year'] or 0, item['collection_order'] is None, item['collection_order'] or 0, item['tmdb_id'])
        ))

        owned_count = sum(1 for item in items if item['owned'])
        available_count = sum(1 for item in items if item['state'] == 'available')
        downloading_count = sum(1 for item in items if item['state'] == 'downloading')
        collections.append(dict(
            id=cid, name=collection_name, count=len(items), owned_count=owned_count,
            available_count=available_count, downloading_count=downloading_count,
            popularity=round(summed_pop, 2), genres=sorted(genres), items=items,
            _score=summed_pop + owned_count * OWNED_RANK_BONUS, _raw_pop=summed_pop,
        ))

    collections.sort(key=lambda col: (-col['_score'], -col['owned_count'], -col['_raw_pop'], col['id']))
    for col in collections:
        col.pop('_score')
        col.pop('_raw_pop')
    return collections


def _in_collection(index, kind, tmdb_id):
    with index.connect() as db:
        row = db.execute(
            'SELECT collection_id FROM films WHERE kind=? AND tmdb_id=? AND hidden=0 AND collection_id IS NOT NULL',
            (kind, tmdb_id),
        ).fetchone()
        if not row:
            return False
        return db.execute('SELECT count(*) FROM films WHERE collection_id=? AND hidden=0',
                          (row['collection_id'],)).fetchone()[0] >= 2


def register(app, ctx):
    allow, body, cached_search, cfg = ctx.allow, ctx.body, ctx.cached_search, ctx.cfg
    jellyfin_base = service_url(cfg.get('JELLYFIN_INTERNAL_URL', 'http://127.0.0.1:8096'))
    jellyfin_key = cfg.get('JELLYFIN_API_KEY')
    store = CollectionRequestStore(cfg)

    def ownership():
        jf = cached_search(('movie-collections-jellyfin',), OWNED_TTL,
                           lambda: _fetch_jellyfin_owned(jellyfin_base, jellyfin_key)) or (frozenset(), frozenset(), frozenset())
        qb_dl = cached_search(('movie-collections-qb',), OWNED_TTL, lambda: _qb_titles(ctx.qb)) or frozenset()
        local_dl = cached_search(('movie-collections-local',), OWNED_TTL,
                                 lambda: (_import_titles(cfg), store.pending_ids())) or (frozenset(), frozenset())
        return dict(available_tmdb=jf[0], available_imdb=jf[1], available_titles=jf[2],
                    downloading_titles=qb_dl | local_dl[0], pending_requests=local_dl[1])

    def invalidate_local_ownership():
        with ctx.search_lock:
            ctx.search_cache.pop(('movie-collections-local',), None)

    @app.get('/api/movies/collections')
    def movie_collections():
        if g.user not in cfg.get('JELLYFIN_PROFILES', {}):
            return jsonify(error='Movies are unavailable for this profile.'), 403
        if not allow('movie-collections:' + g.user, 60, 60):
            return jsonify(error='Wait a minute and try again.'), 429
        limit = integer(request.args.get('limit', str(DEFAULT_LIMIT)))
        offset = integer(request.args.get('offset', '0'))
        order = request.args.get('order', 'release')
        raw_q = request.args.get('q')
        if raw_q is None or raw_q == '':
            q = ''
        elif isinstance(raw_q, str) and not raw_q.strip():
            q = '' if len(raw_q) <= 100 and clean(raw_q + 'x', 101) else None
        else:
            q = clean(raw_q, 100) or None
        if limit is None or not 1 <= limit <= MAX_LIMIT or offset is None or not 0 <= offset <= MAX_OFFSET or order not in ORDERS or q is None:
            return jsonify(error='Check the collection filter, order, limit and offset values.'), 400
        try:
            groups = load_collections(ctx.movie_index, ownership(), q=q, order=order)
        except sqlite3.Error:
            log.warning('Could not read the movie index for collections')
            return jsonify(error='Movie collections are unavailable right now. Try again.'), 503
        return jsonify(collections=groups[offset:offset + limit], total=len(groups), limit=limit, offset=offset, order=order)

    @app.post('/api/movies/collections/request')
    def movie_collections_request():
        if g.user not in cfg.get('JELLYFIN_PROFILES', {}):
            return jsonify(error='Movies are unavailable for this profile.'), 403
        user = ctx.request_user()
        if user is None:
            return jsonify(error='Movie and TV requests are disabled for this profile.'), 404
        data = body(1024)
        kind, ident = data.get('kind'), data.get('tmdb_id')
        if set(data) != {'kind', 'tmdb_id'} or kind not in ('movie', 'tv') or type(ident) is not int or not 0 < ident <= 2**31 - 1:
            return jsonify(error='Choose a movie or series from a collection.'), 400
        if not allow('movie-request:' + g.user, 8, 60):
            return jsonify(error='Wait a minute before requesting another title.'), 429
        try:
            member = _in_collection(ctx.movie_index, kind, ident)
        except sqlite3.Error:
            log.warning('Could not verify collection membership for request')
            return jsonify(error='Movie collections are unavailable right now. Try again.'), 503
        if not member:
            return jsonify(error='This title is not in an available collection.'), 404

        limit = store.daily_limit(cfg)
        try:
            ok, day, used = store.reserve(g.user, limit)
        except sqlite3.Error:
            log.warning('Could not read collection request cap state')
            return jsonify(error='Could not confirm the request. Try again.'), 503
        if not ok:
            return jsonify(error=f'Daily request limit reached ({limit} per day). Try again tomorrow.'), 429

        def cap_reply(state, count):
            return jsonify(state=state, kind=kind, tmdb_id=ident, daily_used=count,
                           daily_limit=limit, daily_remaining=max(0, limit - count))

        try:
            if (kind, ident) in ownership()['available_tmdb']:
                return cap_reply('existing', used)
            payload = {'mediaType': kind, 'mediaId': ident, 'is4k': False}
            if kind == 'tv':
                payload['seasons'] = 'all'
            try:
                status, reply = ctx.seerr_call('request', user, payload)
                with ctx.search_lock:
                    for key in [key for key in ctx.search_cache if key[:2] == ('titles', user)]:
                        del ctx.search_cache[key]
                state = None
                if status == 202 and kind == 'tv':
                    state = 'no_seasons'
                elif status == 201 and isinstance(reply, dict) and reply.get('id'):
                    state = {1: 'pending', 2: 'approved', 4: 'failed', 5: 'available'}.get(reply.get('status'), 'requested')
                if state is not None:
                    if state != 'failed':
                        used = store.record(g.user, day, kind, ident, state)
                        invalidate_local_ownership()
                    return cap_reply(state, used)
            except urllib.error.HTTPError as error:
                error.close()
                if error.code == 409:
                    return cap_reply('existing', used)
                if error.code in (401, 403):
                    return jsonify(error='Seerr could not accept this request. Check your request permissions and limits with the server owner.'), 403
            except (OSError, ValueError, TypeError, AttributeError, sqlite3.Error) as error:
                swallowed(__name__, "cap_reply", error)
            log.warning('Seerr collection request could not be confirmed')
            return jsonify(error='Could not confirm the request. Try again.'), 503
        finally:
            store.release(g.user, day)
