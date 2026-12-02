"""Shared normalization, schema, download, and archive streaming helpers for song-index scripts."""
import hashlib
import html.parser
import io
import os
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import unicodedata
import urllib.error
import urllib.parse
import urllib.request

WORDS = re.compile(r"[^\W_]+")
APOSTROPHE = re.compile(r"['\u2018\u2019`]")
TITLE_NOISE = r"(?:(?:official\s+)?(?:(?:music )?(?:audio|video)|visualizer|lyrics?(?: video)?)|hq|hd|4k)"
TITLE_SUFFIX = re.compile(rf"(?:\s*(?:\[\s*{TITLE_NOISE}\s*\]|\(\s*{TITLE_NOISE}\s*\)|\s+-\s+{TITLE_NOISE}))+\s*$", re.I)
EDITION_SUFFIX = re.compile(
    r"(?:\s*[\[(][^()[\]]*(?:remaster(?:ed)?|radio edit|album version|single version|"
    r"deluxe|bonus|explicit|clean|feat\.?|ft\.?|featuring|live|acoustic|mono|stereo|"
    r"\b(?:19|20)\d{2}\b)[^()[\]]*[\])])+\s*$",
    re.I,
)
DASH_EDITION = re.compile(
    r"\s+[-\u2013\u2014]\s+(?:(?:19|20)\d{2}\s+)?(?:remaster(?:ed)?|radio edit|single version|"
    r"album version|live|acoustic|mono|stereo)\b.*$",
    re.I,
)
LIVE_REMIX_TITLE = re.compile(
    r"(?:\([^)]*\b(?:live|remix|mix)\b[^)]*\)|\[[^\]]*\b(?:live|remix|mix)\b[^\]]*\]|"
    r"\s+[-\u2013\u2014]\s+(?:live|remix)\b)",
    re.I,
)
FIRST_ARTIST = re.compile(r"\s*(?:,|&| x | feat\.?\s| ft\.?\s)\s*", re.I)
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
CREATE TABLE IF NOT EXISTS build_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""
INDEX_AND_FTS_SQL = """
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
INSERT INTO artist_fts(artist_fts) VALUES('rebuild');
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
INSERT INTO name_fts(name_fts) VALUES('rebuild');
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
"""


def fold_song(value):
    if not isinstance(value, str) or not value:
        return ""
    norm = unicodedata.normalize("NFKD", APOSTROPHE.sub("", value).casefold())
    return " ".join(WORDS.findall("".join(c for c in norm if not unicodedata.combining(c))))


def first_artist(artist):
    return FIRST_ARTIST.split(artist or "")[0].strip()


def core_title(title, artist=""):
    parts = re.split(r"\s+[-\u2013\u2014]\s+", title or "", maxsplit=1)
    cleaned = parts[1] if len(parts) == 2 and fold_song(artist) and fold_song(parts[0]) == fold_song(artist) else (title or "")
    cleaned = TITLE_SUFFIX.sub("", cleaned).strip() or cleaned.strip()
    for _ in range(4):
        updated = DASH_EDITION.sub("", EDITION_SUFFIX.sub("", cleaned).strip()).strip()
        if updated == cleaned or not updated:
            break
        cleaned = updated
    return cleaned or (title or "").strip()


def is_live_or_remix_title(title):
    return bool(LIVE_REMIX_TITLE.search(title or ""))


def is_variant_title(title, artist=""):
    return fold_song(title) != fold_song(core_title(title, artist)) or is_live_or_remix_title(title)


def normalize_genre(name):
    if not isinstance(name, str):
        return ""
    return " ".join(unicodedata.normalize("NFKC", name).strip().casefold().split())


def genre_collapse_key(name):
    return re.sub(r"[\s\-_]+", " ", normalize_genre(name)).strip()


def song_name_rows(song_id, title, artist, artist_credit, popularity, aliases=()):
    core, credit_core = core_title(title, artist), core_title(title, artist_credit)
    candidates = [
        (artist_credit, title, "credit", 100), (artist, title, "primary", 96),
        (artist, core, "core", 90), (artist_credit, credit_core, "core_credit", 88),
        *((artist, alias, "alias", 85) for alias in aliases if isinstance(alias, str) and alias.strip()),
    ]
    for source_artist, source_title in ((artist, core), (artist_credit, credit_core)):
        if "&" in source_title:
            candidates.append((source_artist, source_title.replace("&", " and "), "spelling", 80))
        if re.search(r"\band\b", source_title, flags=re.I):
            candidates.append((source_artist, re.sub(r"\band\b", "&", source_title, flags=re.I), "spelling", 80))
    best = {}
    for raw_artist, raw_title, kind, weight in candidates:
        if t_fold := fold_song(raw_title):
            a_fold = fold_song(raw_artist)
            pair = (a_fold, t_fold)
            if pair not in best or weight > best[pair][5]:
                best[pair] = (song_id, a_fold, t_fold, f"{a_fold} {t_fold}".strip(), kind, weight, popularity)
    return list(best.values())


