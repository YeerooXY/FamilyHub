from pathlib import Path
from unittest.mock import patch

from test_music_web import Base


LOOKUP = "/api/songs/lookup"
ARTISTS = "/api/songs/artists"


class SongIndexRoutes(Base):
    extra = {"FAMILY_PROFILES": True}

    def setUp(self):
        super().setUp()
        self.client = self.app.test_client()
        csrf = self.go(self.client, "GET", "/api/connect").json["csrf_token"]
        self.post(self.client, csrf, "/api/profile/select", json={"profile_id": "sample-a"})
        self.index = self.app.extensions["song_index"]

    def _seed_catalogue(self):
        artist_ids = self.index.save_artists([
            {
                "mbid": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                "name": "Queen",
                "sort_name": "Queen",
                "type": "Group",
                "country": "GB",
                "begin_year": 1970,
                "popularity": 950.0,
            },
        ])
        album_ids = self.index.save_albums([
            {
                "mbid": "cccccccc-cccc-cccc-cccc-cccccccccccc",
                "title": "A Night at the Opera",
                "artist_id": artist_ids["aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"],
                "year": 1975,
                "type": "Album",
                "track_count": 12,
            },
        ])
        self.index.save_songs([
            {
                "mbid": "11111111-1111-1111-1111-111111111111",
                "title": "Bohemian Rhapsody",
                "artist": "Queen",
                "artist_credit": "Queen",
                "artist_id": artist_ids["aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"],
                "album": "A Night at the Opera",
                "album_id": album_ids["cccccccc-cccc-cccc-cccc-cccccccccccc"],
                "year": 1975,
                "length_ms": 354000,
                "disc": 1,
                "track_number": 11,
                "isrc": "GBUM71029604",
                "language": "en",
                "genres": ["rock", "opera"],
                "popularity": 950.0,
            },
            {
                "mbid": "22222222-2222-2222-2222-222222222222",
                "title": "Death on Two Legs",
                "artist": "Queen",
                "artist_credit": "Queen",
                "artist_id": artist_ids["aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"],
                "album": "A Night at the Opera",
                "album_id": album_ids["cccccccc-cccc-cccc-cccc-cccccccccccc"],
                "year": 1975,
                "length_ms": 223000,
                "disc": 1,
                "track_number": 1,
                "isrc": "GBUM71029600",
                "language": "en",
                "genres": ["rock"],
                "popularity": 400.0,
            },
        ])
        self.index.set_state(ready="1", schema_version="2")
        return artist_ids["aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"], album_ids["cccccccc-cccc-cccc-cccc-cccccccccccc"]

    def test_requires_signed_in_profile_and_handles_missing_index(self):
        anonymous = self.app.test_client()
        for path in (LOOKUP + "?q=queen", ARTISTS + "?q=queen", "/api/songs/artist/1", "/api/songs/album/1"):
            self.assertEqual(self.go(anonymous, "GET", path).status_code, 401)
        self.assertEqual(self.go(self.client, "GET", LOOKUP + "?q=queen").json, {"results": [], "ready": False})
        self.assertEqual(self.go(self.client, "GET", ARTISTS + "?q=queen").json, {"results": [], "ready": False})
        self.assertEqual(self.go(self.client, "GET", "/api/songs/artist/1").status_code, 404)
        self.assertEqual(self.go(self.client, "GET", "/api/songs/album/1").status_code, 404)

    def test_validation_and_local_catalogue_routes_with_no_network_calls(self):
        aid, alid = self._seed_catalogue()
        for query in ({}, {"q": ""}, {"q": "q" * 151}, {"q": "a\x00b"}, {"q": "queen", "limit": "0"},
                      {"q": "queen", "limit": "21"}, {"q": "queen", "limit": "abc"}, {"artist": "Queen"}):
            with self.subTest(route=LOOKUP, query=query):
                self.assertEqual(self.go(self.client, "GET", LOOKUP, query_string=query).status_code, 400)
        for query in ({}, {"q": ""}, {"q": "q" * 121}, {"q": "queen", "limit": "0"}, {"q": "queen", "limit": "21"}):
            with self.subTest(route=ARTISTS, query=query):
                self.assertEqual(self.go(self.client, "GET", ARTISTS, query_string=query).status_code, 400)
        for bad in ("/api/songs/artist/0", "/api/songs/artist/abc", f"/api/songs/artist/{aid}?limit=201", "/api/songs/album/0", "/api/songs/album/abc"):
            self.assertEqual(self.go(self.client, "GET", bad).status_code, 400)

        with patch("urllib.request.build_opener", side_effect=AssertionError("network call forbidden")):
            by_q = self.go(self.client, "GET", LOOKUP, query_string={"q": "Queen - Bohemian Rhapsody", "limit": "5"})
            self.assertEqual(by_q.status_code, 200)
            self.assertTrue(by_q.json["ready"])
            row = by_q.json["results"][0]
            self.assertEqual(row["mbid"], "11111111-1111-1111-1111-111111111111")
            self.assertEqual(row["genres"], ["rock", "opera"])
            self.assertEqual(row["language"], "en")
            self.assertEqual(row["track_number"], 11)

            by_pair = self.go(self.client, "GET", LOOKUP, query_string={"artist": "Queen", "title": "Bohemian Rhapsody (2011 Remaster)"})
            self.assertEqual(by_pair.json["results"][0]["match"], "core")

            artists = self.go(self.client, "GET", ARTISTS, query_string={"q": "Queen"})
            self.assertEqual(artists.status_code, 200)
            self.assertEqual((artists.json["results"][0]["song_count"], artists.json["results"][0]["album_count"]), (2, 1))

            artist_page = self.go(self.client, "GET", f"/api/songs/artist/{aid}")
            self.assertEqual(artist_page.status_code, 200)
            self.assertEqual([s["title"] for s in artist_page.json["songs"]], ["Bohemian Rhapsody", "Death on Two Legs"])
            self.assertEqual(artist_page.json["albums"][0]["title"], "A Night at the Opera")

            album_page = self.go(self.client, "GET", f"/api/songs/album/{alid}")
            self.assertEqual(album_page.status_code, 200)
            self.assertEqual([t["track_number"] for t in album_page.json["tracks"]], [1, 11])
            self.assertEqual(self.go(self.client, "GET", f"/api/songs/artist/{aid + 999}").status_code, 404)
            self.assertEqual(self.go(self.client, "GET", f"/api/songs/album/{alid + 999}").status_code, 404)

    def test_rate_limit_and_security_review_inventory(self):
        for _ in range(120):
            self.assertEqual(self.go(self.client, "GET", LOOKUP + "?q=queen").status_code, 200)
        self.assertEqual(self.go(self.client, "GET", LOOKUP + "?q=queen").status_code, 429)
        self.assertEqual(self.go(self.client, "GET", ARTISTS + "?q=queen").status_code, 429)

        review = (Path(__file__).resolve().parents[1] / "docs" / "SECURITY_REVIEW.md").read_text(encoding="utf-8")
        listed = set(review.split("## Complete route inventory", 1)[1].split("```text\n", 1)[1].split("```", 1)[0].splitlines())
        for route in ("GET /api/songs/lookup", "GET /api/songs/artists", "GET /api/songs/artist/<artist_id>", "GET /api/songs/album/<album_id>"):
            self.assertIn(route, listed)
