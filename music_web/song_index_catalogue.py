"""Catalogue lookup, artist, and album routes backed by the local song index."""
import logging
import re
import sqlite3
import unicodedata

from .song_index import _SONG_COLS, fold_song, song_row_to_dict


def clean_query(value, limit):
    return (
        " ".join(value.split())
        if isinstance(value, str)
        and 0 < len(value) <= limit
        and not any(unicodedata.category(char) in {"Cc", "Cf", "Cs"} for char in value)
        else ""
    )


log = logging.getLogger(__name__)
_POSITIVE_ID = re.compile(r"[1-9][0-9]{0,11}")
_ARTIST_SELECT = """
SELECT a.id, a.mbid, a.name, a.sort_name, a.type, a.country,
       a.begin_year, a.end_year, a.popularity,
       (SELECT count(*) FROM songs sg WHERE sg.artist_id = a.id) AS song_count,
       (SELECT count(*) FROM albums al WHERE al.artist_id = a.id) AS album_count
FROM artist_search s
JOIN artists a ON a.id = s.artist_id
"""
_ARTIST_ORDER = "ORDER BY s.popularity DESC, a.id ASC LIMIT ?"


def _collect_artists(db, sql, params, match_kind, results, seen, limit):
    if len(results) >= limit:
        return
    for row in db.execute(sql, params):
        if row["id"] not in seen:
            seen.add(row["id"])
            results.append(dict(row, match=match_kind))
            if len(results) >= limit:
                break


def search_artists(index, query, limit=10):
    q = fold_song(query)
    if not q or limit < 1:
        return []
    results, seen = [], set()
    try:
        with index.connect(readonly=True) as db:
            _collect_artists(db, f"{_ARTIST_SELECT} WHERE s.name_folded=? {_ARTIST_ORDER}", (q, limit), "exact", results, seen, limit)
            _collect_artists(db, f"{_ARTIST_SELECT} WHERE s.sort_folded=? {_ARTIST_ORDER}", (q, limit), "exact", results, seen, limit)
            if len(results) < limit and len(q) >= 2:
                high = q + "\U0010ffff"
                _collect_artists(
                    db, f"{_ARTIST_SELECT} WHERE s.name_folded>? AND s.name_folded<? {_ARTIST_ORDER}",
                    (q, high, limit), "prefix", results, seen, limit,
                )
            if len(results) < limit and len(q) >= 2:
                tokens = q.split()[:8]
                if any(len(tok) >= 2 for tok in tokens):
                    expr = " AND ".join(f'"{tok}"*' if len(tok) >= 2 else f'"{tok}"' for tok in tokens)
                    _collect_artists(
                        db,
                        f"{_ARTIST_SELECT} JOIN artist_fts ON artist_fts.rowid=s.artist_id WHERE artist_fts MATCH ? {_ARTIST_ORDER}",
                        (expr, limit * 2), "fuzzy", results, seen, limit,
                    )
    except FileNotFoundError:
        return []
    return results


def get_artist(index, artist_id, song_limit=50):
    if artist_id < 1 or song_limit < 1:
        return None
    try:
        with index.connect(readonly=True) as db:
            artist = db.execute(
                """SELECT a.id, a.mbid, a.name, a.sort_name, a.type, a.country,
                          a.begin_year, a.end_year, a.popularity,
                          (SELECT count(*) FROM songs sg WHERE sg.artist_id = a.id) AS song_count,
                          (SELECT count(*) FROM albums al WHERE al.artist_id = a.id) AS album_count
                   FROM artists a WHERE a.id = ?""",
                (artist_id,),
            ).fetchone()
            if artist is None:
                return None
            songs = [
                song_row_to_dict(row)
                for row in db.execute(
                    f"SELECT {_SONG_COLS} FROM songs s "
                    "LEFT JOIN artists a ON a.id=s.artist_id LEFT JOIN albums al ON al.id=s.album_id "
                    "WHERE s.artist_id=? ORDER BY s.popularity DESC, s.id ASC LIMIT ?",
                    (artist_id, song_limit),
                )
            ]
            albums = [
                dict(row)
                for row in db.execute(
                    "SELECT id, mbid, title, artist_id, year, type, track_count FROM albums "
                    "WHERE artist_id=? ORDER BY (year IS NULL) ASC, year ASC, title COLLATE NOCASE ASC, id ASC",
                    (artist_id,),
                )
            ]
    except FileNotFoundError:
        return None
    return {"artist": dict(artist), "songs": songs, "albums": albums}


