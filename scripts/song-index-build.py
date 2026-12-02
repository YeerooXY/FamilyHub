"""Build the local popular-recordings SQLite index from MusicBrainz and ListenBrainz dumps."""
import argparse
from contextlib import closing
import ctypes
from datetime import datetime, timezone
import heapq
import importlib.util
import json
import math
import os
from pathlib import Path
import platform
import re
import shutil
import sqlite3
import sys
import urllib.request
from zoneinfo import ZoneInfo


def _load_common():
    path = Path(__file__).resolve().with_name("song-index-common.py")
    spec = importlib.util.spec_from_file_location("song_index_common", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


_common = _load_common()
INDEX_AND_FTS_SQL = _common.INDEX_AND_FTS_SQL
SCHEMA = _common.SCHEMA
core_title = _common.core_title
download_file = _common.download_file
first_artist = _common.first_artist
fold_song = _common.fold_song
guard_path = _common.guard_path
iter_archive_files = _common.iter_archive_files
resolve_lb_snapshot = _common.resolve_lb_snapshot
resolve_mb_snapshot = _common.resolve_mb_snapshot
song_name_rows = _common.song_name_rows

MB_BASE = "https://data.metabrainz.org/pub/musicbrainz/data/fullexport/"
LB_BASE = "https://data.metabrainz.org/pub/musicbrainz/listenbrainz/fullexport/"
DEFAULT_LIMIT = 4_000_000
BATCH = 10_000
ISRC_RE = re.compile(r"^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$")
MBID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)
STAGING_SCHEMA = """
CREATE TABLE IF NOT EXISTS build_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS lb_pop (mbid TEXT PRIMARY KEY, score REAL NOT NULL);
CREATE TABLE IF NOT EXISTS artist_credits (id INTEGER PRIMARY KEY, name TEXT NOT NULL, primary_artist TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS candidates (
    rec_id INTEGER PRIMARY KEY, mbid TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
    artist TEXT NOT NULL, artist_credit TEXT NOT NULL, ac_id INTEGER NOT NULL,
    length_ms INTEGER, popularity REAL NOT NULL, isrc TEXT, album TEXT, year INTEGER
);
"""


class NightWindowClosed(Exception):
    pass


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


def unescape_pg(value):
    if value == r"\N":
        return None
    if "\\" not in value:
        return value
    return value.replace(r"\t", "\t").replace(r"\n", "\n").replace(r"\r", "\r").replace(r"\\", "\\")


def pg_int(value):
    return int(value) if value and value != r"\N" and re.fullmatch(r"-?[0-9]+", value) else None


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


def _check_window(check_window, idx):
    if check_window and idx % 100_000 == 0 and not check_window():
        raise NightWindowClosed()


def _is_lb_pop_member(name):
    low = name.lower()
    if low.endswith((".sql", ".json", ".md", ".txt", ".asc")) or any(s in low for s in ("artist", "release", "schema", "index", "user_")):
        return False
    return bool(re.search(r"(?:top_recording|recording.*popular|popular.*recording|^popularity)", low))


