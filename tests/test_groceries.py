"""The family's shopping list and recipes (17 Dec 2026)."""
import json
import unittest
from unittest.mock import MagicMock, patch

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


class PhoneNoticeTests(Base):
    """Messages to a phone while the app is closed (27 Dec 2026)."""
    extra = {"FAMILY_PROFILES": True, "PHONE_NOTICES": {"public": "https://home.test:8448", "internal": "http://127.0.0.1:9", "token": "tk_secret"}}
    selected = test_wordle.DailyWordTests.selected

    def test_only_the_person_asked_hears_of_it_in_their_language(self):
        a, token = self.selected("sample-a")
        b, other = self.selected("sample-b")
        mine, theirs = (self.go(client, "GET", "/api/phone-notices").json for client in (a, b))
        self.assertEqual((mine["available"], mine["server"]), (True, "https://home.test:8448"))
        self.assertRegex(theirs["channel"], "^fh-[0-9a-f]{24}$")
        self.assertNotEqual(mine["channel"], theirs["channel"])
        self.assertNotIn("tk_secret", str(mine))
        sent = []

        class Now:  # the thread of a message, run at once
            def __init__(self, target, args, **_):
                self.start = lambda: target(*args)

        with patch("music_web.phone_notices.threading.Thread", Now), patch("music_web.phone_notices.urlopen") as opened:
            opened.side_effect = lambda request, timeout: sent.append((request.get_header("Authorization"), json.loads(request.data))) or MagicMock()
            self.assertEqual(self.post(b, other, "/api/phone-notices/test", json={"language": "hu"}).json, {"sent": True})
            self.assertEqual(self.post(b, other, "/api/phone-notices/test", json={"language": "xx"}).status_code, 400)
            for _ in range(2):  # asking twice sends one message
                self.assertEqual(self.go(a, "PUT", "/api/groceries/asks/sample-b", json={}, headers={"X-CSRFToken": token}).status_code, 200)
            self.assertEqual([message["topic"] for _, message in sent], [theirs["channel"]] * 2)
            self.assertEqual(sent[0][0], "Bearer tk_secret")
            self.assertRegex(sent[1][1]["message"], "^.+ megkért, hogy vásárolj be$")
            opened.side_effect = OSError("down")  # a broken notification server never stops the request itself
            self.go(a, "DELETE", "/api/groceries/asks/sample-b", headers={"X-CSRFToken": token})
            self.assertEqual(self.go(a, "PUT", "/api/groceries/asks/sample-b", json={}, headers={"X-CSRFToken": token}).status_code, 200)
            self.assertEqual(self.post(b, other, "/api/phone-notices/test", json={"language": "hu"}).status_code, 503)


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

    def put(self, client, token, path):
        return self.go(client, "PUT", path, json={}, headers={"X-CSRFToken": token})

    def test_someone_asked_does_the_shopping_and_everyone_sees_it(self):
        a, token = self.selected("sample-a")
        b, other = self.selected("sample-b")
        milk, bread, eggs = [self.post(a, token, ITEMS, json={"name": name}).json["item"]["id"] for name in ("Milk", "Bread", "Eggs")]
        before = self.go(b, "GET", LIST).json["revision"]
        self.assertEqual(self.put(a, token, f"{LIST}/asks/sample-a").status_code, 400, "nobody asks themselves")
        self.assertEqual(self.put(a, token, f"{LIST}/asks/stranger").status_code, 400)
        self.assertEqual(self.put(a, token, f"{LIST}/asks/sample-b").status_code, 200)
        self.assertEqual([(ask["user"], ask["by"]) for ask in self.go(b, "GET", f"{LIST}/asks").json["asks"]], [("sample-b", "sample-a")])
        self.assertEqual(self.go(a, "GET", f"{LIST}/asks").json["asks"], [], "only the person asked gets the message")

        started = self.post(b, other, f"{LIST}/trip").json
        self.assertEqual(([shopper["user"] for shopper in started["shoppers"]], started["asks"]), (["sample-b"], []), "starting answers the request")
        self.assertEqual(self.put(a, token, f"{LIST}/asks/sample-b").status_code, 409, "they are shopping already")
        seen = self.go(a, "GET", f"{LIST}?since={before}").json
        self.assertEqual((seen["changed"], [shopper["user"] for shopper in seen["shoppers"]]), (True, ["sample-b"]))

        ticked = self.patch(b, other, f"{ITEMS}/{milk}", json={"done": True}).json["item"]
        self.assertEqual(ticked["done_by"], "sample-b")
        again = self.patch(a, token, f"{ITEMS}/{milk}", json={"done": True}).json["item"]
        self.assertEqual((again["done_by"], again["done_at"]), ("sample-b", ticked["done_at"]), "a tick sent twice changes nothing")
        self.post(a, token, f"{LIST}/trip")
        self.patch(a, token, f"{ITEMS}/{bread}", json={"done": True})
        done = self.post(b, other, f"{LIST}/trip/finish").json
        self.assertEqual((done["removed"], [shopper["user"] for shopper in done["shoppers"]]), (1, ["sample-a"]), "each takes their own basket")
        self.assertEqual(self.post(a, token, f"{LIST}/trip/finish").json["removed"], 1)
        self.assertEqual([item["id"] for item in self.go(a, "GET", LIST).json["items"]], [eggs], "what was not found stays on the list")

    def test_a_request_can_be_taken_back_or_refused_and_a_forgotten_trip_ends(self):
        a, token = self.selected("sample-a")
        b, other = self.selected("sample-b")
        for client, code in ((a, token), (b, other)):
            self.put(a, token, f"{LIST}/asks/sample-b")
            self.assertEqual(self.delete(client, code, f"{LIST}/asks/sample-b").json["asks"], [])
        self.post(b, other, f"{LIST}/trip")
        store = self.app.extensions["grocery_store"]
        with store.connect() as db:
            db.execute("UPDATE shoppers SET started = started - ?", (9 * 3600 * 1000,))
        self.assertEqual(self.go(a, "GET", LIST).json["shoppers"], [])

    def test_without_a_notification_server_the_phone_part_stays_off(self):
        a, token = self.selected("sample-a")
        self.assertEqual(self.go(a, "GET", "/api/phone-notices").json, {"available": False})
        self.assertEqual(self.post(a, token, "/api/phone-notices/test", json={"language": "en"}).status_code, 503)

    def test_the_family_keeps_its_bills(self):
        a, token = self.selected("sample-a")
        b, _ = self.selected("sample-b")
        path = f"{LIST}/bills"
        for wrong in ({"total": 0, "day": "2026-12-01"}, {"total": 12.5, "day": "2026-12-01"}, {"total": True, "day": "2026-12-01"},
                      {"total": 900, "day": "soon"}, {"total": 900, "day": "2999-01-01"}, {"total": 900}):
            self.assertEqual(self.post(a, token, path, json=wrong).status_code, 400, wrong)
        self.assertEqual(self.post(a, token, path, json={"total": 8450, "shop": "Lidl", "day": "2026-12-01"}).status_code, 201)
        self.post(a, token, path, json={"total": 1200, "shop": "", "day": "2026-12-05"})
        seen = self.go(b, "GET", path).json["bills"]
        self.assertEqual([(bill["day"], bill["total"], bill["shop"], bill["user"]) for bill in seen],
                         [("2026-12-05", 1200, "", "sample-a"), ("2026-12-01", 8450, "Lidl", "sample-a")], "newest first, for the whole family")
        change = self.go(a, "PUT", f"{path}/{seen[0]['id']}", json={"total": 1300, "shop": "Aldi", "day": "2026-12-05"}, headers={"X-CSRFToken": token})
        self.assertEqual((change.json["bills"][0]["total"], change.json["bills"][0]["shop"]), (1300, "Aldi"))
        self.assertEqual(len(self.delete(a, token, f"{path}/{seen[0]['id']}").json["bills"]), 1)
        self.assertEqual(self.delete(a, token, f"{path}/{seen[0]['id']}").status_code, 404)

    def test_a_list_from_before_shopping_together_keeps_its_items(self):
        import sqlite3
        import tempfile
        from pathlib import Path
        from music_web.groceries import GroceryStore
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "old.sqlite3"
            db = sqlite3.connect(path)
            db.execute("CREATE TABLE items (id TEXT PRIMARY KEY, name TEXT NOT NULL, amount TEXT NOT NULL, aisle TEXT NOT NULL, "
                       "added_by TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, done_at INTEGER)")
            db.execute("INSERT INTO items VALUES ('a', 'Milk', '2 l', 'dairy', 'sample-a', 1, 1, 2)")
            db.commit()
            db.close()
            for _ in range(2):
                self.assertEqual([(item["name"], item["done_by"]) for item in GroceryStore(path).items()[1]], [("Milk", None)])

    def test_list_needs_a_family_profile(self):
        self.assertEqual(self.go(self.app.test_client(), "GET", LIST).status_code, 401)


if __name__ == "__main__":
    unittest.main()
