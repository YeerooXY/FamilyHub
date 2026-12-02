import bz2
from contextlib import closing
from datetime import datetime, timezone
import gzip
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import sqlite3
import sys
import tarfile
from tempfile import TemporaryDirectory
import unittest
import urllib.error

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from music_web.song_index import SongIndex


def load_script(name, filename):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


builder = load_script("song_index_build", "song-index-build.py")
coverage = load_script("song_index_coverage", "song-index-coverage.py")


def build_mb_tar_bz2(path):
    tables = {
        "mbdump/artist_credit": [
            "1\tQueen\t1\t10\t2020-01-01\t0\taaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            "2\tM83 feat. Guest\t2\t5\t2020-01-01\t0\tbbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
            "3\tRare Artist\t1\t1\t2020-01-01\t0\tcccccccc-cccc-cccc-cccc-cccccccccccc",
        ],
        "mbdump/artist_credit_name": [
            "1\t0\t10\tQueen\t",
            "2\t0\t20\tM83\t feat. ",
            "2\t1\t21\tGuest\t",
            "3\t0\t30\tRare Artist\t",
        ],
        "mbdump/recording": [
            "101\t11111111-1111-1111-1111-111111111111\t\"Bohemian\" Rhapsody\t1\t354000\t\t0\t2020-01-01\tf",
            "102\t11111111-1111-1111-1111-111111111112\t\"Bohemian\" Rhapsody (2011 Remaster)\t1\t354000\t\t0\t2020-01-01\tf",
            "103\t22222222-2222-2222-2222-222222222222\tMidnight City\t2\t243000\t\t0\t2020-01-01\tf",
            "104\t33333333-3333-3333-3333-333333333333\tObscure Tune\t3\t\\N\t\t0\t2020-01-01\tf",
            "105\t44444444-4444-4444-4444-444444444444\tVideo Only Track\t1\t200000\t\t0\t2020-01-01\tt",
        ],
        "mbdump/isrc": [
            "1\t101\tGBUM71029604\t0\t2020-01-01",
            "2\t103\tFRZ011100123\t0\t2020-01-01",
        ],
        "mbdump/recording_alias": [
            "1\t101\tBohemian Rapsody\ten\t0\t2020-01-01\t1\tBohemian Rapsody\t\\N\t\\N\t\\N\t\\N\t\\N\t\\N\tf\tf",
        ],
        "mbdump/release_group": [
            "201\tdddddddd-dddd-dddd-dddd-dddddddddddd\tA Night at the Opera\t1\t1\t\t0\t2020-01-01",
            "202\teeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee\tGreatest Hits\t1\t2\t\t0\t2020-01-01",
            "203\tffffffff-ffff-ffff-ffff-ffffffffffff\tHurry Up, We're Dreaming\t2\t1\t\t0\t2020-01-01",
        ],
        "mbdump/release": [
            "301\t91111111-1111-1111-1111-111111111111\tA Night at the Opera\t1\t201\t1\t1\t120\t28\t\t\t0\t2020-01-01",
            "302\t92222222-2222-2222-2222-222222222222\tGreatest Hits\t1\t202\t1\t1\t120\t28\t\t\t0\t2020-01-01",
            "303\t93333333-3333-3333-3333-333333333333\tHurry Up, We're Dreaming\t2\t203\t1\t1\t120\t28\t\t\t0\t2020-01-01",
        ],
        "mbdump/release_country": [
            "301\t222\t1975\t11\t21",
            "302\t222\t1981\t10\t26",
            "303\t74\t2011\t10\t18",
        ],
        "mbdump/medium": [
            "401\t301\t1\t1\t\t0\t2020-01-01\t12\t81111111-1111-1111-1111-111111111111",
            "402\t302\t1\t1\t\t0\t2020-01-01\t17\t82222222-2222-2222-2222-222222222222",
            "403\t303\t1\t1\t\t0\t2020-01-01\t22\t83333333-3333-3333-3333-333333333333",
        ],
        "mbdump/track": [
            "501\t71111111-1111-1111-1111-111111111111\t101\t401\t11\t11\tBohemian Rhapsody\t1\t354000\t0\t2020-01-01\tf",
            "502\t72222222-2222-2222-2222-222222222222\t101\t402\t1\t1\tBohemian Rhapsody\t1\t354000\t0\t2020-01-01\tf",
            "503\t73333333-3333-3333-3333-333333333333\t102\t402\t2\t2\tBohemian Rhapsody (2011 Remaster)\t1\t354000\t0\t2020-01-01\tf",
            "504\t74444444-4444-4444-4444-444444444444\t103\t403\t2\t2\tMidnight City\t2\t243000\t0\t2020-01-01\tf",
        ],
    }
    with bz2.open(path, "wb") as raw, tarfile.open(fileobj=raw, mode="w") as tar:
        for name, lines in tables.items():
            payload = ("\n".join(lines) + "\n").encode("utf-8")
            info = tarfile.TarInfo(name)
            info.size = len(payload)
            tar.addfile(info, io.BytesIO(payload))