def _load_listenbrainz(staging, lb_dump, check_window):
    staging.execute("DELETE FROM lb_pop")
    if not lb_dump:
        return
    sql = "INSERT INTO lb_pop(mbid, score) VALUES(?, ?) ON CONFLICT(mbid) DO UPDATE SET score=max(lb_pop.score, excluded.score)"
    batch = []
    for _, lines in iter_archive_files(lb_dump, _is_lb_pop_member):
        hdr = None
        for idx, line in enumerate(lines, 1):
            _check_window(check_window, idx)
            stripped = line.rstrip("\r\n")
            if not stripped or stripped.startswith(("--", "\\.")):
                continue
            cols = stripped.split("," if ("\t" not in stripped and "," in stripped) else "\t")
            if idx == 1 and "recording_mbid" in cols:
                hdr = {name.strip(): pos for pos, name in enumerate(cols)}
                continue
            if hdr:
                mbid = cols[hdr["recording_mbid"]].strip().lower()
                listens = int(cols[hdr["total_listen_count"]] or 0) if "total_listen_count" in hdr else 0
                users = int(cols[hdr["total_user_count"]] or 0) if "total_user_count" in hdr else 0
            elif len(cols) >= 4 and MBID_RE.fullmatch(cols[1].strip()):
                mbid, listens, users = cols[1].strip().lower(), pg_int(cols[2]) or 0, pg_int(cols[3]) or 0
            elif len(cols) >= 3 and MBID_RE.fullmatch(cols[0].strip()):
                mbid, listens, users = cols[0].strip().lower(), pg_int(cols[1]) or 0, pg_int(cols[2]) or 0
            else:
                continue
            if MBID_RE.fullmatch(mbid):
                batch.append((mbid, users * 10.0 + math.log1p(max(0, listens)) * 5.0))
                if len(batch) >= BATCH:
                    staging.executemany(sql, batch)
                    batch.clear()
    if batch:
        staging.executemany(sql, batch)


def _load_recordings(staging, mb_dump, limit, chart_artists, chart_songs, check_window):
    staging.executescript("DELETE FROM artist_credits; DELETE FROM candidates;")
    credits, primary, heap, pending, cap = {}, {}, [], [], max(limit * 2, limit + 1000)

    def flush():
        if not pending:
            return
        scores = {}
        for start in range(0, len(pending), 900):
            chunk = [row[1] for row in pending[start : start + 900]]
            scores.update(staging.execute(f"SELECT mbid, score FROM lb_pop WHERE mbid IN ({','.join('?' for _ in chunk)})", chunk))
        for rec_id, mbid, title, ac_id, length_ms in pending:
            ac_name = credits.get(ac_id, "")
            p_name = primary.get(ac_id) or first_artist(ac_name)
            a_fold, t_fold = fold_song(p_name), fold_song(core_title(title, p_name))
            score = scores.get(mbid, 0.0) + (5000.0 if (a_fold, t_fold) in chart_songs else 50.0 if a_fold in chart_artists else 0.0)
            item = (score, -rec_id, rec_id, mbid, title, p_name or ac_name, ac_name or p_name, ac_id, length_ms)
            if len(heap) < cap:
                heapq.heappush(heap, item)
            elif item > heap[0]:
                heapq.heapreplace(heap, item)
        pending.clear()

    for base, lines in iter_archive_files(mb_dump, lambda n: n in {"artist_credit", "artist_credit_name", "recording"}):
        for idx, line in enumerate(lines, 1):
            _check_window(check_window, idx)
            cols = line.rstrip("\r\n").split("\t")
            if base == "artist_credit" and len(cols) >= 2 and (ac_id := pg_int(cols[0])) is not None and (name := unescape_pg(cols[1])):
                credits[ac_id] = name
            elif base == "artist_credit_name" and len(cols) >= 4 and (ac_id := pg_int(cols[0])) is not None and pg_int(cols[1]) == 0 and (name := unescape_pg(cols[3])):
                primary[ac_id] = name
            elif base == "recording" and len(cols) >= 9 and cols[8] != "t":
                rec_id, mbid, title, ac_id, length_ms = pg_int(cols[0]), (unescape_pg(cols[1]) or "").lower(), unescape_pg(cols[2]), pg_int(cols[3]), pg_int(cols[4])
                if rec_id is not None and MBID_RE.fullmatch(mbid) and title and fold_song(title) and ac_id is not None:
                    pending.append((rec_id, mbid, title, ac_id, length_ms if length_ms and length_ms > 0 else None))
                    if len(pending) >= 500:
                        flush()
    flush()
    staging.executemany(
        "INSERT INTO artist_credits(id, name, primary_artist) VALUES(?, ?, ?)",
        ((ac_id, name, primary.get(ac_id) or first_artist(name)) for ac_id, name in credits.items()),
    )
    staging.executemany(
        "INSERT INTO candidates(rec_id, mbid, title, artist, artist_credit, ac_id, length_ms, popularity) VALUES(?, ?, ?, ?, ?, ?, ?, ?)",
        ((r[2], r[3], r[4], r[5], r[6], r[7], r[8], r[0]) for r in heap),
    )