def get_album(index, album_id):
    if album_id < 1:
        return None
    try:
        with index.connect(readonly=True) as db:
            album = db.execute(
                """SELECT al.id, al.mbid, al.title, al.artist_id, a.mbid AS artist_mbid,
                          a.name AS artist, al.year, al.type, al.track_count
                   FROM albums al LEFT JOIN artists a ON a.id = al.artist_id WHERE al.id = ?""",
                (album_id,),
            ).fetchone()
            if album is None:
                return None
            tracks = [
                song_row_to_dict(row)
                for row in db.execute(
                    "SELECT s.id, s.mbid, s.title, s.artist, s.artist_credit, s.artist_id, "
                    "a.mbid AS artist_mbid, s.album, s.album_id, al.mbid AS album_mbid, "
                    "s.year, s.length_ms, at.disc AS disc, at.position AS track_number, "
                    "s.isrc, s.language, s.genres, s.popularity "
                    "FROM album_tracks at JOIN songs s ON s.id = at.song_id "
                    "LEFT JOIN artists a ON a.id = s.artist_id LEFT JOIN albums al ON al.id = s.album_id "
                    "WHERE at.album_id = ? ORDER BY at.disc ASC, at.position ASC, s.id ASC",
                    (album_id,),
                )
            ]
    except FileNotFoundError:
        return None
    return {"album": dict(album), "tracks": tracks}


def _parse_limit(raw, maximum, default):
    val = default if raw is None else (int(raw) if re.fullmatch(r"[0-9]{1,3}", raw) else None)
    return val if val is not None and 1 <= val <= maximum else None


def register(app, index, allow):
    from flask import g, jsonify, request

    def _unavailable(error):
        log.warning("Song index query failed: %s", type(error).__name__)
        return jsonify(error="The song index is unavailable."), 503

    @app.get("/api/songs/lookup")
    def song_index_lookup():
        if not allow("song-lookup:" + g.user, 120, 60):
            return jsonify(error="Wait a minute and try again."), 429
        limit = _parse_limit(request.args.get("limit"), 20, 10)
        if limit is None:
            return jsonify(error="Choose a limit from 1 to 20."), 400
        q_raw, artist_raw, title_raw = request.args.get("q"), request.args.get("artist"), request.args.get("title")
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
            return _unavailable(error)
        return jsonify(results=results, ready=ready)

    @app.get("/api/songs/artists")
    def song_index_artists():
        if not allow("song-lookup:" + g.user, 120, 60):
            return jsonify(error="Wait a minute and try again."), 429
        limit = _parse_limit(request.args.get("limit"), 20, 10)
        if limit is None:
            return jsonify(error="Choose a limit from 1 to 20."), 400
        q = clean_query(request.args.get("q"), 120)
        if not q or not fold_song(q):
            return jsonify(error="Enter an artist query of 1 to 120 characters."), 400
        try:
            results = search_artists(index, q, limit)
            ready = index.ready()
        except (sqlite3.Error, OSError) as error:
            return _unavailable(error)
        return jsonify(results=results, ready=ready)

    @app.get("/api/songs/artist/<artist_id>")
    def song_index_artist(artist_id):
        if not allow("song-lookup:" + g.user, 120, 60):
            return jsonify(error="Wait a minute and try again."), 429
        if not _POSITIVE_ID.fullmatch(artist_id):
            return jsonify(error="Invalid artist id."), 400
        limit = _parse_limit(request.args.get("limit"), 200, 50)
        if limit is None:
            return jsonify(error="Choose a limit from 1 to 200."), 400
        try:
            data = get_artist(index, int(artist_id), song_limit=limit)
            ready = index.ready()
        except (sqlite3.Error, OSError) as error:
            return _unavailable(error)
        if data is None:
            return jsonify(error="Artist not found."), 404
        return jsonify(**data, ready=ready)

    @app.get("/api/songs/album/<album_id>")
    def song_index_album(album_id):
        if not allow("song-lookup:" + g.user, 120, 60):
            return jsonify(error="Wait a minute and try again."), 429
        if not _POSITIVE_ID.fullmatch(album_id):
            return jsonify(error="Invalid album id."), 400
        try:
            data = get_album(index, int(album_id))
            ready = index.ready()
        except (sqlite3.Error, OSError) as error:
            return _unavailable(error)
        if data is None:
            return jsonify(error="Album not found."), 404
        return jsonify(**data, ready=ready)