def build_lb_tar_gz(path):
    rows = "\n".join([
        "11111111-1111-1111-1111-111111111111\t200000\t45000",
        "11111111-1111-1111-1111-111111111112\t500\t120",
        "33333333-3333-3333-3333-333333333333\t5\t2",
        "44444444-4444-4444-4444-444444444444\t999999\t99999",
    ]) + "\n"
    payload = rows.encode("utf-8")
    with gzip.open(path, "wb") as raw, tarfile.open(fileobj=raw, mode="w") as tar:
        info = tarfile.TarInfo("lbdump/popularity.top_recording")
        info.size = len(payload)
        tar.addfile(info, io.BytesIO(payload))


class FakeResponse(io.BytesIO):
    def __init__(self, data, status=200):
        super().__init__(data)
        self.status = status

    def getcode(self):
        return self.status


class FakeOpener:
    def __init__(self, blobs):
        self.blobs = blobs
        self.calls = []

    def open(self, req, timeout=30):
        url = req.full_url if hasattr(req, "full_url") else req
        headers = {k.lower(): v for k, v in req.header_items()} if hasattr(req, "header_items") else {}
        self.calls.append((url, headers.get("range")))
        if url not in self.blobs:
            raise urllib.error.HTTPError(url, 404, "Not Found", {}, None)
        data = self.blobs[url]
        if rng := headers.get("range"):
            start = int(rng.removeprefix("bytes=").removesuffix("-"))
            if start >= len(data):
                raise urllib.error.HTTPError(url, 416, "Range Not Satisfiable", {}, None)
            return FakeResponse(data[start:], status=206)
        return FakeResponse(data, status=200)


class SongIndexBuildAndCoverageTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.mb_dump = self.root / "mbdump.tar.bz2"
        self.lb_dump = self.root / "lb.tar.gz"
        self.chart = self.root / ".deezer-chart.json"
        build_mb_tar_bz2(self.mb_dump)
        build_lb_tar_gz(self.lb_dump)
        self.chart.write_text(json.dumps({"artists": ["m83"], "songs": [["m83", "midnight city"]]}), encoding="utf-8")

    def test_resumable_download_and_checksum_verification(self):
        payload = b"0123456789abcdef"
        digest = hashlib.sha256(payload).hexdigest()
        mb_url = builder.MB_BASE + "20261201-000001/mbdump.tar.bz2"
        lb_url = builder.LB_BASE + "listenbrainz-dump-12-20261201-000000-full/listenbrainz-public-dump.tar.bz2"
        opener = FakeOpener({
            builder.MB_BASE + "LATEST": b"20261201-000001\n",
            builder.MB_BASE + "20261201-000001/SHA256SUMS": f"{digest} *mbdump.tar.bz2\n".encode(),
            mb_url: payload,
            builder.LB_BASE: b'<a href="listenbrainz-dump-12-20261201-000000-full/">dir</a>',
            builder.LB_BASE + "listenbrainz-dump-12-20261201-000000-full/SHA256SUMS": (
                f"{digest}  listenbrainz-public-dump.tar.bz2\n".encode()
            ),
            lb_url: payload,
        })
        snap, resolved_mb, sha = builder.resolve_mb_snapshot(builder.MB_BASE, opener)
        self.assertEqual((snap, resolved_mb, sha), ("20261201-000001", mb_url, digest))
        lb_snap, resolved_lb, lb_sha = builder.resolve_lb_snapshot(builder.LB_BASE, opener)
        self.assertEqual((lb_snap, resolved_lb, lb_sha), ("listenbrainz-dump-12-20261201-000000-full", lb_url, digest))

        dest = self.root / "dl.bin"
        part = self.root / "dl.bin.part"
        part.write_bytes(payload[:6])
        builder.download_file(mb_url, dest, digest, opener=opener, chunk_size=4)
        self.assertEqual(dest.read_bytes(), payload)
        self.assertEqual(opener.calls[-1], (mb_url, "bytes=6-"))

        bad = self.root / "bad.bin"
        with self.assertRaises(ValueError):
            builder.download_file(mb_url, bad, "0" * 64, opener=opener)
        self.assertFalse(bad.exists())
        self.assertFalse(bad.with_name("bad.bin.part").exists())

    def test_build_deduplicates_applies_boost_respects_limit_and_night_window(self):
        state = self.root / "state"
        cache = self.root / "cache"
        paused = builder.build_index(
            state_dir=state, cache_dir=cache, limit=2, mb_dump=self.mb_dump, lb_dump=self.lb_dump,
            deezer_chart=self.chart, night_window=True, clock=lambda: datetime(2026, 12, 1, 7, 0, tzinfo=timezone.utc),
        )
        self.assertEqual(paused["status"], "window_closed")

        built = builder.build_index(
            state_dir=state, cache_dir=cache, limit=2, mb_dump=self.mb_dump, lb_dump=self.lb_dump,
            deezer_chart=self.chart, night_window=True, clock=lambda: datetime(2026, 12, 1, 1, 30, tzinfo=timezone.utc),
        )
        self.assertEqual(built["status"], "built")
        self.assertEqual(built["songs"], 2)

        again = builder.build_index(
            state_dir=state, cache_dir=cache, limit=2, mb_dump=self.mb_dump, lb_dump=self.lb_dump,
            deezer_chart=self.chart,
        )
        self.assertEqual(again["status"], "up_to_date")

        index = SongIndex(str(state))
        self.assertTrue(index.ready())
        self.assertEqual(index.status()["songs"], 2)
        bohemian = index.lookup("Queen", "Bohemian Rhapsody")
        self.assertEqual(len(bohemian), 1)
        self.assertEqual(bohemian[0]["mbid"], "11111111-1111-1111-1111-111111111111")
        self.assertEqual(bohemian[0]["album"], "A Night at the Opera")
        self.assertEqual(bohemian[0]["year"], 1975)
        self.assertEqual(bohemian[0]["isrc"], "GBUM71029604")
        self.assertEqual(index.search("Bohemian Rapsody")[0]["mbid"], "11111111-1111-1111-1111-111111111111")
        midnight = index.lookup("M83", "Midnight City")
        self.assertEqual(midnight[0]["mbid"], "22222222-2222-2222-2222-222222222222")
        self.assertEqual(index.lookup("Queen", "Video Only Track"), [])

    def test_coverage_report_is_readonly_and_classifies_matches_and_junk(self):
        state = self.root / "state"
        builder.build_index(
            state_dir=state, cache_dir=self.root / "cache", limit=10, mb_dump=self.mb_dump,
            lb_dump=self.lb_dump, deezer_chart=self.chart,
        )
        lib_db = self.root / ".library-index.sqlite3"
        with closing(sqlite3.connect(lib_db)) as db:
            db.execute("CREATE TABLE tracks (id TEXT PRIMARY KEY, title TEXT, artist TEXT)")
            db.executemany(
                "INSERT INTO tracks VALUES(?, ?, ?)",
                [
                    ("id-1", '"Bohemian" Rhapsody', "Queen"),
                    ("id-2", "Midnight City (2021 Remaster) [Official Audio]", "M83"),
                    ("id-3", "Track 5", "Unknown"),
                    ("id-4", "02 - Intro.mp3", "Unknown"),
                    ("id-5", "Missing Ballad", "Unknown Artist"),
                    ("id-6", "Missing Ballad (Live)", "Unknown Artist"),
                    ("id-7", "Another Missing Song", "Another Band"),
                ],
            )
            db.commit()
        before = lib_db.read_bytes()
        stats = coverage.analyze_coverage(lib_db, state / ".song-index.sqlite3", top=30)
        self.assertEqual(lib_db.read_bytes(), before)
        self.assertEqual(stats["total"], 7)
        self.assertEqual(stats["exact_match"], 1)
        self.assertEqual(stats["fuzzy_match"], 1)
        self.assertEqual(stats["no_match"], 5)
        self.assertEqual(stats["local_junk"], 2)
        self.assertEqual(stats["real_unmatched"], 3)
        self.assertEqual(stats["top_unmatched"][0]["count"], 2)
        report = coverage.format_report(stats)
        self.assertIn("Exact match: 1", report)
        self.assertIn("Fuzzy match: 1", report)
        self.assertIn("local file junk: 2", report)
        self.assertIn("Unknown Artist - Missing Ballad (2x)", report)


if __name__ == "__main__":
    unittest.main()
