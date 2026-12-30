"""Foods from Auchan's online shop (28 Dec 2026). The page here is a small one made in the shape of the real ones; no test reaches the network."""
import json
import time
import unittest
from urllib.error import HTTPError

from music_web.grocery_catalogue import CHAIN, CatalogueReader, as_row, likely
from music_web.grocery_catalogue_page import HOST, PICTURES, read_page
from music_web.grocery_price_store import DAY
from tests.test_grocery_own import ALDI, LIDL, LIST, OwnRouteTests as Routes

CODE = "5990000000108"
MEAT, SWEETS = "friss-elelmiszer/hus-felvagott-hal/csomagolt-felvagottak/sertessonka.c-1", "tartos-elelmiszer/edesseg-csokolade-desszert/cukorka.c-2"


def page(sku, name, path, price, size, unit="KG", code=CODE, usual=None, loose=False, each=None):
    data = [["Reactive", 1]]

    def put(value):
        place = len(data)
        data.append(None)
        data[place] = {key: put(part) for key, part in value.items()} if isinstance(value, dict) else [put(part) for part in value] if isinstance(value, list) else value
        return place
    put({"sku": sku, "name": name, "brandName": "Próba", "eanCode": code, "unit": "db", "price": {"gross": usual or price, "grossDiscounted": price}, "loose": {"loose": loose},
         "packageInfo": {"packageUnit": unit, "packageSize": size, "unitPrice": {"grossDiscounted": each}}, "media": {"listImage": f"{PICTURES}{sku}.png"}, "cartInfo": {"availability": "available"}})
    crumbs = {"@type": "BreadcrumbList", "itemListElement": [{"name": "Főoldal", "item": HOST}, {"name": "Valami", "item": f"{HOST}shop/{path}"}, {"name": name, "item": f"{HOST}shop/x.p-{sku}"}]}
    return f'<script type="application/ld+json">{json.dumps(crumbs)}</script><script>window.x=1</script><script type="application/json">{json.dumps(data)}</script>'


class PageTests(unittest.TestCase):
    def test_a_page_becomes_a_row(self):
        found = as_row(read_page(page("1", "Próba szeletelt serrano sonka 80 g", MEAT, 1500, .08, usual=2000)))
        self.assertEqual((found[0], found[1], found[2], found[4:9], found[10]), (CODE, 1102, "Próba szeletelt serrano sonka 80 g", (.08, "kg", 0, 1500, 18750), 2000))
        self.assertEqual(found[9], f"{PICTURES}1.png")
        loose = as_row(read_page(page("2", "Próba pulykasonka", MEAT, 450, .1, code="2000000000008", loose=True, each=4500)))
        self.assertEqual((loose[0], loose[4:9]), ("auchan-2", (1, "kg", 1, 4500, 4500)), "a shop's own weighing code is no barcode, and the price is a kilo's")

    def test_a_litre_is_no_piece(self):
        """Until 30 Dec 2026 a bottle of 0,75 l for 3 600 Ft cost "4 800 Ft/pc"."""
        found = as_row(read_page(page("5", "Próba prosecco 0,75 l", "italok/pezsgo.c-5", 3600, .75, unit="Liter")))
        self.assertEqual(found[4:9], (.75, "l", 0, 3600, 4800))

    def test_what_is_no_food_stays_out(self):
        self.assertIsNone(as_row(read_page(page("3", "Próba serpenyő", "otthon-haztartas-vegyi-es-papiraru/konyha-felszereles.c-3", 5000, 1, "DB"))))
        self.assertIsNone(read_page("<html><script>[]</script></html>"))
        self.assertEqual([likely(f"{HOST}shop/{name}") for name in ("serrano-sonka-80-g.p-1", "sampon-250-ml.p-2", "televizio.p-3", "-.p-4")], [True, False, False, False])


