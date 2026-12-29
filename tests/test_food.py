"""The food diary (29 Dec 2026): each person's own days, the family's foods, the letters and the lookup."""
from datetime import date, timedelta
import json
from pathlib import Path
import tempfile
import unittest

from music_web.ai_service import Harmful, NoAnswer
from music_web.food_basics import basics
from music_web.food_finder import FIGURES, FORM, ICONS, food_from
from music_web.food_recipes import counted
from music_web.food_score import score
from music_web.food_store import FoodStore, clean_food, key_of
from tests import test_wordle
from tests.test_grocery_prices import PriceRouteTests, fake_fetch
from tests.test_music_web import Base

FOOD, TODAY = "/api/food", date.today()


def food(name="Strips", **more):
    return {"name": name, "brand": "KFC", "place": "fastfood", "unit": "piece", "amount": 1, "grams": 40, "icon": "strips", "about": True,
            "values": {"kcal": 95, "protein": 8, "carbs": 5, "fat": 5, "sugar": 0, "saturated": 1, "fibre": 0, "salt": .6}, **more}


def told(**more):
    return {"name": "Strips", "hu": "Strips", "brand": "KFC", "place": "fastfood", "unit": "piece", "amount": 3, "grams": 120, "kcal": 285, "protein": 24, "carbs": 15, "fat": 15,
            "sugar": 0, "saturated": 3, "fibre": 1, "salt": 1.8, "cost": 1490, "rough": False, "drink": False, "sweetened": False, "plants": 0, "icon": "strips", **more}


def fake_finder(who, instructions, text, name, form):
    if "lemerült" in text:
        raise NoAnswer("HTTP 429")
    if "tiltott" in text:
        raise Harmful("harmful text")
    return json.dumps({"foods": [told(), told(name="Sauce", kcal=5, fat=30)] if "strips" in text else []})


def entry(number, food_id, amount=1):
    return {"id": f"{number:032x}", "food": food_id, "amount": amount}


class ScoreTests(unittest.TestCase):
    def test_letters_of_known_foods(self):
        def of(kcal, protein, sugar, saturated, salt, fibre=0, **more):
            return score({"kcal": kcal, "protein": protein, "sugar": sugar, "saturated": saturated, "salt": salt, "fibre": fibre}, 100, **more)
        self.assertEqual(of(52, .3, 10, 0, 0, 2.4, plants=100), "A")  # an apple
        self.assertEqual(of(539, 6.3, 56, 10.6, .1), "E")  # hazelnut spread
        self.assertEqual(of(0, 0, 0, 0, 0, drink=True), "A")  # water
        self.assertEqual(of(42, 0, 10.6, 0, 0, drink=True), "E")  # cola
        self.assertEqual(of(1, 0, 0, 0, .02, drink=True, sweetened=True), "C")  # sugar free lemonade
        self.assertIn(of(500, 9, 1, 25, 1.5, 9), "DE")  # butter popcorn

    def test_the_weight_counts_and_missing_figures_give_no_letter(self):
        values = food()["values"]
        self.assertEqual(score(values, 40), score({key: value * 3 for key, value in values.items()}, 120))
        self.assertIsNone(score(values, None))
        self.assertIsNone(score({**values, "sugar": None}, 40))


class FoodFormTests(unittest.TestCase):
    def test_a_food_needs_its_main_figures(self):
        self.assertIsNotNone(clean_food(food()))
        for wrong in ({"name": " "}, {"place": "moon"}, {"unit": "barrel"}, {"hu": ""}, {"amount": 0}, {"amount": True}, {"icon": "../x"}, {"grams": 0}, {"cost": -1}, {"rough": 1}, {"plants": 101},
                      {"values": {"kcal": 1}}, {"values": {**food()["values"], "kcal": float("nan")}}, {"values": {**food()["values"], "fat": None}}, {"values": {**food()["values"], "gold": 1}}):
            self.assertIsNone(clean_food({**food(), **wrong}), wrong)

    def test_answers_that_cannot_be_true_are_left_out(self):
        self.assertEqual(food_from(told())["values"]["kcal"], 285)
        self.assertTrue(food_from(told())["about"])
        for wrong in ({"kcal": 5}, {"grams": 20}, {"kcal": 2000}, {"sugar": 90}, {"saturated": 40}, {"protein": -1}, {"name": ""}):
            self.assertIsNone(food_from(told(**wrong)), wrong)
        self.assertIsNotNone(food_from(told(kcal=150, protein=1, carbs=3, fat=0, saturated=0, grams=150)))  # wine: the alcohol counts
        self.assertEqual(set(FORM["properties"]["foods"]["items"]["required"]), set(told()))
        self.assertLessEqual(set(FIGURES), set(told()))


