"""Everyday foods without a price (28 Dec 2026): found by search and in their aisle, priced by the family, never a price for a plain word."""
import unittest

from music_web.grocery_basics import FOODS, TABLE, missing
from music_web.grocery_groups import guess_group
from music_web.grocery_shelves import KINDS, SHELF_OF
from tests.test_grocery_own import ALDI, LIDL, LIST, OwnRouteTests as Routes, PENNY


class FoodTests(unittest.TestCase):
    def test_the_list(self):
        self.assertEqual(len(FOODS), TABLE.count("="), "no food stands twice")
        for id, (kind, name, _) in FOODS.items():
            self.assertTrue(kind > 1100 and kind in KINDS and kind in SHELF_OF, id)
            self.assertLessEqual(len(id), 40, "the routes cut longer numbers")
            self.assertIsNone(guess_group(name), f"{name} has a group with prices")

    def test_a_food_the_shop_has_is_left_out(self):
        self.assertEqual([entry[0] for entry in missing([], text="serrano")], ["food-serrano-sonka"])
        self.assertEqual([entry[0] for entry in missing([], text="Serrano ham")], ["food-serrano-sonka"])
        self.assertEqual(missing([{"id": "1", "name": "Madeco szeletelt Serrano sonka, 100 g"}], text="serrano"), [])
        self.assertEqual((missing([], text="se"), missing([], text="")), ([], []))
        self.assertGreater(len(missing([], 1102)), 30)


class FoodRouteTests(Routes):
    def test_a_food_gets_a_price(self):
        found = self.send("GET", f"shop/{ALDI}/search?q=serrano")["products"]
        self.assertEqual([(entry["id"], entry["name"], entry["price"]) for entry in found], [("food-serrano-sonka", "Serrano sonka", None)])
        self.assertEqual(self.offers("food-serrano-sonka"), ("", {LIDL: {}, PENNY: {}, ALDI: {}}), "every shop can get a price")
        self.send("PUT", "products/food-serrano-sonka/price", {"shop": ALDI, "price": 1299})
        self.assertEqual(self.offers("food-serrano-sonka")[1][ALDI]["price"], 1299)
        self.assertEqual([entry["price"] for entry in self.send("GET", f"shop/{ALDI}/search?q=serrano")["products"]], [1299], "once, with its price")
        self.assertEqual([entry["price"] for entry in self.send("GET", f"shop/{PENNY}/search?q=serrano")["products"]], [None])
        self.assertEqual(self.send("PUT", "products/food-serrano-sonka", {"count": 2})["item"]["name"], "Serrano sonka")
        item = self.go(self.a, "GET", LIST).json["items"][0]
        self.assertEqual((item["count"], item["product"]), (2, "food-serrano-sonka"))
        self.assertEqual({shop: offer["cost"] for shop, offer in self.send("GET", "prices")["items"][item["id"]].items()}, {ALDI: 2598})
        self.assertIsNone(self.send("GET", "products/food-serrano-sonka/nutrition")["source"])
        self.send("GET", "products/food-nothing", status=404)

    def test_an_aisle_ends_with_them(self):
        kinds = self.send("GET", f"shop/{ALDI}/aisles/meat")["kinds"]
        self.assertEqual([kind["id"] for kind in kinds], [1102, 1121], "also for a shop without any meat in its list")
        self.send("PUT", "products/food-serrano-sonka/price", {"shop": ALDI, "price": 1299})
        products = self.send("GET", f"shop/{ALDI}/aisles/meat?kind=1102")["products"]
        self.assertEqual((products[0]["id"], products[0]["price"]), ("food-serrano-sonka", 1299))
        self.assertTrue(len(products) > 30 and all(entry["price"] is None for entry in products[1:]))


for name in [name for name in dir(Routes) if name.startswith("test_") and name not in vars(FoodRouteTests)]:
    setattr(FoodRouteTests, name, None)  # those run in their own file
del Routes

if __name__ == "__main__":
    unittest.main()