def guard_path(path):
    for suffix in ("", ".part", ".building", "-wal", "-shm", "-journal"):
        target = path.with_name(path.name + suffix)
        if target.is_symlink():
            raise OSError(f"Refusing symlinked path: {target}")


class NightWindowClosed(Exception):
    pass


def check_window_step(check_window, idx):
    if check_window and idx % 100_000 == 0 and not check_window():
        raise NightWindowClosed()


def parse_sha256sums(text):
    return {
        Path(p[1].lstrip("*")).name: p[0].lower()
        for line in text.splitlines()
        if len(p := line.strip().split()) >= 2 and re.fullmatch(r"[0-9a-fA-F]{64}", p[0])
    }


def parse_single_sha256(text):
    for line in text.splitlines():
        parts = line.strip().split()
        if parts and re.fullmatch(r"[0-9a-fA-F]{64}", parts[0]):
            return parts[0].lower()
    return None


def sha256_file(path, chunk_size=1 << 20):
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        while chunk := fh.read(chunk_size):
            digest.update(chunk)
    return digest.hexdigest()


class _HrefParser(html.parser.HTMLParser):
    def __init__(self):
        super().__init__()
        self.links = []

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            self.links.extend(v for k, v in attrs if k == "href" and v)


def _http_read(url, opener, limit=256 * 1024):
    with opener.open(urllib.request.Request(url, headers={"User-Agent": "FamilyHubSongIndex/1.0"}), timeout=30) as resp:
        return resp.read(limit).decode("utf-8", errors="replace")


def head_content_length(url, opener):
    req = urllib.request.Request(url, headers={"User-Agent": "FamilyHubSongIndex/1.0"}, method="HEAD")
    try:
        with opener.open(req, timeout=30) as resp:
            headers = getattr(resp, "headers", None)
            raw = headers.get("Content-Length") if headers else None
            return int(raw) if raw and str(raw).isdigit() else None
    except urllib.error.HTTPError as error:
        error.close()
        if error.code == 405:
            return None
        raise


def download_file(url, dest, expected_sha256=None, opener=None, chunk_size=1 << 20):
    dest = Path(dest)
    guard_path(dest)
    dest.parent.mkdir(parents=True, exist_ok=True)
    if opener is None:
        if urllib.parse.urlsplit(url).scheme != "https":
            raise ValueError("Dump downloads require https.")
        opener = urllib.request.build_opener()
    if dest.is_file() and (not expected_sha256 or sha256_file(dest, chunk_size) == expected_sha256.lower()):
        return dest
    part = dest.with_name(dest.name + ".part")
    for attempt in range(2):
        offset = part.stat().st_size if part.is_file() else 0
        headers = {"User-Agent": "FamilyHubSongIndex/1.0", **({"Range": f"bytes={offset}-"} if offset > 0 else {})}
        try:
            with opener.open(urllib.request.Request(url, headers=headers), timeout=60) as resp:
                mode = "ab" if (getattr(resp, "status", None) or resp.getcode()) == 206 and offset > 0 else "wb"
                with part.open(mode) as out:
                    while chunk := resp.read(chunk_size):
                        out.write(chunk)
            break
        except urllib.error.HTTPError as error:
            error.close()
            if error.code == 416 and part.is_file():
                if expected_sha256 and sha256_file(part, chunk_size) == expected_sha256.lower():
                    break
                part.unlink(missing_ok=True)
                if attempt == 0:
                    continue
            raise
    if expected_sha256 and sha256_file(part, chunk_size) != expected_sha256.lower():
        part.unlink(missing_ok=True)
        raise ValueError(f"SHA-256 mismatch for {dest.name}")
    os.replace(part, dest)
    return dest


def resolve_mb_snapshot(base_url, opener):
    snapshot = _http_read(urllib.parse.urljoin(base_url, "LATEST"), opener, 1024).strip().strip("/")
    if not re.fullmatch(r"[0-9]{8}-[0-9]{6}", snapshot):
        raise ValueError(f"Unexpected MusicBrainz LATEST snapshot: {snapshot!r}")
    snap_url = urllib.parse.urljoin(base_url, f"{snapshot}/")
    sums = parse_sha256sums(_http_read(urllib.parse.urljoin(snap_url, "SHA256SUMS"), opener))
    return snapshot, urllib.parse.urljoin(snap_url, "mbdump.tar.bz2"), sums.get("mbdump.tar.bz2")


def resolve_mb_derived(base_url, snapshot, opener):
    snap_url = urllib.parse.urljoin(base_url, f"{snapshot}/")
    sums = parse_sha256sums(_http_read(urllib.parse.urljoin(snap_url, "SHA256SUMS"), opener))
    derived_url = urllib.parse.urljoin(snap_url, "mbdump-derived.tar.bz2")
    return derived_url, sums.get("mbdump-derived.tar.bz2"), head_content_length(derived_url, opener)


