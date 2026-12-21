from tests.test_music_web import Base

API = "/api/fitness"
FIRST, SECOND = "a" * 32, "b" * 32
BEEP = {"level": 7, "shuttle": 3, "total_shuttles": 52, "distance_m": 1040, "stopped_by": "Runner", "last_speed_kmh": 8.6,
        "start_kmh": 8.0, "step_kmh": 0.1, "ceiling_level": 22, "rung": 1}


class FitnessTests(Base):
    extra = {"FAMILY_PROFILES": True, "ALLOWED_USERS": ["sample-a", "sample-b"], "WORDLE_DAILY_ANSWER": lambda day: "apple"}

    def selected(self, name):
        client = self.app.test_client()
        token = self.go(client, "GET", "/api/connect").json["csrf_token"]
        response = self.post(client, token, "/api/profile/select", json=self.profile_credentials(name))
        self.assertEqual(response.status_code, 200)
        return client, response.json["csrf_token"]

    def put(self, client, token, entry_id, payload):
        return self.go(client, "PUT", f"{API}/{entry_id}", json=payload, headers={"X-CSRF-Token": token})

    def test_results_are_saved_per_profile_and_retries_do_not_duplicate(self):
        owner, token = self.selected("sample-a")
        other, other_token = self.selected("sample-b")
        entry = {"kind": "beep", "at": 1796000000, "data": BEEP}
        self.assertEqual(self.put(owner, token, FIRST, entry).status_code, 201)
        self.assertEqual(self.put(owner, token, FIRST, entry).status_code, 200)
        self.assertEqual(self.put(owner, token, SECOND, {"kind": "weighin", "at": 1796100000, "data": {"kg": 78.4}}).status_code, 201)
        listed = self.go(owner, "GET", API).json["entries"]
        self.assertEqual([item["id"] for item in listed], [SECOND, FIRST])
        self.assertEqual(self.go(owner, "GET", API + "?kind=beep").json["entries"][0]["data"]["level"], 7)
        self.assertEqual(self.go(other, "GET", API).json["entries"], [])
        self.assertEqual(self.go(other, "GET", API + "?kind=other").status_code, 400)
        self.assertEqual(self.go(other, "DELETE", f"{API}/{FIRST}", headers={"X-CSRF-Token": other_token}).status_code, 404)
        self.assertEqual(self.go(owner, "DELETE", f"{API}/{FIRST}", headers={"X-CSRF-Token": token}).status_code, 200)
        self.assertEqual(len(self.go(owner, "GET", API).json["entries"]), 1)

    def test_a_shapes_board_opens_to_the_family_once_you_solved_it(self):
        owner, token = self.selected("sample-a")
        other, other_token = self.selected("sample-b")
        path = f"{API}/shared/shapes/{FIRST}"
        board = {"seed": "daily-2026-12-19", "level": "Hard", "daily": True, "active_ms": 412000, "moves": 31, "turns": 18, "steps": [[0, 0, 0, 0, 5000]]}
        self.assertEqual(self.put(owner, token, FIRST, {"kind": "shapes", "at": 1797600000, "data": board}).status_code, 201)
        self.assertEqual(self.go(other, "GET", path).json["entries"], [])
        self.assertEqual(self.put(other, other_token, FIRST, {"kind": "shapes", "at": 1797600100, "data": {**board, "active_ms": 90000}}).status_code, 201)
        entries = self.go(other, "GET", path).json["entries"]
        self.assertEqual([(entry["author"], entry["data"]["active_ms"]) for entry in entries], [("sample-a", 412000), ("sample-b", 90000)])
        self.assertEqual(self.go(other, "GET", f"{API}/shared/shapes/{SECOND}").json["entries"], [])
        self.assertEqual(self.go(other, "GET", f"{API}/shared/shapes/short").status_code, 400)
        self.assertEqual(self.go(other, "GET", f"{API}/shared/topple/{FIRST}").json["entries"], [])
        self.assertEqual(self.go(other, "GET", f"{API}/shared/weighin/{FIRST}").status_code, 404)

    def test_invalid_results_are_refused(self):
        owner, token = self.selected("sample-a")
        for bad in ({"kind": "beep", "at": 1796000000, "data": {**BEEP, "stopped_by": "Quit"}},
                    {"kind": "beep", "at": 1796000000, "data": {**BEEP, "level": 0}},
                    {"kind": "beep", "at": 1796000000, "data": {**BEEP, "extra": 1}},
                    {"kind": "weighin", "at": 1796000000, "data": {"kg": 5}},
                    {"kind": "workout", "at": 1796000000, "data": {}},
                    {"kind": "weighin", "at": -1, "data": {"kg": 70}}):
            self.assertEqual(self.put(owner, token, FIRST, bad).status_code, 400, bad)
        self.assertEqual(self.put(owner, token, "short", {"kind": "weighin", "at": 1796000000, "data": {"kg": 70}}).status_code, 400)
        self.assertEqual(self.put(owner, token, FIRST, {"kind": "weighin", "at": 1796000000, "data": {"kg": 70}}).status_code, 201)
        self.assertEqual(self.put(owner, token, FIRST, {"kind": "beep", "at": 1796000000, "data": BEEP}).status_code, 409)

    def test_record_photos_are_private_to_each_profile(self):
        owner, token = self.selected("sample-a")
        other, other_token = self.selected("sample-b")
        photo, path = b"\xff\xd8\xff\xe0" + b"\x00" * 64 + b"\xff\xd9", f"{API}/photos/{FIRST}"
        send = lambda client, key, data, at=path: self.go(client, "PUT", at, data=data, headers={"X-CSRF-Token": key, "Content-Type": "image/jpeg"})
        self.assertEqual(send(owner, token, photo).status_code, 201)
        self.assertEqual(send(owner, token, photo).status_code, 200)
        self.assertEqual(self.go(owner, "GET", f"{API}/photos").json["ids"], [FIRST])
        fetched = self.go(owner, "GET", path)
        self.assertEqual((fetched.status_code, fetched.data, fetched.mimetype), (200, photo, "image/jpeg"))
        self.assertEqual(self.go(other, "GET", f"{API}/photos").json["ids"], [])
        self.assertEqual(self.go(other, "GET", path).status_code, 404)
        self.assertEqual(send(owner, token, b"GIF89a" + b"\x00" * 64).status_code, 400)
        self.assertEqual(send(owner, token, photo, f"{API}/photos/short").status_code, 400)
        self.assertEqual(send(owner, token, b"\xff\xd8\xff" + b"\x00" * (900 * 1024) + b"\xff\xd9").status_code, 413)
        self.assertEqual(self.go(other, "DELETE", path, headers={"X-CSRF-Token": other_token}).status_code, 404)
        self.assertEqual(self.go(owner, "DELETE", path, headers={"X-CSRF-Token": token}).status_code, 200)
        self.assertEqual(self.go(owner, "GET", path).status_code, 404)
