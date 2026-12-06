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
