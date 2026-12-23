from tests import test_fitness
from tests.test_fitness import API, FIRST, SECOND

AT = 1796000000
LIFT = {
    "exercise": "  Bench press ",
    "sets": [{"kg": 60, "reps": 8, "rir": 2, "warmup": False}, {"kg": 40.5, "reps": 10, "rir": 4, "warmup": True}],
    "note": " felt good ",
}
PROGRAM = {"name": " Hills ", "blocks": [{"seconds": 300, "kmh": 5.5, "incline": 0}, {"seconds": 60, "kmh": 8, "incline": 4.5}]}
CARDIO = {"name": " ", "seconds": 1800, "kcal": 250.5, "kg": 78.4, "stoppedEarly": False}
RIDE = {"sport": "cycling", "seconds": 2700, "effort": "moderate", "kcal": 340, "km": 14.5}


class FitnessKindTests(test_fitness.FitnessTests):
    def test_new_kinds_are_saved_and_cleaned(self):
        owner, token = self.selected("sample-a")
        third = "c" * 32
        cases = ((FIRST, "lift", LIFT, {**LIFT, "exercise": "Bench press", "note": "felt good"}),
                 (SECOND, "program", PROGRAM, {**PROGRAM, "name": "Hills"}),
                 (third, "cardio", CARDIO, {**CARDIO, "name": ""}))
        for entry_id, kind, data, expected in cases:
            self.assertEqual(self.put(owner, token, entry_id, {"kind": kind, "at": AT, "data": data}).status_code, 201, kind)
            self.assertEqual(self.go(owner, "GET", f"{API}?kind={kind}").json["entries"],
                             [{"id": entry_id, "kind": kind, "at": AT, "data": expected}])
        self.assertEqual(len(self.go(owner, "GET", API).json["entries"]), 3)

    def test_inclusive_limits_and_missing_lift_note(self):
        owner, token = self.selected("sample-a")
        cases = (
            (FIRST, "lift", {"exercise": "x", "sets": [
                {"kg": 0, "reps": 0, "rir": 0, "warmup": True},
                {"kg": 22.5, "reps": 8, "rir": -1, "warmup": False},
                {"kg": 500, "reps": 100, "rir": 10, "warmup": False},
            ]}),
            (SECOND, "program", {"name": "x" * 40, "blocks": [
                {"seconds": 10, "kmh": 0.5, "incline": 0},
                {"seconds": 14400, "kmh": 25, "incline": 15},
            ] * 20}),
            ("c" * 32, "cardio", {"name": "x" * 40, "seconds": 43200, "kcal": 20000, "kg": 300, "stoppedEarly": True}),
        )
        for entry_id, kind, data in cases:
            with self.subTest(kind=kind):
                entry = {"kind": kind, "at": AT, "data": data}
                self.assertEqual(self.put(owner, token, entry_id, entry).status_code, 201)
                self.assertEqual(self.go(owner, "GET", f"{API}?kind={kind}").json["entries"], [{"id": entry_id, **entry}])

    def test_program_keeps_repeated_pairs(self):
        owner, token = self.selected("sample-a")
        easy, hard = {"seconds": 120, "kmh": 6, "incline": 0}, {"seconds": 60, "kmh": 10, "incline": 1}
        program = {"name": "Six rounds", "blocks": [{**easy, "repeats": 6}, hard]}
        self.assertEqual(self.put(owner, token, FIRST, {"kind": "program", "at": AT, "data": program}).status_code, 201)
        self.assertEqual(self.go(owner, "GET", f"{API}?kind=program").json["entries"][0]["data"], program)
        for bad in ({"name": "x", "blocks": [easy, {**hard, "repeats": 2}]}, {"name": "x", "blocks": [{**easy, "repeats": 1}, hard]},
                    {"name": "x", "blocks": [{**easy, "repeats": 21}, hard]}, {"name": "x", "blocks": [{**easy, "repeats": "6"}, hard]}):
            with self.subTest(bad=bad):
                self.assertEqual(self.put(owner, token, SECOND, {"kind": "program", "at": AT, "data": bad}).status_code, 400)

    def test_timed_lift_counts_seconds(self):
        owner, token = self.selected("sample-a")
        carry = {"exercise": "Farmer carry", "timed": True, "sets": [{"kg": 20, "reps": 600, "rir": 0, "warmup": False, "goal_kg": 20, "goal_reps": 240}]}
        go = lambda data: self.put(owner, token, FIRST, {"kind": "lift", "at": AT, "data": data}).status_code
        self.assertEqual(go(carry), 201)
        # An older app that corrects a set leaves the mark out; the seconds stay seconds.
        older = {"exercise": "Farmer carry", "sets": [{"kg": 20, "reps": 45, "rir": 0, "warmup": False}]}
        self.assertEqual(go(older), 200)
        self.assertEqual(self.go(owner, "GET", f"{API}?kind=lift").json["entries"][0]["data"], {**older, "timed": True})
        for bad in ({**carry, "timed": 1}, {**carry, "timed": False}, {"exercise": "x", "sets": carry["sets"]},
                    {**carry, "sets": [{**carry["sets"][0], "reps": 601}]}, {**carry, "sets": [{**carry["sets"][0], "goal_reps": 601}]}):
            with self.subTest(bad=bad):
                self.assertEqual(self.put(owner, token, SECOND, {"kind": "lift", "at": AT, "data": bad}).status_code, 400)

    def test_lift_keeps_strong_day_flag(self):
        owner, token = self.selected("sample-a")
        lift = {"exercise": "Bench press", "sets": [{"kg": 60, "reps": 5, "rir": 2, "warmup": False}], "strong": True}
        self.assertEqual(self.put(owner, token, FIRST, {"kind": "lift", "at": AT, "data": lift}).status_code, 201)
        self.assertEqual(self.go(owner, "GET", f"{API}?kind=lift").json["entries"][0]["data"]["strong"], True)
        self.assertEqual(self.put(owner, token, SECOND, {"kind": "lift", "at": AT, "data": {**lift, "strong": "yes"}}).status_code, 400)

    def test_lift_keeps_light_day_flag(self):
        owner, token = self.selected("sample-a")
        lift = {"exercise": "Bench press", "sets": [{"kg": 50, "reps": 8, "rir": 2, "warmup": False}], "light": True}
        self.assertEqual(self.put(owner, token, FIRST, {"kind": "lift", "at": AT, "data": lift}).status_code, 201)
        self.assertEqual(self.go(owner, "GET", f"{API}?kind=lift").json["entries"][0]["data"], lift)
        for bad in ({"light": "yes"}, {"light": True, "strong": True}):
            self.assertEqual(self.put(owner, token, SECOND, {"kind": "lift", "at": AT, "data": {**lift, **bad}}).status_code, 400, bad)

    def test_sessions_done_elsewhere(self):
        owner, token = self.selected("sample-a")
        short = {key: value for key, value in RIDE.items() if key != "km"}
        for entry_id, data in ((FIRST, RIDE), (SECOND, {**short, "sport": "other", "effort": "easy", "seconds": 60, "kcal": 0})):
            self.assertEqual(self.put(owner, token, entry_id, {"kind": "activity", "at": AT, "data": data}).status_code, 201, data)
        entries = self.go(owner, "GET", f"{API}?kind=activity").json["entries"]
        self.assertEqual({entry["id"]: entry["data"] for entry in entries}[FIRST], RIDE)
        self.assertEqual(len(entries), 2)
        bad = ({"sport": "chess"}, {"sport": ["cycling"]}, {"effort": "max"}, {"effort": None}, {"seconds": 59}, {"seconds": 43201}, {"seconds": 60.5},
               {"kcal": -1}, {"kcal": 20001}, {"km": 0}, {"km": 1001}, {"km": "14"}, {"reason": "late"})
        for change in bad:
            self.assertEqual(self.put(owner, token, "c" * 32, {"kind": "activity", "at": AT, "data": {**RIDE, **change}}).status_code, 400, change)
        for key in short:
            missing = {name: value for name, value in RIDE.items() if name != key}
            self.assertEqual(self.put(owner, token, "c" * 32, {"kind": "activity", "at": AT, "data": missing}).status_code, 400, key)

    def test_lift_keeps_set_seconds(self):
        owner, token = self.selected("sample-a")
        timed = {"kg": 60, "reps": 0, "rir": 0, "warmup": False, "seconds": 42, "at": 1796000000}
        lift = {"exercise": "Bench press", "sets": [timed]}
        self.assertEqual(self.put(owner, token, FIRST, {"kind": "lift", "at": AT, "data": lift}).status_code, 201)
        kept = self.go(owner, "GET", f"{API}?kind=lift").json["entries"][0]["data"]["sets"][0]
        self.assertEqual((kept["seconds"], kept["at"]), (42, 1796000000))
        for bad in (0, 3601, 4.5, "42"):
            self.assertEqual(self.put(owner, token, SECOND, {"kind": "lift", "at": AT, "data": {"exercise": "Bench press", "sets": [{**timed, "seconds": bad}]}}).status_code, 400)
        for bad in (5, 4_200_000_000, 1.5e9, "1796000000"):
            self.assertEqual(self.put(owner, token, SECOND, {"kind": "lift", "at": AT, "data": {"exercise": "Bench press", "sets": [{**timed, "at": bad}]}}).status_code, 400)

    def test_lift_keeps_the_plan_and_the_workout_name(self):
        owner, token = self.selected("sample-a")
        planned = {"kg": 60, "reps": 9, "rir": 1, "warmup": False, "goal_kg": 57.5, "goal_reps": 8, "goal_max": 10}
        lift = {"exercise": "Bench press", "sets": [planned], "day": "push"}
        self.assertEqual(self.put(owner, token, FIRST, {"kind": "lift", "at": AT, "data": lift}).status_code, 201)
        self.assertEqual(self.go(owner, "GET", f"{API}?kind=lift").json["entries"][0]["data"], lift)
        for bad in ({"goal_kg": 501}, {"goal_reps": 8.5}, {"goal_max": 7}, {"goal_max": 101}):
            self.assertEqual(self.put(owner, token, SECOND, {"kind": "lift", "at": AT, "data": {**lift, "sets": [{**planned, **bad}]}}).status_code, 400, bad)
        for missing in ("goal_kg", "goal_reps"):
            part = {key: value for key, value in planned.items() if key != missing}
            self.assertEqual(self.put(owner, token, SECOND, {"kind": "lift", "at": AT, "data": {**lift, "sets": [part]}}).status_code, 400, missing)
        self.assertEqual(self.put(owner, token, SECOND, {"kind": "lift", "at": AT, "data": {**lift, "day": "monday"}}).status_code, 400)

    def test_lifts_and_runs_keep_their_heart_rate(self):
        owner, token = self.selected("sample-a")
        heart = {"bpm_avg": 132, "bpm_max": 171}
        lift = {"exercise": "Bench press", "sets": [{"kg": 60, "reps": 8, "rir": 2, "warmup": False}]}
        for entry_id, kind, data in ((FIRST, "lift", lift), (SECOND, "cardio", {**CARDIO, "name": "Hills"})):
            with self.subTest(kind=kind):
                def put(value):
                    return self.put(owner, token, entry_id, {"kind": kind, "at": AT, "data": value}).status_code

                def kept():
                    return self.go(owner, "GET", f"{API}?kind={kind}").json["entries"][0]["data"]
                self.assertEqual(put({**data, **heart}), 201)
                self.assertEqual(kept(), {**data, **heart})
                # An older app leaves the heart rate out when it saves a correction: the saved one stays.
                self.assertEqual(put(data), 200)
                self.assertEqual(kept(), {**data, **heart})
                # The line over time stays too, also when an app that does not know it sends the same numbers; new numbers drop it.
                line = {**heart, "bpm_line": [0, 98, 30, 171, 31, 0, 400, 120]}
                self.assertEqual(put({**data, **line}), 200)
                for older in (data, {**data, **heart}):
                    self.assertEqual(put(older), 200)
                    self.assertEqual(kept(), {**data, **line})
                for bad in ([], [0], [0, 172], [0, 24], [0, 120.5], [0, True], [30, 120, 0, 120], [-1, 120], [0, 120] * 241, "0,120", None):
                    self.assertEqual(put({**data, **heart, "bpm_line": bad}), 400, bad)
                self.assertEqual(put({**data, "bpm_line": [0, 120]}), 400)
                self.assertEqual(put({**data, "bpm_avg": 25, "bpm_max": 250}), 200)
                self.assertEqual(kept(), {**data, "bpm_avg": 25, "bpm_max": 250})
                for bad in ({"bpm_avg": 132}, {"bpm_max": 171}, {"bpm_avg": 24, "bpm_max": 171}, {"bpm_avg": 132, "bpm_max": 251}, {"bpm_avg": 172, "bpm_max": 171},
                            {"bpm_avg": 132.5, "bpm_max": 171}, {"bpm_avg": "132", "bpm_max": 171}, {"bpm_avg": True, "bpm_max": 171}, {"bpm_avg": None, "bpm_max": None}):
                    self.assertEqual(put({**data, **bad}), 400, bad)

    def test_request_limit_accepts_full_lift_with_escaped_unicode(self):
        owner, token = self.selected("sample-a")
        mark = "\U0001f3cb"
        lift = {"exercise": mark * 60, "sets": LIFT["sets"] * 15, "note": mark * 200}
        entry = {"kind": "lift", "at": AT, "data": lift}
        self.assertEqual(self.put(owner, token, FIRST, entry).status_code, 201)
        oversized = {**entry, "data": {**lift, "note": mark * 3000}}
        self.assertEqual(self.put(owner, token, FIRST, oversized).status_code, 413)
        self.assertEqual(self.go(owner, "GET", API + "?kind=lift").json["entries"][0]["data"], lift)

    def test_editing_a_program_reuses_its_id(self):
        owner, token = self.selected("sample-a")
        self.assertEqual(self.put(owner, token, FIRST, {"kind": "program", "at": AT, "data": PROGRAM}).status_code, 201)
        edited = {"name": "Hills 2", "blocks": [{"seconds": 600, "kmh": 6, "incline": 1}]}
        self.assertEqual(self.put(owner, token, FIRST, {"kind": "program", "at": AT, "data": edited}).status_code, 200)
        rejected = {**edited, "blocks": []}
        self.assertEqual(self.put(owner, token, FIRST, {"kind": "program", "at": AT, "data": rejected}).status_code, 400)
        entries = self.go(owner, "GET", API + "?kind=program").json["entries"]
        self.assertEqual(entries, [{"id": FIRST, "kind": "program", "at": AT, "data": edited}])
        self.assertEqual(self.go(owner, "DELETE", f"{API}/{FIRST}", headers={"X-CSRF-Token": token}).status_code, 200)
        self.assertEqual(self.go(owner, "GET", API + "?kind=program").json["entries"], [])

    def test_kind_mismatch_conflicts(self):
        owner, token = self.selected("sample-a")
        self.assertEqual(self.put(owner, token, FIRST, {"kind": "program", "at": AT, "data": PROGRAM}).status_code, 201)
        self.assertEqual(self.put(owner, token, FIRST, {"kind": "cardio", "at": AT, "data": CARDIO}).status_code, 409)
        self.assertEqual(self.go(owner, "GET", API).json["entries"],
                         [{"id": FIRST, "kind": "program", "at": AT, "data": {**PROGRAM, "name": "Hills"}}])

    def test_invalid_new_kinds_are_refused(self):
        owner, token = self.selected("sample-a")
        set_ = LIFT["sets"][0]

        def bad_blocks(**change):
            return {**PROGRAM, "blocks": [{**PROGRAM["blocks"][0], **change}]}

        bad = [("lift", {**LIFT, "exercise": " "}), ("lift", {**LIFT, "exercise": "x" * 61}), ("lift", {**LIFT, "sets": []}),
               ("lift", {**LIFT, "sets": [set_] * 31}), ("lift", {**LIFT, "sets": [{**set_, "kg": 501}]}),
               ("lift", {**LIFT, "sets": [{**set_, "reps": 1.5}]}), ("lift", {**LIFT, "sets": [{**set_, "rir": 11}]}), ("lift", {**LIFT, "sets": [{**set_, "rir": -2}]}),
               ("lift", {**LIFT, "sets": [{**set_, "warmup": 1}]}), ("lift", {**LIFT, "sets": [{**set_, "kg": True}]}),
               ("lift", {**LIFT, "sets": [{"kg": 5, "reps": 5, "rir": 1}]}), ("lift", {**LIFT, "note": "n" * 201}),
               ("lift", {**LIFT, "sets": [None]}), ("lift", {**LIFT, "note": "\ud800"}),
               ("lift", {**LIFT, "extra": 1}), ("lift", "text"),
               ("program", {**PROGRAM, "name": ""}), ("program", {**PROGRAM, "blocks": []}),
               ("program", {**PROGRAM, "blocks": PROGRAM["blocks"] * 21}), ("program", bad_blocks(seconds=9)),
               ("program", bad_blocks(kmh=0.4)), ("program", bad_blocks(incline=16)), ("program", bad_blocks(kmh=float("nan"))),
               ("program", bad_blocks(kmh=float("inf"))), ("program", bad_blocks(kmh=10**400)), ("program", {**PROGRAM, "extra": 1}),
               ("cardio", {**CARDIO, "seconds": 0}), ("cardio", {**CARDIO, "kcal": -1}), ("cardio", {**CARDIO, "kg": 19}),
               ("cardio", {**CARDIO, "name": "n" * 41}), ("cardio", {**CARDIO, "stoppedEarly": "no"}),
               ("cardio", {key: value for key, value in CARDIO.items() if key != "kg"}), ([], CARDIO)]
        for kind, data in bad:
            self.assertEqual(self.put(owner, token, FIRST, {"kind": kind, "at": AT, "data": data}).status_code, 400, (kind, data))
        self.assertEqual(self.go(owner, "GET", API).json["entries"], [])


class SharedProgramTests(test_fitness.FitnessTests):
    def test_patterns_are_shared_with_their_author_but_other_kinds_are_not(self):
        owner, token = self.selected("sample-a")
        other, other_token = self.selected("sample-b")
        self.assertEqual(self.put(owner, token, FIRST, {"kind": "program", "at": AT, "data": PROGRAM}).status_code, 201)
        self.assertEqual(self.put(owner, token, SECOND, {"kind": "lift", "at": AT, "data": LIFT}).status_code, 201)
        shared = self.go(other, "GET", API + "/shared/programs").json["entries"]
        self.assertEqual([(entry["id"], entry["kind"], entry["author"]) for entry in shared], [(FIRST, "program", "sample-a")])
        self.assertEqual(shared[0]["data"]["name"], "Hills")
        # The other profile cannot change or delete the original.
        self.assertEqual(self.put(other, other_token, FIRST, {"kind": "program", "at": AT, "data": PROGRAM}).status_code, 201)
        self.assertEqual(self.go(owner, "GET", f"{API}?kind=program").json["entries"][0]["data"]["name"], "Hills")
        self.assertEqual(self.go(self.app.test_client(), "GET", API + "/shared/programs").status_code, 401)
