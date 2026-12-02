"""MusicBrainz core and derived dump stages: signal scan, candidate selection, enrichment, and genres."""
import heapq
import importlib.util
import json
from pathlib import Path


def _load_parsers():
    path = Path(__file__).resolve().with_name("song-index-mb-parsers.py")
    spec = importlib.util.spec_from_file_location("song_index_mb_parsers", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


_p = _load_parsers()
CompactSignalArray = _p.CompactSignalArray
parse_artist_credit_name_row = _p.parse_artist_credit_name_row
parse_artist_credit_row = _p.parse_artist_credit_row
parse_artist_row = _p.parse_artist_row
parse_entity_tag_row = _p.parse_entity_tag_row
parse_genre_row = _p.parse_genre_row
parse_iso_3166_1_row = _p.parse_iso_3166_1_row
parse_isrc_row = _p.parse_isrc_row
parse_l_recording_work_row = _p.parse_l_recording_work_row
parse_language_row = _p.parse_language_row
parse_lookup_name_row = _p.parse_lookup_name_row
parse_medium_row = _p.parse_medium_row
parse_recording_alias_row = _p.parse_recording_alias_row
parse_recording_row = _p.parse_recording_row
parse_release_country_row = _p.parse_release_country_row
parse_release_group_row = _p.parse_release_group_row
parse_release_row = _p.parse_release_row
parse_release_unknown_country_row = _p.parse_release_unknown_country_row
parse_rg_secondary_row = _p.parse_rg_secondary_row
parse_tag_row = _p.parse_tag_row
parse_track_row = _p.parse_track_row
parse_work_language_row = _p.parse_work_language_row

BATCH = 10_000


def _flush_buf(staging, sql, buf):
    if buf:
        staging.executemany(sql, buf)
        buf.clear()


def scan_mb_signals(staging, mb_dump, signals_path, common, check_window):
    staging.executescript(
        "DELETE FROM artist_credits; DELETE FROM artist_types; DELETE FROM area_countries; "
        "DELETE FROM languages; DELETE FROM rg_primary_types; DELETE FROM rg_secondary_types; DELETE FROM genres;"
    )
    signals = CompactSignalArray()
    sqls = {
        "artist_credit": (
            "INSERT INTO artist_credits(id, name, primary_artist, primary_artist_id) VALUES(?, ?, '', NULL) "
            "ON CONFLICT(id) DO UPDATE SET name=excluded.name"
        ),
        "artist_credit_name": (
            "INSERT INTO artist_credits(id, name, primary_artist, primary_artist_id) VALUES(?, '', ?, ?) "
            "ON CONFLICT(id) DO UPDATE SET primary_artist=excluded.primary_artist, primary_artist_id=excluded.primary_artist_id"
        ),
        "artist_type": "INSERT OR REPLACE INTO artist_types(id, name) VALUES(?, ?)",
        "iso_3166_1": "INSERT OR IGNORE INTO area_countries(area_id, code) VALUES(?, ?)",
        "language": "INSERT OR REPLACE INTO languages(id, code) VALUES(?, ?)",
        "release_group_primary_type": "INSERT OR REPLACE INTO rg_primary_types(id, name) VALUES(?, ?)",
        "release_group_secondary_type": "INSERT OR REPLACE INTO rg_secondary_types(id, name) VALUES(?, ?)",
        "genre": "INSERT OR REPLACE INTO genres(id, name) VALUES(?, ?)",
    }
    wanted = set(sqls) | {"isrc", "track"}
    for base, lines in common.iter_archive_files(mb_dump, lambda n: n in wanted):
        buf = []
        for idx, line in enumerate(lines, 1):
            common.check_window_step(check_window, idx)
            cols = line.rstrip("\r\n").split("\t")
            if base == "isrc":
                if row := parse_isrc_row(cols):
                    signals.mark_isrc(row[0])
                continue
            if base == "track":
                if row := parse_track_row(cols):
                    signals.inc_track(row[0])
                continue
            row = None
            if base == "artist_credit":
                row = parse_artist_credit_row(cols)
            elif base == "artist_credit_name":
                if (parsed := parse_artist_credit_name_row(cols)) and parsed[1] == 0:
                    row = (parsed[0], parsed[3], parsed[2])
            elif base == "iso_3166_1":
                row = parse_iso_3166_1_row(cols)
            elif base == "language":
                row = parse_language_row(cols)
            elif base == "genre":
                row = parse_genre_row(cols, common)
            else:
                row = parse_lookup_name_row(cols)
            if row is not None:
                buf.append(row)
                if len(buf) >= BATCH:
                    _flush_buf(staging, sqls[base], buf)
        if base in sqls:
            _flush_buf(staging, sqls[base], buf)
    staging.execute("UPDATE artist_credits SET name = primary_artist WHERE name = '' AND primary_artist != ''")
    fix = [(common.first_artist(name), ac_id) for ac_id, name in staging.execute("SELECT id, name FROM artist_credits WHERE primary_artist = ''")]
    if fix:
        staging.executemany("UPDATE artist_credits SET primary_artist=? WHERE id=?", fix)
    signals.save(signals_path, common.guard_path)


def select_mb_candidates(staging, mb_dump, signals_path, limit, chart_artists, chart_songs, common, check_window):
    staging.execute("DELETE FROM candidate_scores")
    signals = CompactSignalArray.load(signals_path, common.guard_path)
    wanted_artists = set(chart_artists) | {a for a, _ in chart_songs}
    chart_ac_map = {}
    if wanted_artists:
        for ac_id, name, primary in staging.execute("SELECT id, name, primary_artist FROM artist_credits"):
            a_fold = common.fold_song(primary or common.first_artist(name))
            if a_fold in wanted_artists:
                chart_ac_map[ac_id] = a_fold
    heap, pending, cap = [], [], max(limit * 2, limit + 2000)

    def flush():
        if not pending:
            return
        scores = {}
        for start in range(0, len(pending), 900):
            chunk = [r[1] for r in pending[start : start + 900]]
            scores.update(staging.execute(f"SELECT mbid, score FROM lb_pop WHERE mbid IN ({','.join('?' for _ in chunk)})", chunk))
        for rec_id, mbid, title, ac_id in pending:
            has_isrc, track_count = signals.get(rec_id)
            lb_score = scores.get(mbid, 0.0)
            boost = 0.0
            if (a_fold := chart_ac_map.get(ac_id)) is not None:
                t_fold = common.fold_song(common.core_title(title, a_fold))
                boost = 5000.0 if (a_fold, t_fold) in chart_songs else 50.0 if a_fold in chart_artists else 0.0
            prelim = lb_score + (4.0 if has_isrc else 0.0) + min(track_count, 50) * 0.5 + boost
            item = (prelim, -rec_id, rec_id, lb_score, boost)
            if len(heap) < cap:
                heapq.heappush(heap, item)
            elif item > heap[0]:
                heapq.heapreplace(heap, item)
        pending.clear()

    for _, lines in common.iter_archive_files(mb_dump, lambda n: n == "recording", stop_when=lambda seen: "recording" in seen):
        for idx, line in enumerate(lines, 1):
            common.check_window_step(check_window, idx)
            if parsed := parse_recording_row(line.rstrip("\r\n").split("\t")):
                rec_id, mbid, title, ac_id, _ = parsed
                if common.fold_song(title):
                    pending.append((rec_id, mbid, title, ac_id))
                    if len(pending) >= 500:
                        flush()
    flush()
    staging.executemany(
        "INSERT INTO candidate_scores(rec_id, prelim_score, lb_score, deezer_boost) VALUES(?, ?, ?, ?)",
        ((r[2], r[0], r[3], r[4]) for r in heap),
    )


def enrich_mb_candidates(staging, mb_dump, common, check_window):
    staging.executescript("""
        DELETE FROM mb_artists; DELETE FROM isrcs; DELETE FROM cand_aliases; DELETE FROM release_groups;
        DELETE FROM rg_secondary; DELETE FROM releases; DELETE FROM rel_years; DELETE FROM media;
        DELETE FROM cand_tracks; DELETE FROM rec_works; DELETE FROM work_langs; DELETE FROM candidates;
    """)
    kept_ids = {row[0] for row in staging.execute("SELECT rec_id FROM candidate_scores")}
    if not kept_ids:
        return
    sqls = {
        "artist": "INSERT OR IGNORE INTO mb_artists(id, mbid, name, sort_name, begin_year, end_year, type_id, area_id) VALUES(?, ?, ?, ?, ?, ?, ?, ?)",
        "recording": "INSERT OR IGNORE INTO candidates(rec_id, mbid, title, artist, artist_credit, ac_id, length_ms) VALUES(?, ?, ?, '', '', ?, ?)",
        "isrc": "INSERT OR IGNORE INTO isrcs(rec_id, isrc) VALUES(?, ?)",
        "recording_alias": "INSERT OR IGNORE INTO cand_aliases(rec_id, name) VALUES(?, ?)",
        "release_group": "INSERT OR IGNORE INTO release_groups(id, mbid, title, ac_id, primary_type) VALUES(?, ?, ?, ?, ?)",
        "release_group_secondary_type_join": "INSERT OR IGNORE INTO rg_secondary(rg_id, sec_type) VALUES(?, ?)",
        "release": "INSERT OR IGNORE INTO releases(id, name, rg_id, status, lang_id) VALUES(?, ?, ?, ?, ?)",
        "release_country": "INSERT INTO rel_years(rel_id, year) VALUES(?, ?) ON CONFLICT(rel_id) DO UPDATE SET year=min(rel_years.year, excluded.year)",
        "release_unknown_country": "INSERT INTO rel_years(rel_id, year) VALUES(?, ?) ON CONFLICT(rel_id) DO UPDATE SET year=min(rel_years.year, excluded.year)",
        "medium": "INSERT OR IGNORE INTO media(id, rel_id, disc, track_count) VALUES(?, ?, ?, ?)",
        "track": "INSERT INTO cand_tracks(rec_id, med_id, position) VALUES(?, ?, ?)",
        "l_recording_work": "INSERT OR IGNORE INTO rec_works(rec_id, work_id) VALUES(?, ?)",
        "work_language": "INSERT OR IGNORE INTO work_langs(work_id, lang_id) VALUES(?, ?)",
    }
    for base, lines in common.iter_archive_files(mb_dump, lambda n: n in sqls):
        buf = []
        for idx, line in enumerate(lines, 1):
            common.check_window_step(check_window, idx)
            cols, row = line.rstrip("\r\n").split("\t"), None
            if base == "artist":
                row = parse_artist_row(cols)
            elif base == "recording":
                if (p := parse_recording_row(cols)) and p[0] in kept_ids:
                    row = (p[0], p[1], p[2], p[3], p[4])
            elif base == "isrc":
                if (p := parse_isrc_row(cols)) and p[0] in kept_ids:
                    row = p
            elif base == "recording_alias":
                if (p := parse_recording_alias_row(cols)) and p[0] in kept_ids and common.fold_song(p[1]):
                    row = p
            elif base == "release_group":
                row = parse_release_group_row(cols)
            elif base == "release_group_secondary_type_join":
                row = parse_rg_secondary_row(cols)
            elif base == "release":
                row = parse_release_row(cols)
            elif base == "release_country":
                row = parse_release_country_row(cols)
            elif base == "release_unknown_country":
                row = parse_release_unknown_country_row(cols)
            elif base == "medium":
                row = parse_medium_row(cols)
            elif base == "track":
                if (p := parse_track_row(cols)) and p[0] in kept_ids:
                    row = p
            elif base == "l_recording_work":
                if (p := parse_l_recording_work_row(cols)) and p[0] in kept_ids:
                    row = p
            elif base == "work_language":
                row = parse_work_language_row(cols)
            if row is not None:
                buf.append(row)
                if len(buf) >= BATCH:
                    _flush_buf(staging, sqls[base], buf)
        _flush_buf(staging, sqls[base], buf)
    staging.executescript("""
        CREATE INDEX IF NOT EXISTS ct_rec ON cand_tracks(rec_id);
        CREATE INDEX IF NOT EXISTS rw_rec ON rec_works(rec_id);
        CREATE INDEX IF NOT EXISTS rel_rg ON releases(rg_id);
        CREATE INDEX IF NOT EXISTS med_rel ON media(rel_id);
        UPDATE candidates SET
            artist_credit = COALESCE((SELECT name FROM artist_credits WHERE id=candidates.ac_id), ''),
            artist = COALESCE((SELECT primary_artist FROM artist_credits WHERE id=candidates.ac_id), ''),
            artist_id = (SELECT primary_artist_id FROM artist_credits WHERE id=candidates.ac_id),
            isrc = (SELECT isrc FROM isrcs WHERE isrcs.rec_id=candidates.rec_id);
        DROP TABLE IF EXISTS rg_years; DROP TABLE IF EXISTS rg_sec_flags; DROP TABLE IF EXISTS rg_rel_counts;
        DROP TABLE IF EXISTS rel_track_counts; DROP TABLE IF EXISTS cand_rel_counts; DROP TABLE IF EXISTS cand_best_rel;
        CREATE TABLE rg_years AS
            SELECT r.rg_id AS rg_id, min(ry.year) AS year FROM releases r JOIN rel_years ry ON ry.rel_id=r.id
            WHERE r.rg_id IS NOT NULL GROUP BY r.rg_id;
        CREATE TABLE rg_sec_flags AS
            SELECT rg_id, count(*) AS sec_count,
                   max(CASE WHEN sec_type = 2 THEN 1 ELSE 0 END) AS has_soundtrack,
                   max(CASE WHEN sec_type != 2 THEN 1 ELSE 0 END) AS has_non_soundtrack,
                   max(CASE WHEN sec_type IN (6, 7) THEN 1 ELSE 0 END) AS has_live_or_remix
            FROM rg_secondary GROUP BY rg_id;
        CREATE TABLE rg_rel_counts AS
            SELECT rg_id, count(*) AS rel_count FROM releases WHERE rg_id IS NOT NULL GROUP BY rg_id;
        CREATE TABLE rel_track_counts AS
            SELECT rel_id, sum(COALESCE(track_count, 0)) AS track_count FROM media GROUP BY rel_id;
        CREATE TABLE cand_rel_counts AS
            SELECT ct.rec_id AS rec_id, count(DISTINCT m.rel_id) AS rel_count
            FROM cand_tracks ct JOIN media m ON m.id=ct.med_id GROUP BY ct.rec_id;
        CREATE TABLE cand_best_rel AS
            WITH ranked AS (
                SELECT ct.rec_id AS rec_id, r.id AS rel_id, r.rg_id AS rg_id, r.name AS album,
                       COALESCE(ry.year, rgy.year) AS year, m.disc AS disc, ct.position AS track_number,
                       r.lang_id AS rel_lang_id, COALESCE(rgr.rel_count, 1) AS rg_rel_count,
                       CASE
                           WHEN r.status = 1 AND rg.primary_type = 1 AND COALESCE(sf.sec_count, 0) = 0 THEN 5
                           WHEN r.status = 1 AND (
                               (rg.primary_type = 3 AND COALESCE(sf.sec_count, 0) = 0)
                               OR (rg.primary_type = 1 AND COALESCE(sf.has_soundtrack, 0) = 1 AND COALESCE(sf.has_non_soundtrack, 0) = 0)
                           ) THEN 4
                           WHEN r.status = 1 AND rg.primary_type = 2 AND COALESCE(sf.sec_count, 0) = 0 THEN 3
                           WHEN (rg.primary_type = 1 AND COALESCE(sf.sec_count, 0) = 0)
                                OR (r.status = 1 AND rg.primary_type = 1 AND COALESCE(sf.has_live_or_remix, 0) = 0) THEN 2
                           WHEN r.status = 1 THEN 1
                           ELSE 0
                       END AS album_rank,
                       ROW_NUMBER() OVER (
                           PARTITION BY ct.rec_id
                           ORDER BY
                               CASE
                                   WHEN r.status = 1 AND rg.primary_type = 1 AND COALESCE(sf.sec_count, 0) = 0 THEN 5
                                   WHEN r.status = 1 AND (
                                       (rg.primary_type = 3 AND COALESCE(sf.sec_count, 0) = 0)
                                       OR (rg.primary_type = 1 AND COALESCE(sf.has_soundtrack, 0) = 1 AND COALESCE(sf.has_non_soundtrack, 0) = 0)
                                   ) THEN 4
                                   WHEN r.status = 1 AND rg.primary_type = 2 AND COALESCE(sf.sec_count, 0) = 0 THEN 3
                                   WHEN (rg.primary_type = 1 AND COALESCE(sf.sec_count, 0) = 0)
                                        OR (r.status = 1 AND rg.primary_type = 1 AND COALESCE(sf.has_live_or_remix, 0) = 0) THEN 2
                                   WHEN r.status = 1 THEN 1
                                   ELSE 0
                               END DESC,
                               (COALESCE(ry.year, rgy.year) IS NULL) ASC,
                               COALESCE(ry.year, rgy.year) ASC,
                               r.id ASC, m.disc ASC, ct.position ASC
                       ) AS rn
                FROM cand_tracks ct
                JOIN media m ON m.id=ct.med_id
                JOIN releases r ON r.id=m.rel_id
                LEFT JOIN release_groups rg ON rg.id=r.rg_id
                LEFT JOIN rg_sec_flags sf ON sf.rg_id=r.rg_id
                LEFT JOIN rel_years ry ON ry.rel_id=r.id
                LEFT JOIN rg_years rgy ON rgy.rg_id=r.rg_id
                LEFT JOIN rg_rel_counts rgr ON rgr.rg_id=r.rg_id
            )
            SELECT rec_id, rel_id, rg_id, album, year, disc, track_number, rel_lang_id, rg_rel_count, album_rank
            FROM ranked WHERE rn = 1;
        CREATE INDEX IF NOT EXISTS cbr_rec ON cand_best_rel(rec_id);
        CREATE INDEX IF NOT EXISTS crc_rec ON cand_rel_counts(rec_id);
        UPDATE candidates SET
            rel_id = (SELECT rel_id FROM cand_best_rel WHERE cand_best_rel.rec_id=candidates.rec_id),
            rg_id = (SELECT rg_id FROM cand_best_rel WHERE cand_best_rel.rec_id=candidates.rec_id),
            album = (SELECT album FROM cand_best_rel WHERE cand_best_rel.rec_id=candidates.rec_id),
            year = (SELECT year FROM cand_best_rel WHERE cand_best_rel.rec_id=candidates.rec_id),
            disc = (SELECT disc FROM cand_best_rel WHERE cand_best_rel.rec_id=candidates.rec_id),
            track_number = (SELECT track_number FROM cand_best_rel WHERE cand_best_rel.rec_id=candidates.rec_id),
            album_rank = COALESCE((SELECT album_rank FROM cand_best_rel WHERE cand_best_rel.rec_id=candidates.rec_id), 0),
            language = COALESCE(
                (SELECT l.code FROM rec_works rw JOIN work_langs wl ON wl.work_id=rw.work_id
                 JOIN languages l ON l.id=wl.lang_id WHERE rw.rec_id=candidates.rec_id LIMIT 1),
                (SELECT l.code FROM cand_best_rel cbr JOIN languages l ON l.id=cbr.rel_lang_id
                 WHERE cbr.rec_id=candidates.rec_id)
            ),
            popularity = COALESCE((SELECT lb_score + deezer_boost FROM candidate_scores cs WHERE cs.rec_id=candidates.rec_id), 0)
                + CASE WHEN isrc IS NOT NULL THEN 4.0 ELSE 0.0 END
                + min(COALESCE((SELECT rel_count FROM cand_rel_counts crc WHERE crc.rec_id=candidates.rec_id), 0), 50) * 0.5
                + min(COALESCE((SELECT rg_rel_count FROM cand_best_rel cbr WHERE cbr.rec_id=candidates.rec_id), 0), 100) * 0.2;
    """)
    updates = []
    for rec_id, title, artist, artist_credit, album_rank in staging.execute(
        "SELECT rec_id, title, artist, artist_credit, album_rank FROM candidates"
    ):
        who = artist or artist_credit
        a_fold = common.fold_song(who)
        t_fold = common.fold_song(common.core_title(title, who))
        clean = 0 if common.is_variant_title(title, who) else 1
        rank = min(album_rank or 0, 1) if common.is_live_or_remix_title(title) else (album_rank or 0)
        updates.append((a_fold, t_fold, clean, rank, rec_id))
        if len(updates) >= BATCH:
            staging.executemany("UPDATE candidates SET a_fold=?, t_fold=?, clean_title=?, album_rank=? WHERE rec_id=?", updates)
            updates.clear()
    if updates:
        staging.executemany("UPDATE candidates SET a_fold=?, t_fold=?, clean_title=?, album_rank=? WHERE rec_id=?", updates)


def load_mb_genres(staging, mb_derived_dump, common, check_window):
    staging.executescript("""
        DROP TABLE IF EXISTS raw_tags; DROP TABLE IF EXISTS entity_tags; DROP TABLE IF EXISTS genre_tags;
        DELETE FROM entity_top_genres;
        CREATE TABLE raw_tags (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
        CREATE TABLE entity_tags (kind INTEGER NOT NULL, entity_id INTEGER NOT NULL, tag_id INTEGER NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (kind, entity_id, tag_id));
        CREATE TABLE genre_tags (tag_id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    """)
    if not mb_derived_dump:
        return
    kept_recs = {r[0] for r in staging.execute("SELECT rec_id FROM candidates")}
    kept_rgs = {r[0] for r in staging.execute("SELECT DISTINCT rg_id FROM candidates WHERE rg_id IS NOT NULL")}
    kept_artists = {r[0] for r in staging.execute("SELECT DISTINCT artist_id FROM candidates WHERE artist_id IS NOT NULL")}
    kept_artists.update(
        r[0] for r in staging.execute(
            "SELECT DISTINCT ac.primary_artist_id FROM candidates c "
            "JOIN release_groups rg ON rg.id=c.rg_id JOIN artist_credits ac ON ac.id=rg.ac_id "
            "WHERE ac.primary_artist_id IS NOT NULL"
        )
    )
    tag_tables = {"recording_tag": (1, kept_recs), "release_group_tag": (2, kept_rgs), "artist_tag": (3, kept_artists)}
    wanted = set(tag_tables) | {"genre", "tag"}
    for base, lines in common.iter_archive_files(mb_derived_dump, lambda n: n in wanted):
        buf = []
        for idx, line in enumerate(lines, 1):
            common.check_window_step(check_window, idx)
            cols = line.rstrip("\r\n").split("\t")
            if base == "genre":
                if row := parse_genre_row(cols, common):
                    buf.append(row)
                    if len(buf) >= BATCH:
                        _flush_buf(staging, "INSERT OR IGNORE INTO genres(id, name) VALUES(?, ?)", buf)
            elif base == "tag":
                if row := parse_tag_row(cols):
                    buf.append(row)
                    if len(buf) >= BATCH:
                        _flush_buf(staging, "INSERT OR REPLACE INTO raw_tags(id, name) VALUES(?, ?)", buf)
            else:
                kind, allowed = tag_tables[base]
                if (p := parse_entity_tag_row(cols)) and p[0] in allowed:
                    buf.append((kind, p[0], p[1], p[2]))
                    if len(buf) >= BATCH:
                        _flush_buf(staging, "INSERT OR REPLACE INTO entity_tags(kind, entity_id, tag_id, count) VALUES(?, ?, ?, ?)", buf)
        if base == "genre":
            _flush_buf(staging, "INSERT OR IGNORE INTO genres(id, name) VALUES(?, ?)", buf)
        elif base == "tag":
            _flush_buf(staging, "INSERT OR REPLACE INTO raw_tags(id, name) VALUES(?, ?)", buf)
        else:
            _flush_buf(staging, "INSERT OR REPLACE INTO entity_tags(kind, entity_id, tag_id, count) VALUES(?, ?, ?, ?)", buf)
    exact_genres, collapsed_genres = {}, {}
    for (g_name,) in staging.execute("SELECT name FROM genres"):
        norm = common.normalize_genre(g_name)
        if norm:
            exact_genres.setdefault(norm, norm)
            collapsed_genres.setdefault(common.genre_collapse_key(norm), norm)
    g_buf = []
    for tag_id, raw_name in staging.execute("SELECT id, name FROM raw_tags"):
        norm = common.normalize_genre(raw_name)
        matched = exact_genres.get(norm) or collapsed_genres.get(common.genre_collapse_key(norm))
        if matched:
            g_buf.append((tag_id, matched))
            if len(g_buf) >= BATCH:
                _flush_buf(staging, "INSERT OR REPLACE INTO genre_tags(tag_id, name) VALUES(?, ?)", g_buf)
    _flush_buf(staging, "INSERT OR REPLACE INTO genre_tags(tag_id, name) VALUES(?, ?)", g_buf)
    top_buf, cur_key, cur_list = [], None, []
    for kind, eid, g_name in staging.execute(
        "SELECT et.kind, et.entity_id, gt.name FROM entity_tags et "
        "JOIN genre_tags gt ON gt.tag_id=et.tag_id ORDER BY et.kind ASC, et.entity_id ASC, et.count DESC, gt.name ASC"
    ):
        key = (kind, eid)
        if key != cur_key:
            if cur_key is not None and cur_list:
                top_buf.append((cur_key[0], cur_key[1], json.dumps(cur_list)))
                if len(top_buf) >= BATCH:
                    _flush_buf(staging, "INSERT OR REPLACE INTO entity_top_genres(kind, entity_id, genres) VALUES(?, ?, ?)", top_buf)
            cur_key, cur_list = key, []
        if g_name not in cur_list and len(cur_list) < 3:
            cur_list.append(g_name)
    if cur_key is not None and cur_list:
        top_buf.append((cur_key[0], cur_key[1], json.dumps(cur_list)))
    _flush_buf(staging, "INSERT OR REPLACE INTO entity_top_genres(kind, entity_id, genres) VALUES(?, ?, ?)", top_buf)
    staging.executescript("DROP TABLE IF EXISTS raw_tags; DROP TABLE IF EXISTS entity_tags; DROP TABLE IF EXISTS genre_tags;")