class BasicsTests(unittest.TestCase):
    def test_a_real_answer_showed_what_the_model_gets_wrong(self):
        # 29 Dec 2026, from the first real questions: fries rated A, popcorn as a rough amount, letters for creatine.
        fries = food_from(told(name="Small fries", hu="Kis sült krumpli", icon="fries", plants=100, rough=True, unit="portion"))
        self.assertEqual((fries["plants"], fries["rough"], fries["hu"]), (0, False, "Kis sült krumpli"))
        soup = food_from(told(name="Chicken soup", hu="Húsleves", brand="", place="home", unit="bowl", icon="soup", rough=True))
        self.assertTrue(soup["rough"])
        nothing = dict.fromkeys(FIGURES, 0)
        self.assertIsNone(food_from(told(name="Creatine", hu="", place="supplements", unit="g", amount=5, grams=5, icon="creatine", **nothing))["score"])
        self.assertEqual(food_from(told(name="Water", hu="Víz", place="drinks", unit="glass", grams=200, icon="water", drink=True, **nothing))["score"], "A")

    def test_every_built_in_food_is_sound(self):
        foods, pictures = basics(), Path(__file__).resolve().parents[1] / "clients/FamilyHub.App/wwwroot/food"
        self.assertEqual({path.stem for path in pictures.glob("*.webp")}, set(ICONS))
        self.assertEqual(len({key_of(food) for food in foods}), len(foods))
        for food in foods:
            values = food["values"]
            counted = 4 * values["protein"] + 4 * values["carbs"] + 9 * values["fat"] + 2 * values["fibre"]
            self.assertIn(food["icon"], ICONS)
            if food["icon"] not in ("beer", "wine"):  # their alcohol counts too
                self.assertLess(abs(counted - values["kcal"]), max(12, .09 * values["kcal"]), food["name"])
            self.assertLessEqual(values["protein"] + values["carbs"] + values["fat"], food["grams"], food["name"])
            self.assertTrue(values["sugar"] <= values["carbs"] and values["saturated"] <= values["fat"], food["name"])
        letters = {food["name"]: food["score"] for food in foods}
        self.assertEqual([letters[name] for name in ("Apple", "Water", "Cola", "Creatine")], ["A", "A", "E", None])

    def test_a_deleted_built_in_food_stays_away(self):
        with tempfile.TemporaryDirectory() as folder:
            store = FoodStore(Path(folder) / "food.sqlite3")
            store.begin(basics())
            foods = store.foods()
            self.assertEqual(len(foods), len(basics()))
            store.drop_food(foods[0]["id"])
            store.begin(basics())
            self.assertEqual(len(store.foods()), len(foods) - 1)


def recipe(title, portions, *ingredients):
    return {"title": title, "portions": portions, "notes": "", "ingredients": [{"name": name, "amount": amount} for name, amount in ingredients]}


class RecipeTests(unittest.TestCase):
    def test_a_portion_is_worked_out_from_the_ingredients(self):
        made = counted(recipe("Paprikás csirke", 4, ("csirkecomb", "1 kg"), ("vöröshagyma", "2"), ("tejföl", "2 dl"), ("liszt", "1 ek"), ("víz", "1 l"), ("só", "")))
        self.assertEqual((made["unit"], made["amount"], made["place"], made["icon"], made["rough"]), ("portion", 1, "home", "plate", True))
        self.assertAlmostEqual(made["values"]["kcal"], 455, delta=40)  # a third of a chicken leg is bone
        self.assertGreater(counted(recipe("Lecsó", 4, ("zöldpaprika", "1 kg"), ("paradicsom", "500 g"), ("olaj", "2 ek")))["plants"], 90)
        self.assertEqual(counted(recipe("Bableves", 2, ("burgonya", "300 g")))["icon"], "soup")

    def test_an_unknown_part_needs_the_finder(self):
        self.assertIsNone(counted(recipe("Titok", 2, ("kelbimbó", "500 g"), ("sajt", "200 g"))))
        self.assertIsNone(counted(recipe("Só", 1, ("só", ""))))


