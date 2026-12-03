"""Read-only SQLite lookups for the local popular-recordings song index."""
from contextlib import contextmanager
import json
import logging
import re
import sqlite3

from .catalog_search import first_artist
from ..movie.movie_aliases import fold
from .review_confidence import presentation_title
from ..state import state_path


log = logging.getLogger(__name__)
_APOSTROPHE = re.compile(r"['\u2018\u2019`]")
_EDITION_SUFFIX = re.compile(
    r"(?:\s*[\[(][^()[\]]*(?:remaster(?:ed)?|radio edit|album version|single version|"
    r"deluxe|bonus|explicit|clean|feat\.?|ft\.?|featuring|live|acoustic|mono|stereo|"
    r"\b(?:19|20)\d{2}\b)[^()[\]]*[\])])+\s*$",
    re.I,
)
_DASH_EDITION = re.compile(
    r"\s+[-\u2013\u2014]\s+(?:(?:19|20)\d{2}\s+)?(?:remaster(?:ed)?|radio edit|single version|"
    r"album version|live|acoustic|mono|stereo)\b.*$",
    re.I,
)
SCHEMA = """
CREATE TABLE IF NOT EXISTS artists (
    id INTEGER PRIMARY KEY, mbid TEXT NOT NULL UNIQUE, name TEXT NOT NULL, sort_name TEXT NOT NULL,
    type TEXT, country TEXT, begin_year INTEGER, end_year INTEGER, popularity REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS artist_search (
    artist_id INTEGER PRIMARY KEY REFERENCES artists(id) ON DELETE CASCADE,
    name_folded TEXT NOT NULL, sort_folded TEXT NOT NULL, popularity REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS albums (
    id INTEGER PRIMARY KEY, mbid TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
    artist_id INTEGER REFERENCES artists(id), year INTEGER, type TEXT, track_count INTEGER
);
CREATE TABLE IF NOT EXISTS songs (
    id INTEGER PRIMARY KEY, mbid TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
    artist TEXT NOT NULL, artist_credit TEXT NOT NULL, artist_id INTEGER REFERENCES artists(id),
    album TEXT, album_id INTEGER REFERENCES albums(id), year INTEGER, length_ms INTEGER,
    disc INTEGER, track_number INTEGER, isrc TEXT, language TEXT, genres TEXT,
    popularity REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS album_tracks (
    album_id INTEGER NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
    song_id INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
    disc INTEGER NOT NULL DEFAULT 1, position INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (album_id, song_id)
);
CREATE TABLE IF NOT EXISTS names (
    id INTEGER PRIMARY KEY, song_id INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
    artist_folded TEXT NOT NULL, title_folded TEXT NOT NULL, combined_folded TEXT NOT NULL,
    kind TEXT NOT NULL, weight INTEGER NOT NULL, popularity REAL NOT NULL,
    UNIQUE(song_id, artist_folded, title_folded, kind)
);
CREATE INDEX IF NOT EXISTS songs_artist_idx ON songs(artist_id, popularity DESC, id ASC);
CREATE INDEX IF NOT EXISTS songs_album_idx ON songs(album_id, disc ASC, track_number ASC, id ASC);
CREATE INDEX IF NOT EXISTS albums_artist_idx ON albums(artist_id, year ASC, id ASC);
CREATE INDEX IF NOT EXISTS album_tracks_order ON album_tracks(album_id, disc ASC, position ASC, song_id ASC);
CREATE INDEX IF NOT EXISTS artist_search_name ON artist_search(name_folded, popularity DESC, artist_id ASC);
CREATE INDEX IF NOT EXISTS song_names_pair ON names(artist_folded, title_folded, popularity DESC, weight DESC);
CREATE INDEX IF NOT EXISTS song_names_title ON names(title_folded, popularity DESC, weight DESC);
CREATE INDEX IF NOT EXISTS song_names_combined ON names(combined_folded, popularity DESC, weight DESC);
CREATE VIRTUAL TABLE IF NOT EXISTS artist_fts USING fts5(
    name_folded, sort_folded, content='artist_search', content_rowid='artist_id',
    tokenize='unicode61 remove_diacritics 2', prefix='2 3'
);
CREATE TRIGGER IF NOT EXISTS artist_insert_fts AFTER INSERT ON artist_search BEGIN
    INSERT INTO artist_fts(rowid, name_folded, sort_folded) VALUES(new.artist_id, new.name_folded, new.sort_folded);
END;
CREATE TRIGGER IF NOT EXISTS artist_delete_fts AFTER DELETE ON artist_search BEGIN
    INSERT INTO artist_fts(artist_fts, rowid, name_folded, sort_folded)
        VALUES('delete', old.artist_id, old.name_folded, old.sort_folded);
END;
CREATE VIRTUAL TABLE IF NOT EXISTS name_fts USING fts5(
    artist_folded, title_folded, content='names', content_rowid='id',
    tokenize='unicode61 remove_diacritics 2', prefix='2 3'
);
CREATE TRIGGER IF NOT EXISTS song_insert_fts AFTER INSERT ON names BEGIN
    INSERT INTO name_fts(rowid, artist_folded, title_folded) VALUES(new.id, new.artist_folded, new.title_folded);
END;
CREATE TRIGGER IF NOT EXISTS song_delete_fts AFTER DELETE ON names BEGIN
    INSERT INTO name_fts(name_fts, rowid, artist_folded, title_folded)
        VALUES('delete', old.id, old.artist_folded, old.title_folded);
END;
CREATE TRIGGER IF NOT EXISTS song_name_rank AFTER UPDATE OF popularity ON songs
WHEN new.popularity != old.popularity BEGIN
    UPDATE names SET popularity=new.popularity WHERE song_id=new.id;
END;
CREATE TABLE IF NOT EXISTS build_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""
_SONG_COLS = (
    "s.id, s.mbid, s.title, s.artist, s.artist_credit, s.artist_id, "
    "a.mbid AS artist_mbid, s.album, s.album_id, al.mbid AS album_mbid, "
    "s.year, s.length_ms, s.disc, s.track_number, s.isrc, s.language, s.genres, s.popularity"
)
_SELECT = (
    f"SELECT {_SONG_COLS} FROM names n JOIN songs s ON s.id=n.song_id "
    "LEFT JOIN artists a ON a.id=s.artist_id LEFT JOIN albums al ON al.id=s.album_id"
)
_ORDER = "ORDER BY n.popularity DESC, n.weight DESC, s.id LIMIT ?"


def fold_song(value):
    """Fold text with movie_aliases.fold after stripping apostrophes so contractions match."""
    if not isinstance(value, str) or not value:
        return ""
    return fold(_APOSTROPHE.sub("", value))


def core_title(title, artist=""):
    """Strip upload noise and remaster/edition suffixes while preserving a non-empty fallback."""
    cleaned = presentation_title(title or "", artist or "")
    for _ in range(4):
        updated = _EDITION_SUFFIX.sub("", cleaned).strip()
        updated = _DASH_EDITION.sub("", updated).strip()
        if updated == cleaned or not updated:
            break
        cleaned = updated
    return cleaned or (title or "").strip()


def song_row_to_dict(row, match_kind=None):
    item = dict(row)
    raw_genres = item.get("genres")
    if isinstance(raw_genres, str) and raw_genres:
        try:
            parsed = json.loads(raw_genres)
            item["genres"] = parsed if isinstance(parsed, list) else []
        except ValueError:
            item["genres"] = []
    elif not isinstance(raw_genres, list):
        item["genres"] = []
    if match_kind is not None:
        item["match"] = match_kind
    return item


def song_name_rows(song_id, title, artist, artist_credit, popularity, aliases=()):
    """Build deduplicated folded lookup rows for one recording."""
    core = core_title(title, artist)
    credit_core = core_title(title, artist_credit)
    candidates = [
        (artist_credit, title, "credit", 100),
        (artist, title, "primary", 96),
        (artist, core, "core", 90),
        (artist_credit, credit_core, "core_credit", 88),
    ]
    for alias in aliases:
        if isinstance(alias, str) and alias.strip():
            candidates.append((artist, alias, "alias", 85))
    for source_artist, source_title in ((artist, core), (artist_credit, credit_core)):
        if "&" in source_title:
            candidates.append((source_artist, source_title.replace("&", " and "), "spelling", 80))
        if re.search(r"\band\b", source_title, flags=re.I):
            candidates.append((source_artist, re.sub(r"\band\b", "&", source_title, flags=re.I), "spelling", 80))
    best = {}
    for raw_artist, raw_title, kind, weight in candidates:
        t_fold = fold_song(raw_title)
        if not t_fold:
            continue
        a_fold = fold_song(raw_artist)
        pair = (a_fold, t_fold)
        previous = best.get(pair)
        if previous is None or weight > previous[5]:
            combined = f"{a_fold} {t_fold}".strip()
            best[pair] = (song_id, a_fold, t_fold, combined, kind, weight, popularity)
    return list(best.values())


def _fts_clause(column, tokens):
    return [f'{column} : "{token}"*' if len(token) >= 2 else f'{column} : "{token}"' for token in tokens[:8]]


class SongIndex:
    def __init__(self, cfg):
        self.path = state_path(cfg, ".song-index.sqlite3")

    def _check_links(self):
        for suffix in ("", "-wal", "-shm", "-journal"):
            if self.path.with_name(self.path.name + suffix).is_symlink():
                raise sqlite3.OperationalError("The song index path is linked.")

    @contextmanager
    def connect(self, *, readonly=True):
        self._check_links()
        if readonly:
            if not self.path.is_file():
                raise FileNotFoundError(self.path)
            db = sqlite3.connect(self.path.resolve().as_uri() + "?mode=ro", uri=True, timeout=2)
            db.row_factory = sqlite3.Row
            try:
                db.execute("PRAGMA query_only = ON")
                yield db
            finally:
                db.close()
            return
        self.path.parent.mkdir(parents=True, exist_ok=True)
        db = sqlite3.connect(self.path, timeout=5)
        db.row_factory = sqlite3.Row
        try:
            db.execute("PRAGMA foreign_keys=ON")
            db.execute("PRAGMA synchronous=NORMAL")
            with db:
                yield db
        finally:
            db.close()

    def initialize(self):
        with self.connect(readonly=False) as db:
            db.executescript(SCHEMA)

    def save_artists(self, artists):
        self.initialize()
        ids = {}
        with self.connect(readonly=False) as db:
            for artist in artists:
                mbid, name = artist["mbid"], artist["name"]
                sort_name = artist.get("sort_name") or name
                pop = float(artist.get("popularity", 0))
                db.execute(
                    """INSERT INTO artists(mbid, name, sort_name, type, country, begin_year, end_year, popularity)
                       VALUES(:mbid, :name, :sort_name, :type, :country, :begin_year, :end_year, :popularity)
                       ON CONFLICT(mbid) DO UPDATE SET
                           name=excluded.name, sort_name=excluded.sort_name, type=excluded.type,
                           country=excluded.country, begin_year=excluded.begin_year,
                           end_year=excluded.end_year, popularity=excluded.popularity""",
                    {
                        "mbid": mbid, "name": name, "sort_name": sort_name, "type": artist.get("type"),
                        "country": artist.get("country"), "begin_year": artist.get("begin_year"),
                        "end_year": artist.get("end_year"), "popularity": pop,
                    },
                )
                artist_id = db.execute("SELECT id FROM artists WHERE mbid=?", (mbid,)).fetchone()[0]
                db.execute("DELETE FROM artist_search WHERE artist_id=?", (artist_id,))
                db.execute(
                    "INSERT INTO artist_search(artist_id, name_folded, sort_folded, popularity) VALUES(?, ?, ?, ?)",
                    (artist_id, fold_song(name), fold_song(sort_name), pop),
                )
                ids[mbid] = artist_id
        return ids

    def save_albums(self, albums):
        self.initialize()
        ids = {}
        with self.connect(readonly=False) as db:
            for album in albums:
                mbid = album["mbid"]
                artist_id = album.get("artist_id")
                if artist_id is None and album.get("artist_mbid"):
                    row = db.execute("SELECT id FROM artists WHERE mbid=?", (album["artist_mbid"],)).fetchone()
                    artist_id = row[0] if row else None
                db.execute(
                    """INSERT INTO albums(mbid, title, artist_id, year, type, track_count)
                       VALUES(:mbid, :title, :artist_id, :year, :type, :track_count)
                       ON CONFLICT(mbid) DO UPDATE SET
                           title=excluded.title, artist_id=excluded.artist_id,
                           year=excluded.year, type=excluded.type, track_count=excluded.track_count""",
                    {
                        "mbid": mbid, "title": album["title"], "artist_id": artist_id,
                        "year": album.get("year"), "type": album.get("type"), "track_count": album.get("track_count"),
                    },
                )
                ids[mbid] = db.execute("SELECT id FROM albums WHERE mbid=?", (mbid,)).fetchone()[0]
        return ids

    def save_songs(self, songs):
        self.initialize()
        with self.connect(readonly=False) as db:
            for song in songs:
                artist_id = song.get("artist_id")
                if artist_id is None and song.get("artist_mbid"):
                    row = db.execute("SELECT id FROM artists WHERE mbid=?", (song["artist_mbid"],)).fetchone()
                    artist_id = row[0] if row else None
                album_id = song.get("album_id")
                if album_id is None and song.get("album_mbid"):
                    row = db.execute("SELECT id FROM albums WHERE mbid=?", (song["album_mbid"],)).fetchone()
                    album_id = row[0] if row else None
                genres = song.get("genres")
                genres_val = json.dumps(genres) if isinstance(genres, list) else (genres if isinstance(genres, str) else None)
                db.execute(
                    """INSERT INTO songs(mbid, title, artist, artist_credit, artist_id, album, album_id,
                                         year, length_ms, disc, track_number, isrc, language, genres, popularity)
                       VALUES(:mbid, :title, :artist, :artist_credit, :artist_id, :album, :album_id,
                              :year, :length_ms, :disc, :track_number, :isrc, :language, :genres, :popularity)
                       ON CONFLICT(mbid) DO UPDATE SET
                           title=excluded.title, artist=excluded.artist, artist_credit=excluded.artist_credit,
                           artist_id=excluded.artist_id, album=excluded.album, album_id=excluded.album_id,
                           year=excluded.year, length_ms=excluded.length_ms, disc=excluded.disc,
                           track_number=excluded.track_number, isrc=excluded.isrc, language=excluded.language,
                           genres=excluded.genres, popularity=excluded.popularity""",
                    {
                        "mbid": song["mbid"], "title": song["title"], "artist": song["artist"],
                        "artist_credit": song.get("artist_credit") or song["artist"], "artist_id": artist_id,
                        "album": song.get("album"), "album_id": album_id, "year": song.get("year"),
                        "length_ms": song.get("length_ms"), "disc": song.get("disc"),
                        "track_number": song.get("track_number"), "isrc": song.get("isrc"),
                        "language": song.get("language"), "genres": genres_val,
                        "popularity": float(song.get("popularity", 0)),
                    },
                )
                song_id = db.execute("SELECT id FROM songs WHERE mbid=?", (song["mbid"],)).fetchone()[0]
                db.execute("DELETE FROM album_tracks WHERE song_id=?", (song_id,))
                if album_id is not None:
                    db.execute(
                        "INSERT INTO album_tracks(album_id, song_id, disc, position) VALUES(?, ?, ?, ?)",
                        (album_id, song_id, song.get("disc") or 1, song.get("track_number") or 0),
                    )
                db.execute("DELETE FROM names WHERE song_id=?", (song_id,))
                rows = song_name_rows(
                    song_id, song["title"], song["artist"],
                    song.get("artist_credit") or song["artist"],
                    float(song.get("popularity", 0)), song.get("aliases", ()),
                )
                db.executemany(
                    "INSERT INTO names(song_id, artist_folded, title_folded, combined_folded, kind, weight, popularity) "
                    "VALUES(?, ?, ?, ?, ?, ?, ?)",
                    rows,
                )

    def state(self, key):
        try:
            with self.connect(readonly=True) as db:
                row = db.execute("SELECT value FROM build_state WHERE key=?", (key,)).fetchone()
                return row[0] if row else None
        except FileNotFoundError:
            return None

    def set_state(self, **values):
        self.initialize()
        with self.connect(readonly=False) as db:
            db.executemany("INSERT OR REPLACE INTO build_state VALUES(?, ?)", values.items())

    def ready(self):
        return self.state("ready") == "1"

    def status(self):
        try:
            with self.connect(readonly=True) as db:
                state = dict(db.execute("SELECT key, value FROM build_state"))
                songs = db.execute("SELECT count(*) FROM songs").fetchone()[0]
                names = db.execute("SELECT count(*) FROM names").fetchone()[0]
                artists = db.execute("SELECT count(*) FROM artists").fetchone()[0]
                albums = db.execute("SELECT count(*) FROM albums").fetchone()[0]
        except FileNotFoundError:
            return dict(songs=0, names=0, artists=0, albums=0, ready=False, last_run=None, last_error=None)
        return dict(
            songs=songs, names=names, artists=artists, albums=albums,
            ready=state.get("ready") == "1", last_run=state.get("last_run"),
            last_error=state.get("last_error") or None,
        )

    @staticmethod
    def _collect(db, sql, params, match_kind, results, seen, limit):
        if len(results) >= limit:
            return
        for row in db.execute(sql, params):
            if row["id"] not in seen:
                seen.add(row["id"])
                results.append(song_row_to_dict(row, match_kind))
                if len(results) >= limit:
                    break

    def _lookup(self, db, artist, title, limit, results, seen):
        a_full, a_primary = fold_song(artist), fold_song(first_artist(artist))
        t_full, t_core = fold_song(title), fold_song(core_title(title, artist))
        if not t_full and not t_core:
            return
        artists = list(dict.fromkeys(a for a in (a_full, a_primary) if a))
        if artists:
            for a_key in artists:
                self._collect(
                    db, f"{_SELECT} WHERE n.artist_folded=? AND n.title_folded=? {_ORDER}",
                    (a_key, t_full, limit), "exact", results, seen, limit,
                )
            if t_core and t_core != t_full:
                for a_key in reversed(artists):
                    self._collect(
                        db, f"{_SELECT} WHERE n.artist_folded=? AND n.title_folded=? {_ORDER}",
                        (a_key, t_core, limit), "core", results, seen, limit,
                    )
        else:
            self._collect(
                db, f"{_SELECT} WHERE n.title_folded=? {_ORDER}", (t_full, limit), "exact", results, seen, limit,
            )
            if t_core and t_core != t_full:
                self._collect(
                    db, f"{_SELECT} WHERE n.title_folded=? {_ORDER}", (t_core, limit), "core", results, seen, limit,
                )
        if len(results) < limit:
            a_tokens = (a_primary or a_full).split()[:8]
            t_tokens = (t_core or t_full).split()[:8]
            if t_tokens and any(len(tok) >= 2 for tok in (*a_tokens, *t_tokens)):
                clauses = [*(_fts_clause("artist_folded", a_tokens) if a_tokens else ()), *_fts_clause("title_folded", t_tokens)]
                self._collect(
                    db, f"{_SELECT} JOIN name_fts ON name_fts.rowid=n.id WHERE name_fts MATCH ? {_ORDER}",
                    (" AND ".join(clauses), limit * 2), "fuzzy", results, seen, limit,
                )

    def lookup(self, artist, title, limit=5):
        if limit < 1:
            return []
        results, seen = [], set()
        try:
            with self.connect(readonly=True) as db:
                self._lookup(db, artist, title, limit, results, seen)
        except FileNotFoundError:
            return []
        return results

    def search(self, query, limit=12):
        q = fold_song(query)
        if not q or limit < 1:
            return []
        results, seen = [], set()
        parts = re.split(r"\s+[-\u2013\u2014]\s+", query.strip(), maxsplit=1)
        try:
            with self.connect(readonly=True) as db:
                if len(parts) == 2 and all(fold_song(part) for part in parts):
                    self._lookup(db, parts[0], parts[1], limit, results, seen)
                self._collect(db, f"{_SELECT} WHERE n.combined_folded=? {_ORDER}", (q, limit), "exact", results, seen, limit)
                self._collect(db, f"{_SELECT} WHERE n.title_folded=? {_ORDER}", (q, limit), "exact", results, seen, limit)
                self._collect(db, f"{_SELECT} WHERE n.artist_folded=? {_ORDER}", (q, limit), "exact", results, seen, limit)
                if len(results) < limit and len(q) >= 3:
                    high = q + "\U0010ffff"
                    self._collect(
                        db, f"{_SELECT} WHERE n.combined_folded>? AND n.combined_folded<? {_ORDER}",
                        (q, high, limit), "prefix", results, seen, limit,
                    )
                    self._collect(
                        db, f"{_SELECT} WHERE n.title_folded>? AND n.title_folded<? {_ORDER}",
                        (q, high, limit), "prefix", results, seen, limit,
                    )
                if len(results) < limit and len(q) >= 2:
                    tokens = q.split()[:10]
                    if any(len(tok) >= 2 for tok in tokens):
                        expr = " AND ".join(f'"{tok}"*' if len(tok) >= 2 else f'"{tok}"' for tok in tokens)
                        self._collect(
                            db, f"{_SELECT} JOIN name_fts ON name_fts.rowid=n.id WHERE name_fts MATCH ? {_ORDER}",
                            (expr, limit * 2), "fuzzy", results, seen, limit,
                        )
        except FileNotFoundError:
            return []
        return results


def lookup(cfg, artist, title, limit=5):
    return SongIndex(cfg).lookup(artist, title, limit=limit)


def search(cfg, query, limit=12):
    return SongIndex(cfg).search(query, limit=limit)


def register(app, cfg, allow):
    from . import song_index_catalogue

    index = SongIndex(cfg)
    app.extensions["song_index"] = index
    song_index_catalogue.register(app, index, allow)
    return index
