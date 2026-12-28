"""SQLite storage and ranked name lookups for the public film catalogue."""
from contextlib import contextmanager
import json
import sqlite3

from . import tmdb
from .movie_aliases import aliases, fold
from .movie_titles import is_series, names_a_film
from ..state import state_path


MEDIA = ('movie', 'tv')
KINDS = (*MEDIA, 'custom')
WEIGHTS = dict(title=100, original=96, translation=85, alternative=75, alias=90, learned=70, custom=95)
SCHEMA = """
CREATE TABLE IF NOT EXISTS films (
    id INTEGER PRIMARY KEY, kind TEXT NOT NULL, tmdb_id INTEGER NOT NULL, imdb_id TEXT,
    title TEXT NOT NULL, original_title TEXT NOT NULL, year INTEGER, runtime INTEGER,
    popularity REAL NOT NULL DEFAULT 0, collection_id INTEGER, collection_name TEXT,
    collection_order INTEGER, poster_path TEXT, genres TEXT NOT NULL DEFAULT '[]',
    country TEXT NOT NULL DEFAULT '[]', language TEXT, enriched_at TEXT, custom_kind TEXT,
    domestic INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0, UNIQUE(kind, tmdb_id)
);
CREATE INDEX IF NOT EXISTS film_popular ON films(kind, popularity DESC, tmdb_id) WHERE enriched_at IS NULL AND hidden=0;
CREATE INDEX IF NOT EXISTS film_collection ON films(collection_id) WHERE collection_id IS NOT NULL AND hidden=0;
CREATE TABLE IF NOT EXISTS names (
    id INTEGER PRIMARY KEY, film_id INTEGER NOT NULL REFERENCES films(id) ON DELETE CASCADE,
    name TEXT NOT NULL, folded TEXT NOT NULL, kind TEXT NOT NULL, lang TEXT NOT NULL DEFAULT '',
    weight INTEGER NOT NULL, popularity REAL NOT NULL, domestic INTEGER NOT NULL,
    UNIQUE(film_id, name, kind, lang)
);
CREATE INDEX IF NOT EXISTS name_exact ON names(folded, popularity DESC, domestic DESC, weight DESC);
CREATE INDEX IF NOT EXISTS name_prefix1 ON names(substr(folded,1,1), popularity DESC, domestic DESC, weight DESC);
CREATE INDEX IF NOT EXISTS name_prefix2 ON names(substr(folded,1,2), popularity DESC, domestic DESC, weight DESC);
CREATE INDEX IF NOT EXISTS name_prefix3 ON names(substr(folded,1,3), popularity DESC, domestic DESC, weight DESC);
CREATE VIRTUAL TABLE IF NOT EXISTS name_fts USING fts5(folded, content='names', content_rowid='id',
    tokenize='unicode61 remove_diacritics 2', prefix='2 3');
CREATE TRIGGER IF NOT EXISTS insert_fts AFTER INSERT ON names BEGIN
    INSERT INTO name_fts(rowid, folded) VALUES(new.id, new.folded);
END;
CREATE TRIGGER IF NOT EXISTS delete_fts AFTER DELETE ON names BEGIN
    INSERT INTO name_fts(name_fts, rowid, folded) VALUES('delete', old.id, old.folded);
END;
CREATE TRIGGER IF NOT EXISTS name_rank AFTER UPDATE OF popularity, domestic ON films
WHEN new.popularity != old.popularity OR new.domestic != old.domestic BEGIN
    UPDATE names SET popularity=new.popularity, domestic=new.domestic WHERE film_id=new.id;
END;
CREATE TRIGGER IF NOT EXISTS refresh_export_name AFTER UPDATE OF title ON films
WHEN old.enriched_at IS NULL AND new.enriched_at IS NULL AND old.title != new.title BEGIN
    DELETE FROM names WHERE film_id=old.id AND name=old.title AND kind='title' AND lang='';
END;
CREATE TABLE IF NOT EXISTS build_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS seen (
    kind TEXT NOT NULL, tmdb_id INTEGER NOT NULL, hits INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(kind, tmdb_id)
);
CREATE TABLE IF NOT EXISTS queue (
    kind TEXT NOT NULL, tmdb_id INTEGER NOT NULL, priority INTEGER NOT NULL, PRIMARY KEY(kind, tmdb_id)
);
CREATE INDEX IF NOT EXISTS queue_priority ON queue(priority, kind, tmdb_id);
CREATE TABLE IF NOT EXISTS rejected (kind TEXT, tmdb_id INTEGER, PRIMARY KEY(kind, tmdb_id));
CREATE TABLE IF NOT EXISTS collections (id INTEGER PRIMARY KEY, loaded INTEGER NOT NULL DEFAULT 0);
"""
QUEUE = """
INSERT INTO queue(kind, tmdb_id, priority)
SELECT :kind, :id, :priority
WHERE NOT EXISTS (SELECT 1 FROM films WHERE kind=:kind AND tmdb_id=:id AND enriched_at IS NOT NULL)
AND NOT EXISTS (SELECT 1 FROM rejected WHERE kind=:kind AND tmdb_id=:id)
ON CONFLICT(kind, tmdb_id) DO UPDATE SET priority=min(priority, excluded.priority)
"""
NAME = """
INSERT INTO names(film_id, name, folded, kind, lang, weight, popularity, domestic)
SELECT id, :name, :folded, :name_kind, :lang, :weight, popularity, domestic
FROM films WHERE kind=:kind AND tmdb_id=:id AND hidden=0
"""
NAME_UPSERT = """
ON CONFLICT(film_id, name, kind, lang) DO UPDATE SET weight=excluded.weight WHERE names.weight < excluded.weight
"""
ADD_NAME = NAME + NAME_UPSERT
EXPORT_NAME = NAME + ' AND enriched_at IS NULL AND title=:name ' + NAME_UPSERT
SEED_INSERT = """
INSERT INTO films(kind, tmdb_id, title, original_title, popularity)
SELECT :kind, :id, :title, :title, :popularity
WHERE NOT EXISTS (SELECT 1 FROM rejected WHERE kind=:kind AND tmdb_id=:id)
"""
SEED = SEED_INSERT + """
ON CONFLICT(kind, tmdb_id) DO UPDATE SET popularity=excluded.popularity
WHERE films.popularity != excluded.popularity
"""
EXPORT_SEED = SEED_INSERT + """
ON CONFLICT(kind, tmdb_id) DO UPDATE SET popularity=excluded.popularity,
    title=CASE WHEN films.enriched_at IS NULL THEN excluded.title ELSE films.title END,
    original_title=CASE WHEN films.enriched_at IS NULL THEN excluded.original_title ELSE films.original_title END
WHERE films.popularity != excluded.popularity OR (films.enriched_at IS NULL AND films.title != excluded.title)
"""