class FoodRouteTests(Base):
    extra = {"FAMILY_PROFILES": True, "GROCERY_PRICE_FETCH": fake_fetch, "GROCERY_PRICE_PAUSE": 0, "FOOD_FINDER": fake_finder, "FOOD_BASICS": False}
    selected = test_wordle.DailyWordTests.selected
    put = PriceRouteTests.put

    def send(self, client, token, method, path, data=None):
        return self.go(client, method, FOOD + path, json=data, headers={"X-CSRFToken": token})

    def save(self, client, token, *foods):
        return [saved["id"] for saved in self.send(client, token, "POST", "/foods", {"foods": list(foods)}).get_json()["foods"]]

    def add(self, client, token, items, day=TODAY, meal="lunch", **more):
        return self.send(client, token, "POST", "/entries", {"day": day.isoformat(), "meal": meal, "items": items, **more})

    def day(self, client, day=TODAY):
        return self.go(client, "GET", f"{FOOD}/day?day={day}").get_json()["entries"]

    def test_a_day_belongs_to_one_person(self):
        first, token = self.selected("sample-a")
        second, other = self.selected("sample-b")
        strips, = self.save(first, token, food())
        self.assertEqual(self.add(first, token, [entry(1, strips, 3)]).status_code, 201)
        self.assertEqual([(row["meal"], row["amount"], row["food"]["name"]) for row in self.day(first)], [("lunch", 3, "Strips")])
        self.assertEqual(self.day(second), [])
        month = f"{FOOD}/month?month={TODAY:%Y-%m}"
        self.assertEqual(self.go(second, "GET", month).get_json()["days"], {})
        for method, data in (("PUT", {"amount": 9}), ("DELETE", None)):
            self.assertEqual(self.send(second, other, method, f"/entries/{1:032x}", data).status_code, 404)
        shared = self.go(second, "GET", FOOD + "/foods").get_json()
        self.assertEqual([saved["name"] for saved in shared["foods"]], ["Strips"])
        self.assertNotIn("sample-a", json.dumps(shared))
        self.assertEqual(shared["usual"]["lunch"], [])
        self.assertEqual(self.go(first, "GET", month).get_json()["days"][TODAY.isoformat()]["kcal"], 285)

    def test_a_repeated_entry_counts_once_and_the_past_stays(self):
        client, token = self.selected("sample-a")
        strips, = self.save(client, token, food())
        for _ in range(2):
            self.add(client, token, [entry(1, strips)])
        self.assertEqual(len(self.day(client)), 1)
        self.assertEqual(self.save(client, token, food(name="strips", cost=500)), [strips])  # the same food, written another way
        self.assertIsNone(self.day(client)[0]["food"]["cost"])
        self.assertEqual(self.send(client, token, "DELETE", f"/foods/{strips}").status_code, 200)
        self.assertEqual(self.day(client)[0]["food"]["name"], "Strips")
        self.assertEqual(self.add(client, token, [entry(2, strips)]).status_code, 404)

    def test_changes(self):
        client, token = self.selected("sample-a")
        strips, sauce = self.save(client, token, food(), food("Sauce"))
        self.add(client, token, [entry(1, strips), entry(2, sauce)], planned=True)
        month = f"{FOOD}/month?month={TODAY:%Y-%m}"
        self.assertEqual(self.go(client, "GET", month).get_json()["days"], {})  # a plan is not eaten yet
        self.assertEqual(self.send(client, token, "PUT", f"/entries/{1:032x}", {"planned": False, "amount": 2, "meal": "snack"}).status_code, 200)
        self.assertEqual(self.go(client, "GET", month).get_json()["days"][TODAY.isoformat()]["protein"], 16)
        for wrong in ({}, {"amount": 0}, {"meal": "tea"}, {"planned": 1}, {"owner": "sample-b"}):
            self.assertEqual(self.send(client, token, "PUT", f"/entries/{1:032x}", wrong).status_code, 400, wrong)
        better = food()
        better["values"]["kcal"] = 120
        self.assertEqual(self.send(client, token, "PUT", f"/foods/{strips}", better).status_code, 200)
        kcal = lambda: self.go(client, "GET", f"{FOOD}/day?day={TODAY}").get_json()["entries"][0]["food"]["values"]["kcal"]
        self.assertEqual(kcal(), 95)  # a corrected food leaves the past alone
        self.assertEqual(self.send(client, token, "PUT", f"/entries/{1:032x}", {"fresh": True}).status_code, 200)
        self.assertEqual(kcal(), 120)  # unless it was corrected for this entry
        self.assertEqual(self.send(client, token, "DELETE", f"/entries/{1:032x}").status_code, 200)
        self.assertEqual([row["food"]["name"] for row in self.day(client)], ["Sauce"])
        self.assertEqual(self.send(client, token, "PUT", f"/foods/{sauce}", food("Strips")).status_code, 409)
        self.assertEqual(self.send(client, token, "PUT", f"/foods/{sauce}", food("Garlic sauce")).status_code, 200)

    def test_a_recipe_becomes_a_food_once(self):
        client, token = self.selected("sample-a")
        def book(title, *ingredients, id=None):
            sent = {**recipe(title, 2, *ingredients), "source": "", "picture": ""}
            return self.go(client, "PUT" if id else "POST", "/api/recipes" + (f"/{id}" if id else ""), json=sent, headers={"X-CSRFToken": token}).get_json()
        id = book("Rizs", ("rizs", "200 g"))["id"]
        first = self.send(client, token, "POST", f"/recipes/{id}", {}).get_json()["food"]
        self.assertEqual((first["name"], first["recipe"]), ("Rizs", id))
        self.assertEqual(self.send(client, token, "POST", f"/recipes/{id}", {}).get_json()["food"], first)
        book("Rizs", ("rizs", "400 g"), id=id)
        again = self.send(client, token, "POST", f"/recipes/{id}", {}).get_json()["food"]
        self.assertEqual(again["id"], first["id"])
        self.assertAlmostEqual(again["values"]["kcal"], first["values"]["kcal"] * 2, delta=1)
        corrected = {key: value for key, value in again.items() if key not in ("id", "recipe", "stamp", "picture", "score")}
        self.assertEqual(self.send(client, token, "PUT", f"/foods/{first['id']}", {**corrected, "values": {**corrected["values"], "kcal": 700}}).status_code, 200)
        self.assertEqual(self.send(client, token, "POST", f"/recipes/{id}", {}).get_json()["food"]["values"]["kcal"], 700)  # a correction stays
        odd = book("Titok strips", ("kelbimbó", "500 g"))["id"]
        self.assertEqual(self.send(client, token, "POST", f"/recipes/{odd}", {}).get_json()["food"]["values"]["kcal"], 285)
        self.assertEqual(self.send(client, token, "POST", f"/recipes/{'f' * 32}", {}).status_code, 404)

    def test_each_meal_knows_what_is_usual(self):
        client, token = self.selected("sample-a")
        eggs, coffee, soup = self.save(client, token, *(food(name) for name in ("Eggs", "Coffee", "Soup")))
        number = iter(range(1, 99))
        for back in (0, 1, 2):
            self.add(client, token, [entry(next(number), coffee)], TODAY - timedelta(days=back), "breakfast")
        self.add(client, token, [entry(next(number), eggs)], TODAY, "breakfast")
        self.add(client, token, [entry(next(number), soup)], TODAY - timedelta(days=200), "lunch")
        usual = self.go(client, "GET", FOOD + "/foods").get_json()["usual"]
        self.assertEqual((usual["breakfast"], usual["lunch"], usual["dinner"]), ([coffee, eggs], [], []))

    def test_wrong_days_and_meals(self):
        client, token = self.selected("sample-a")
        strips, = self.save(client, token, food())
        for wrong in ("", "yesterday", "2019-01-01", (TODAY + timedelta(days=90)).isoformat()):
            self.assertEqual(self.go(client, "GET", f"{FOOD}/day?day={wrong}").status_code, 400)
        self.assertEqual(self.go(client, "GET", FOOD + "/month?month=2026-13").status_code, 400)
        self.assertEqual(self.add(client, token, [entry(1, strips)], meal="tea").status_code, 400)
        self.assertEqual(self.add(client, token, []).status_code, 400)
        self.assertEqual(self.add(client, token, [{"id": "x", "food": strips, "amount": 1}]).status_code, 400)
        self.assertEqual(self.go(self.app.test_client(), "GET", FOOD + "/foods").status_code, 401)

    def test_the_lookup(self):
        client, token = self.selected("sample-a")
        found = self.send(client, token, "POST", "/find", {"text": "KFC 3 strips, sauce"}).get_json()
        self.assertEqual(([one["name"] for one in found["foods"]], found["unread"]), (["Strips"], 1))
        self.assertEqual(self.go(client, "GET", FOOD + "/foods").get_json()["foods"], [])  # nothing is saved before the person agrees
        self.assertEqual(self.send(client, token, "POST", "/foods", {"foods": found["foods"]}).status_code, 201)  # the answer can be sent back as it is
        self.assertEqual(self.send(client, token, "POST", "/find", {"text": "tiltott"}).get_json(), {"foods": [], "unread": 0})
        self.assertEqual(self.send(client, token, "POST", "/find", {"text": "lemerült"}).status_code, 503)
        for wrong in ("", "x" * 501, None):
            self.assertEqual(self.send(client, token, "POST", "/find", {"text": wrong}).status_code, 400)


if __name__ == "__main__":
    unittest.main()
