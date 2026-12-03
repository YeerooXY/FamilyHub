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
from unittest.mock import patch
import urllib.error

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from music_web.library.song_index import SongIndex
from music_web.library.song_index_catalogue import get_album, get_artist, search_artists


def load_script(name, filename):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


builder = load_script("song_index_build", "song-index-build.py")
coverage = load_script("song_index_coverage", "song-index-coverage.py")


def _write_tar(path, mode_open, tables):
    with mode_open(path, "wb") as raw, tarfile.open(fileobj=raw, mode="w") as tar:
        for name, lines in tables.items():
            payload = ("\n".join(lines) + "\n").encode("utf-8")
            info = tarfile.TarInfo(name)
            info.size = len(payload)
            tar.addfile(info, io.BytesIO(payload))


def build_mb_tar_bz2(path):
    tables = {
        "mbdump/artist_type": ["1\tPerson", "2\tGroup"],
        "mbdump/iso_3166_1": ["222\tGB", "74\tFR", "221\tUS"],
        "mbdump/language": ["120\teng\teng\ten\tEnglish\t1\teng", "140\tfre\tfra\tfr\tFrench\t1\tfra"],
        "mbdump/release_group_primary_type": ["1\tAlbum", "2\tSingle", "3\tEP"],
        "mbdump/release_group_secondary_type": ["1\tCompilation", "2\tSoundtrack", "6\tLive", "7\tRemix"],
        "mbdump/release_status": ["1\tOfficial", "2\tPromotion"],
        "mbdump/genre": [
            "1\t10000000-0000-0000-0000-000000000001\tRock",
            "2\t10000000-0000-0000-0000-000000000002\tClassic Rock",
            "3\t10000000-0000-0000-0000-000000000003\tOpera",
            "4\t10000000-0000-0000-0000-000000000004\tSynthpop",
            "5\t10000000-0000-0000-0000-000000000005\tElectronic",
            "6\t10000000-0000-0000-0000-000000000006\tFolk",
        ],
        "mbdump/artist": [
            "10\ta1000000-0000-0000-0000-000000000010\tQueen\tQueen\t1970\t\\N\t\\N\t\\N\t\\N\t\\N\t2\t222\t\\N\t\t0\t\\N\tf\t\\N\t\\N",
            "20\ta2000000-0000-0000-0000-000000000020\tM83\tM83\t2001\t\\N\t\\N\t\\N\t\\N\t\\N\t1\t74\t\\N\t\t0\t\\N\tf\t\\N\t\\N",
            "21\ta2100000-0000-0000-0000-000000000021\tGuest\tGuest\t\\N\t\\N\t\\N\t\\N\t\\N\t\\N\t1\t\\N\t\\N\t\t0\t\\N\tf\t\\N\t\\N",
            "30\ta3000000-0000-0000-0000-000000000030\tRare Artist\tRare Artist\t\\N\t\\N\t\\N\t\\N\t\\N\t\\N\t1\t\\N\t\\N\t\t0\t\\N\tf\t\\N\t\\N",
            "40\ta4000000-0000-0000-0000-000000000040\tClassic Artist\tArtist, Classic\t1965\t\\N\t\\N\t\\N\t\\N\t\\N\t1\t221\t\\N\t\t0\t\\N\tf\t\\N\t\\N",
        ],
        "mbdump/artist_credit": [
            "1\tQueen\t1\t10\t2020-01-01\t0\taaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            "2\tM83 feat. Guest\t2\t5\t2020-01-01\t0\tbbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
            "3\tRare Artist\t1\t1\t2020-01-01\t0\tcccccccc-cccc-cccc-cccc-cccccccccccc",
            "4\tClassic Artist\t1\t1\t2020-01-01\t0\tdddddddd-aaaa-aaaa-aaaa-dddddddddddd",
        ],
        "mbdump/artist_credit_name": [
            "1\t0\t10\tQueen\t",
            "2\t0\t20\tM83\t feat. ",
            "2\t1\t21\tGuest\t",
            "3\t0\t30\tRare Artist\t",
            "4\t0\t40\tClassic Artist\t",
        ],
        "mbdump/recording": [
            "101\t11111111-1111-1111-1111-111111111111\t\"Bohemian\" Rhapsody\t1\t354000\t\t0\t2020-01-01\tf",
            "102\t11111111-1111-1111-1111-111111111112\t\"Bohemian\" Rhapsody (2011 Remaster)\t1\t354000\t\t0\t2020-01-01\tf",
            "103\t22222222-2222-2222-2222-222222222222\tMidnight City\t2\t243000\t\t0\t2020-01-01\tf",
            "104\t33333333-3333-3333-3333-333333333333\tObscure Tune\t3\t\\N\t\t0\t2020-01-01\tf",
            "105\t44444444-4444-4444-4444-444444444444\tVideo Only Track\t1\t200000\t\t0\t2020-01-01\tt",
            "106\t55555555-5555-5555-5555-555555555555\tClassic Ballad\t4\t215000\t\t0\t2020-01-01\tf",
        ],
        "mbdump/isrc": [
            "1\t101\tGBUM71029604\t0\t2020-01-01",
            "2\t103\tFRZ011100123\t0\t2020-01-01",
            "3\t106\tUSCL17200001\t0\t2020-01-01",
        ],
        "mbdump/recording_alias": [
            "1\t101\tBohemian Rapsody\ten\t0\t2020-01-01\t1\tBohemian Rapsody\t\\N\t\\N\t\\N\t\\N\t\\N\t\\N\tf\tf",
        ],
        "mbdump/release_group": [
            "201\tdddddddd-dddd-dddd-dddd-dddddddddddd\tA Night at the Opera\t1\t1\t\t0\t2020-01-01",
            "202\teeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee\tGreatest Hits\t1\t1\t\t0\t2020-01-01",
            "203\tffffffff-ffff-ffff-ffff-ffffffffffff\tHurry Up, We're Dreaming\t2\t1\t\t0\t2020-01-01",
            "204\t99999999-9999-9999-9999-999999999999\tClassic Album\t4\t1\t\t0\t2020-01-01",
        ],
        "mbdump/release_group_secondary_type_join": [
            "202\t1\t2020-01-01",
        ],
        "mbdump/release": [
            "301\t91111111-1111-1111-1111-111111111111\tA Night at the Opera\t1\t201\t1\t1\t120\t28\t\t\t0\t-1\t2020-01-01",
            "302\t92222222-2222-2222-2222-222222222222\tGreatest Hits\t1\t202\t1\t1\t120\t28\t\t\t0\t-1\t2020-01-01",
            "303\t93333333-3333-3333-3333-333333333333\tHurry Up, We're Dreaming\t2\t203\t1\t1\t\\N\t28\t\t\t0\t-1\t2020-01-01",
            "304\t94444444-4444-4444-4444-444444444444\tClassic Album\t4\t204\t1\t1\t120\t28\t\t\t0\t-1\t2020-01-01",
            "305\t95555555-5555-5555-5555-555555555555\tClassic Album (Reissue)\t4\t204\t1\t1\t120\t28\t\t\t0\t-1\t2020-01-01",
        ],
        "mbdump/release_country": [
            "301\t222\t1975\t11\t21",
            "302\t222\t1981\t10\t26",
            "303\t74\t2011\t10\t18",
        ],
        "mbdump/release_unknown_country": [
            "304\t1972\t\\N\t\\N",
            "305\t1995\t\\N\t\\N",
        ],
        "mbdump/medium": [
            "401\t301\t1\t1\t\t0\t2020-01-01\t12\t81111111-1111-1111-1111-111111111111",
            "402\t302\t1\t1\t\t0\t2020-01-01\t17\t82222222-2222-2222-2222-222222222222",
            "403\t303\t1\t1\t\t0\t2020-01-01\t22\t83333333-3333-3333-3333-333333333333",
            "404\t304\t1\t1\t\t0\t2020-01-01\t10\t84444444-4444-4444-4444-444444444444",
            "405\t305\t2\t1\t\t0\t2020-01-01\t10\t85555555-5555-5555-5555-555555555555",
        ],
        "mbdump/track": [
            "501\t71111111-1111-1111-1111-111111111111\t101\t401\t11\t11\tBohemian Rhapsody\t1\t354000\t0\t2020-01-01\tf",
            "502\t72222222-2222-2222-2222-222222222222\t101\t402\t1\t1\tBohemian Rhapsody\t1\t354000\t0\t2020-01-01\tf",
            "503\t73333333-3333-3333-3333-333333333333\t102\t402\t2\t2\tBohemian Rhapsody (2011 Remaster)\t1\t354000\t0\t2020-01-01\tf",
            "504\t74444444-4444-4444-4444-444444444444\t103\t403\t2\t2\tMidnight City\t2\t243000\t0\t2020-01-01\tf",
            "505\t75555555-5555-5555-5555-555555555555\t106\t404\t4\t4\tClassic Ballad\t4\t215000\t0\t2020-01-01\tf",
            "506\t76666666-6666-6666-6666-666666666666\t106\t405\t1\t1\tClassic Ballad\t4\t215000\t0\t2020-01-01\tf",
        ],
        "mbdump/l_recording_work": [
            "1\t1\t103\t900\t0\t2020-01-01\t0\t\t",
        ],
        "mbdump/work_language": [
            "900\t140\t0\t2020-01-01",
        ],
    }
    _write_tar(path, bz2.open, tables)