def _names(kind, ident, names):
    for name, category, lang, weight in names:
        if name and (key := fold(name)):
            yield dict(kind=kind, id=ident, name=name, folded=key, name_kind=category, lang=lang, weight=weight)


def _state(db, **values):
    db.executemany('INSERT OR REPLACE INTO build_state VALUES(?, ?)', values.items())


def _generated(names, collection, position):
    titles = [name for name, *_ in names]
    known = {fold(name) for name in titles}
    for name, category, weight in aliases(titles, collection, position):
        key = fold(name)
        if key not in known:
            known.add(key)
            yield name, category, '', weight


class MovieIndex:
    def __init__(self, cfg):
        self.path = state_path(cfg, '.movie-index.sqlite3')
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as db:
            db.execute('PRAGMA journal_mode=WAL')
            db.executescript(SCHEMA)

    @contextmanager
    def connect(self):
        if self.path.is_symlink():
            raise sqlite3.OperationalError('The movie index path is linked.')
        db = sqlite3.connect(self.path, timeout=5)
        db.row_factory = sqlite3.Row
        try:
            db.execute('PRAGMA foreign_keys=ON')
            db.execute('PRAGMA synchronous=NORMAL')
            with db:
                yield db
        finally:
            db.close()

    def search(self, q, kind=None, limit=12):
        query = fold(q)
        if not query or limit < 1:
            return []
        high = query + '\U0010ffff'
        count = min(len(query), 3)
        rank = 'n.popularity DESC, n.domestic DESC, n.weight DESC'
        by_kind = '' if kind is None else 'AND (f.kind = ? OR f.custom_kind = ?)'
        exact = 'SELECT f.*, n.name AS matched FROM names n JOIN films f ON f.id=n.film_id AND f.hidden=0'
        results, seen = [], set()
        with self.connect() as db:
            db.execute('BEGIN')

            def collect(sql, params):
                for row in db.execute(sql, params):
                    if row['id'] not in seen:
                        seen.add(row['id'])
                        results.append(dict(kind=row['kind'], tmdb_id=row['tmdb_id'], title=row['title'],
                                            original_title=row['original_title'], year=row['year'], matched=row['matched'],
                                            poster=tmdb.image_url(tmdb.IMAGE, row['poster_path']),
                                            source='custom' if row['kind'] == 'custom' else 'tmdb'))
                        if len(results) >= limit:
                            break

            kinds = () if kind is None else (kind, kind)
            collect(f'{exact} WHERE n.folded=? {by_kind} ORDER BY {rank}', (query, *kinds))
            if len(results) < limit:
                if len(query) <= 3:
                    prefix = exact.replace('names n JOIN', f'names n INDEXED BY name_prefix{count} JOIN')
                    collect(f'{prefix} WHERE substr(n.folded,1,{count})=? AND n.folded>? {by_kind} ORDER BY {rank}',
                            (query, query, *kinds))
                else:
                    collect(f'{exact} WHERE n.folded>? AND n.folded<? {by_kind} ORDER BY {rank}', (query, high, *kinds))
            if len(results) < limit and len(query) >= 3:
                tokens = query.split()
                terms = ' AND '.join(f'"{token}"' for token in tokens) + '*'
                collect(f'{exact} JOIN name_fts ON name_fts.rowid=n.id '
                        f'WHERE name_fts MATCH ? {by_kind} ORDER BY {rank}', (terms, *kinds))
        return results

    def film(self, kind, tmdb_id):
        with self.connect() as db:
            db.execute('BEGIN')
            row = db.execute('SELECT * FROM films WHERE kind=? AND tmdb_id=? AND hidden=0', (kind, tmdb_id)).fetchone()
            if row is None:
                return None
            data = dict(row)
            data['names'] = [dict(name) for name in db.execute(
                'SELECT name, folded, kind, lang, weight FROM names WHERE film_id=? ORDER BY weight DESC, id',
                (data.pop('id'),))]
        data.pop('domestic')
        data.pop('hidden')
        data['genres'], data['country'] = json.loads(data['genres']), json.loads(data['country'])
        data['poster'] = tmdb.image_url(tmdb.IMAGE, data['poster_path'])
        return data

    def names_for_search(self, kind, tmdb_id, *, film=None):
        film = self.film(kind, tmdb_id) if film is None else film
        if film is None:
            return []
        # Series releases carry the season, seldom the start year.
        suffix = f" {film['year']}" if film['year'] and not is_series(film) else ''
        titles = [name for name in (film['title'], film['original_title']) if name]
        names = {fold(name) for name in titles}
        queries = {}
        for name in titles:
            term = name + suffix
            queries.setdefault(fold(term), term)
        custom = {}
        for row in film['names']:
            if row['kind'] == 'custom':
                custom.setdefault(row['folded'], row['name'])
        if custom:
            return list(custom.values())[:4]
        remaining = 2
        for row in film['names']:
            name, key = row['name'], row['folded']
            if key not in names and key not in queries and names_a_film(name):
                queries[key] = name
                remaining -= 1
                if not remaining:
                    break
        return list(queries.values())

    def add_name(self, film, name, kind):
        if kind not in WEIGHTS:
            raise ValueError('Unknown film name kind')
        with self.connect() as db:
            db.executemany(ADD_NAME, _names(film['kind'], film['tmdb_id'], [(name, kind, '', WEIGHTS[kind])]))

    def learn(self, film, name):
        key = fold(name)
        if not key or len(name) > 250:
            return
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            exists = db.execute('SELECT 1 FROM names n JOIN films f ON f.id=n.film_id '
                                'WHERE f.kind=? AND f.tmdb_id=? AND n.folded=?',
                                (film['kind'], film['tmdb_id'], key)).fetchone()
            if not exists:
                db.executemany(ADD_NAME, _names(film['kind'], film['tmdb_id'], [(name, 'learned', '', WEIGHTS['learned'])]))

    def add_custom(self, title, year, kind, search_terms, added_by=None):
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            ident = db.execute("SELECT coalesce(min(tmdb_id),0)-1 FROM films WHERE kind='custom'").fetchone()[0]
            db.execute("INSERT INTO films(kind, tmdb_id, title, original_title, year, custom_kind) "
                       "VALUES('custom', ?, ?, ?, ?, ?)", (ident, title, title, year, kind))
            names = [(title, 'title', '', WEIGHTS['title'])]
            names.extend((term, 'custom', '', WEIGHTS['custom']) for term in search_terms)
            db.executemany(ADD_NAME, _names('custom', ident, names))
        return self.film('custom', ident)

    def state(self, key):
        with self.connect() as db:
            row = db.execute('SELECT value FROM build_state WHERE key=?', (key,)).fetchone()
            return row[0] if row else None

    def set_state(self, **values):
        with self.connect() as db:
            _state(db, **values)

    def load_export(self, kind, entries, checkpoint, offset):
        names = [name for entry in entries for name in _names(kind, entry['id'], [(entry['title'], 'title', '', 100)])]
        with self.connect() as db:
            db.executemany(EXPORT_SEED, entries)
            db.executemany(EXPORT_NAME, names)
            _state(db, **{checkpoint: offset})

    def mark_seen(self, items):
        with self.connect() as db:
            db.executemany('INSERT INTO seen(kind, tmdb_id) VALUES(?, ?) '
                           'ON CONFLICT(kind, tmdb_id) DO UPDATE SET hits=hits+1', items)
            db.executemany(QUEUE, (dict(kind=kind, id=ident, priority=1) for kind, ident in items))

    def enqueue(self, kind, ids, priority, **state):
        with self.connect() as db:
            db.executemany(QUEUE, (dict(kind=kind, id=ident, priority=priority) for ident in ids))
            _state(db, **state)

    def pending(self, priority):
        with self.connect() as db:
            row = db.execute('SELECT kind, tmdb_id FROM queue WHERE priority=? ORDER BY kind, tmdb_id LIMIT 1',
                             (priority,)).fetchone()
            return tuple(row) if row else None

    def popular(self):
        with self.connect() as db:
            for kind, cutoff in (('movie', 1), ('tv', 2)):
                row = db.execute('SELECT kind, tmdb_id FROM films WHERE kind=? AND enriched_at IS NULL AND hidden=0 '
                                 'AND popularity>=? ORDER BY popularity DESC, tmdb_id LIMIT 1', (kind, cutoff)).fetchone()
                if row:
                    return tuple(row)

    def rejected(self, kind, ident):
        with self.connect() as db:
            return db.execute('SELECT 1 FROM rejected WHERE kind=? AND tmdb_id=?', (kind, ident)).fetchone() is not None

    def reject(self, kind, ident):
        with self.connect() as db:
            db.execute('INSERT OR IGNORE INTO rejected VALUES(?, ?)', (kind, ident))
            db.execute('UPDATE films SET hidden=1 WHERE kind=? AND tmdb_id=?', (kind, ident))
            db.execute('DELETE FROM queue WHERE kind=? AND tmdb_id=?', (kind, ident))

    def save_details(self, details, names):
        kind, ident = details['kind'], details['tmdb_id']
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            row = db.execute('SELECT collection_id, collection_name, collection_order FROM films WHERE kind=? AND tmdb_id=?',
                             (kind, ident)).fetchone()
            if row and row['collection_id'] and not details['collection_id']:
                details = {**details, 'collection_id': row['collection_id'], 'collection_name': row['collection_name']}
            position = row['collection_order'] if row and row['collection_id'] == details['collection_id'] else None
            details = {**details, 'collection_order': position, 'genres': json.dumps(details['genres']),
                       'country': json.dumps(details['country'])}
            fields = ('imdb_id', 'title', 'original_title', 'year', 'runtime', 'popularity', 'collection_id', 'collection_name',
                      'collection_order', 'poster_path', 'genres', 'country', 'language', 'enriched_at', 'domestic')
            columns = ', '.join(('kind', 'tmdb_id', *fields))
            params = ', '.join(':' + field for field in ('kind', 'tmdb_id', *fields))
            updates = ', '.join(f'{field}=excluded.{field}' for field in fields)
            db.execute(f'INSERT INTO films({columns}) VALUES({params}) ON CONFLICT(kind, tmdb_id) DO UPDATE SET {updates}',
                       details)
            db.execute("DELETE FROM names WHERE film_id=(SELECT id FROM films WHERE kind=? AND tmdb_id=?) "
                       "AND kind IN ('title','original')", (kind, ident))
            generated = _generated(names, details['collection_name'], position)
            db.executemany(ADD_NAME, _names(kind, ident, [*names, *generated]))
            if details['collection_id']:
                db.execute('INSERT OR IGNORE INTO collections(id) VALUES(?)', (details['collection_id'],))
            db.execute('DELETE FROM queue WHERE kind=? AND tmdb_id=?', (kind, ident))

    def pending_collection(self):
        with self.connect() as db:
            row = db.execute('SELECT id FROM collections WHERE loaded=0 ORDER BY id LIMIT 1').fetchone()
            return row[0] if row else None

    def save_collection(self, ident, name, parts):
        with self.connect() as db:
            for position, part in enumerate(parts, 1):
                item = dict(kind='movie', id=part['id'], title=part['title'], popularity=part['popularity'])
                db.execute(SEED, item)
                db.execute('UPDATE films SET collection_id=?, collection_name=?, collection_order=? '
                           "WHERE kind='movie' AND tmdb_id=?", (ident, name, position, part['id']))
                names = [(part['title'], 'title', '', WEIGHTS['title'])]
                db.executemany(EXPORT_NAME, _names('movie', part['id'], names))
                generated = _generated((), name, position)
                db.executemany(ADD_NAME, _names('movie', part['id'], generated))
                db.execute(QUEUE, {**item, 'priority': 2})
            db.execute('UPDATE collections SET loaded=1 WHERE id=?', (ident,))

    def status(self):
        with self.connect() as db:
            db.execute('BEGIN')
            state = dict(db.execute('SELECT key, value FROM build_state'))
            films, enriched, custom = db.execute("SELECT count(*), count(enriched_at), "
                "count(CASE WHEN kind='custom' THEN 1 END) FROM films WHERE hidden=0").fetchone()
            names = db.execute('SELECT count(*) FROM names n JOIN films f ON f.id=n.film_id WHERE f.hidden=0').fetchone()[0]
            queue_length = db.execute("""
                SELECT (SELECT count(*) FROM queue) + (SELECT count(*) FROM collections WHERE loaded=0) + count(*)
                FROM films f WHERE enriched_at IS NULL AND hidden=0 AND ((kind='movie' AND popularity>=1) OR (kind='tv' AND popularity>=2))
                AND NOT EXISTS (SELECT 1 FROM queue q WHERE q.kind=f.kind AND q.tmdb_id=f.tmdb_id)
            """).fetchone()[0]
        return dict(films=films, names=names, enriched=enriched, custom=custom, queue_length=queue_length,
                    last_run=state.get('last_run'), last_error=state.get('last_error') or None)