def _enrich_candidates(staging, mb_dump, check_window):
    staging.executescript("""
        DROP TABLE IF EXISTS isrcs; DROP TABLE IF EXISTS cand_aliases; DROP TABLE IF EXISTS release_groups;
        DROP TABLE IF EXISTS releases; DROP TABLE IF EXISTS rel_years; DROP TABLE IF EXISTS media; DROP TABLE IF EXISTS cand_tracks;
        CREATE TABLE isrcs (rec_id INTEGER PRIMARY KEY, isrc TEXT NOT NULL);
        CREATE TABLE cand_aliases (rec_id INTEGER NOT NULL, name TEXT NOT NULL, UNIQUE(rec_id, name));
        CREATE TABLE release_groups (id INTEGER PRIMARY KEY, rg_type INTEGER);
        CREATE TABLE releases (id INTEGER PRIMARY KEY, name TEXT NOT NULL, rg_id INTEGER, status INTEGER);
        CREATE TABLE rel_years (rel_id INTEGER PRIMARY KEY, year INTEGER NOT NULL);
        CREATE TABLE media (id INTEGER PRIMARY KEY, rel_id INTEGER NOT NULL);
        CREATE TABLE cand_tracks (rec_id INTEGER NOT NULL, med_id INTEGER NOT NULL);""")
    kept_ids = {row[0] for row in staging.execute("SELECT rec_id FROM candidates")}
    if not kept_ids:
        return
    staging.execute("""UPDATE candidates SET
        artist_credit = COALESCE((SELECT name FROM artist_credits WHERE id=candidates.ac_id), artist_credit),
        artist = COALESCE((SELECT primary_artist FROM artist_credits WHERE id=candidates.ac_id), artist)
        WHERE artist_credit = '' OR artist = ''""")
    sqls = {
        "isrc": "INSERT OR IGNORE INTO isrcs(rec_id, isrc) VALUES(?, ?)",
        "recording_alias": "INSERT OR IGNORE INTO cand_aliases(rec_id, name) VALUES(?, ?)",
        "release_group": "INSERT OR IGNORE INTO release_groups(id, rg_type) VALUES(?, ?)",
        "release": "INSERT OR IGNORE INTO releases(id, name, rg_id, status) VALUES(?, ?, ?, ?)",
        "release_country": "INSERT INTO rel_years(rel_id, year) VALUES(?, ?) ON CONFLICT(rel_id) DO UPDATE SET year=min(rel_years.year, excluded.year)",
        "medium": "INSERT OR IGNORE INTO media(id, rel_id) VALUES(?, ?)",
        "track": "INSERT INTO cand_tracks(rec_id, med_id) VALUES(?, ?)",
    }
    for base, lines in iter_archive_files(mb_dump, lambda n: n in sqls):
        buf = []
        for idx, line in enumerate(lines, 1):
            _check_window(check_window, idx)
            cols, row = line.rstrip("\r\n").split("\t"), None
            if base == "isrc" and len(cols) >= 3 and (rec_id := pg_int(cols[1])) in kept_ids and ISRC_RE.fullmatch(code := (unescape_pg(cols[2]) or "").strip().upper()):
                row = (rec_id, code)
            elif base == "recording_alias" and len(cols) >= 3 and (rec_id := pg_int(cols[1])) in kept_ids and (name := unescape_pg(cols[2])) and fold_song(name):
                row = (rec_id, name.strip())
            elif base == "release_group" and len(cols) >= 5 and (rg_id := pg_int(cols[0])) is not None:
                row = (rg_id, pg_int(cols[4]))
            elif base == "release" and len(cols) >= 6 and (rel_id := pg_int(cols[0])) is not None and (name := unescape_pg(cols[2])):
                row = (rel_id, name, pg_int(cols[4]), pg_int(cols[5]))
            elif base == "release_country" and len(cols) >= 3 and (rel_id := pg_int(cols[0])) is not None and (yr := pg_int(cols[2])) and 1850 <= yr <= 2100:
                row = (rel_id, yr)
            elif base == "medium" and len(cols) >= 2 and (med_id := pg_int(cols[0])) is not None and (rel_id := pg_int(cols[1])) is not None:
                row = (med_id, rel_id)
            elif base == "track" and len(cols) >= 4 and (rec_id := pg_int(cols[2])) in kept_ids and (med_id := pg_int(cols[3])) is not None:
                row = (rec_id, med_id)
            if row is not None:
                buf.append(row)
                if len(buf) >= BATCH:
                    staging.executemany(sqls[base], buf)
                    buf.clear()
        if buf:
            staging.executemany(sqls[base], buf)
    staging.executescript("""
        CREATE INDEX IF NOT EXISTS ct_rec ON cand_tracks(rec_id); CREATE INDEX IF NOT EXISTS ct_med ON cand_tracks(med_id);
        UPDATE candidates SET isrc = (SELECT isrc FROM isrcs WHERE isrcs.rec_id=candidates.rec_id),
            popularity = popularity + CASE WHEN EXISTS (SELECT 1 FROM isrcs WHERE isrcs.rec_id=candidates.rec_id) THEN 2.0 ELSE 0.0 END;
        DROP TABLE IF EXISTS cand_best_rel;
        CREATE TABLE cand_best_rel AS
        SELECT ct.rec_id AS rec_id, count(DISTINCT m.rel_id) AS rel_count, min(ry.year) AS min_year,
               (SELECT r2.name FROM cand_tracks ct2 JOIN media m2 ON m2.id=ct2.med_id JOIN releases r2 ON r2.id=m2.rel_id
                LEFT JOIN release_groups rg2 ON rg2.id=r2.rg_id LEFT JOIN rel_years ry2 ON ry2.rel_id=r2.id
                WHERE ct2.rec_id=ct.rec_id ORDER BY (rg2.rg_type = 1) DESC, (r2.status = 1) DESC, (ry2.year IS NULL), ry2.year ASC, r2.id ASC LIMIT 1) AS best_album
        FROM cand_tracks ct JOIN media m ON m.id=ct.med_id LEFT JOIN rel_years ry ON ry.rel_id=m.rel_id GROUP BY ct.rec_id;
        CREATE INDEX IF NOT EXISTS cbr_rec ON cand_best_rel(rec_id);
        UPDATE candidates SET album = (SELECT best_album FROM cand_best_rel WHERE cand_best_rel.rec_id=candidates.rec_id),
            year = (SELECT min_year FROM cand_best_rel WHERE cand_best_rel.rec_id=candidates.rec_id),
            popularity = popularity + min(COALESCE((SELECT rel_count FROM cand_best_rel WHERE cand_best_rel.rec_id=candidates.rec_id), 0), 50) * 0.25;""")


