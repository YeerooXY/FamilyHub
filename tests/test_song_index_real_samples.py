from contextlib import closing
import importlib.util
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
import unittest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
SAMPLES = ROOT / "tests" / "fixtures" / "song_index_real"
LB_SAMPLE = ROOT / "tests" / "fixtures" / "song_index_lb" / "sample_incremental.jsonl"


def load_script(name, filename):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


common = load_script("song_index_common", "song-index-common.py")
lb_mod = load_script("song_index_lb", "song-index-lb.py")
mb_mod = load_script("song_index_mb", "song-index-mb.py")
builder = load_script("song_index_build", "song-index-build.py")


def read_sample_rows(filename, parser):
    lines = (SAMPLES / filename).read_text(encoding="utf-8").splitlines()
    return [row for line in lines if (row := parser(line.split("\t"))) is not None]


class RealSampleParserTests(unittest.TestCase):
    def test_parses_real_musicbrainz_table_samples_with_verified_column_indices(self):
        recordings = read_sample_rows("recording.sample", mb_mod.parse_recording_row)
        self.assertGreater(len(recordings), 300)
        self.assertEqual(recordings[0], (20937085, "0f42ab32-22cd-4dcf-927b-a8d9a183d68b", "Travelling Man", 2001233, 260000))
        wellerman = next(r for r in recordings if r[0] == 47349152)
        self.assertEqual(wellerman[2], "Wellerman")

        artists = read_sample_rows("artist.sample", mb_mod.parse_artist_row)
        self.assertGreater(len(artists), 300)
        al_street = next(a for a in artists if a[0] == 1172876)
        self.assertEqual(al_street, (1172876, "3e1bd546-d2a7-49cb-b38d-d70904a1d719", "Al Street", "Street, Al", None, None, 1, 222))
        seanews = next(a for a in artists if a[0] == 471075)
        self.assertEqual(seanews[4], 2001)

        ac = read_sample_rows("artist_credit.sample", mb_mod.parse_artist_credit_row)
        self.assertEqual(ac[0][0], 4229350)
        acn = read_sample_rows("artist_credit_name.sample", mb_mod.parse_artist_credit_name_row)
        self.assertEqual(acn[0], (578352, 0, 578352, "Gustav Ruppke"))
        self.assertIn((2, "Group"), read_sample_rows("artist_type.sample", mb_mod.parse_lookup_name_row))

        releases = read_sample_rows("release.sample", mb_mod.parse_release_row)
        self.assertEqual(releases[0], (9, "A Sorta Fairytale", 896742, 1, 120))
        self.assertEqual(releases[2], (3257193, "Kriminaltango et al", 2823308, None, None))

        rgs = read_sample_rows("release_group.sample", mb_mod.parse_release_group_row)
        self.assertEqual(rgs[0], (1964563, "f59da930-70ba-4992-a346-7ed2d8e3cda8", "Wande", 627364, 1))
        self.assertIn((1, "Album"), read_sample_rows("release_group_primary_type.sample", mb_mod.parse_lookup_name_row))
        self.assertIn((1, "Compilation"), read_sample_rows("release_group_secondary_type.sample", mb_mod.parse_lookup_name_row))
        self.assertEqual(read_sample_rows("release_group_secondary_type_join.sample", mb_mod.parse_rg_secondary_row)[0], (2, 1))
        self.assertIn((1, "Official"), read_sample_rows("release_status.sample", mb_mod.parse_lookup_name_row))

        self.assertEqual(read_sample_rows("release_country.sample", mb_mod.parse_release_country_row)[0], (3, 1997))
        self.assertEqual(read_sample_rows("release_unknown_country.sample", mb_mod.parse_release_unknown_country_row)[0], (1372866, 1998))
        self.assertEqual(read_sample_rows("medium.sample", mb_mod.parse_medium_row)[0], (3316155, 3046812, 1, 8))
        self.assertEqual(read_sample_rows("track.sample", mb_mod.parse_track_row)[0], (428644, 3254461, 1))
        self.assertEqual(read_sample_rows("isrc.sample", mb_mod.parse_isrc_row)[0], (10, "GBAAA9000038"))
        self.assertEqual(read_sample_rows("recording_alias.sample", mb_mod.parse_recording_alias_row)[0], (7827570, "Ungarische Rhapsodie Nr.15 A-Moll"))

        langs = dict(read_sample_rows("language.sample", mb_mod.parse_language_row))
        self.assertEqual(langs[866], "atj")
        self.assertEqual(langs[152], "gmh")
        self.assertEqual(read_sample_rows("l_recording_work.sample", mb_mod.parse_l_recording_work_row)[0], (20933682, 9446142))

    def test_compact_signal_array_roundtrip_with_real_recording_ids(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "signals.bin"
            arr = mb_mod.CompactSignalArray()
            for rec_id, _ in read_sample_rows("isrc.sample", mb_mod.parse_isrc_row):
                arr.mark_isrc(rec_id)
            for rec_id, _, _ in read_sample_rows("track.sample", mb_mod.parse_track_row):
                arr.inc_track(rec_id)
            arr.mark_isrc(47349152)
            arr.inc_track(47349152)
            arr.save(path, common.guard_path)

            loaded = mb_mod.CompactSignalArray.load(path, common.guard_path)
            self.assertEqual(loaded.get(10), (True, 0))
            self.assertEqual(loaded.get(11)[1], 5)
            self.assertEqual(loaded.get(47349152), (True, 1))
            self.assertEqual(loaded.get(99999999), (False, 0))

    def test_listenbrainz_incremental_jsonl_caps_per_user_plays_and_spills_to_sqlite(self):
        with TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "staging.sqlite3"
            with closing(sqlite3.connect(db_path)) as staging:
                staging.executescript(builder.STAGING_SCHEMA)
                lb_mod.load_listenbrainz(
                    staging, common=common, lb_dump=LB_SAMPLE, lb_base_url=None,
                    user_cap=5, spill_threshold=2,
                )
                rows = {
                    mbid: (listens, users, score)
                    for mbid, listens, users, score in staging.execute("SELECT mbid, listens, users, score FROM lb_pop")
                }
            self.assertEqual(rows["11111111-1111-1111-1111-111111111111"][:2], (2, 2))
            self.assertEqual(rows["22222222-2222-2222-2222-222222222222"][:2], (1, 1))
            # Spammer played 11111111-...-1112 seven times, capped at 5 listens from 1 user.
            self.assertEqual(rows["11111111-1111-1111-1111-111111111112"][:2], (5, 1))
            self.assertGreater(
                rows["11111111-1111-1111-1111-111111111111"][2],
                rows["11111111-1111-1111-1111-111111111112"][2],
            )


if __name__ == "__main__":
    unittest.main()
