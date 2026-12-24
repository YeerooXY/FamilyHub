"""The family's shopping list and recipes (17 Dec 2026)."""
import unittest

import music_web
from music_web.groceries_aisles import add_amounts, guess_aisle, scale_amount
from tests import test_wordle
from tests.test_music_web import Base

LIST, ITEMS, RECIPES = "/api/groceries", "/api/groceries/items", "/api/recipes"


class AisleTests(unittest.TestCase):
    def test_items_sort_into_aisles_in_english_and_hungarian(self):
        for name, aisle in [("Bananas", "produce"), ("Tejföl", "dairy"), ("csirkemell", "meat"), ("kenyér", "bakery"),
                            ("Sör", "drinks"), ("Almalé", "drinks"), ("Vanilla ice cream", "frozen"), ("Toilet paper", "household"),
                            ("sorbet", "other"), ("salt", "pantry")]:
            self.assertEqual(guess_aisle(name), aisle, name)

    def test_amounts_add_up_and_scale(self):
        self.assertEqual(add_amounts("500 g", "1 kg"), "1.5 kg")
        self.assertEqual(add_amounts("2", "3"), "5")
        self.assertEqual(add_amounts("2 db", "1 kg"), "2 db + 1 kg")
        self.assertEqual(add_amounts("", "2 l"), "2 l")
        self.assertEqual((add_amounts("2 fej", "1"), add_amounts("1", "2 szál"), add_amounts("2 fej", "1 szál")), ("3 fej", "3 szál", "2 fej + 1 szál"))
        self.assertEqual(scale_amount("200 g", 2), "400 g")
        self.assertEqual(scale_amount("1/2 cup", 2), "1 cup")
        self.assertEqual(scale_amount("1", 0.25), "0.5", "whole things never drop to nothing")
        self.assertEqual(scale_amount("a pinch", 3), "a pinch")


class GroceryRouteTests(Base):
    extra = {"FAMILY_PROFILES": True}
    selected = test_wordle.DailyWordTests.selected

    def patch(self, client, token, path, **kw):
        kw.setdefault("headers", {})["X-CSRFToken"] = token
        return self.go(client, "PATCH", path, **kw)

    def delete(self, client, token, path):
        return self.go(client, "DELETE", path, headers={"X-CSRFToken": token})

    def test_one_family_list_merges_items_and_remembers_aisle_moves(self):
        a, token = self.selected("sample-a")
        b, other = self.selected("sample-b")
        self.assertEqual(self.go(a, "GET", LIST).json["items"], [])
        milk = self.post(a, token, ITEMS, json={"name": "Milk", "amount": "1 l"})
        self.assertEqual(milk.status_code, 201)
        self.assertEqual((milk.json["item"]["aisle"], milk.json["item"]["added_by"]), ("dairy", "sample-a"))
        merged = self.post(b, other, ITEMS, json={"name": " milk ", "amount": "500 ml"}).json["item"]
        self.assertEqual((merged["id"], merged["amount"]), (milk.json["item"]["id"], "1.5 l"), "the same item merges its amounts")
        listed = self.go(b, "GET", LIST).json
        self.assertEqual(len(listed["items"]), 1, "both profiles see one family list")
        self.assertEqual(self.go(a, "GET", f"{LIST}?since={listed['revision']}").json, {"revision": listed["revision"], "changed": False})

        thing = self.post(a, token, ITEMS, json={"name": "Lángos mix"}).json["item"]
        self.assertEqual(thing["aisle"], "other")
        self.assertEqual(self.patch(a, token, f"{ITEMS}/{thing['id']}", json={"aisle": "bakery"}).json["item"]["aisle"], "bakery")
        self.patch(a, token, f"{ITEMS}/{thing['id']}", json={"done": True})
        again = self.post(b, other, ITEMS, json={"name": "lángos MIX"}).json["item"]
        self.assertNotEqual(again["id"], thing["id"], "a ticked item is not merged into")
        self.assertEqual(again["aisle"], "bakery", "the aisle move is remembered for the name")

        cleared = self.post(a, token, f"{LIST}/clear").json
        self.assertEqual(cleared["removed"], 1)
        self.assertEqual(self.delete(a, token, f"{ITEMS}/{again['id']}").status_code, 200)
        self.assertEqual(self.delete(a, token, f"{ITEMS}/{again['id']}").status_code, 404)
        self.assertEqual(self.patch(a, token, f"{ITEMS}/{milk.json['item']['id']}", json={"aisle": "moon"}).status_code, 400)
        self.assertEqual(self.post(a, token, ITEMS, json={"name": ""}).status_code, 400)

    def test_recipe_adds_scaled_ingredients_except_the_ones_at_home(self):
        a, token = self.selected("sample-a")
        recipe = {"title": "Paprikás csirke", "portions": 4, "notes": "",
                  "ingredients": [{"name": "Chicken thighs", "amount": "1 kg"}, {"name": "Onions", "amount": "2"},
                                  {"name": "Sour cream", "amount": "200 g"}, {"name": "Paprika", "amount": "2 tbsp"}]}
        created = self.post(a, token, RECIPES, json=recipe)
        self.assertEqual(created.status_code, 201)
        recipe_id = created.json["id"]
        self.post(a, token, ITEMS, json={"name": "onions", "amount": "1"})
        added = self.post(a, token, f"{RECIPES}/{recipe_id}/add", json={"portions": 6, "skip": [3]}).json
        self.assertEqual(added["added"], 3)
        items = {item["name"].lower(): item for item in self.go(a, "GET", LIST).json["items"]}
        self.assertEqual(set(items), {"chicken thighs", "onions", "sour cream"})
        self.assertEqual(items["chicken thighs"]["amount"], "1.5 kg")
        self.assertEqual(items["onions"]["amount"], "4", "1 already on the list plus 3 for six portions")
        self.assertEqual(items["sour cream"]["aisle"], "dairy")

        listed = self.go(a, "GET", RECIPES).json["recipes"]
        self.assertEqual([(r["title"], r["created_by"]) for r in listed], [("Paprikás csirke", "sample-a")])
        recipe["title"] = "Csirkepaprikás"
        self.assertEqual(self.go(a, "PUT", f"{RECIPES}/{recipe_id}", json=recipe, headers={"X-CSRFToken": token}).status_code, 200)
        self.assertEqual(self.go(a, "GET", RECIPES).json["recipes"][0]["title"], "Csirkepaprikás")
        self.assertEqual(self.post(a, token, RECIPES, json={**recipe, "portions": 0}).status_code, 400)
        self.assertEqual(self.delete(a, token, f"{RECIPES}/{recipe_id}").status_code, 200)
        self.assertEqual(self.post(a, token, f"{RECIPES}/{recipe_id}/add", json={"portions": 2}).status_code, 404)

    def test_list_needs_a_family_profile(self):
        self.assertEqual(self.go(self.app.test_client(), "GET", LIST).status_code, 401)


if __name__ == "__main__":
    unittest.main()