class CatalogueRouteTests(Routes):
    def setUp(self):
        super().setUp()
        self.urls = {f"{HOST}shop/serrano-sonka-80-g.p-1": page("1", "Próba szeletelt serrano sonka 80 g", MEAT, 1500, .08),
                     f"{HOST}shop/gumicukor-100-g.p-2": page("2", "Próba gumicukor 100 g", SWEETS, 400, .1, code="5990000000115"),
                     f"{HOST}shop/regi-sonka-1-kg.p-3": HTTPError("", 404, "", {}, None)}
        self.read, self.store = [], self.app.extensions["grocery_prices"][0]
        with self.store.connect() as db:
            db.execute("INSERT OR IGNORE INTO branches VALUES ('auchan-1', 'Auchan', 'Város', 'Fő utca 1.', 'auchan varos')")
        self.reader = CatalogueReader(self.store, lambda: [LIDL], self.fetch, pause=0)

    def test_litres_kept_as_pieces_are_put_right_once(self):
        rows = [("", "", None, id, 1112, name, name.lower(), pack, "db", 0, 3600, 3600 / pack, "", None, None)
                for id, name, pack in (("w", "Próba bor 0,75 l", .75), ("c", "Próba sör 6 x 0,5 l", 3.0), ("u", "Próba likőr 0,7 l + 0,08 l", .78), ("p", "Próba paprika 3 db", 3.0), ("s", "Próba szelet 23,5 g", 1.0))]
        self.store.save_over("Auchan", "catalogue", rows)
        CatalogueReader(self.store, lambda: [LIDL], self.fetch)
        self.assertEqual({entry["id"]: entry["unit"] for entry in self.store.catalogue()}, {id: "db" for id in "wcups"}, "it was done when the server first started")
        with self.store.connect() as db:
            db.execute("DELETE FROM fetched WHERE name = 'catalogue litres'")
        CatalogueReader(self.store, lambda: [LIDL], self.fetch)
        self.assertEqual({entry["id"]: entry["unit"] for entry in self.store.catalogue()}, {"w": "l", "c": "l", "u": "l", "p": "db", "s": "db"})

    def fetch(self, url):
        self.read.append(url)
        if "sitemap" in url:
            return "".join(f"<loc>{address}</loc>" for address in self.urls) if url.endswith("0.xml") else ""
        if isinstance(self.urls[url], Exception):
            raise self.urls[url]
        return self.urls[url]

    def test_a_food_no_shop_lists(self):
        self.assertTrue(self.reader.run_once())
        found = self.send("GET", f"shop/{ALDI}/search?q=serrano")["products"]
        self.assertEqual([(entry["id"], entry["price"], entry.get("at"), entry["picture"]) for entry in found], [(CODE, 1500, CHAIN, True)], "it takes the place of the plain food")
        asked = self.send("GET", f"products/{CODE}?at={ALDI}")
        self.assertEqual((asked["product"]["at"], asked["product"]["price"], [offer["price"] for offer in asked["offers"]]), (CHAIN, 1500, [None] * 3))
        self.send("PUT", f"products/{CODE}/price", {"shop": ALDI, "price": 1299})
        entry = self.send("GET", f"shop/{ALDI}/search?q=serrano")["products"]
        self.assertEqual([(product["price"], product.get("at"), product["picture"]) for product in entry], [(1299, None, True)], "the family's price comes first and keeps the photo")
        self.assertIsNone(self.send("GET", f"products/{CODE}?at={ALDI}")["product"].get("at"))
        self.assertEqual(self.send("PUT", f"products/{CODE}", {"count": 2})["item"]["count"], 2)
        item = self.go(self.a, "GET", LIST).json["items"][0]
        self.assertEqual({shop: offer["cost"] for shop, offer in self.send("GET", "prices")["items"][item["id"]].items()}, {ALDI: 2598}, "Auchan's price is no price of the family's shops")

    def test_an_aisle_offers_its_kinds(self):
        self.reader.run_once()
        self.assertIn(1108, [kind["id"] for kind in self.send("GET", f"shop/{ALDI}/aisles/snacks")["kinds"]])
        self.assertEqual(self.send("GET", f"shop/{ALDI}/aisles/snacks?kind=1108")["products"][0]["at"], CHAIN)

    def test_auchans_own_branch_shows_it_as_its_price(self):
        self.reader.run_once()
        self.assertEqual([(entry["price"], entry.get("at")) for entry in self.send("GET", "shop/auchan-1/search?q=serrano")["products"]], [(1500, None)])

    def test_pages_are_read_in_turn(self):
        self.reader.night = 2
        self.reader.run_once()
        first = [url for url in self.read if "sitemap" not in url]
        self.reader.run_once()
        self.assertEqual((len(first), set(self.read) >= set(self.urls)), (2, True))
        with self.store.connect() as db:
            self.assertEqual(dict(db.execute("SELECT url, food FROM pages"))[f"{HOST}shop/regi-sonka-1-kg.p-3"], 0)
            db.execute("UPDATE over SET seen = ? WHERE origin = 'catalogue'", (int(time.time()) - 5 * DAY,))
        self.assertTrue(self.send("GET", f"shop/{ALDI}/search?q=serrano")["products"][0]["seen"], "an older price says its day")

    def test_a_shop_that_is_down_is_left_alone(self):
        self.reader.run_once()
        self.urls = {url: OSError() for url in [*self.urls, *(f"{HOST}shop/sonka-{number}-g.p-{number}" for number in range(10, 20))]}
        with self.store.connect() as db:
            db.execute("DELETE FROM fetched WHERE name = 'catalogue pages'")
        self.read.clear()
        self.assertFalse(self.reader.run_once())
        self.assertEqual(len([url for url in self.read if "sitemap" not in url]), 3)
        self.assertEqual(self.send("GET", f"shop/{ALDI}/search?q=serrano")["products"][0]["price"], 1500)


for name in [name for name in dir(Routes) if name.startswith("test_") and name not in vars(CatalogueRouteTests)]:
    setattr(CatalogueRouteTests, name, None)  # those run in their own file
del Routes

if __name__ == "__main__":
    unittest.main()
