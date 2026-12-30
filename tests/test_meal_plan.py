"""The week of meals: filling, changing, leaving foods out, both languages, and what to buy (29 Dec 2026)."""
from collections import Counter
from datetime import date, timedelta
import json
from pathlib import Path
import random
import tempfile
import unittest

from music_web.food_recipes import counted
from music_web.groceries import GroceryStore
from music_web.groceries_aisles import guess_aisle
from music_web.grocery_prices import match, wanted
from music_web.meal_plan import KINDS, USUAL, MealPlan, clean_settings, left_out, meals_of
from music_web.recipe_book import RecipeBook, bought, joined, spoken
from music_web.starter_recipes import STARTERS, in_language
from tests import test_wordle
from tests.test_grocery_prices import fake_fetch
from tests.test_music_web import Base

FIRST = date.today().isoformat()


def later(days):
    return (date.today() + timedelta(days=days)).isoformat()


def settings(**more):
    return {**USUAL, **more}


class StarterTests(unittest.TestCase):
    def test_every_recipe_is_the_same_dish_in_both_languages(self):
        self.assertGreaterEqual(len(STARTERS), 40)
        self.assertEqual(len({recipe["starter"] for recipe in STARTERS}), len(STARTERS))
        for recipe in STARTERS:
            told = in_language(recipe, True)
            with self.subTest(recipe["starter"]):
                self.assertNotIn("hu", told)
                self.assertEqual(recipe["notes"].count("\n"), told["notes"].count("\n"))
                for one, two in zip(recipe["ingredients"], told["ingredients"], strict=True):
                    self.assertEqual((match(one["name"], one["amount"], None), wanted(one["amount"])), (match(two["name"], two["amount"], None), wanted(two["amount"])))
                food, same = counted(recipe), counted(told)
                self.assertIsNotNone(food)
                self.assertEqual(food["values"], same["values"])
                low, high = (80, 720) if "snack" in recipe["meals"] else (250, 600) if "breakfast" in recipe["meals"] else (330, 1100)
                self.assertTrue(low <= food["values"]["kcal"] <= high, food["values"])

    def test_plain_onions_and_cabbage_are_not_the_red_ones(self):
        self.assertEqual([match(name, "1", None)[0] for name in ("onions", "red onions", "cabbage", "red cabbage")], [40, 1008, 43, 1031])


class PlanTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "groceries.sqlite3"
        self.book = RecipeBook(GroceryStore(self.path))
        self.book.begin(STARTERS)
        self.costs = {recipe["id"]: {"cost": 100 + 20 * place, "whole": True} for place, recipe in enumerate(self.book.recipes())}
        self.plan = MealPlan(self.book, lambda recipes: self.costs)
        self.key = {recipe["starter"]: recipe["id"] for recipe in self.book.recipes()}

    def fill(self, seed=1, passed=(), **more):
        chosen = self.plan.fill(FIRST, settings(**more), passed, "a", random.Random(seed))
        return chosen, self.plan.week(FIRST, False)["meals"]

    def test_starters_come_once(self):
        self.book.delete(self.key["banana"])
        self.book.begin(STARTERS)
        self.assertEqual(len(self.book.recipes()), len(STARTERS) - 1)

    def test_a_filled_week_varies_and_repeats_dinner_for_lunch(self):
        for seed in range(8):
            chosen, meals = self.fill(seed)
            self.assertEqual((chosen, len(meals)), (21, 21))
            by = {(meal["day"], meal["meal"]): meal for meal in meals}
            for step in range(1, 7):
                lunch = by[later(step), "lunch"]
                self.assertEqual((lunch["recipe"], lunch["cooked"]), (by[later(step - 1), "dinner"]["recipe"], later(step - 1)))
            self.assertIsNone(by[FIRST, "lunch"]["cooked"])
            for meal in ("breakfast", "dinner"):
                self.assertGreaterEqual(len({by[later(step), meal]["recipe"] for step in range(7)}), 6)
            self.assertTrue(all(meal["kcal"] and meal["portions"] == 4 for meal in meals))

    def test_the_goal_changes_the_week(self):
        def average(goal, value):
            found = [meal for seed in range(4) for meal in self.fill(seed, goal=goal, again=False)[1]]
            return sum(value(meal) for meal in found) / len(found)
        dishes = self.plan.dishes()
        self.assertLess(average("price", lambda meal: meal["price"]["cost"]), average("variety", lambda meal: meal["price"]["cost"]) * .85)
        lean = lambda meal: dishes[meal["recipe"]]["protein"] / dishes[meal["recipe"]]["kcal"]
        self.assertGreater(average("protein", lean), average("variety", lean) * 1.1)

    def test_filling_again_keeps_choices_and_what_is_on_the_list(self):
        self.book.plan_dinner(FIRST, self.key["lecso"], 2, "b")
        _, meals = self.fill()
        self.assertEqual([(meal["recipe"], meal["portions"]) for meal in meals if meal["day"] == FIRST and meal["meal"] == "dinner"], [(self.key["lecso"], 2)])
        changed = next(meal for meal in meals if meal["day"] == later(2) and meal["meal"] == "breakfast")
        self.assertTrue(self.plan.change(changed["id"], self.key["korozott"]))
        for seed in range(2, 5):
            _, meals = self.fill(seed)
            kept = {(meal["day"], meal["meal"]): meal["recipe"] for meal in meals}
            self.assertEqual((kept[FIRST, "dinner"], kept[later(2), "breakfast"], len(meals)), (self.key["lecso"], self.key["korozott"], 21))
        self.book.add_week(FIRST, "a", everything=True)
        before = [(meal["day"], meal["meal"], meal["recipe"]) for meal in meals]
        self.assertEqual([(meal["day"], meal["meal"], meal["recipe"]) for meal in self.fill(9)[1]], before)

    def test_only_the_chosen_meals_and_those_still_to_come(self):
        _, meals = self.fill(passed=["breakfast", "lunch"], people=2)
        self.assertEqual(Counter(meal["day"] for meal in meals)[FIRST], 1)
        self.assertEqual({meal["portions"] for meal in meals}, {2})
        _, meals = self.fill(meals=["dinner"])
        self.assertEqual({meal["meal"] for meal in meals}, {"dinner"})

    def test_left_out_foods_never_come(self):
        by = {recipe["starter"]: recipe for recipe in STARTERS}
        for words, yes, no in ((["fish"], ("baked-fish", "tuna-salad"), ("lecso",)), (["pork"], ("lecso", "carbonara", "bolognai"), ("roast-chicken",)), (["milk"], ("turos-csusza", "palacsinta"), ("gulyas", "banana")),
                               (["mushrooms"], ("mushroom-rice",), ("lecso",)), (["paradicsom"], ("lecso",), ("rakott-krumpli",)), (["Tomatoes"], ("lecso",), ("rakott-krumpli",)), (["nuts"], ("apple-peanuts",), ("banana",)),
                               (["eggs"], ("eggs-tomato", "tuna-salad"), ("husleves",))):
            for name in yes:
                self.assertTrue(left_out(by[name], words), (words, name))
            for name in no:
                self.assertFalse(left_out(by[name], words), (words, name))
        out = ["fish", "pork", "mushrooms", "eggs"]
        for seed in range(5):
            used = {meal["recipe"] for meal in self.fill(seed, leave_out=out, meals=["breakfast", "lunch", "dinner", "snack"])[1]}
            self.assertFalse([name for name, id in self.key.items() if id in used and left_out(by[name], out)])

    def test_another_dish_goes_round_and_takes_the_next_lunch_along(self):
        _, meals = self.fill()
        dinner = next(meal for meal in meals if meal["day"] == later(1) and meal["meal"] == "dinner")
        seen = [dinner["recipe"]]
        for _ in range(8):
            self.assertTrue(self.plan.change(dinner["id"], another=True))
            week = self.plan.week(FIRST, False)["meals"]
            now = next(meal for meal in week if meal["id"] == dinner["id"])
            lunch = next(meal for meal in week if meal["day"] == later(2) and meal["meal"] == "lunch")
            self.assertEqual((lunch["recipe"], lunch["cooked"]), (now["recipe"], later(1)))
            seen.append(now["recipe"])
        self.assertGreaterEqual(len(set(seen)), 6)
        self.assertFalse(any(one == two for one, two in zip(seen, seen[1:])))
        self.assertIs(self.plan.change("0" * 32, another=True), False)

    def test_what_the_week_needs(self):
        self.book.plan_dinner(FIRST, self.key["lecso"], 4, "a")
        self.book.plan_dinner(later(1), self.key["lecso"], 2, "a", "lunch")
        self.book.plan_dinner(later(1), self.key["gulyas"], 4, "a")
        rows = {row["name"]: row for row in self.plan.needs(FIRST, False)}
        self.assertEqual((rows["green peppers"]["amount"], rows["green peppers"]["days"]), ("1.98 kg", [FIRST, later(1)]))
        self.assertEqual((rows["salt"]["home"], rows["onions"]["home"], rows["onions"]["amount"], rows["potatoes"]["aisle"]), (True, False, "7.5", "produce"))
        told = {row["name"]: row for row in self.plan.needs(FIRST, True)}
        self.assertEqual(told["vöröshagyma"]["amount"], "7.5")
        self.book.mark_home("vöröshagyma", True)  # ticked in one language, at home in both
        self.assertTrue({row["name"]: row for row in self.plan.needs(FIRST, False)}["onions"]["home"])
        self.book.mark_home("onions", False)
        self.assertFalse({row["name"]: row for row in self.plan.needs(FIRST, True)}["vöröshagyma"]["home"])
        self.book.mark_home("só", False)
        self.assertFalse({row["name"]: row for row in self.plan.needs(FIRST, False)}["salt"]["home"])

    def test_amounts_and_shelves_as_in_a_shop(self):
        self.assertEqual((bought("sunflower oil", "31 tbsp"), bought("napraforgóolaj", "12 ek"), bought("olive oil", "4 tbsp"), bought("honey", "9 tbsp")), ("460 ml", "180 ml", "4 tbsp", "9 tbsp"))
        for recipe in STARTERS:
            for one, two in zip(recipe["ingredients"], recipe["hu"]["ingredients"]):
                self.assertEqual(guess_aisle(one["name"]), guess_aisle(two["name"]), (one["name"], two["name"]))
                self.assertNotEqual(guess_aisle(one["name"]), "other", one["name"])

    def test_two_languages_are_one_thing_to_buy(self):
        self.assertEqual([spoken({"name": name, "amount": amount}, True) for name, amount in (("medium egg", "1"), ("red onion", "2"), ("Sunflower oil", "6 tbsp"), ("pinch of salt", ""), ("baking powder", "6 tsp"))],
                         [("tojás", "1"), ("red onion", "2"), ("napraforgóolaj", "6 ek"), ("só", ""), ("baking powder", "6 tk")])
        self.assertEqual((joined("tej", "3.6 l", "420 g"), bought("kenyér", "64 szelet"), bought("bread", "8 slices")), ("4.02 l", "2 kg", "8 slices"))
        porridge = next(recipe["id"] for recipe in self.book.recipes() if recipe["title"] == "Banana porridge")
        waffles = self.book.save(None, {"title": "Gofriii", "portions": 4, "ingredients": [{"name": "milk", "amount": "400 g"}, {"name": "flour", "amount": "300 g"}], "notes": ""}, "a")
        self.book.plan_dinner(FIRST, porridge, 4, "a", "breakfast")
        self.book.plan_dinner(later(1), waffles, 4, "a", "breakfast")
        for hungarian, milk in ((True, "tej"), (False, "milk")):
            rows = {row["name"]: row for row in self.plan.needs(FIRST, hungarian)}
            self.assertEqual((rows[milk]["amount"], rows[milk]["days"]), ("1.2 l", [FIRST, later(1)]))
            self.assertEqual(len(rows), 5)

    def test_what_an_own_recipe_is_for(self):
        dish = lambda title, *foods: {"title": title, "ingredients": [{"name": food, "amount": ""} for food in foods]}
        for sweet in (dish("Gofriii", "flour", "vanilla protein powder"), dish("Almás süti", "alma", "porcukor"), dish("Ham omelette", "eggs", "ham")):
            self.assertEqual(meals_of(sweet), ("breakfast", "snack"), sweet)
        for cooked in (dish("Hortobágyi palacsinta", "csirkemell", "hagyma"), dish("Rakott tészta", "tészta", "sonka"), dish("Jambalaya", "rice")):
            self.assertEqual(meals_of(cooked), ("lunch", "dinner"), cooked)

    def test_older_apps_see_only_the_dinners(self):
        self.fill()
        week = self.book.week(FIRST)
        self.assertEqual(len(week["dinners"]), 7)
        self.assertNotIn("meal", week["dinners"][0])

    def test_a_list_from_before_gets_its_new_columns(self):
        with self.book.connect() as db:
            db.execute("DROP TABLE dinners")
            db.execute("CREATE TABLE dinners (id TEXT PRIMARY KEY, day TEXT NOT NULL, recipe TEXT NOT NULL, portions INTEGER NOT NULL, added INTEGER NOT NULL DEFAULT 0, planned_by TEXT NOT NULL, created INTEGER NOT NULL)")
            db.execute("INSERT INTO dinners VALUES (?, ?, ?, 4, 0, 'a', 1)", ("1" * 32, FIRST, self.key["gulyas"]))
        self.book = RecipeBook(GroceryStore(self.path))
        self.assertEqual([(row["meal"], row["auto"]) for row, _ in MealPlan(self.book, lambda recipes: {}).rows(FIRST)], [("dinner", 0)])

    def test_settings_are_checked(self):
        self.assertEqual(clean_settings(settings(meals=["dinner", "breakfast"], leave_out=[" Liver ", "Liver"]))["meals"], ["breakfast", "dinner"])
        self.assertEqual(clean_settings(settings(leave_out=[" Liver ", "Liver"]))["leave_out"], ["Liver"])
        for wrong in ({"meals": []}, {"meals": ["tea"]}, {"people": 0}, {"people": True}, {"goal": "fast"}, {"again": 1}, {"leave_out": [3]}, {"leave_out": ["x"] * 21}, {"leave_out": "fish"}):
            self.assertIsNone(clean_settings(settings(**wrong)), wrong)
        self.assertIsNone(clean_settings({"meals": ["dinner"]}))
        self.assertTrue(all(start == start.lower() for words in KINDS.values() for start in words))



