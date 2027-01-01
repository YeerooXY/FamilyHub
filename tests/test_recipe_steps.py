"""How a recipe is cooked (1 Jan 2027): times and places of the starter recipes, of the family's own, and what a portion holds."""
import json
import unittest

from music_web.ai_service import NoAnswer
from music_web.recipe_steps import PLACES, noted, planned, rating, read_places, sentences_of, shape_of
from music_web.starter_recipes import PLANS, STARTERS
from tests import test_recipes

PASTA = {"title": "Tészta", "portions": 2, "notes": "1. Főzd ki a tésztát. Közben vágd fel a hagymát.\n2. Pirítsd meg a hagymát az olajon, és forgasd össze.",
         "ingredients": [{"name": "Penne", "amount": "200 g"}, {"name": "Hagyma", "amount": "1"}, {"name": "Olaj", "amount": "2 ek"}, {"name": "só", "amount": ""}]}
PLAN = {"minutes": 15, "steps": [{"sentences": [1], "at": 0, "place": "pot", "foods": [1, 9]}, {"sentences": [2], "at": 0, "place": "board", "foods": [2]}, {"sentences": [3], "at": 5, "place": "pan", "foods": [2, 3, 1]}]}


class StepRules(unittest.TestCase):
    def test_every_starter_has_a_time_and_a_place_for_each_step(self):
        for starter in STARTERS:
            steps = noted(PLANS[starter["starter"]])
            for told in (starter, starter["hu"]):
                self.assertEqual(len(steps), len(told["notes"].split("\n")), starter["starter"])
            self.assertEqual(steps[0]["at"], 0, starter["starter"])
            used = {index for step in steps for index, _ in step["foods"] if index is not None}
            for step in steps:
                self.assertIn(step["place"], PLACES, starter["starter"])
                self.assertLessEqual(step["at"], starter["minutes"], starter["starter"])
            # Everything with an amount is used somewhere, and nothing points past the list.
            self.assertEqual({index for index, entry in enumerate(starter["ingredients"]) if entry["amount"]} - used, set(), starter["starter"])
            self.assertLess(max(used), len(starter["ingredients"]), starter["starter"])

    def test_every_starter_ingredient_has_a_drawing_in_both_languages(self):
        for starter in STARTERS:
            for english, magyar in zip(starter["ingredients"], starter["hu"]["ingredients"]):
                self.assertEqual(shape_of(english["name"]), shape_of(magyar["name"]), english["name"])
                self.assertNotEqual(shape_of(english["name"]), "other", english["name"])

    def test_names_of_other_recipes(self):
        for name, shape in {"Sun-dried tomatoes": "dried", "Chicken cutlets": "fillet", "Parmesan": "cheese", "Basil": "herb", "Chicken stock": "stock", "Penne": "pasta", "pirospaprika": "paprika", "víz": None, "só": None, "Xyz": "other"}.items():
            self.assertEqual(shape_of(name), shape, name)

    def test_sentences(self):
        self.assertEqual(sentences_of({"notes": "1. Főzd kb. 5 percig. Őrölj rá borsot!\nKész."}), ["Főzd kb. 5 percig.", "Őrölj rá borsot!", "Kész."])

    def test_places_from_the_words_alone(self):
        steps = read_places(PASTA)
        self.assertEqual([(step["place"], step["at"]) for step in steps], [("pot", None), ("pan", None)])
        self.assertEqual([index for index, _ in steps[1]["foods"]], [1, 2])

    def test_a_plan_keeps_every_sentence(self):
        self.assertEqual(planned(json.dumps(PLAN), PASTA)["steps"][0]["foods"], [0])
        for change in ({"sentences": [1, 2]}, {"sentences": []}, {"at": -1}, {"place": "garden"}, {"sentences": [4]}):
            broken = {**PLAN, "steps": [{**PLAN["steps"][0], **change}, *PLAN["steps"][1:]]}
            with self.assertRaises(ValueError, msg=str(change)):
                planned(json.dumps(broken), PASTA)

    def test_rating(self):
        self.assertEqual(rating({"protein": 30 / 4, "carbs": 40 / 4, "fat": 30 / 9}), 10)
        self.assertEqual(rating({"protein": 0, "carbs": 0, "fat": 10}), 0)
        self.assertIsNone(rating({"protein": 0, "carbs": 0, "fat": 0}))


class GuideTests(test_recipes.RecipeTests):
    asked = []

    def helper(who, instructions, text, name, form):
        GuideTests.asked.append(text)
        if "forgasd" not in text:
            raise NoAnswer("HTTP 429")
        return json.dumps(PLAN)

    extra = {**test_recipes.RecipeTests.extra, "RECIPE_HELPER": helper, "RECIPE_STARTERS": True}

    def setUp(self):
        super().setUp()
        self.asked.clear()

    def test_a_recipe_is_timed_once(self):
        client, token = self.selected("sample-a")
        made = self.recipe(client, token, PASTA["title"], 2, [(entry["name"], entry["amount"]) for entry in PASTA["ingredients"]], notes=PASTA["notes"])
        path = f"{test_recipes.RECIPES}/{made}/guide"
        first = self.go(client, "GET", path).json
        self.assertTrue(first["open"])
        self.assertEqual([step["at"] for step in first["steps"]], [None, None])
        timed = self.post(client, token, path, json={}).json
        self.assertFalse(timed["open"])
        self.assertEqual((timed["minutes"], [(step["at"], step["place"], step["uses"]) for step in timed["steps"]]), (15, [(0, "pot", [0]), (0, "board", [1]), (5, "pan", [2])]))
        self.assertEqual(timed["steps"][1]["text"], "Közben vágd fel a hagymát.")
        self.assertEqual(self.go(client, "GET", path).json, timed)
        self.post(client, token, path, json={})
        self.assertEqual(len(self.asked), 1)

    def test_a_starter_is_told_in_the_language_asked_for(self):
        client, _ = self.selected("sample-a")
        recipe = next(recipe for recipe in self.go(client, "GET", test_recipes.RECIPES).json["recipes"] if recipe.get("starter") == "gulyas")
        for lang, word in (("en", "Fry"), ("hu", "hagym")):
            guide = self.go(client, "GET", f"{test_recipes.RECIPES}/{recipe['id']}/guide?lang={lang}").json
            self.assertEqual([step["at"] for step in guide["steps"]], [0, 8, 88, 98])
            self.assertIn(word, guide["steps"][0]["text"])
            self.assertFalse(guide["open"])
            self.assertGreater(guide["values"]["kcal"], 100)

    def test_a_failure_leaves_the_plain_steps_and_waits(self):
        client, token = self.selected("sample-a")
        made = self.recipe(client, token, notes="Verd fel a tojást.\nSüsd meg a serpenyőben.")
        path = f"{test_recipes.RECIPES}/{made}/guide"
        for _ in range(2):
            answer = self.post(client, token, path, json={}).json
            self.assertFalse(answer["open"])
            self.assertEqual([step["place"] for step in answer["steps"]], ["bowl", "pan"])
        self.assertEqual(len(self.asked), 1)


for _name in [name for name in dir(test_recipes.RecipeTests) if name.startswith("test_")]:
    setattr(GuideTests, _name, None)  # only the helpers are wanted here, not its tests

if __name__ == "__main__":
    unittest.main()