def build_mb_derived_tar_bz2(path):
    tables = {
        "mbdump/tag": [
            "1\tRock\t100",
            "2\tClassic-Rock\t80",
            "3\tCLASSIC ROCK\t50",
            "4\tOpera\t40",
            "5\tSynthpop\t60",
            "6\tElectronic\t30",
            "7\tnot-a-genre\t999",
            "8\tFolk\t25",
        ],
        "mbdump/recording_tag": [
            "101\t4\t12",
            "101\t7\t500",
            "103\t5\t15",
        ],
        "mbdump/release_group_tag": [
            "201\t2\t30",
            "201\t3\t20",
        ],
        "mbdump/artist_tag": [
            "10\t1\t90",
            "20\t6\t40",
            "40\t8\t10",
        ],
    }
    _write_tar(path, bz2.open, tables)


def build_lb_tar_gz(path):
    def listen(user, mbid):
        return json.dumps({
            "user_name": user, "listened_at": 1732924800,
            "track_metadata": {"mbid_mapping": {"recording_mbid": mbid}},
        })

    rows = [
        listen("u1", "11111111-1111-1111-1111-111111111111"),
        listen("u2", "11111111-1111-1111-1111-111111111111"),
        # Remaster has higher user count in LB to verify canonical album preference still picks 101.
        *(listen(f"r{i}", "11111111-1111-1111-1111-111111111112") for i in range(4)),
        *(listen("replay-user", "33333333-3333-3333-3333-333333333333") for _ in range(12)),
        listen("u3", "44444444-4444-4444-4444-444444444444"),
    ]
    _write_tar(path, gzip.open, {"lbdump/listens/0.listens": rows})