def _flush_out(out, song_rows, name_rows):
    if not song_rows:
        return
    out.executemany(
        "INSERT INTO songs(id, mbid, title, artist, artist_credit, album, year, length_ms, isrc, popularity) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        song_rows,
    )
    out.executemany(
        "INSERT INTO names(song_id, artist_folded, title_folded, combined_folded, kind, weight, popularity) VALUES(?, ?, ?, ?, ?, ?, ?)",
        name_rows,
    )
    song_rows.clear()
    name_rows.clear()


def _publish_index(staging, final_path, limit, mb_snap, lb_snap):
    aliases_by_rec = {}
    for rec_id, name in staging.execute("SELECT rec_id, name FROM cand_aliases"):
        if len(bucket := aliases_by_rec.setdefault(rec_id, [])) < 4:
            bucket.append(name)
    building = final_path.with_name(final_path.name + ".building")
    guard_path(building)
    building.unlink(missing_ok=True)
    with closing(sqlite3.connect(building)) as out:
        out.executescript("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA temp_store=MEMORY;")
        out.executescript(SCHEMA)
        seen_pairs, song_rows, name_rows, song_id, name_count = set(), [], [], 0, 0
        query = (
            "SELECT rec_id, mbid, title, artist, artist_credit, album, year, length_ms, isrc, popularity "
            "FROM candidates ORDER BY popularity DESC, (isrc IS NOT NULL) DESC, (year IS NOT NULL) DESC, rec_id ASC"
        )
        for rec_id, mbid, title, artist, artist_credit, album, year, length_ms, isrc, pop in staging.execute(query):
            pair = (fold_song(artist or artist_credit), fold_song(core_title(title, artist or artist_credit)))
            if not pair[1] or pair in seen_pairs:
                continue
            seen_pairs.add(pair)
            song_id += 1
            song_rows.append((song_id, mbid, title, artist, artist_credit, album, year, length_ms, isrc, pop))
            rows = song_name_rows(song_id, title, artist, artist_credit, pop, aliases_by_rec.get(rec_id, ()))
            name_rows.extend(rows)
            name_count += len(rows)
            if len(song_rows) >= BATCH:
                _flush_out(out, song_rows, name_rows)
            if song_id >= limit:
                break
        _flush_out(out, song_rows, name_rows)
        out.executescript(INDEX_AND_FTS_SQL)
        state = {
            "ready": "1", "last_run": datetime.now(timezone.utc).isoformat(), "last_error": "",
            "song_count": str(song_id), "name_count": str(name_count), "limit": str(limit),
            "mb_snapshot": mb_snap, "lb_snapshot": lb_snap,
        }
        out.executemany("INSERT OR REPLACE INTO build_state VALUES(?, ?)", state.items())
        out.execute("PRAGMA journal_mode=DELETE")
        out.execute("PRAGMA optimize")
        out.commit()
    for suffix in ("-wal", "-shm"):
        final_path.with_name(final_path.name + suffix).unlink(missing_ok=True)
    os.replace(building, final_path)
    return song_id, name_count