def resolve_lb_incremental_dumps(base_url, opener, days=60, min_bytes=1_000_000):
    parser = _HrefParser()
    parser.feed(_http_read(base_url, opener, 2 * 1024 * 1024))
    folders = {}
    for link in parser.links:
        if m := re.search(r"(listenbrainz-dump-(\d+)-(\d{8})-(\d{6})-incremental)/?", link):
            folders[m.group(1)] = (m.group(3), m.group(4), int(m.group(2)))
    if not folders:
        raise ValueError("No ListenBrainz incremental dump directory found.")
    ordered = sorted(folders, key=folders.__getitem__, reverse=True)
    selected, ext_order = [], (".tar.zst", ".tar.xz", ".tar.bz2", ".tar.gz")
    for folder in ordered:
        if len(selected) >= days:
            break
        snap_url = urllib.parse.urljoin(base_url, f"{folder}/")
        sub = _HrefParser()
        sub.feed(_http_read(snap_url, opener, 512 * 1024))
        names = [Path(urllib.parse.urlsplit(link).path).name for link in sub.links]
        cands = [n for n in names if re.fullmatch(r"listenbrainz-listens-dump-.*-incremental\.tar\.(?:zst|gz|bz2|xz)", n)]
        if not cands:
            continue
        fname = min(cands, key=lambda n: next((i for i, e in enumerate(ext_order) if n.endswith(e)), 99))
        file_url = urllib.parse.urljoin(snap_url, fname)
        size = head_content_length(file_url, opener)
        if size is not None and size < min_bytes:
            continue
        sha = None
        if f"{fname}.sha256" in names or not any(n == "SHA256SUMS" for n in names):
            try:
                sha = parse_single_sha256(_http_read(urllib.parse.urljoin(snap_url, f"{fname}.sha256"), opener, 4096))
            except urllib.error.HTTPError as err:
                err.close()
                if err.code != 404:
                    raise
        if sha is None and "SHA256SUMS" in names:
            sha = parse_sha256sums(_http_read(urllib.parse.urljoin(snap_url, "SHA256SUMS"), opener)).get(fname)
        selected.append({"dump": folder, "filename": fname, "url": file_url, "sha256": sha, "size": size})
    if not selected:
        raise ValueError("No ListenBrainz incremental dumps with data found.")
    return selected


class _ForwardOnly(io.RawIOBase):
    """Streamed tar members cannot seek (Python 3.13 asks); expose them as a plain forward-only reader."""

    def __init__(self, stream):
        self.stream = stream

    def readable(self):
        return True

    def seekable(self):
        return False

    def readinto(self, buffer):
        data = self.stream.read(len(buffer))
        buffer[:len(data)] = data
        return len(data)


def _iter_tar(tar, wanted_check, stop_when=None):
    seen = set()
    for member in tar:
        base = Path(member.name).name
        if member.isfile() and wanted_check(base) and (stream := tar.extractfile(member)) is not None:
            with stream:
                yield base, io.TextIOWrapper(io.BufferedReader(_ForwardOnly(stream)), encoding="utf-8", errors="replace", newline="\n")
            seen.add(base)
            if stop_when and stop_when(seen):
                return True
    return False


def iter_archive_files(path, wanted_check, stop_when=None):
    path = Path(path)
    if path.is_dir():
        seen = set()
        for entry in sorted(path.iterdir()):
            if entry.is_file() and wanted_check(entry.name):
                with entry.open("r", encoding="utf-8", errors="replace", newline="\n") as fh:
                    yield entry.name, fh
                seen.add(entry.name)
                if stop_when and stop_when(seen):
                    return
        return
    low = path.name.lower()
    if low.endswith((".tsv", ".csv", ".jsonl", ".list", ".listens")):
        with path.open("r", encoding="utf-8", errors="replace", newline="\n") as fh:
            yield path.name, fh
        return
    if low.endswith((".tar.zst", ".zst")):
        if not (zstd := shutil.which("zstd")):
            raise RuntimeError("zstd executable is required to stream .tar.zst dumps.")
        proc = subprocess.Popen([zstd, "-dc", str(path)], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        stopped = False
        try:
            with tarfile.open(fileobj=proc.stdout, mode="r|") as tar:
                stopped = yield from _iter_tar(tar, wanted_check, stop_when)
            if not stopped and proc.wait() != 0:
                raise RuntimeError(f"zstd failed: {proc.stderr.read(512).decode('utf-8', 'replace')}")
        finally:
            if proc.stdout:
                proc.stdout.close()
            if proc.stderr:
                proc.stderr.close()
            if proc.poll() is None:
                proc.kill()
                proc.wait()
        return
    with tarfile.open(path, mode="r|*") as tar:
        yield from _iter_tar(tar, wanted_check, stop_when)
