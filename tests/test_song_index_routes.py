from pathlib import Path
from unittest.mock import patch

from test_music_web import Base


LOOKUP = "/api/songs/lookup"


class SongIndexRoutes(Base):
    extra = {"FAMILY_PROFILES": True}

    def setUp(self):
        super().setUp()
        self.client = self.app.test_client()
        csrf = self.go(self.client, "GET", "/api/connect").json["csrf_token"]
        self.post(self.client, csrf, "/api/profile/select", json={"profile_id": "sample-a"})
        self.index = self.app.extensions["song_index"]

    def test_requires_signed_in_profile_and_handles_missing_index(self):
        anonymous = self.app.test_client()
        self.assertEqual(self.go(anonymous, "GET", LOOKUP + "?q=queen").status_code, 401)
        reply = self.go(self.client, "GET", LOOKUP + "?q=queen")
        self.assertEqual(reply.status_code, 200)
        self.assertEqual(reply.json, {"results": [], "ready": False})

    def test_validation_and_local_lookup_with_no_network_calls(self):
        self.index.save_songs([
            {
                "mbid": "11111111-1111-1111-1111-111111111111",
                "title": "Bohemian Rhapsody",
                "artist": "Queen",
                "artist_credit": "Queen",
                "album": "A Night at the Opera",
                "year": 1975,
                "length_ms": 354000,
                "isrc": "GBUM71029604",
                "popularity": 950.0,
            },
        ])
        self.index.set_state(ready="1")
        for query in ({}, {"q": ""}, {"q": "q" * 151}, {"q": "a\x00b"}, {"q": "queen", "limit": "0"},
                      {"q": "queen", "limit": "21"}, {"q": "queen", "limit": "abc"}, {"artist": "Queen"}):
            with self.subTest(query=query):
                self.assertEqual(self.go(self.client, "GET", LOOKUP, query_string=query).status_code, 400)

        with patch("urllib.request.build_opener", side_effect=AssertionError("network call forbidden")):
            by_q = self.go(self.client, "GET", LOOKUP, query_string={"q": "Queen - Bohemian Rhapsody", "limit": "5"})
            self.assertEqual(by_q.status_code, 200)
            self.assertTrue(by_q.json["ready"])
            self.assertEqual(by_q.json["results"][0]["mbid"], "11111111-1111-1111-1111-111111111111")

            by_pair = self.go(
                self.client, "GET", LOOKUP,
                query_string={"artist": "Queen", "title": "Bohemian Rhapsody (2011 Remaster)"},
            )
            self.assertEqual(by_pair.status_code, 200)
            self.assertEqual(by_pair.json["results"][0]["match"], "core")

    def test_rate_limit_and_security_review_inventory(self):
        for _ in range(120):
            self.assertEqual(self.go(self.client, "GET", LOOKUP + "?q=queen").status_code, 200)
        self.assertEqual(self.go(self.client, "GET", LOOKUP + "?q=queen").status_code, 429)

        review = (Path(__file__).resolve().parents[1] / "docs" / "SECURITY_REVIEW.md").read_text(encoding="utf-8")
        listed = review.split("## Complete route inventory", 1)[1].split("```text\n", 1)[1].split("```", 1)[0]
        self.assertIn("GET /api/songs/lookup", listed.splitlines())
