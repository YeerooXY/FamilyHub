"""Favourites and their offers, products marked at a shop, and a careful reader of Auchan's pages (28 Dec 2026)."""
import time
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

from music_web.grocery_catalogue import CHAIN, address_of
from music_web.grocery_catalogue_page import HOST
from music_web.grocery_price_store import DAY
from tests.test_grocery_catalogue import CODE, MEAT, SWEETS, CatalogueRouteTests as Routes, page
from tests.test_grocery_own import ALDI, LIDL

GUM, OTHER = "5990000000115", "5990000000122"


class FavouriteTests(Routes):
    def front(self, shop=ALDI):
        return {shelf["id"]: shelf["products"] for shelf in self.send("GET", f"shop/{shop}?liked=1")["shelves"]}

    def test_a_product_marked_at_a_shop_stands_on_its_shelves(self):
        self.reader.run_once()
        path = f"products/{CODE}/sold?shop={LIDL}"
        self.assertEqual(self.send("PUT", path, {"on": True}), {"on": True})
        self.send("PUT", path, {"on": True})
        meat = self.send("GET", f"shop/{LIDL}/aisles/meat")["products"]
        self.assertEqual([(entry["price"], entry["at"]) for entry in meat if entry["id"] == CODE], [(1500, CHAIN)])
        self.assertNotIn(CODE, [entry["id"] for entry in self.send("GET", f"shop/{ALDI}/aisles/meat")["products"]])
        self.assertEqual([entry["id"] for entry in self.send("GET", f"shop/{LIDL}/search?q=serrano")["products"]].count(CODE), 1)
        asked = self.send("GET", f"products/{CODE}?at={LIDL}")
        self.assertEqual({offer["shop"]: offer.get("sold", False) for offer in asked["offers"]}[LIDL], True)
        self.assertEqual(sum(offer.get("sold", False) for offer in asked["offers"]), 1)
        self.assertEqual((asked["online"]["chain"], asked["online"]["price"]), (CHAIN, 1500))
        self.send("PUT", path, {"on": False})
        self.assertNotIn(CODE, [entry["id"] for entry in self.send("GET", f"shop/{LIDL}/aisles/meat")["products"]])

    def test_a_favourite_and_those_like_it_on_offer(self):
        self.urls[f"{HOST}shop/masik-serrano-100-g.p-4"] = page("4", "Másik serrano 100 g", MEAT, 1200, .1, code=OTHER, usual=1800)
        self.reader.run_once()
        self.assertNotIn("liked", self.front())
        self.send("PUT", f"products/{CODE}/liked", {"on": True})
        self.assertTrue(self.send("GET", f"products/{CODE}")["liked"])
        shelves = self.front()
        self.assertEqual([(entry["id"], entry["at"]) for entry in shelves["liked"]], [(CODE, CHAIN)])
        self.assertEqual([(entry["id"], entry["was"], entry["at"]) for entry in shelves["liked-offers"]], [(OTHER, 1800, CHAIN)], "another serrano costs less")
        self.assertNotIn("liked", [shelf["id"] for shelf in self.send("GET", f"shop/{ALDI}")["shelves"]], "an app without names for them is not sent them")
        with self.store.connect() as db:
            db.execute("UPDATE over SET seen = ? WHERE origin = 'catalogue'", (int(time.time()) - 5 * DAY,))
        self.assertNotIn("liked-offers", self.front(), "an offer read days ago may be over")
        self.send("PUT", f"products/{CODE}/liked", {"on": False})
        self.assertNotIn("liked", self.front())

    def test_no_offer_that_costs_less_elsewhere_and_none_twice(self):
        for number, (name, price) in enumerate((("Próba serrano 100 g", 1200), ("PRÓBA SERRANO, 100 g", 1200), ("Drága serrano 100 g", 1300)), 4):
            self.urls[f"{HOST}shop/serrano-{number}-100-g.p-{number}"] = page(str(number), name, MEAT, price, .1, code=None, usual=1800)
        self.reader.run_once()
        self.send("PUT", f"products/{CODE}/liked", {"on": True})
        with patch("music_web.grocery_favourites.RARE", 1):
            self.assertEqual([entry["name"] for entry in self.front()["liked-offers"]], ["Próba serrano", "Drága serrano"], "one name and price, one tile")
            self.store.add_products(ALDI, [("aldi-9", 1102, "Drága serrano 100 g", "draga serrano 100 g", .1, "kg", 0, 1100, 11000, "", None, None)])
            self.assertEqual([entry["name"] for entry in self.front()["liked-offers"]], ["Próba serrano"], "Aldi asks less without an offer")

    def test_a_brand_makes_nothing_alike(self):
        for number, (name, path) in enumerate((("Zorka citromos nudli 100 g", "tartos-elelmiszer/alapveto-elelmiszerek/x.c-1"), ("Zorka lecsó 100 g", "tartos-elelmiszer/alapveto-elelmiszerek/konzervek/x.c-2"),
                                               ("Zorka cukorka 100 g", SWEETS), ("Zorka felvágott 100 g", MEAT), ("Zorka tejkrém 100 g", "friss-elelmiszer/tejtermek-tojas-sajt/x.c-3"))):
            self.urls[f"{HOST}shop/zorka-{number}-100-g.p-{number + 10}"] = page(str(number + 10), name, path, 300, .1, code=None, usual=500)
        self.reader.run_once()
        self.send("PUT", "products/auchan-10/liked", {"on": True})
        with patch("music_web.grocery_favourites.RARE", 1):  # among thousands of products a brand is a rare word too
            self.assertEqual([entry["id"] for entry in self.front()["liked-offers"]], ["auchan-10"])

    def test_an_unknown_product_or_answer_is_refused(self):
        for path, data, status in ((f"products/{CODE}/liked", {"on": True}, 404), (f"products/{CODE}/liked", {"on": 1}, 400), (f"products/{CODE}/sold?shop=none", {"on": True}, 404)):
            answer = self.go(self.a, "PUT", f"/api/groceries/{path}", json=data, headers={"X-CSRF-Token": self.token})
            self.assertEqual(answer.status_code, status, path)

    def test_favourites_are_read_every_night(self):
        self.urls[f"{HOST}shop/proba-gumicukor-100-g.p-2"] = self.urls.pop(f"{HOST}shop/gumicukor-100-g.p-2")  # real addresses spell the whole name
        self.reader.run_once()
        self.send("PUT", f"products/{GUM}/liked", {"on": True})
        self.reader.first, self.reader.night = self.app.extensions["grocery_catalogue"].first, 1
        self.assertIn(GUM, self.reader.first())
        for _ in range(2):
            self.read.clear()
            self.reader.run_once()
            self.assertEqual(self.read, [f"{HOST}shop/proba-gumicukor-100-g.p-2"])

    def test_names_become_addresses(self):
        self.assertEqual([address_of(name) for name in ("Abaúj dobozos tej 1,5% 1 l", "3Bit (új) 46 g")], ["abauj-dobozos-tej-1-5pct-1-l", "3bit-uj-46-g"])

    def test_one_refusal_ends_the_night_and_the_pause_grows(self):
        self.reader.run_once()
        self.urls = {url: HTTPError("", 429, "", {"Retry-After": "60"}, None) for url in self.urls}
        for days in (1, 2, 4):
            self.read.clear()
            self.assertFalse(self.reader.run_once())
            self.assertEqual(len(self.read), 1, "one refused page, and no other")
            rest = self.store.fetched()["catalogue rest"] - time.time()
            self.assertTrue((days - .3) * DAY < rest <= days * DAY, days)
            self.assertFalse(self.reader.run_once())
            self.assertEqual(len(self.read), 1, "nothing is asked during the pause")
            self.store.note("catalogue rest", 0)
        self.urls = {url: page("9", "Próba sonka 80 g", MEAT, 1500, .08) for url in self.urls}
        self.assertTrue(self.reader.run_once())
        self.assertNotIn("catalogue refusals", self.store.fetched())


for name in [name for name in dir(Routes) if name.startswith("test_") and name not in vars(FavouriteTests)]:
    setattr(FavouriteTests, name, None)  # those run in their own file
del Routes

if __name__ == "__main__":
    unittest.main()