class PlanRouteTests(Base):
    extra = {"FAMILY_PROFILES": True, "GROCERY_PRICE_FETCH": fake_fetch, "GROCERY_PRICE_PAUSE": 0, "RECIPE_STARTERS": True}
    selected = test_wordle.DailyWordTests.selected

    def test_a_week_from_filling_to_the_shopping_list(self):
        first, token = self.selected("sample-a")
        second, _ = self.selected("sample-b")
        week = f"?from={FIRST}&lang=hu"

        def send(method, path, data=None):
            return self.go(first, method, "/api/plan" + path + week, json=data, headers={"X-CSRFToken": token})
        self.assertEqual(self.go(first, "GET", "/api/plan" + week).get_json()["meals"], [])
        self.assertEqual(send("POST", "/fill", {"settings": settings(people=0), "passed": []}).status_code, 400)
        filled = send("POST", "/fill", {"settings": settings(people=2, leave_out=["fish"]), "passed": ["breakfast"]}).get_json()
        self.assertEqual((len(filled["meals"]), filled["settings"]["people"], filled["settings"]["leave_out"]), (20, 2, ["fish"]))
        # The other person sees the same week, in English.
        other = self.go(second, "GET", f"/api/plan?from={FIRST}").get_json()["meals"]
        self.assertEqual([meal["recipe"] for meal in other], [meal["recipe"] for meal in filled["meals"]])
        self.assertNotEqual([meal["title"] for meal in other], [meal["title"] for meal in filled["meals"]])
        picture = self.go(first, "GET", f"/api/recipes/pictures/{filled['meals'][0]['picture']}?small=1")
        self.assertEqual((picture.status_code, picture.mimetype), (200, "image/jpeg"))
        dinner = next(meal for meal in filled["meals"] if meal["meal"] == "dinner")
        swapped = send("PUT", "/meals/" + dinner["id"], {"another": True}).get_json()["meals"]
        self.assertNotEqual(next(meal for meal in swapped if meal["id"] == dinner["id"])["recipe"], dinner["recipe"])
        ideas = self.go(first, "GET", f"/api/plan/ideas?day={FIRST}&meal=dinner&current={dinner['recipe']}&lang=hu").get_json()["ideas"]
        self.assertGreater(len(ideas), 15)
        self.assertNotIn(dinner["recipe"], [idea["id"] for idea in ideas])
        added = send("POST", "/meals", {"day": later(1), "meal": "snack", "recipe": ideas[0]["id"], "portions": 2})
        self.assertEqual((added.status_code, len(added.get_json()["meals"])), (201, 21))
        self.assertEqual(send("DELETE", "/meals/" + dinner["id"]).status_code, 200)
        self.assertEqual(send("DELETE", "/meals/" + dinner["id"]).status_code, 404)
        for wrong in ({"portions": 0}, {}, {"recipe": "x"}, {"meal": "tea"}, {"another": 1}):
            self.assertEqual(send("PUT", "/meals/" + swapped[0]["id"], wrong).status_code, 400, wrong)
        for odd in ({"meals": [{}]}, {"people": "4"}, {"people": True}, {"goal": []}, {"goal": {}}, {"leave_out": [1]}, {"leave_out": [{}]}, {"leave_out": "fish"}, {"again": 1}):
            self.assertEqual(send("POST", "/fill", {"settings": {**settings(), **odd}, "passed": []}).status_code, 400, odd)
        for passed in ([{}], [[]], "x", None):
            self.assertEqual(send("POST", "/fill", {"settings": settings(), "passed": passed}).status_code, 400, passed)
        for odd in ({"meal": []}, {"meal": {}}, {"day": 5}, {"recipe": {}}, {"portions": True}):
            self.assertEqual(send("POST", "/meals", {"day": later(1), "meal": "snack", "recipe": ideas[0]["id"], "portions": 2, **odd}).status_code, 400, odd)
        self.assertEqual(self.go(self.app.test_client(), "GET", "/api/plan" + week).status_code, 401, "only for the family")
        for day in ("2020-01-01", "x", ""):
            self.assertEqual(self.go(first, "GET", f"/api/plan?from={day}").status_code, 400)
        needs = self.go(first, "GET", "/api/plan/needs" + week).get_json()
        rows = [row for row in needs["needs"] if not row["home"]]
        listed = send("POST", "/list").get_json()
        self.assertEqual(listed["added"], len(rows))
        items = {item["name"] for item in self.go(first, "GET", "/api/groceries").get_json()["items"]}
        self.assertEqual(items, {row["name"] for row in rows})
        self.assertEqual(send("POST", "/list").get_json()["added"], 0)
        self.assertEqual(self.go(first, "GET", "/api/plan" + week).get_json()["to_add"], 0)


if __name__ == "__main__":
    unittest.main()
