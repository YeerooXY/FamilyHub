"""Build the local popular-recordings SQLite index from MusicBrainz and ListenBrainz dumps."""
import argparse
from contextlib import closing
import ctypes
from datetime import datetime, timezone
import importlib.util
import json
import os
from pathlib import Path
import platform
import shutil
import sqlite3
import sys
import urllib.request
from zoneinfo import ZoneInfo


def _load_sibling(mod_name, filename):
    path = Path(__file__).resolve().with_name(filename)
    spec = importlib.util.spec_from_file_location(mod_name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


_common = _load_sibling("song_index_common", "song-index-common.py")
_lb = _load_sibling("song_index_lb", "song-index-lb.py")
_mb = _load_sibling("song_index_mb", "song-index-mb.py")

INDEX_AND_FTS_SQL = _common.INDEX_AND_FTS_SQL
NightWindowClosed = _common.NightWindowClosed
SCHEMA = _common.SCHEMA
download_file = _common.download_file
fold_song = _common.fold_song
guard_path = _common.guard_path
resolve_lb_incremental_dumps = _common.resolve_lb_incremental_dumps
resolve_mb_derived = _common.resolve_mb_derived
resolve_mb_snapshot = _common.resolve_mb_snapshot
song_name_rows = _common.song_name_rows

MB_BASE = "https://data.metabrainz.org/pub/musicbrainz/data/fullexport/"
LB_BASE = _lb.LB_BASE
DEFAULT_LIMIT = 4_000_000
DEFAULT_DAYS = _lb.DEFAULT_DAYS
MIN_LB_BYTES = _lb.MIN_DUMP_BYTES
BATCH = 10_000
STAGING_SCHEMA = """
CREATE TABLE IF NOT EXISTS build_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS lb_done (dump_name TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS lb_pop (mbid TEXT PRIMARY KEY, listens INTEGER NOT NULL, users INTEGER NOT NULL, score REAL NOT NULL);
CREATE TABLE IF NOT EXISTS artist_credits (id INTEGER PRIMARY KEY, name TEXT NOT NULL, primary_artist TEXT NOT NULL, primary_artist_id INTEGER);
CREATE TABLE IF NOT EXISTS artist_types (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS area_countries (area_id INTEGER PRIMARY KEY, code TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS languages (id INTEGER PRIMARY KEY, code TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS rg_primary_types (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS rg_secondary_types (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS genres (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS candidate_scores (rec_id INTEGER PRIMARY KEY, prelim_score REAL NOT NULL, lb_score REAL NOT NULL, deezer_boost REAL NOT NULL);
CREATE TABLE IF NOT EXISTS mb_artists (
    id INTEGER PRIMARY KEY, mbid TEXT NOT NULL UNIQUE, name TEXT NOT NULL, sort_name TEXT NOT NULL,
    begin_year INTEGER, end_year INTEGER, type_id INTEGER, area_id INTEGER
);
CREATE TABLE IF NOT EXISTS isrcs (rec_id INTEGER PRIMARY KEY, isrc TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS cand_aliases (rec_id INTEGER NOT NULL, name TEXT NOT NULL, UNIQUE(rec_id, name));
CREATE TABLE IF NOT EXISTS release_groups (id INTEGER PRIMARY KEY, mbid TEXT NOT NULL, title TEXT NOT NULL, ac_id INTEGER, primary_type INTEGER);
CREATE TABLE IF NOT EXISTS rg_secondary (rg_id INTEGER NOT NULL, sec_type INTEGER NOT NULL, PRIMARY KEY (rg_id, sec_type));
CREATE TABLE IF NOT EXISTS releases (id INTEGER PRIMARY KEY, name TEXT NOT NULL, rg_id INTEGER, status INTEGER, lang_id INTEGER);
CREATE TABLE IF NOT EXISTS rel_years (rel_id INTEGER PRIMARY KEY, year INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS media (id INTEGER PRIMARY KEY, rel_id INTEGER NOT NULL, disc INTEGER NOT NULL, track_count INTEGER);
CREATE TABLE IF NOT EXISTS cand_tracks (rec_id INTEGER NOT NULL, med_id INTEGER NOT NULL, position INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS rec_works (rec_id INTEGER NOT NULL, work_id INTEGER NOT NULL, PRIMARY KEY (rec_id, work_id));
CREATE TABLE IF NOT EXISTS work_langs (work_id INTEGER NOT NULL, lang_id INTEGER NOT NULL, PRIMARY KEY (work_id, lang_id));
CREATE TABLE IF NOT EXISTS candidates (
    rec_id INTEGER PRIMARY KEY, mbid TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
    artist TEXT NOT NULL, artist_credit TEXT NOT NULL, ac_id INTEGER NOT NULL, artist_id INTEGER,
    length_ms INTEGER, isrc TEXT, rg_id INTEGER, rel_id INTEGER, album TEXT, year INTEGER,
    disc INTEGER, track_number INTEGER, album_rank INTEGER NOT NULL DEFAULT 0,
    language TEXT, popularity REAL NOT NULL DEFAULT 0, a_fold TEXT, t_fold TEXT,
    clean_title INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS entity_top_genres (kind INTEGER NOT NULL, entity_id INTEGER NOT NULL, genres TEXT NOT NULL, PRIMARY KEY (kind, entity_id));
"""


def lower_priority():
    if not sys.platform.startswith("linux"):
        return
    try:
        os.nice(19)
    except OSError:
        pass
    if hasattr(os, "sched_getaffinity"):
        cores = sorted(os.sched_getaffinity(0))
        if len(cores) > 1:
            try:
                os.sched_setaffinity(0, cores[:-1])
            except OSError:
                pass
    libc = ctypes.CDLL(None, use_errno=True)
    if (ioprio := getattr(libc, "ioprio_set", None)) is not None:
        ioprio(1, 0, 3 << 13)
    elif nr := {"x86_64": 251, "aarch64": 30, "i686": 289, "armv7l": 314, "riscv64": 30}.get(platform.machine()):
        libc.syscall(ctypes.c_long(nr), 1, 0, 3 << 13)


def night_window_open(now=None):
    return (now or datetime.now(timezone.utc)).astimezone(ZoneInfo("Europe/Budapest")).hour < 6


def load_deezer_chart(path):
    if not path or not Path(path).is_file():
        return set(), set()
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return set(), set()
    artists = {fold_song(a) for a in data.get("artists", ()) if isinstance(a, str) and fold_song(a)}
    songs = {
        (fa, ft)
        for pair in data.get("songs", ())
        if isinstance(pair, (list, tuple)) and len(pair) == 2
        and (fa := fold_song(str(pair[0]))) and (ft := fold_song(str(pair[1])))
    }
    return artists, songs


def _flush_buf(conn, sql, buf):
    if buf:
        conn.executemany(sql, buf)
        buf.clear()


def _collapse_candidates(staging):
    staging.executescript("""
        DROP TABLE IF EXISTS deduped_songs; DROP TABLE IF EXISTS deduped_aliases;
        DROP TABLE IF EXISTS collapsed_recs; DROP TABLE IF EXISTS final_recs;
        CREATE TABLE deduped_songs (
            rec_id INTEGER PRIMARY KEY, mbid TEXT NOT NULL, title TEXT NOT NULL,
            artist TEXT NOT NULL, artist_credit TEXT NOT NULL, artist_id INTEGER,
            rg_id INTEGER, rel_id INTEGER, album TEXT, year INTEGER, length_ms INTEGER,
            disc INTEGER, track_number INTEGER, isrc TEXT, language TEXT, popularity REAL NOT NULL
        );
        CREATE TABLE deduped_aliases (rec_id INTEGER NOT NULL, name TEXT NOT NULL);
        CREATE TABLE collapsed_recs (rec_id INTEGER PRIMARY KEY, winner_rec_id INTEGER NOT NULL);
        CREATE TABLE final_recs (song_id INTEGER PRIMARY KEY, rec_id INTEGER NOT NULL UNIQUE);
    """)
    song_sql = "INSERT INTO deduped_songs VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    col_sql = "INSERT INTO collapsed_recs VALUES(?, ?)"
    alias_sql = "INSERT INTO deduped_aliases VALUES(?, ?)"
    song_buf, col_buf, alias_buf = [], [], []
    cur_pair, winner, max_pop, extra_titles, group_recs = None, None, 0.0, set(), []

    def emit():
        if winner is None:
            return
        song_buf.append((*winner[:15], max_pop))
        w_id = winner[0]
        for rid in group_recs:
            col_buf.append((rid, w_id))
        for alt in sorted(extra_titles)[:6]:
            alias_buf.append((w_id, alt))
        if len(song_buf) >= BATCH:
            _flush_buf(staging, song_sql, song_buf)
            _flush_buf(staging, col_sql, col_buf)
            _flush_buf(staging, alias_sql, alias_buf)

    for row in staging.execute(
        "SELECT rec_id, mbid, title, artist, artist_credit, artist_id, rg_id, rel_id, album, "
        "year, length_ms, disc, track_number, isrc, language, popularity, a_fold, t_fold "
        "FROM candidates WHERE t_fold IS NOT NULL AND t_fold != '' "
        "ORDER BY a_fold ASC, t_fold ASC, album_rank DESC, clean_title DESC, "
        "(year IS NOT NULL) DESC, year ASC, (isrc IS NOT NULL) DESC, popularity DESC, rec_id ASC"
    ):
        pair = (row[16], row[17])
        if pair != cur_pair:
            emit()
            cur_pair, winner, max_pop, extra_titles, group_recs = pair, row[:16], row[15], set(), [row[0]]
        else:
            max_pop = max(max_pop, row[15])
            group_recs.append(row[0])
            if row[2] != winner[2]:
                extra_titles.add(row[2])
    emit()
    _flush_buf(staging, song_sql, song_buf)
    _flush_buf(staging, col_sql, col_buf)
    _flush_buf(staging, alias_sql, alias_buf)
    staging.executescript("""
        INSERT INTO deduped_aliases(rec_id, name)
        SELECT cr.winner_rec_id, ca.name FROM collapsed_recs cr JOIN cand_aliases ca ON ca.rec_id = cr.rec_id;
        CREATE INDEX IF NOT EXISTS da_rec ON deduped_aliases(rec_id);
        DROP TABLE IF EXISTS collapsed_recs;
    """)


def _merge_genres(rec_g, rg_g, art_g):
    merged = []
    for raw in (rec_g, rg_g, art_g):
        if not raw:
            continue
        for g in json.loads(raw):
            if g not in merged:
                merged.append(g)
                if len(merged) == 3:
                    return json.dumps(merged)
    return json.dumps(merged) if merged else None


def _publish_index(staging, final_path, limit, mb_snap, lb_snap, genres_snap, days):
    _collapse_candidates(staging)
    staging.execute(
        "INSERT INTO final_recs(rec_id) SELECT rec_id FROM deduped_songs "
        "ORDER BY popularity DESC, (isrc IS NOT NULL) DESC, (year IS NOT NULL) DESC, rec_id ASC LIMIT ?",
        (limit,),
    )
    building = final_path.with_name(final_path.name + ".building")
    guard_path(building)
    building.unlink(missing_ok=True)
    with closing(sqlite3.connect(building)) as out:
        out.executescript("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA temp_store=MEMORY;")
        out.executescript(SCHEMA)
        artist_map, album_map, artist_count, album_count = {}, {}, 0, 0
        art_buf, asearch_buf = [], []
        for mb_aid, mbid, name, sort_name, a_type, country, b_yr, e_yr, pop in staging.execute("""
            WITH needed AS (
                SELECT DISTINCT ds.artist_id AS aid FROM final_recs fr JOIN deduped_songs ds ON ds.rec_id=fr.rec_id WHERE ds.artist_id IS NOT NULL
                UNION
                SELECT DISTINCT ac.primary_artist_id AS aid FROM final_recs fr
                JOIN deduped_songs ds ON ds.rec_id=fr.rec_id JOIN release_groups rg ON rg.id=ds.rg_id
                JOIN artist_credits ac ON ac.id=rg.ac_id WHERE ac.primary_artist_id IS NOT NULL
            ),
            ap AS (
                SELECT ds.artist_id AS aid, SUM(ds.popularity) AS pop
                FROM final_recs fr JOIN deduped_songs ds ON ds.rec_id=fr.rec_id
                WHERE ds.artist_id IS NOT NULL GROUP BY ds.artist_id
            )
            SELECT ma.id, ma.mbid, ma.name, ma.sort_name, at.name, ac.code, ma.begin_year, ma.end_year, COALESCE(ap.pop, 0.0) AS pop
            FROM needed n JOIN mb_artists ma ON ma.id=n.aid
            LEFT JOIN artist_types at ON at.id=ma.type_id
            LEFT JOIN area_countries ac ON ac.area_id=ma.area_id
            LEFT JOIN ap ON ap.aid=ma.id
            ORDER BY pop DESC, ma.id ASC
        """):
            artist_count += 1
            artist_map[mb_aid] = artist_count
            art_buf.append((artist_count, mbid, name, sort_name, a_type, country, b_yr, e_yr, pop))
            asearch_buf.append((artist_count, fold_song(name), fold_song(sort_name), pop))
            if len(art_buf) >= BATCH:
                _flush_buf(out, "INSERT INTO artists VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)", art_buf)
                _flush_buf(out, "INSERT INTO artist_search VALUES(?, ?, ?, ?)", asearch_buf)
        _flush_buf(out, "INSERT INTO artists VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)", art_buf)
        _flush_buf(out, "INSERT INTO artist_search VALUES(?, ?, ?, ?)", asearch_buf)

        alb_buf = []
        for rg_id, mbid, title, alb_mb_aid, yr, r_type, trk_cnt in staging.execute("""
            SELECT rg.id, rg.mbid, rg.title, ac.primary_artist_id,
                   COALESCE(rgy.year, MIN(ds.year)), rpt.name,
                   COALESCE(NULLIF(MAX(rtc.track_count), 0), COUNT(*))
            FROM final_recs fr
            JOIN deduped_songs ds ON ds.rec_id=fr.rec_id
            JOIN release_groups rg ON rg.id=ds.rg_id
            LEFT JOIN artist_credits ac ON ac.id=rg.ac_id
            LEFT JOIN rg_years rgy ON rgy.rg_id=rg.id
            LEFT JOIN rg_primary_types rpt ON rpt.id=rg.primary_type
            LEFT JOIN rel_track_counts rtc ON rtc.rel_id=ds.rel_id
            GROUP BY rg.id
            ORDER BY rg.id ASC
        """):
            album_count += 1
            album_map[rg_id] = album_count
            alb_buf.append((album_count, mbid, title, artist_map.get(alb_mb_aid), yr, r_type, trk_cnt))
            if len(alb_buf) >= BATCH:
                _flush_buf(out, "INSERT INTO albums VALUES(?, ?, ?, ?, ?, ?, ?)", alb_buf)
        _flush_buf(out, "INSERT INTO albums VALUES(?, ?, ?, ?, ?, ?, ?)", alb_buf)

        alias_cur = staging.execute(
            "SELECT fr.song_id, da.name FROM final_recs fr JOIN deduped_aliases da ON da.rec_id=fr.rec_id ORDER BY fr.song_id ASC"
        )
        next_alias = next(alias_cur, None)
        song_rows, at_rows, name_rows, song_count, name_count = [], [], [], 0, 0
        for row in staging.execute("""
            SELECT fr.song_id, ds.mbid, ds.title, ds.artist, ds.artist_credit, ds.artist_id,
                   ds.rg_id, ds.album, ds.year, ds.length_ms, ds.disc, ds.track_number,
                   ds.isrc, ds.language, ds.popularity,
                   etg_rec.genres, etg_rg.genres, etg_art.genres
            FROM final_recs fr
            JOIN deduped_songs ds ON ds.rec_id=fr.rec_id
            LEFT JOIN entity_top_genres etg_rec ON etg_rec.kind=1 AND etg_rec.entity_id=ds.rec_id
            LEFT JOIN entity_top_genres etg_rg ON etg_rg.kind=2 AND etg_rg.entity_id=ds.rg_id
            LEFT JOIN entity_top_genres etg_art ON etg_art.kind=3 AND etg_art.entity_id=ds.artist_id
            ORDER BY fr.song_id ASC
        """):
            sid = row[0]
            aliases = []
            while next_alias is not None and next_alias[0] < sid:
                next_alias = next(alias_cur, None)
            while next_alias is not None and next_alias[0] == sid:
                if next_alias[1] not in aliases and len(aliases) < 8:
                    aliases.append(next_alias[1])
                next_alias = next(alias_cur, None)
            out_aid, out_alid = artist_map.get(row[5]), album_map.get(row[6])
            genres_json = _merge_genres(row[15], row[16], row[17])
            song_count += 1
            song_rows.append((
                sid, row[1], row[2], row[3], row[4], out_aid, row[7], out_alid,
                row[8], row[9], row[10], row[11], row[12], row[13], genres_json, row[14],
            ))
            if out_alid is not None:
                at_rows.append((out_alid, sid, row[10] or 1, row[11] or 0))
            n_rows = song_name_rows(sid, row[2], row[3], row[4], row[14], aliases)
            name_rows.extend(n_rows)
            name_count += len(n_rows)
            if len(song_rows) >= BATCH:
                _flush_buf(out, "INSERT INTO songs VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", song_rows)
                _flush_buf(out, "INSERT INTO album_tracks VALUES(?, ?, ?, ?)", at_rows)
                _flush_buf(out, "INSERT INTO names(song_id, artist_folded, title_folded, combined_folded, kind, weight, popularity) VALUES(?, ?, ?, ?, ?, ?, ?)", name_rows)
        _flush_buf(out, "INSERT INTO songs VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", song_rows)
        _flush_buf(out, "INSERT INTO album_tracks VALUES(?, ?, ?, ?)", at_rows)
        _flush_buf(out, "INSERT INTO names(song_id, artist_folded, title_folded, combined_folded, kind, weight, popularity) VALUES(?, ?, ?, ?, ?, ?, ?)", name_rows)
        out.executescript(INDEX_AND_FTS_SQL)
        state = {
            "ready": "1", "schema_version": "2", "last_run": datetime.now(timezone.utc).isoformat(),
            "last_error": "", "song_count": str(song_count), "name_count": str(name_count),
            "artist_count": str(artist_count), "album_count": str(album_count),
            "limit": str(limit), "days": str(days), "mb_snapshot": mb_snap,
            "lb_snapshot": lb_snap, "genres_snapshot": genres_snap,
        }
        out.executemany("INSERT OR REPLACE INTO build_state VALUES(?, ?)", state.items())
        out.execute("PRAGMA journal_mode=DELETE")
        out.execute("PRAGMA optimize")
        out.commit()
    for suffix in ("-wal", "-shm"):
        final_path.with_name(final_path.name + suffix).unlink(missing_ok=True)
    os.replace(building, final_path)
    return song_count, name_count, artist_count, album_count


def _stage_get(db, key):
    row = db.execute("SELECT value FROM build_state WHERE key=?", (key,)).fetchone()
    return row[0] if row else None


def build_index(
    *, state_dir, cache_dir, limit=DEFAULT_LIMIT, days=DEFAULT_DAYS, mb_dump=None, mb_derived_dump=None,
    lb_dump=None, deezer_chart=None, mb_base_url=MB_BASE, lb_base_url=LB_BASE, opener=None,
    night_window=False, force=False, clean_cache=False, no_genres=False, min_lb_bytes=MIN_LB_BYTES, clock=None,
):
    state_dir, cache_dir = Path(state_dir), Path(cache_dir)
    final_path = state_dir / ".song-index.sqlite3"
    guard_path(final_path)
    state_dir.mkdir(parents=True, exist_ok=True)
    cache_dir.mkdir(parents=True, exist_ok=True)
    check_window = (lambda: night_window_open(clock())) if (night_window and clock) else (night_window_open if night_window else None)
    if check_window and not check_window():
        return {"status": "window_closed"}
    http_opener = opener or urllib.request.build_opener()
    mb_is_remote = mb_dump is None
    if mb_is_remote:
        mb_snap, mb_url, mb_sha = resolve_mb_snapshot(mb_base_url, http_opener)
        mb_dump = download_file(mb_url, cache_dir / f"mbdump-{mb_snap}.tar.bz2", mb_sha, opener=http_opener)
    else:
        mb_snap = Path(mb_dump).name
    if no_genres:
        mb_derived_dump, genres_snap = None, "none"
    elif mb_derived_dump is not None:
        genres_snap = Path(mb_derived_dump).name
    elif mb_is_remote:
        d_url, d_sha, _ = resolve_mb_derived(mb_base_url, mb_snap, http_opener)
        mb_derived_dump = download_file(d_url, cache_dir / f"mbdump-derived-{mb_snap}.tar.bz2", d_sha, opener=http_opener)
        genres_snap = f"{mb_snap}:derived"
    else:
        genres_snap = "none"
    lb_items = None
    if lb_dump is not None:
        lb_snap = f"local:{Path(lb_dump).name}:{days}"
    elif lb_base_url:
        lb_items = resolve_lb_incremental_dumps(lb_base_url, http_opener, days=days, min_bytes=min_lb_bytes)
        lb_snap = f"inc:{lb_items[0]['dump']}:{len(lb_items)}:{days}"
    else:
        lb_snap = "none"
    if not force and final_path.is_file():
        with closing(sqlite3.connect(final_path.resolve().as_uri() + "?mode=ro", uri=True)) as existing:
            cur = dict(existing.execute("SELECT key, value FROM build_state"))
            if (cur.get("ready") == "1" and cur.get("schema_version") == "2" and cur.get("mb_snapshot") == mb_snap
                    and cur.get("lb_snapshot") == lb_snap and cur.get("genres_snapshot") == genres_snap
                    and cur.get("limit") == str(limit) and cur.get("days") == str(days)):
                return {"status": "up_to_date", "songs": int(cur.get("song_count", 0))}
    chart_artists, chart_songs = load_deezer_chart(deezer_chart or (state_dir / ".deezer-chart.json"))
    staging_path = cache_dir / "staging.sqlite3"
    signals_path = cache_dir / "signals.bin"
    guard_path(staging_path)
    with closing(sqlite3.connect(staging_path)) as staging:
        staging.executescript("PRAGMA synchronous=NORMAL; PRAGMA temp_store=MEMORY;")
        has_bs = staging.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='build_state'").fetchone()
        if not has_bs or _stage_get(staging, "schema_version") != "2":
            for (tbl,) in staging.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").fetchall():
                staging.execute(f'DROP TABLE IF EXISTS "{tbl}"')
            staging.commit()
        staging.executescript(STAGING_SCHEMA)
        same = (
            not force and _stage_get(staging, "schema_version") == "2" and _stage_get(staging, "mb_snapshot") == mb_snap
            and _stage_get(staging, "lb_snapshot") == lb_snap and _stage_get(staging, "genres_snapshot") == genres_snap
            and _stage_get(staging, "limit") == str(limit) and _stage_get(staging, "days") == str(days)
        )
        stage = _stage_get(staging, "stage") if same else None
        if not same:
            staging.execute("DELETE FROM lb_done")
            staging.executemany("INSERT OR REPLACE INTO build_state VALUES(?, ?)", [
                ("schema_version", "2"), ("mb_snapshot", mb_snap), ("lb_snapshot", lb_snap),
                ("genres_snapshot", genres_snap), ("limit", str(limit)), ("days", str(days)), ("stage", "init"),
            ])
            staging.commit()
        try:
            steps = [
                ("lb_loaded", lambda: _lb.load_listenbrainz(
                    staging, common=_common, lb_dump=lb_dump, lb_base_url=lb_base_url, lb_items=lb_items,
                    cache_dir=cache_dir, opener=http_opener, days=days, min_bytes=min_lb_bytes, check_window=check_window,
                )),
                ("mb_signals_loaded", lambda: _mb.scan_mb_signals(staging, mb_dump, signals_path, _common, check_window)),
                ("mb_candidates_selected", lambda: _mb.select_mb_candidates(
                    staging, mb_dump, signals_path, limit, chart_artists, chart_songs, _common, check_window,
                )),
                ("mb_enriched", lambda: _mb.enrich_mb_candidates(staging, mb_dump, _common, check_window)),
                ("mb_genres_loaded", lambda: _mb.load_mb_genres(staging, None if no_genres else mb_derived_dump, _common, check_window)),
            ]
            done = {
                "lb_loaded": 1, "mb_signals_loaded": 2, "mb_candidates_selected": 3,
                "mb_enriched": 4, "mb_genres_loaded": 5, "published": 6,
            }.get(stage, 0)
            for idx, (label, fn) in enumerate(steps, 1):
                if done < idx:
                    fn()
                    staging.execute("INSERT OR REPLACE INTO build_state VALUES('stage', ?)", (label,))
                    staging.commit()
        except NightWindowClosed:
            staging.rollback()
            return {"status": "paused_at_window"}
        songs, names, artists, albums = _publish_index(staging, final_path, limit, mb_snap, lb_snap, genres_snap, days)
        staging.execute("INSERT OR REPLACE INTO build_state VALUES('stage', 'published')")
        staging.commit()
    if clean_cache:
        shutil.rmtree(cache_dir, ignore_errors=True)
    return {"status": "built", "songs": songs, "names": names, "artists": artists, "albums": albums}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for flag, kw in [
        ("--config", dict(type=Path, default=Path("/etc/familyhub-music-web/config.json"))),
        ("--state-dir", dict(type=Path)), ("--cache-dir", dict(type=Path)),
        ("--limit", dict(type=int, default=DEFAULT_LIMIT)), ("--days", dict(type=int, default=DEFAULT_DAYS)),
        ("--mb-dump", dict(type=Path)), ("--mb-derived-dump", dict(type=Path)), ("--lb-dump", dict(type=Path)),
        ("--deezer-chart", dict(type=Path)), ("--mb-base-url", dict(default=MB_BASE)),
        ("--lb-base-url", dict(default=LB_BASE)), ("--no-genres", dict(action="store_true")),
        ("--night-window", dict(action="store_true")), ("--force", dict(action="store_true")),
        ("--skip-priority", dict(action="store_true")), ("--clean-cache", dict(action="store_true")),
    ]:
        parser.add_argument(flag, **kw)
    args = parser.parse_args()
    if args.limit < 1 or args.days < 1:
        parser.error("--limit and --days must be positive")
    state_dir = args.state_dir or Path((cfg := json.loads(args.config.read_text(encoding="utf-8"))).get("STATE_DIR") or cfg["WORKSPACE"])
    if not args.skip_priority:
        lower_priority()
    print(json.dumps(build_index(
        state_dir=state_dir, cache_dir=args.cache_dir or (state_dir / ".song-index-cache"),
        limit=args.limit, days=args.days, mb_dump=args.mb_dump, mb_derived_dump=args.mb_derived_dump,
        lb_dump=args.lb_dump, deezer_chart=args.deezer_chart, mb_base_url=args.mb_base_url,
        lb_base_url=args.lb_base_url, no_genres=args.no_genres, night_window=args.night_window,
        force=args.force, clean_cache=args.clean_cache,
    )))


if __name__ == "__main__":
    main()
