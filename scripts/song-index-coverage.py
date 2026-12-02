"""Report how well the local song index covers the server's music library."""
import argparse
from collections import Counter
from contextlib import closing
import importlib.util
import json
from pathlib import Path
import re
import sqlite3


def _load_common():
    path = Path(__file__).resolve().with_name("song-index-common.py")
    spec = importlib.util.spec_from_file_location("song_index_common", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


_common = _load_common()
core_title = _common.core_title
first_artist = _common.first_artist
fold_song = _common.fold_song
guard_path = _common.guard_path

CHANNEL_SUFFIX = re.compile(r"\s*(?:- Topic|VEVO)$", re.I)
UNKNOWN_ARTISTS = frozenset({"", "unknown", "unknown artist", "various", "various artists"})
JUNK_PATTERNS = (
    re.compile(r"^(?:track|audio\s*track|untitled|unknown(?:\s+track)?|song)\s*[-_#.]?\s*\d*$", re.I),
    re.compile(r"^(?:cd|disc)\s*\d+\s*[-_.\s]+\d+\b", re.I),
    re.compile(r"^\d{1,3}\s*(?:[-_.])\s*.+$"),
    re.compile(r".+\.(?:mp3|flac|wav|m4a|opus|ogg|aac|wma|webm)$", re.I),
    re.compile(r"^(?:rec|aud|img|vid|whatsapp\s+audio|voice\s+memo|recording)[-_ ]?\d+", re.I),
    re.compile(r"^[0-9a-f]{12,}$", re.I),
)


def is_local_junk(title, artist=""):
    text = (title or "").strip()
    if not text or not fold_song(text) or (len(text) <= 3 and text.isdigit()):
        return True
    if any(pattern.match(text) for pattern in JUNK_PATTERNS):
        return True
    if (artist or "").strip().lower() in UNKNOWN_ARTISTS and re.fullmatch(r"[\d\s._-]+", text):
        return True
    return False


def open_readonly(path):
    path = Path(path)
    guard_path(path)
    if not path.is_file():
        raise FileNotFoundError(path)
    db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=2)
    db.execute("PRAGMA query_only = ON")
    return db


def _effective_pair(artist, title):
    clean_artist = CHANNEL_SUFFIX.sub("", artist or "").strip()
    clean_title = (title or "").strip()
    if clean_artist.lower() in UNKNOWN_ARTISTS and " - " in clean_title:
        left, right = clean_title.split(" - ", 1)
        if fold_song(left) and fold_song(right):
            return left.strip(), right.strip(), True
    return clean_artist, clean_title, clean_artist != (artist or "").strip()


def _classify(song_db, artist, title):
    eff_artist, eff_title, normalized_artist = _effective_pair(artist, title)
    a_full, a_primary = fold_song(eff_artist), fold_song(first_artist(eff_artist))
    t_full, t_core = fold_song(eff_title), fold_song(core_title(eff_title, eff_artist))
    if not t_full and not t_core:
        return "none"
    artists = list(dict.fromkeys(a for a in (a_full, a_primary) if a))
    for a_key in artists or [""]:
        sql = "SELECT 1 FROM names WHERE artist_folded=? AND title_folded=? LIMIT 1" if a_key else "SELECT 1 FROM names WHERE title_folded=? LIMIT 1"
        if song_db.execute(sql, (a_key, t_full) if a_key else (t_full,)).fetchone():
            return "fuzzy" if normalized_artist else "exact"
    if t_core and t_core != t_full:
        for a_key in artists or [""]:
            sql = "SELECT 1 FROM names WHERE artist_folded=? AND title_folded=? LIMIT 1" if a_key else "SELECT 1 FROM names WHERE title_folded=? LIMIT 1"
            if song_db.execute(sql, (a_key, t_core) if a_key else (t_core,)).fetchone():
                return "fuzzy"
    a_tokens = (a_primary or a_full).split()[:8]
    t_tokens = (t_core or t_full).split()[:8]
    if t_tokens and any(len(tok) >= 2 for tok in (*a_tokens, *t_tokens)):
        clauses = [
            *(f'artist_folded : "{tok}"*' if len(tok) >= 2 else f'artist_folded : "{tok}"' for tok in a_tokens),
            *(f'title_folded : "{tok}"*' if len(tok) >= 2 else f'title_folded : "{tok}"' for tok in t_tokens),
        ]
        if song_db.execute("SELECT 1 FROM name_fts WHERE name_fts MATCH ? LIMIT 1", (" AND ".join(clauses),)).fetchone():
            return "fuzzy"
    return "none"