class FakeResponse(io.BytesIO):
    def __init__(self, data, status=200, headers=None):
        super().__init__(data)
        self.status = status
        self.headers = headers or {"Content-Length": str(len(data))}

    def getcode(self):
        return self.status


class FakeOpener:
    def __init__(self, blobs, head_lengths=None):
        self.blobs = blobs
        self.head_lengths = head_lengths or {}
        self.calls = []

    def open(self, req, timeout=30):
        url = req.full_url if hasattr(req, "full_url") else req
        method = req.get_method() if hasattr(req, "get_method") else "GET"
        headers = {k.lower(): v for k, v in req.header_items()} if hasattr(req, "header_items") else {}
        self.calls.append((method, url, headers.get("range")))
        if url not in self.blobs:
            raise urllib.error.HTTPError(url, 404, "Not Found", {}, None)
        data = self.blobs[url]
        if method == "HEAD":
            length = self.head_lengths.get(url, len(data))
            return FakeResponse(b"", status=200, headers={"Content-Length": str(length)})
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
        self.mb_derived = self.root / "mbdump-derived.tar.bz2"
        self.lb_dump = self.root / "lb.tar.gz"
        self.chart = self.root / ".deezer-chart.json"
        build_mb_tar_bz2(self.mb_dump)
        build_mb_derived_tar_bz2(self.mb_derived)
        build_lb_tar_gz(self.lb_dump)
        self.chart.write_text(json.dumps({"artists": ["m83"], "songs": [["m83", "midnight city"]]}), encoding="utf-8")

    def test_resumable_download_incremental_lb_filtering_and_checksums(self):
        payload = b"0123456789abcdef"
        digest = hashlib.sha256(payload).hexdigest()
        mb_url = builder.MB_BASE + "20261201-000001/mbdump.tar.bz2"
        derived_url = builder.MB_BASE + "20261201-000001/mbdump-derived.tar.bz2"
        empty_dir = "listenbrainz-dump-11-20261202-000000-incremental"
        real_dir = "listenbrainz-dump-10-20261201-000000-incremental"
        empty_file = "listenbrainz-listens-dump-11-20261202-000000-incremental.tar.zst"
        real_file = "listenbrainz-listens-dump-10-20261201-000000-incremental.tar.zst"
        real_url = builder.LB_BASE + f"{real_dir}/{real_file}"
        empty_url = builder.LB_BASE + f"{empty_dir}/{empty_file}"
        opener = FakeOpener(
            {
                builder.MB_BASE + "LATEST": b"20261201-000001\n",
                builder.MB_BASE + "20261201-000001/SHA256SUMS": (
                    f"{digest} *mbdump.tar.bz2\n{digest} *mbdump-derived.tar.bz2\n".encode()
                ),
                mb_url: payload,
                derived_url: payload,
                builder.LB_BASE: f'<a href="{empty_dir}/">e</a><a href="{real_dir}/">r</a>'.encode(),
                builder.LB_BASE + f"{empty_dir}/": f'<a href="{empty_file}">f</a>'.encode(),
                empty_url: b"tiny",
                builder.LB_BASE + f"{real_dir}/": f'<a href="{real_file}">f</a><a href="{real_file}.sha256">s</a>'.encode(),
                real_url + ".sha256": f"{digest}  {real_file}\n".encode(),
                real_url: payload,
            },
            head_lengths={empty_url: 2800, real_url: 2_000_000, derived_url: 123456},
        )
        snap, resolved_mb, sha = builder.resolve_mb_snapshot(builder.MB_BASE, opener)
        self.assertEqual((snap, resolved_mb, sha), ("20261201-000001", mb_url, digest))
        d_url, d_sha, d_len = builder.resolve_mb_derived(builder.MB_BASE, snap, opener)
        self.assertEqual((d_url, d_sha, d_len), (derived_url, digest, 123456))
        lb_items = builder.resolve_lb_incremental_dumps(builder.LB_BASE, opener, days=60)
        self.assertEqual(len(lb_items), 1)
        self.assertEqual(lb_items[0]["dump"], real_dir)
        self.assertEqual(lb_items[0]["sha256"], digest)

        dest = self.root / "dl.bin"
        part = self.root / "dl.bin.part"
        part.write_bytes(payload[:6])
        builder.download_file(mb_url, dest, digest, opener=opener, chunk_size=4)
        self.assertEqual(dest.read_bytes(), payload)
        self.assertEqual(opener.calls[-1], ("GET", mb_url, "bytes=6-"))

        bad = self.root / "bad.bin"
        with self.assertRaises(ValueError):
            builder.download_file(mb_url, bad, "0" * 64, opener=opener)
        self.assertFalse(bad.exists())

    def test_zstd_streaming_pipes_without_decompressed_files(self):
        tar_buf = io.BytesIO()
        payload = b'{"user_name":"u1","track_metadata":{"mbid_mapping":{"recording_mbid":"11111111-1111-1111-1111-111111111111"}}}\n'
        with tarfile.open(fileobj=tar_buf, mode="w") as tar:
            info = tarfile.TarInfo("listens/0.listens")
            info.size = len(payload)
            tar.addfile(info, io.BytesIO(payload))
        fake_zst = self.root / "sample.tar.zst"
        fake_zst.write_bytes(b"zst-placeholder")

        class FakeProc:
            def __init__(self):
                self.stdout = io.BytesIO(tar_buf.getvalue())
                self.stderr = io.BytesIO(b"")
                self._rc = None

            def wait(self):
                self._rc = 0
                return 0

            def poll(self):
                return self._rc

            def kill(self):
                self._rc = -9

        with patch("shutil.which", return_value="/usr/bin/zstd"), patch("subprocess.Popen", return_value=FakeProc()) as popen:
            members = [(name, lines.read()) for name, lines in builder._common.iter_archive_files(fake_zst, lambda n: n.endswith(".listens"))]
        self.assertEqual(popen.call_args.args[0], ["/usr/bin/zstd", "-dc", str(fake_zst)])
        self.assertEqual(len(members), 1)
        self.assertIn("11111111-1111-1111-1111-111111111111", members[0][1])

    def test_build_deduplicates_to_studio_album_builds_catalogue_genres_and_respects_window(self):
        state = self.root / "state"
        cache = self.root / "cache"
        paused = builder.build_index(
            state_dir=state, cache_dir=cache, limit=4, mb_dump=self.mb_dump, mb_derived_dump=self.mb_derived,
            lb_dump=self.lb_dump, deezer_chart=self.chart, night_window=True,
            clock=lambda: datetime(2026, 12, 1, 7, 0, tzinfo=timezone.utc),
        )
        self.assertEqual(paused["status"], "window_closed")

        built = builder.build_index(
            state_dir=state, cache_dir=cache, limit=4, mb_dump=self.mb_dump, mb_derived_dump=self.mb_derived,
            lb_dump=self.lb_dump, deezer_chart=self.chart, night_window=True,
            clock=lambda: datetime(2026, 12, 1, 1, 30, tzinfo=timezone.utc),
        )
        self.assertEqual(built["status"], "built")
        self.assertEqual(built["songs"], 4)

        again = builder.build_index(
            state_dir=state, cache_dir=cache, limit=4, mb_dump=self.mb_dump, mb_derived_dump=self.mb_derived,
            lb_dump=self.lb_dump, deezer_chart=self.chart,
        )
        self.assertEqual(again["status"], "up_to_date")

        index = SongIndex(str(state))
        self.assertTrue(index.ready())
        bohemian = index.lookup("Queen", "Bohemian Rhapsody")
        self.assertEqual(len(bohemian), 1)
        self.assertEqual(bohemian[0]["mbid"], "11111111-1111-1111-1111-111111111111")
        self.assertEqual(bohemian[0]["album"], "A Night at the Opera")
        self.assertEqual(bohemian[0]["year"], 1975)
        self.assertEqual(bohemian[0]["disc"], 1)
        self.assertEqual(bohemian[0]["track_number"], 11)
        self.assertEqual(bohemian[0]["language"], "en")
        self.assertEqual(bohemian[0]["genres"], ["opera", "classic rock", "rock"])
        self.assertEqual(index.search("Bohemian Rapsody")[0]["mbid"], "11111111-1111-1111-1111-111111111111")
        self.assertEqual(index.lookup("Queen", "Bohemian Rhapsody (2011 Remaster)")[0]["mbid"], "11111111-1111-1111-1111-111111111111")

        midnight = index.lookup("M83", "Midnight City")
        self.assertEqual(midnight[0]["language"], "fr")
        self.assertEqual(midnight[0]["genres"], ["synthpop", "electronic"])

        classic = index.lookup("Classic Artist", "Classic Ballad")
        self.assertEqual(classic[0]["year"], 1972)
        self.assertEqual(classic[0]["genres"], ["folk"])
        self.assertEqual(index.lookup("Queen", "Video Only Track"), [])

        queen_hits = search_artists(index, "Queen")
        self.assertEqual((queen_hits[0]["name"], queen_hits[0]["country"], queen_hits[0]["song_count"], queen_hits[0]["album_count"]), ("Queen", "GB", 1, 1))
        queen_page = get_artist(index, queen_hits[0]["id"])
        self.assertEqual(queen_page["songs"][0]["title"], '"Bohemian" Rhapsody')
        album_page = get_album(index, queen_page["albums"][0]["id"])
        self.assertEqual(album_page["tracks"][0]["track_number"], 11)

        no_genres_state = self.root / "state-no-genres"
        builder.build_index(
            state_dir=no_genres_state, cache_dir=self.root / "cache-ng", limit=3,
            mb_dump=self.mb_dump, lb_dump=self.lb_dump, deezer_chart=self.chart, no_genres=True,
        )
        self.assertEqual(SongIndex(str(no_genres_state)).lookup("Queen", "Bohemian Rhapsody")[0]["genres"], [])

    def test_coverage_report_is_readonly_and_classifies_matches_and_junk(self):
        state = self.root / "state"
        builder.build_index(
            state_dir=state, cache_dir=self.root / "cache", limit=10, mb_dump=self.mb_dump,
            mb_derived_dump=self.mb_derived, lb_dump=self.lb_dump, deezer_chart=self.chart,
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