def _stage_get(db, key):
    row = db.execute("SELECT value FROM build_state WHERE key=?", (key,)).fetchone()
    return row[0] if row else None


def build_index(*, state_dir, cache_dir, limit=DEFAULT_LIMIT, mb_dump=None, lb_dump=None, deezer_chart=None,
                mb_base_url=MB_BASE, lb_base_url=LB_BASE, opener=None, night_window=False, force=False, clean_cache=False, clock=None):
    state_dir, cache_dir = Path(state_dir), Path(cache_dir)
    final_path = state_dir / ".song-index.sqlite3"
    guard_path(final_path)
    state_dir.mkdir(parents=True, exist_ok=True)
    cache_dir.mkdir(parents=True, exist_ok=True)
    check_window = (lambda: night_window_open(clock())) if (night_window and clock) else (night_window_open if night_window else None)
    if check_window and not check_window():
        return {"status": "window_closed"}
    http_opener = opener or urllib.request.build_opener()
    if mb_dump is None:
        mb_snap, mb_url, mb_sha = resolve_mb_snapshot(mb_base_url, http_opener)
        mb_dump = download_file(mb_url, cache_dir / f"mbdump-{mb_snap}.tar.bz2", mb_sha, opener=http_opener)
    else:
        mb_snap = Path(mb_dump).name
    if lb_dump is None and lb_base_url:
        lb_snap, lb_url, lb_sha = resolve_lb_snapshot(lb_base_url, http_opener)
        lb_dump = download_file(lb_url, cache_dir / f"lb-{lb_snap}-{Path(lb_url).name}", lb_sha, opener=http_opener)
    else:
        lb_snap = Path(lb_dump).name if lb_dump else "none"
    if not force and final_path.is_file():
        with closing(sqlite3.connect(final_path.resolve().as_uri() + "?mode=ro", uri=True)) as existing:
            cur = dict(existing.execute("SELECT key, value FROM build_state"))
            if cur.get("ready") == "1" and cur.get("mb_snapshot") == mb_snap and cur.get("lb_snapshot") == lb_snap and cur.get("limit") == str(limit):
                return {"status": "up_to_date", "songs": int(cur.get("song_count", 0))}
    chart_artists, chart_songs = load_deezer_chart(deezer_chart or (state_dir / ".deezer-chart.json"))
    staging_path = cache_dir / "staging.sqlite3"
    guard_path(staging_path)
    with closing(sqlite3.connect(staging_path)) as staging:
        staging.executescript("PRAGMA synchronous=NORMAL; PRAGMA temp_store=MEMORY;")
        staging.executescript(STAGING_SCHEMA)
        same = not force and _stage_get(staging, "mb_snapshot") == mb_snap and _stage_get(staging, "lb_snapshot") == lb_snap and _stage_get(staging, "limit") == str(limit)
        stage = _stage_get(staging, "stage") if same else None
        if not same:
            staging.executemany("INSERT OR REPLACE INTO build_state VALUES(?, ?)", [("mb_snapshot", mb_snap), ("lb_snapshot", lb_snap), ("limit", str(limit)), ("stage", "init")])
            staging.commit()
        try:
            steps = [
                ("lb_loaded", lambda: _load_listenbrainz(staging, lb_dump, check_window)),
                ("mb_recordings_loaded", lambda: _load_recordings(staging, mb_dump, limit, chart_artists, chart_songs, check_window)),
                ("mb_enriched", lambda: _enrich_candidates(staging, mb_dump, check_window)),
            ]
            done = {"lb_loaded": 1, "mb_recordings_loaded": 2, "mb_enriched": 3, "published": 4}.get(stage, 0)
            for idx, (label, fn) in enumerate(steps, 1):
                if done < idx:
                    fn()
                    staging.execute("INSERT OR REPLACE INTO build_state VALUES('stage', ?)", (label,))
                    staging.commit()
        except NightWindowClosed:
            staging.rollback()
            return {"status": "paused_at_window"}
        songs, names = _publish_index(staging, final_path, limit, mb_snap, lb_snap)
        staging.execute("INSERT OR REPLACE INTO build_state VALUES('stage', 'published')")
        staging.commit()
    if clean_cache:
        shutil.rmtree(cache_dir, ignore_errors=True)
    return {"status": "built", "songs": songs, "names": names}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for flag, kw in [
        ("--config", dict(type=Path, default=Path("/etc/familyhub-music-web/config.json"))),
        ("--state-dir", dict(type=Path)), ("--cache-dir", dict(type=Path)),
        ("--limit", dict(type=int, default=DEFAULT_LIMIT)), ("--mb-dump", dict(type=Path)),
        ("--lb-dump", dict(type=Path)), ("--deezer-chart", dict(type=Path)),
        ("--mb-base-url", dict(default=MB_BASE)), ("--lb-base-url", dict(default=LB_BASE)),
        ("--night-window", dict(action="store_true")), ("--force", dict(action="store_true")),
        ("--skip-priority", dict(action="store_true")), ("--clean-cache", dict(action="store_true")),
    ]:
        parser.add_argument(flag, **kw)
    args = parser.parse_args()
    if args.limit < 1:
        parser.error("--limit must be positive")
    state_dir = args.state_dir or Path((cfg := json.loads(args.config.read_text(encoding="utf-8"))).get("STATE_DIR") or cfg["WORKSPACE"])
    if not args.skip_priority:
        lower_priority()
    print(json.dumps(build_index(
        state_dir=state_dir, cache_dir=args.cache_dir or (state_dir / ".song-index-cache"), limit=args.limit,
        mb_dump=args.mb_dump, lb_dump=args.lb_dump, deezer_chart=args.deezer_chart, mb_base_url=args.mb_base_url,
        lb_base_url=args.lb_base_url, night_window=args.night_window, force=args.force, clean_cache=args.clean_cache,
    )))


if __name__ == "__main__":
    main()
