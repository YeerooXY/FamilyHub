"""Read-only SQLite lookups for the local popular-recordings song index."""
from contextlib import contextmanager
import logging
import re
import sqlite3
import unicodedata

from .catalog_search import first_artist
from .movie_aliases import fold
from .review_confidence import presentation_title
from .state import state_path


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
CREATE TABLE IF NOT EXISTS songs (
    id INTEGER PRIMARY KEY,
    mbid TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    artist TEXT NOT NULL,
    artist_credit TEXT NOT NULL,
    album TEXT,
    year INTEGER,
    length_ms INTEGER,
    isrc TEXT,
    popularity REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS names (
    id INTEGER PRIMARY KEY,
    song_id INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
    artist_folded TEXT NOT NULL,
    title_folded TEXT NOT NULL,
    combined_folded TEXT NOT NULL,
    kind TEXT NOT NULL,
    weight INTEGER NOT NULL,
    popularity REAL NOT NULL,
    UNIQUE(song_id, artist_folded, title_folded, kind)
);
CREATE INDEX IF NOT EXISTS song_names_pair ON names(artist_folded, title_folded, popularity DESC, weight DESC);
CREATE INDEX IF NOT EXISTS song_names_title ON names(title_folded, popularity DESC, weight DESC);
CREATE INDEX IF NOT EXISTS song_names_combined ON names(combined_folded, popularity DESC, weight DESC);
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
_SELECT = (
    "SELECT s.id, s.mbid, s.title, s.artist, s.artist_credit, s.album, "
    "s.year, s.length_ms, s.isrc, s.popularity "
    "FROM names n JOIN songs s ON s.id=n.song_id"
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


def clean_query(value, limit):
    return (
        " ".join(value.split())
        if isinstance(value, str)
        and 0 < len(value) <= limit
        and not any(unicodedata.category(char) in {"Cc", "Cf", "Cs"} for char in value)
        else ""
    )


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

    def save_songs(self, songs):
        self.initialize()
        with self.connect(readonly=False) as db:
            for song in songs:
                db.execute(
                    """INSERT INTO songs(mbid, title, artist, artist_credit, album, year, length_ms, isrc, popularity)
                       VALUES(:mbid, :title, :artist, :artist_credit, :album, :year, :length_ms, :isrc, :popularity)
                       ON CONFLICT(mbid) DO UPDATE SET
                           title=excluded.title, artist=excluded.artist, artist_credit=excluded.artist_credit,
                           album=excluded.album, year=excluded.year, length_ms=excluded.length_ms,
                           isrc=excluded.isrc, popularity=excluded.popularity""",
                    {
                        "mbid": song["mbid"],
                        "title": song["title"],
                        "artist": song["artist"],
                        "artist_credit": song.get("artist_credit") or song["artist"],
                        "album": song.get("album"),
                        "year": song.get("year"),
                        "length_ms": song.get("length_ms"),
                        "isrc": song.get("isrc"),
                        "popularity": float(song.get("popularity", 0)),
                    },
                )
                song_id = db.execute("SELECT id FROM songs WHERE mbid=?", (song["mbid"],)).fetchone()[0]
                db.execute("DELETE FROM names WHERE song_id=?", (song_id,))
                rows = song_name_rows(
                    song_id,
                    song["title"],
                    song["artist"],
                    song.get("artist_credit") or song["artist"],
                    float(song.get("popularity", 0)),
                    song.get("aliases", ()),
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
        except FileNotFoundError:
            return dict(songs=0, names=0, ready=False, last_run=None, last_error=None)
        return dict(
            songs=songs,
            names=names,
            ready=state.get("ready") == "1",
            last_run=state.get("last_run"),
            last_error=state.get("last_error") or None,
        )

    @staticmethod
    def _collect(db, sql, params, match_kind, results, seen, limit):
        if len(results) >= limit:
            return
        for row in db.execute(sql, params):
            if row["id"] not in seen:
                seen.add(row["id"])
                results.append(dict(row, match=match_kind))
                if len(results) >= limit:
                    break

    def _lookup(self, db, artist, title, limit, results, seen):
        a_full = fold_song(artist)
        a_primary = fold_song(first_artist(artist))
        t_full = fold_song(title)
        t_core = fold_song(core_title(title, artist))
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
                expr = " AND ".join(clauses)
                self._collect(
                    db,
                    f"{_SELECT} JOIN name_fts ON name_fts.rowid=n.id WHERE name_fts MATCH ? {_ORDER}",
                    (expr, limit * 2),
                    "fuzzy",
                    results,
                    seen,
                    limit,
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
                            db,
                            f"{_SELECT} JOIN name_fts ON name_fts.rowid=n.id WHERE name_fts MATCH ? {_ORDER}",
                            (expr, limit * 2),
                            "fuzzy",
                            results,
                            seen,
                            limit,
                        )
        except FileNotFoundError:
            return []
        return results


def lookup(cfg, artist, title, limit=5):
    return SongIndex(cfg).lookup(artist, title, limit=limit)


def search(cfg, query, limit=12):
    return SongIndex(cfg).search(query, limit=limit)


def register(app, cfg, allow):
    from flask import g, jsonify, request

    index = SongIndex(cfg)
    app.extensions["song_index"] = index

    @app.get("/api/songs/lookup")
    def song_index_lookup():
        if not allow("song-lookup:" + g.user, 120, 60):
            return jsonify(error="Wait a minute and try again."), 429
        limit_raw = request.args.get("limit", "10")
        limit = int(limit_raw) if re.fullmatch(r"[0-9]{1,2}", limit_raw) else None
        if limit is None or not 1 <= limit <= 20:
            return jsonify(error="Choose a limit from 1 to 20."), 400
        q_raw = request.args.get("q")
        artist_raw = request.args.get("artist")
        title_raw = request.args.get("title")
        if q_raw is not None:
            q = clean_query(q_raw, 150)
            if not q or not fold_song(q):
                return jsonify(error="Enter a song query of 1 to 150 characters."), 400
        elif title_raw is not None:
            title = clean_query(title_raw, 150)
            artist = clean_query(artist_raw, 120) if artist_raw else ""
            if not title or not fold_song(title) or (artist_raw and not artist):
                return jsonify(error="Enter a valid song title and optional artist."), 400
            q = None
        else:
            return jsonify(error="Enter a song query of 1 to 150 characters."), 400
        try:
            results = index.search(q, limit) if q is not None else index.lookup(artist, title, limit)
            ready = index.ready()
        except (sqlite3.Error, OSError) as error:
            log.warning("Song index lookup failed: %s", type(error).__name__)
            return jsonify(error="The song index is unavailable."), 503
        return jsonify(results=results, ready=ready)

    return index
