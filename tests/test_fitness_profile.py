from tests import test_fitness
from tests.test_fitness import API, FIRST

AT = 1796000000
PROFILE = {"birth": "1990-05-17", "sex": "female", "height_cm": 168}
SETUP = {"days": [4, 0, 2], "exercises": {"chest": ["bench-press", "push-up"], "legs": ["squat"]}, "devices": ["phone", "watch"]}
GOAL = {"type": "lose", "start": "2026-12-06", "end": "2027-03-06", "start_kg": 82.5, "target_kg": 76}
PLAN = {"week": "2026-12-07", "days": [
    {"day": 0, "type": "hypertrophy", "items": [{"exercise": "bench-press", "sets": 3, "reps": 10, "kg": 40, "rest_s": 90}]},
    {"day": 1, "type": "rest", "items": []},
]}


class FitnessProfileTests(test_fitness.FitnessTests):
    def save(self, kind, data, entry_id=FIRST):
        owner, token = self.selected("sample-a")
        return self.put(owner, token, entry_id, {"kind": kind, "at": AT, "data": data})

    def test_setup_kinds_are_saved(self):
        for number, (kind, data) in enumerate((("profile", PROFILE), ("setup", SETUP), ("goal", GOAL), ("plan", PLAN))):
            self.assertEqual(self.save(kind, data, str(number) * 32).status_code, 201, kind)

    def test_equipment_ladders_and_strength_are_saved(self):
        full = {**SETUP, "equipment": ["barbell", "box"], "ladders": {"machine": [[5, 5, 60], [70, 10, 90]], "leg-press": [[10, 10, 200]]}, "strength": {"push": 0, "pull": 2}}
        self.assertEqual(self.save("setup", full).status_code, 201)
        owner, _ = self.selected("sample-a")
        saved = self.go(owner, "GET", f"{API}?kind=setup").json["entries"][0]["data"]
        self.assertEqual((saved["equipment"], saved["strength"]["push"], saved["ladders"]["machine"][1]), (["barbell", "box"], 0, [70, 10, 90]))
        self.assertEqual(self.save("setup", {**SETUP, "equipment": []}, "e" * 32).status_code, 201)
        bodyweight_plan = {**PLAN, "days": [{"day": 0, "type": "max", "items": [{"exercise": "push-up", "sets": 1, "reps": 0, "kg": 0, "rest_s": 180}]}]}
        self.assertEqual(self.save("plan", bodyweight_plan, "f" * 32).status_code, 201)

    def test_counted_kit_is_saved(self):
        kit = {"bar": 20, "plates": {"1.25": 2, "20": 4}, "dumbbells": {"15": 1, "10": 2}, "bars": {"barbell": [10, 20], "ez-bar": [10]}}
        self.assertEqual(self.save("setup", {**SETUP, "kit": kit}).status_code, 201)
        owner, _ = self.selected("sample-a")
        self.assertEqual(self.go(owner, "GET", f"{API}?kind=setup").json["entries"][0]["data"]["kit"], kit)
        for bad in ({"bar": 99}, {"bar": 20, "plates": {"heavy": 2}}, {"bar": 20, "plates": {"20": 51}}, {"bar": 20, "dumbbells": {"0.1": 1}},
                    {"bar": 20, "dumbbells": {"15": 1.5}}, {"bar": 20, "rack": 1}, {"plates": {"20": 2}}, {"bar": 20, "bars": {"pogo-stick": 10}}, {"bar": 20, "bars": {"barbell": [99]}}, {"bar": 20, "bars": {"barbell": 20}}):
            self.assertEqual(self.save("setup", {**SETUP, "kit": bad}, "c" * 32).status_code, 400, bad)

    def test_bad_equipment_is_refused(self):
        for bad in ({"equipment": ["jetpack"]}, {"equipment": ["box", "box"]}, {"equipment": "box"}, {"strength": {"push": 9}}, {"strength": {"fly": 1}},
                    {"ladders": {"machine": [[60, 5, 5]]}}, {"ladders": {"machine": []}}, {"ladders": {"Machine!": [[5, 5, 60]]}}, {"ladders": {"machine": [[0, 5, 60]]}}):
            self.assertEqual(self.save("setup", {**SETUP, **bad}).status_code, 400, bad)

    def test_shared_workouts_reach_the_family(self):
        owner, token = self.selected("sample-a")
        other, _ = self.selected("sample-b")
        items = [{"exercise": "lat-pulldown", "sets": 3, "reps": 10}, {"exercise": "plank", "sets": 3, "reps": 45}]
        for entry_id, data in (("a" * 32, {"name": " Gym day ", "items": items, "shared": True}), ("b" * 32, {"name": "Mine", "items": items})):
            self.assertEqual(self.put(owner, token, entry_id, {"kind": "workout", "at": AT, "data": data}).status_code, 201)
        seen = lambda client: [(entry["author"], entry["data"]) for entry in self.go(client, "GET", f"{API}/shared/workouts").json["entries"] if entry["kind"] == "workout"]
        self.assertEqual(seen(other), [("sample-a", {"name": "Gym day", "items": items, "shared": True})])
        self.assertEqual(seen(owner), [])
        good = {"name": "Day", "items": items}
        for bad in ({"items": []}, {"items": items * 2}, {"name": ""}, {"shared": 1}, {"items": items * 6}, {"items": [{**items[0], "kg": 40}]},
                    {"items": [{**items[0], "reps": 0}]}, {"items": [{**items[0], "sets": 11}]}, {"items": [{**items[0], "exercise": "Bench!"}]}):
            self.assertEqual(self.put(owner, token, "c" * 32, {"kind": "workout", "at": AT, "data": {**good, **bad}}).status_code, 400, bad)

    def test_plan_keeps_strong_day(self):
        strong = {**PLAN, "days": [{**PLAN["days"][0], "strong": True}, PLAN["days"][1]]}
        self.assertEqual(self.save("plan", strong).status_code, 201)
        item = {**PLAN["days"][0]["items"][0], "rest_before_strong": 105}
        with_rest = {**strong, "days": [{**strong["days"][0], "items": [item]}, strong["days"][1]]}
        self.assertIn(self.save("plan", with_rest).status_code, (200, 201))
        owner, _ = self.selected("sample-a")
        self.assertEqual(self.go(owner, "GET", f"{API}?kind=plan").json["entries"][0]["data"], with_rest)
        self.assertEqual(self.save("plan", {**PLAN, "days": [{**PLAN["days"][0], "items": [item]}]}, "b" * 32).status_code, 400)
        self.assertEqual(self.save("plan", {**strong, "days": [{**strong["days"][0], "items": [{**item, "rest_before_strong": 0}]}]}, "b" * 32).status_code, 400)
        bad = {**PLAN, "days": [{**PLAN["days"][0], "strong": 1}, PLAN["days"][1]]}
        self.assertEqual(self.save("plan", bad, "b" * 32).status_code, 400)

    def test_plan_keeps_light_day(self):
        light = {**PLAN, "days": [{**PLAN["days"][0], "light": True}, PLAN["days"][1]]}
        self.assertEqual(self.save("plan", light).status_code, 201)
        owner, _ = self.selected("sample-a")
        self.assertIs(self.go(owner, "GET", f"{API}?kind=plan").json["entries"][0]["data"]["days"][0]["light"], True)
        for marks in ({"light": 1}, {"light": True, "strong": True}):
            bad = {**PLAN, "days": [{**PLAN["days"][0], **marks}, PLAN["days"][1]]}
            self.assertEqual(self.save("plan", bad, "b" * 32).status_code, 400, marks)

    def test_setup_keeps_favourites(self):
        self.assertEqual(self.save("setup", {**SETUP, "favourites": ["bench-press", "pull-up"]}).status_code, 201)
        owner, _ = self.selected("sample-a")
        self.assertEqual(self.go(owner, "GET", f"{API}?kind=setup").json["entries"][0]["data"]["favourites"], ["bench-press", "pull-up"])
        self.assertEqual(self.save("setup", {**SETUP, "favourites": ["bench-press", "bench-press"]}, "b" * 32).status_code, 400)
        self.assertEqual(self.save("setup", {**SETUP, "favourites": "bench-press"}, "c" * 32).status_code, 400)

    def test_setup_keeps_the_equipment_of_each_own_place(self):
        home = {"equipment": ["dumbbell"], "exercises": {"arms": ["bicep-curl"]}, "kit": {"bar": 20, "plates": {}, "dumbbells": {"10": 2}}}
        sent = {**SETUP, "equipment": ["box"], "own_id": "gym", "own": {"home": home}}
        self.assertEqual(self.save("setup", sent).status_code, 201)
        owner, _ = self.selected("sample-a")
        saved = self.go(owner, "GET", f"{API}?kind=setup").json["entries"][0]["data"]
        self.assertEqual((saved["own_id"], saved["own"]), ("gym", {"home": home}))
        for bad in ({"own_id": "office"}, {"own_id": ["gym"]}, {"own": []}, {"own": {"office": home}}, {"own": {"home": {"equipment": ["dumbbell"]}}},
                    {"own": {"home": {**home, "own_id": "gym"}}}, {"own": {"home": {**home, "equipment": ["sofa"]}}}):
            self.assertEqual(self.save("setup", {**sent, **bad}, "b" * 32).status_code, 400, bad)

    def test_setup_keeps_its_place_and_own_equipment(self):
        # A profile at a shared place keeps its own list too, for when it switches back.
        self.assertEqual(self.save("setup", {**SETUP, "equipment": ["box"], "place": "d" * 32}).status_code, 201)
        owner, _ = self.selected("sample-a")
        saved = self.go(owner, "GET", f"{API}?kind=setup").json["entries"][0]["data"]
        self.assertEqual((saved["place"], saved["equipment"]), ("d" * 32, ["box"]))
        for bad in ("Home gym", "D" * 32, 7):
            self.assertEqual(self.save("setup", {**SETUP, "place": bad}, "b" * 32).status_code, 400, bad)

    def test_setup_days_are_sorted(self):
        self.assertEqual(self.save("setup", SETUP).status_code, 201)
        owner, _ = self.selected("sample-a")
        self.assertEqual(self.go(owner, "GET", f"{API}?kind=setup").json["entries"][0]["data"]["days"], [0, 2, 4])

    def test_bad_values_are_refused(self):
        bad = (
            ("profile", {**PROFILE, "birth": "2999-01-01"}), ("profile", {**PROFILE, "birth": "1990-13-01"}),
            ("profile", {**PROFILE, "sex": "robot"}), ("profile", {**PROFILE, "height_cm": 90}), ("profile", {"birth": "1990-05-17"}),
            ("setup", {**SETUP, "days": []}), ("setup", {**SETUP, "days": [7]}), ("setup", {**SETUP, "days": [1, 1]}),
            ("setup", {**SETUP, "devices": ["fridge"]}), ("setup", {**SETUP, "exercises": {"tail": ["x-y"]}}),
            ("setup", {**SETUP, "exercises": {"chest": ["Bad Name"]}}), ("setup", {**SETUP, "exercises": {"chest": []}}),
            ("goal", {**GOAL, "end": "2026-12-06"}), ("goal", {k: v for k, v in GOAL.items() if k != "target_kg"}),
            ("goal", {**GOAL, "type": "rocket"}), ("goal", {**GOAL, "target_kg": 5}),
            ("plan", {**PLAN, "days": [{"day": 0, "type": "rest", "items": PLAN["days"][0]["items"]}]}),
            ("plan", {**PLAN, "days": [{"day": 0, "type": "strength", "items": []}]}),
            ("plan", {**PLAN, "days": PLAN["days"] + [PLAN["days"][0]]}),
            ("plan", {**PLAN, "days": [{"day": 0, "type": "strength", "items": [{**PLAN["days"][0]["items"][0], "rest_s": 5}]}]}),
        )
        for kind, data in bad:
            self.assertEqual(self.save(kind, data).status_code, 400, (kind, data))

    def test_strength_goal_needs_no_target_weight(self):
        self.assertEqual(self.save("goal", {k: v for k, v in {**GOAL, "type": "strength"}.items() if k != "target_kg"}).status_code, 201)