def analyze_coverage(library_db_path, song_db_path, top=30):
    exact = fuzzy = no_match = junk = 0
    real_unmatched_counts, samples = Counter(), {}
    with closing(open_readonly(library_db_path)) as lib_db, closing(open_readonly(song_db_path)) as song_db:
        for title, artist in lib_db.execute("SELECT title, artist FROM tracks"):
            title, artist = title or "", artist or ""
            status = _classify(song_db, artist, title)
            if status == "exact":
                exact += 1
            elif status == "fuzzy":
                fuzzy += 1
            else:
                no_match += 1
                if is_local_junk(title, artist):
                    junk += 1
                else:
                    eff_artist, eff_title, _ = _effective_pair(artist, title)
                    key = (fold_song(first_artist(eff_artist)), fold_song(core_title(eff_title, eff_artist)))
                    real_unmatched_counts[key] += 1
                    samples.setdefault(key, (artist, title))
    total = exact + fuzzy + no_match
    matched = exact + fuzzy
    real_total = max(0, total - junk)
    top_rows = [
        {"artist": samples[key][0], "title": samples[key][1], "count": count}
        for key, count in sorted(real_unmatched_counts.items(), key=lambda item: (-item[1], item[0]))[:top]
    ]
    return {
        "total": total,
        "matched": matched,
        "exact_match": exact,
        "fuzzy_match": fuzzy,
        "no_match": no_match,
        "local_junk": junk,
        "real_unmatched": no_match - junk,
        "match_rate_pct": round((matched * 100.0 / total), 1) if total else 0.0,
        "real_match_rate_pct": round((matched * 100.0 / real_total), 1) if real_total else 0.0,
        "top_unmatched": top_rows,
    }


def format_report(stats):
    lines = [
        f"Total library tracks: {stats['total']}",
        f"Exact match: {stats['exact_match']}",
        f"Fuzzy match: {stats['fuzzy_match']}",
        f"Matched overall: {stats['matched']} ({stats['match_rate_pct']}%, excluding junk: {stats['real_match_rate_pct']}%)",
        f"No match: {stats['no_match']} (local file junk: {stats['local_junk']}, real unmatched: {stats['real_unmatched']})",
    ]
    if stats["top_unmatched"]:
        lines.append(f"Top {len(stats['top_unmatched'])} unmatched real-looking songs:")
        for idx, row in enumerate(stats["top_unmatched"], 1):
            suffix = f" ({row['count']}x)" if row["count"] > 1 else ""
            lines.append(f"{idx:2d}. {row['artist']} - {row['title']}{suffix}")
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, default=Path("/etc/familyhub-music-web/config.json"))
    parser.add_argument("--state-dir", type=Path)
    parser.add_argument("--library-db", type=Path)
    parser.add_argument("--song-db", type=Path)
    parser.add_argument("--top", type=int, default=30)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    state_dir = args.state_dir
    if state_dir is None and (args.library_db is None or args.song_db is None):
        cfg = json.loads(args.config.read_text(encoding="utf-8"))
        state_dir = Path(cfg.get("STATE_DIR") or cfg["WORKSPACE"])
    library_db = args.library_db or (state_dir / ".library-index.sqlite3")
    song_db = args.song_db or (state_dir / ".song-index.sqlite3")
    stats = analyze_coverage(library_db, song_db, top=args.top)
    print(json.dumps(stats, indent=2, ensure_ascii=False) if args.json else format_report(stats))


if __name__ == "__main__":
    main()
