"""Foods combined into one: making, adding with other amounts, splitting, correcting a part (30 Dec 2026)."""
from datetime import timedelta

from tests import test_food
from tests.test_food import TODAY, entry, food
from tests.test_music_web import Base

ID = "{:032x}".format


class FoodSetTests(Base):
    extra = test_food.FoodRouteTests.extra
    selected, send, save, add, day = (getattr(test_food.FoodRouteTests, name) for name in ("selected", "send", "save", "add", "day"))

    def sandwich(self, who="sample-a"):
        """Two slices of bread and butter for lunch, made into one food."""
        client, token = self.selected(who)
        bread, butter, apple = self.save(client, token, food("Bread"), food("Butter", cost=None), food("Apple"))
        self.add(client, token, [entry(1, bread, 2), entry(2, butter), entry(3, apple)])
        answer = self.send(client, token, "POST", "/combine", {"id": ID(9), "name": "Sandwich", "entries": [ID(1), ID(2)]})
        self.assertEqual(answer.status_code, 201)
        return client, token, bread, answer.get_json()

    def test_it_takes_the_place_of_its_foods(self):
        client, token, _, answer = self.sandwich()
        self.assertEqual([(row["food"]["name"], row["amount"]) for row in answer["entries"]], [("Sandwich", 1), ("Apple", 1)])
        self.assertEqual(answer["entries"], self.day(client))
        whole = answer["food"]
        self.assertEqual((whole["values"]["kcal"], whole["cost"], whole["place"], whole["unit"]), (285, None, food()["place"], "portion"))
        self.assertEqual([(part["food"]["name"], part["amount"]) for part in whole["parts"]], [("Bread", 2), ("Butter", 1)])
        again = self.send(client, token, "POST", "/combine", {"id": ID(9), "name": "Sandwich", "entries": [ID(1), ID(2)]})
        self.assertEqual((again.status_code, len(again.get_json()["entries"])), (201, 2))  # an answer that got lost
        listed = self.go(client, "GET", "/api/food/foods").get_json()
        self.assertIn(whole["id"], listed["usual"]["lunch"])
        self.assertEqual([one["name"] for one in listed["foods"]].count("Sandwich"), 1)

    def test_other_amounts_count_for_that_day_only(self):
        client, token, _, answer = self.sandwich()
        id, tomorrow = answer["food"]["id"], TODAY - timedelta(days=1)
        self.assertEqual(self.add(client, token, [{**entry(20, id), "parts": [3, 0]}, entry(21, id)], tomorrow).status_code, 201)
        self.assertEqual([row["food"]["values"]["kcal"] for row in self.day(client, tomorrow)], [285, 285])
        self.assertEqual([part["amount"] for part in self.day(client, tomorrow)[0]["food"]["parts"]], [3, 0])  # it can come back
        self.assertEqual(self.send(client, token, "PUT", f"/entries/{ID(20)}", {"parts": [1, 1]}).status_code, 200)
        self.assertEqual([row["food"]["values"]["kcal"] for row in self.day(client, tomorrow)], [190, 285])
        month = self.go(client, "GET", f"/api/food/month?month={tomorrow:%Y-%m}").get_json()["days"]
        self.assertEqual(month[tomorrow.isoformat()]["kcal"], 475)
        for wrong in ([1], [0, 0], [1, -1], [1, 1, 1], "2", [True, 1], [None, 1], []):
            self.assertEqual(self.send(client, token, "PUT", f"/entries/{ID(20)}", {"parts": wrong}).status_code, 400, wrong)
        self.assertEqual(self.add(client, token, [{**entry(22, id), "parts": [1]}]).status_code, 409)
        self.assertEqual(self.send(client, token, "PUT", f"/entries/{ID(3)}", {"parts": [1, 1]}).status_code, 400)  # an apple has no parts

    def test_splitting_brings_the_foods_back(self):
        client, token, *_ = self.sandwich()
        self.send(client, token, "PUT", f"/entries/{ID(9)}", {"parts": [3, 0]})
        rows = self.send(client, token, "POST", f"/entries/{ID(9)}/split").get_json()["entries"]
        self.assertEqual([(row["food"]["name"], row["amount"]) for row in rows], [("Bread", 3), ("Apple", 1)])
        self.assertEqual(self.send(client, token, "POST", f"/entries/{ID(9)}/split").status_code, 404)
        self.assertEqual(self.send(client, token, "POST", f"/entries/{ID(3)}/split").status_code, 404)

    def test_a_corrected_part_and_a_new_name(self):
        client, token, bread, answer = self.sandwich()
        better = food("Bread")
        better["values"]["kcal"] = 100
        self.send(client, token, "PUT", f"/foods/{bread}", better)
        saved = lambda: next(one for one in self.go(client, "GET", "/api/food/foods").get_json()["foods"] if one["id"] == answer["food"]["id"])
        self.assertEqual(saved()["values"]["kcal"], 295)
        self.assertEqual(self.day(client)[0]["food"]["values"]["kcal"], 285)  # the past stays
        sent = {key: value for key, value in saved().items() if key not in ("id", "parts", "score")}
        renamed = self.send(client, token, "PUT", f"/foods/{answer['food']['id']}", {**sent, "name": "Toastie", "values": {**sent["values"], "kcal": 5}, "parts": [1, 1]})
        self.assertEqual((renamed.status_code, renamed.get_json()["food"]), (200, saved()))
        self.assertEqual((saved()["name"], saved()["values"]["kcal"]), ("Toastie", 195))
        self.assertEqual(self.send(client, token, "PUT", f"/foods/{answer['food']['id']}", {**sent, "name": "Apple"}).status_code, 200)  # an apple is counted in pieces

    def test_a_set_in_a_set_and_what_is_refused(self):
        client, token, _, answer = self.sandwich()
        whole = self.send(client, token, "POST", "/combine", {"id": ID(10), "name": "Lunch box", "entries": [ID(9), ID(3)]}).get_json()["food"]
        self.assertEqual([(part["food"]["name"], part["amount"]) for part in whole["parts"]], [("Bread", 2), ("Butter", 1), ("Apple", 1)])
        self.add(client, token, [entry(30, answer["food"]["id"]), entry(31, whole["id"])])
        self.add(client, token, [entry(32, whole["id"])], meal="snack")
        combine = lambda name, *entries, id=40: self.send(client, token, "POST", "/combine", {"id": ID(id), "name": name, "entries": [ID(one) for one in entries]}).status_code
        self.assertEqual((combine("Sandwich", 30, 31), combine("", 30, 31), combine("x" * 81, 30, 31), combine("Two meals", 30, 32), combine("Gone", 30, 77), combine("None"), combine("Twice", 32, 32, id=41)), (409, 400, 400, 404, 404, 400, 400))
        other, theirs = self.selected("sample-b")
        self.assertEqual(self.send(other, theirs, "POST", "/combine", {"id": ID(50), "name": "Theirs", "entries": [ID(30), ID(31)]}).status_code, 404)
        self.assertEqual(self.send(other, theirs, "POST", f"/entries/{ID(30)}/split").status_code, 404)
        self.assertEqual(len(self.day(client)), 4)
        self.assertEqual(self.go(self.app.test_client(), "POST", "/api/food/combine", json={}).status_code // 100, 4)

