"""ListenBrainz incremental daily listens ingestion for song-index-build.py."""
import hashlib
import json
import math
from pathlib import Path
import re
import uuid

LB_BASE = "https://data.metabrainz.org/pub/musicbrainz/listenbrainz/incremental/"
DEFAULT_DAYS = 60
MIN_DUMP_BYTES = 1_000_000
USER_LISTEN_CAP = 5
SPILL_THRESHOLD = 200_000
BATCH = 10_000
MBID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)


def is_lb_listen_member(name):
    low = name.lower()
    if low.endswith((".sql", ".md", ".txt", ".asc")) or name in ("TIMESTAMP", "COPYING", "README", "SCHEMA_SEQUENCE", "DUMP_ID"):
        return False
    return low.endswith((".list", ".listens", ".jsonl"))


def mbid_to_bytes(mbid):
    return uuid.UUID(mbid).bytes


def bytes_to_mbid(raw):
    return str(uuid.UUID(bytes=bytes(raw)))


def user_hash(user_key):
    if user_key is None or user_key == "":
        return 0
    digest = hashlib.blake2b(str(user_key).encode("utf-8"), digest_size=8).digest()
    return int.from_bytes(digest, "big", signed=True)


def parse_listen_line(line):
    stripped = line.strip()
    if not stripped:
        return None
    try:
        obj = json.loads(stripped)
    except ValueError:
        return None
    if not isinstance(obj, dict):
        return None
    tm = obj.get("track_metadata")
    mapping = tm.get("mbid_mapping") if isinstance(tm, dict) else None
    mbid = mapping.get("recording_mbid") if isinstance(mapping, dict) else None
    if not isinstance(mbid, str) or not MBID_RE.fullmatch(mbid.strip()):
        return None
    user = obj.get("user_name")
    if user is None or user == "":
        user = obj.get("user_id")
    return mbid.strip().lower(), user


def spill_user_counts(staging, pair_counts, user_cap=USER_LISTEN_CAP):
    if not pair_counts:
        return
    sql = (
        "INSERT INTO lb_user_counts(mbid_bin, user_hash, listens) VALUES(?, ?, ?) "
        "ON CONFLICT(mbid_bin, user_hash) DO UPDATE SET listens = min(?, lb_user_counts.listens + excluded.listens)"
    )
    rows = []
    for (mbid_bin, u_hash), listens in pair_counts.items():
        rows.append((mbid_bin, u_hash, listens, user_cap))
        if len(rows) >= BATCH:
            staging.executemany(sql, rows)
            rows.clear()
    if rows:
        staging.executemany(sql, rows)
    pair_counts.clear()


def ingest_lb_source(staging, source_path, common, check_window, user_cap=USER_LISTEN_CAP, spill_threshold=SPILL_THRESHOLD):
    source_path = Path(source_path)
    if source_path.is_dir():
        archives = sorted(
            p for p in source_path.iterdir()
            if p.is_file() and p.name.lower().endswith((".tar.zst", ".tar.gz", ".tar.bz2", ".tar"))
        )
        sources = archives if archives else [source_path]
    else:
        sources = [source_path]
    pair_counts = {}
    for src in sources:
        for _, lines in common.iter_archive_files(src, is_lb_listen_member):
            for idx, line in enumerate(lines, 1):
                common.check_window_step(check_window, idx)
                parsed = parse_listen_line(line)
                if parsed is None:
                    continue
                mbid, user = parsed
                key = (mbid_to_bytes(mbid), user_hash(user))
                prev = pair_counts.get(key, 0)
                if prev < user_cap:
                    pair_counts[key] = prev + 1
                    if len(pair_counts) >= spill_threshold:
                        spill_user_counts(staging, pair_counts, user_cap)
    spill_user_counts(staging, pair_counts, user_cap)


def finalize_lb_pop(staging, check_window, check_step):
    staging.execute("DELETE FROM lb_pop")
    sql = "INSERT INTO lb_pop(mbid, listens, users, score) VALUES(?, ?, ?, ?)"
    batch = []
    for idx, (mbid_bin, listens, users) in enumerate(
        staging.execute("SELECT mbid_bin, SUM(listens), COUNT(*) FROM lb_user_counts GROUP BY mbid_bin"), 1
    ):
        check_step(check_window, idx)
        score = users * 10.0 + math.log1p(max(0, listens)) * 5.0
        batch.append((bytes_to_mbid(mbid_bin), int(listens), int(users), score))
        if len(batch) >= BATCH:
            staging.executemany(sql, batch)
            batch.clear()
    if batch:
        staging.executemany(sql, batch)
    staging.execute("DROP TABLE IF EXISTS lb_user_counts")


def load_listenbrainz(
    staging, *, common, lb_dump=None, lb_base_url=LB_BASE, lb_items=None, cache_dir=None, opener=None,
    days=DEFAULT_DAYS, min_bytes=MIN_DUMP_BYTES, check_window=None, user_cap=USER_LISTEN_CAP, spill_threshold=SPILL_THRESHOLD,
):
    staging.execute("CREATE TABLE IF NOT EXISTS lb_done (dump_name TEXT PRIMARY KEY)")
    staging.execute(
        "CREATE TABLE IF NOT EXISTS lb_user_counts ("
        "mbid_bin BLOB NOT NULL, user_hash INTEGER NOT NULL, listens INTEGER NOT NULL, "
        "PRIMARY KEY (mbid_bin, user_hash)) WITHOUT ROWID"
    )
    done = {row[0] for row in staging.execute("SELECT dump_name FROM lb_done")}
    if lb_dump is not None:
        lb_path = Path(lb_dump)
        if lb_path.is_dir():
            archives = sorted(
                (p for p in lb_path.iterdir() if p.is_file() and p.name.lower().endswith((".tar.zst", ".tar.gz", ".tar.bz2", ".tar"))),
                reverse=True,
            )
            targets = archives[:days] if archives else [lb_path]
        else:
            targets = [lb_path]
        for target in targets:
            if target.name in done:
                continue
            if check_window and not check_window():
                raise common.NightWindowClosed()
            ingest_lb_source(staging, target, common, check_window, user_cap=user_cap, spill_threshold=spill_threshold)
            staging.execute("INSERT OR IGNORE INTO lb_done(dump_name) VALUES(?)", (target.name,))
            staging.commit()
    elif lb_base_url:
        items = lb_items if lb_items is not None else common.resolve_lb_incremental_dumps(lb_base_url, opener, days=days, min_bytes=min_bytes)
        for item in items:
            key = item["dump"]
            if key in done:
                continue
            if check_window and not check_window():
                raise common.NightWindowClosed()
            dest = Path(cache_dir) / f"lb-{item['dump']}-{item['filename']}"
            common.download_file(item["url"], dest, item["sha256"], opener=opener)
            ingest_lb_source(staging, dest, common, check_window, user_cap=user_cap, spill_threshold=spill_threshold)
            staging.execute("INSERT OR IGNORE INTO lb_done(dump_name) VALUES(?)", (key,))
            staging.commit()
            dest.unlink(missing_ok=True)
    finalize_lb_pop(staging, check_window, common.check_window_step)
