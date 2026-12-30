"""The Shop screen's server side (27 Dec 2026): nearby branches, shelves, products on the list, pictures and nutrition. No test reaches the network."""
from pathlib import Path
import tempfile
import time
import unittest

from music_web import public_fetch
from music_web.grocery_groups import GROUPS
from music_web.grocery_nutrition import TYPICAL, barcode, read_food
from music_web.grocery_prices import PICTURES, PriceStore, read_product
from music_web.grocery_shelves import BASICS, KINDS, SHELF_OF, SHELVES, amount_for, by_kind, count_of, front, list_name, offers, once, search, view
from tests import test_wordle
from tests.test_grocery_prices import CHAINS, LIST, raw
from tests.test_music_web import Base

LIDL, LIDL2, TESCO, SPAR = "lidl-1", "lidl-2", "tesco-1", "spar-1"
MILK, BANANA, SAUSAGE, OFFER, SOAP = "5990000000001", "lidl-0000002", "5990000000003", "5990000000004", "5990000000005"


def with_picture(entry):
    return entry | {"imageUrl": f"{PICTURES}images/product-image-{entry['id']}.jpg"}


SOLD = {
    1: [with_picture(raw(MILK, "Friss tej 2,8% 1l", "l", "1", 295)), raw("5990000000011", "Másik tej 1 l", "l", "1", 280)],
    31: [with_picture(raw(BANANA, "Banán lédig", "kg", "1", 699))],
    24: [with_picture(raw(SAUSAGE, "Párizsi", "kg", "1", 2000))],
    12: [with_picture(raw(OFFER, "Vaj 250 g", "kg", "0.25", 1000, discounted=700))],
    139: [with_picture(raw(SOAP, "Szappan 90 g", "kg", "0.09", 300))],
    123: [with_picture(raw("5990000000006", "Banános bébiétel 190 g", "kg", "0.19", 500))],
}
SHOPS = [{"uuid": id, "postalCode": code, "city": city, "address": "Fő utca 1.", "chainStoreUuid": chain, "location": {"latitude": lat, "longitude": lon}}
         for id, chain, code, city, lat, lon in [(LIDL, "L", "1000", "Alsófalu", 47.0, 19.0), (LIDL2, "L", "2000", "Felsőfalu", 47.2, 19.0),
                                                (SPAR, "S", "1000", "Alsófalu", 47.01, 19.0), (TESCO, "T", "3000", "Messziváros", 46.0, 20.5)]]
JPEG = b"\xff\xd8\xff picture"


def product(id, category, *args, **more):
    fields = ("id", "category", "name", "search", "pack", "unit", "loose", "price", "unit_price", "picture", "was", "card")
    return dict(zip(fields, read_product(raw(id, *args, **more), category)))


class ShelfTests(unittest.TestCase):
    def test_every_group_stands_on_one_shelf_with_a_name(self):
        groups = [group for _, groups in SHELVES.values() for group in groups]
        self.assertEqual(len(groups), len(set(groups)))
        self.assertEqual(set(groups), set(KINDS))
        self.assertLessEqual(set(GROUPS), set(SHELF_OF))
        self.assertTrue(set(BASICS) <= set(GROUPS))

    def test_presses_of_plus_and_amounts_agree(self):
        milk, banana, cut, eggs = (product("m", 1, "Tej 1 l", "l", "1", 300), product("b", 31, "Banán lédig", "kg", "1", 700),
                                   product("p", 24, "Párizsi", "kg", "1", 2000), product("e", 14, "Tojás 10 db", "db", "10", 700))
        for entry, amounts in ((milk, ["", "2", "3"]), (banana, ["500 g", "1 kg", "1.5 kg"]), (cut, ["100 g", "200 g", "300 g"]), (eggs, ["", "2", "3"])):
            for count, amount in enumerate(amounts, 1):
                self.assertEqual((amount_for(entry, count), count_of(entry, amount)), (amount, count), entry["name"])
        self.assertEqual([count_of(milk, amount) for amount in ("2 l", "500 ml", "1 l", "some")], [2, 1, 1, 1], "amounts typed by hand")

    def test_names_on_the_list_hold_the_size(self):
        self.assertEqual(list_name(product("m", 1, "Friss tej 1l", "l", "1", 300)), "Friss tej 1 l")
        self.assertEqual(list_name(product("m", 6, "Tejföl", "kg", "0.45", 300)), "Tejföl 450 g")
        self.assertEqual(list_name(product("b", 31, "Banán lédig", "kg", "1", 700)), "Banán")

    def test_a_card_shows_every_value_once(self):
        shown = lambda *args, category=1: [view(product("x", category, *args))[key] for key in ("name", "size", "unit_price")]
        self.assertEqual(shown("Friss tej 2,8% 1l", "l", "1", 300), ["Friss tej 2,8%", "1 l", None])
        self.assertEqual(shown("Vaj, 250g, 82%", "kg", "0.25", 900, category=12), ["Vaj, 82%", "250 g", 3600])
        self.assertEqual(shown("Kenyér 1000 g", "kg", "1", 900, category=46), ["Kenyér", "1 kg", None])
        self.assertEqual(shown("Csemegekukorica 340 g/285 g", "kg", "0.285", 300, category=56), ["Csemegekukorica 340 g", "285 g", 1052.6])
        self.assertEqual(shown("Tojás M 10 db", "db", "10", 700, category=14), ["Tojás M", "10 db", 70])
        self.assertEqual(shown("Kígyóuborka db", "db", "1", 400, category=38), ["Kígyóuborka", "", None])
        self.assertEqual(view({**product("r", 5, "Túró Rudi 30 g", "kg", "0.03", 99), "unit_price": 99})["unit_price"], None, "the pack's price sent as the price of a kilogram")
        self.assertEqual(shown("WC papír 8x200 lap", "db", "1600", 900, category=126), ["WC papír 8x200 lap", "", None])

    def test_a_shelf_starts_with_one_of_each_kind(self):
        rows = [product(f"m{n}", 1, f"Tej {n}", "l", "1", 300 + n) for n in range(5)] + [product("v", 12, "Vaj 250 g", "kg", ".25", 900)]
        self.assertEqual([entry["id"] for entry in front(by_kind(rows), SHELVES["dairy"][1], 4)], ["m0", "v", "m1", "m2"])

    def test_offers_and_search(self):
        rows = [product("v", 12, "Vaj 250 g", "kg", ".25", 1000, discounted=700), product("t", 1, "Tej 1 l", "l", "1", 300, discounted=290),
                product("b", 31, "Banán lédig", "kg", "1", 700), product("x", 123, "Banános bébiétel", "kg", ".19", 100)]
        self.assertEqual([(entry["id"], view(entry)["was"]) for entry in offers(rows)], [("v", 1000), ("t", 300)])
        for text, ids in (("banán", ["b", "x"]), ("banana", ["b"]), ("BANAN", ["b", "x"]), ("vaj 250", ["v"]), ("", []), ("%", []), ("semmi", [])):
            self.assertEqual([entry["id"] for entry in search(rows, text)], ids, text)

    def test_nutrition_labels_are_checked(self):
        label = {"energy-kcal_100g": 57, "proteins_100g": 3.2, "carbohydrates_100g": "4.7", "fat_100g": 2.8}
        self.assertEqual(read_food({"nutriments": label})["kcal"], 57)
        for wrong in ({"energy-kcal_100g": 240}, {"fat_100g": None}, {"proteins_100g": 320}, {"carbohydrates_100g": "x"}):
            self.assertIsNone(read_food({"nutriments": label | wrong}), wrong)
        self.assertIsNone(read_food({}))
        self.assertEqual([barcode(id) for id in (MILK, "lidl-0000002", "2823500000000", "96111111")], [MILK, None, None, "96111111"])
        for group, values in TYPICAL.items():
            self.assertIn(group, SHELF_OF)
            energy = 4 * values["protein"] + 4 * values["carbs"] + 9 * values["fat"] + 2 * values["fibre"]
            self.assertLess(abs(energy - values["kcal"]), max(15, .07 * values["kcal"]), KINDS[group])


    def test_a_product_under_two_numbers_is_shown_once(self):
        rows = [product("a", 6, "Joghurt 150 g", "kg", ".15", 144), with_picture_row(product("b", 6, "JOGHURT, 150 g", "kg", ".15", 144)),
                product("c", 6, "Joghurt 150 g", "kg", ".15", 155), product("d", 6, "Joghurt 400 g", "kg", ".4", 144), product("e", 6, "Joghurt rose 150 g", "kg", ".15", 144)]
        self.assertEqual([entry["id"] for entry in once(rows)], ["b", "c", "d", "e"], "another price, size or name is another product")
        self.assertEqual([entry["id"] for entry in once(rows, {"a"})], ["a", "c", "d", "e"], "the one the family chose stays")


def with_picture_row(entry):
    return entry | {"picture": PICTURES + "x.jpg"}


class ShopRouteTests(Base):
    selected = test_wordle.DailyWordTests.selected

    def setUp(self):
        self.asked, self.food, self.pictures, self.bare = [], [], [], set()
        self.extra = {"FAMILY_PROFILES": True, "GROCERY_PRICE_FETCH": self.tracker, "GROCERY_PRICE_PAUSE": 0,
                      "GROCERY_FOOD_FETCH": self.open_food, "GROCERY_PICTURE_FETCH": self.picture}
        super().setUp()
        self.prices, self.refresher = self.app.extensions["grocery_prices"]
        self.refresher.start = lambda: None  # the tests read when they want to
        self.a, self.token = self.selected("sample-a")

    def tracker(self, path, **query):
        if path == "shops":
            return {"shops": SHOPS}
        if path == "chain-stores":
            return {"chainStores": [*CHAINS, {"uuid": "T", "name": "Tesco"}]}
        if path == "categories":
            return {"categories": [{"id": "900", "categoryNodes": [{"id": str(id)} for id in SOLD]}]}
        self.asked.append((query["shopIds"], int(path.split("/")[1])))
        found = [] if query["shopIds"] in self.bare else SOLD[self.asked[-1][1]]
        return {"products": found if query["offset"] == 0 else [], "count": len(found)}

    def open_food(self, code):
        self.food.append(code)
        return {"nutriments": {"energy-kcal_100g": 57, "proteins_100g": 3.2, "carbohydrates_100g": 4.7, "fat_100g": 2.8}} if code == MILK else {}

    def picture(self, address, limit, accept, seconds):
        self.pictures.append(address)
        if SAUSAGE in address:
            raise public_fetch.Status(404)
        return address, "image/jpeg", JPEG

    def get(self, path, status=200):
        answer = self.go(self.a, "GET", LIST + path)
        self.assertEqual(answer.status_code, status, answer.data[:200])
        return answer.json

    def near(self, status=200, **place):
        answer = self.post(self.a, self.token, f"{LIST}/nearby", json=place or {"lat": 47.0, "lon": 19.0})
        self.assertEqual(answer.status_code, status)
        return answer.json

    def put(self, id, count, status=200):
        answer = self.go(self.a, "PUT", f"{LIST}/products/{id}", json={"count": count}, headers={"X-CSRFToken": self.token})
        self.assertEqual(answer.status_code, status, answer.data[:200])
        return answer.json

    def names(self):
        return [(item["name"], item["amount"], item["aisle"]) for item in self.get("")["items"]]

    def test_the_nearest_branch_with_prices_stands_in_for_one_that_lists_nothing(self):
        """30 Dec 2026: the tracker listed nothing for the family's own Spar, while the next one had a thousand products."""
        self.bare = {LIDL}
        found = self.near()
        self.assertEqual(found["near"][0]["id"], LIDL, "nobody knows yet")
        self.refresher.run_once()
        self.assertEqual(self.prices.bare(), {LIDL})
        self.assertEqual({shop for shop, _ in self.asked}, {LIDL, SPAR, TESCO, LIDL2}, "the next one is read in the same run")
        answer = self.get(f"/prices?shops={LIDL},{SPAR}")
        self.assertEqual([(shop["id"], shop["ready"]) for shop in answer["shops"]], [(LIDL2, True), (SPAR, True)])
        self.assertEqual([shop["id"] for shop in self.get("/shops")["chosen"]][0], LIDL2, "the family's own list too")
        front = self.get(f"/shop/{LIDL}")
        self.assertEqual((front["shop"]["id"], front["shop"]["empty"], bool(front["shelves"])), (LIDL2, False, True))
        nearest = self.near()["near"][0]
        self.assertEqual((nearest["id"], nearest["distance"] > 20000), (LIDL2, True), "with its own way there")
        self.bare = set()
        self.refresher.later.clear()
        self.refresher.run_once()
        self.assertEqual(self.near()["near"][0]["id"], LIDL, "it is back as soon as it lists prices")
        self.bare = {LIDL, LIDL2}
        for shop in self.bare:
            self.prices.save_products(shop, [])
        self.assertEqual(self.prices.instead([LIDL, SPAR]), [LIDL, SPAR], "with no other branch it stays and says that it is empty")
        self.assertTrue(self.get(f"/shop/{LIDL}")["shop"]["empty"])

    def test_the_nearest_branch_of_each_chain(self):
        found = self.near()
        self.assertEqual([shop["id"] for shop in found["near"]], [LIDL, SPAR, TESCO], "one of each, and a far one when there are few")
        self.assertEqual(found["near"][0]["distance"], 0)
        self.assertAlmostEqual(found["near"][1]["distance"], 1113, delta=5)
        self.assertEqual(self.near(place="2000")["near"][0]["id"], LIDL2)
        self.assertEqual(self.near(place="felsofalu")["near"][0]["id"], LIDL2)
        self.near(404, place="Sehol")
        for wrong in ({"lat": 91, "lon": 1}, {"lat": True, "lon": 1}, {"place": " "}, {"place": 5}, {"lat": 1}):
            self.near(400, **wrong)

    def test_a_shop_someone_is_near_is_read_and_priced_for_them(self):
        self.post(self.a, self.token, f"{LIST}/items", json={"name": "Milk", "amount": ""})
        self.near()
        self.refresher.run_once()
        self.assertEqual([shop for shop in dict.fromkeys(shop for shop, _ in self.asked)], [LIDL, SPAR, TESCO], "the nearest first")
        self.near(place="Felsőfalu")
        self.assertIn(LIDL2, self.prices.borrowed(), "a Lidl shows the other Lidl's prices until its own are read")
        milk = self.get("")["items"][0]["id"]
        priced = self.get(f"/prices?shops={LIDL2}")
        self.assertEqual((priced["fetching"], priced["items"][milk][LIDL2]["cost"], [shop["id"] for shop in priced["shops"]]), (False, 280, [LIDL2]))
        self.assertEqual(self.refresher.due(), [LIDL2])
        self.refresher.run_once()
        self.assertEqual((self.prices.borrowed(), self.refresher.due()), (set(), []))
        self.assertEqual({shop["id"] for shop in self.get("/prices?shops=nowhere")["shops"]}, {LIDL, SPAR, TESCO}, "an unknown branch falls back to the family's")

    def test_a_shop_fills_while_it_is_read(self):
        self.near()
        empty = self.get(f"/shop/{LIDL}")
        self.assertEqual((empty["fetching"], empty["shop"]["ready"], empty["shelves"]), (True, False, []))
        self.prices.add_products(LIDL, [read_product(entry, 1) for entry in SOLD[1]])
        self.assertEqual([shelf["id"] for shelf in self.get(f"/shop/{LIDL}")["shelves"]], ["basics", "dairy"])
        self.assertFalse(self.get("/prices")["totals"], "half a price list gives no totals")
        self.get("/shop/nowhere", 404)

    def test_shelves_aisles_and_search(self):
        self.near()
        self.refresher.run_once()
        front = self.get(f"/shop/{LIDL}")
        self.assertEqual([shelf["id"] for shelf in front["shelves"]], ["basics", "offers", "fruit", "dairy", "meat", "care", "baby"])
        self.assertEqual([aisle["id"] for aisle in front["aisles"]], ["fruit", "dairy", "meat", "care", "baby"])
        self.assertEqual(front["aisles"][0]["picture"], BANANA)
        banana = front["shelves"][2]["products"][0]
        self.assertEqual((banana["name"], banana["price"], banana["size"], banana["unit_price"], banana["step"], banana["picture"]), ("Banán", 350, "500 g", 699, 500, True), "what one press adds")
        dairy = self.get(f"/shop/{LIDL}/aisles/dairy")
        self.assertEqual(([kind["id"] for kind in dairy["kinds"]], len(dairy["products"])), ([1, 12, 1103], 3))
        self.assertEqual(dairy["products"][0]["id"], MILK, "one with a photo comes before a cheaper one without")
        self.assertEqual([entry["id"] for entry in self.get(f"/shop/{LIDL}/aisles/dairy?kind=12")["products"]], [OFFER])
        self.assertEqual([(entry["price"], entry["was"]) for entry in self.get(f"/shop/{LIDL}/aisles/offers")["products"]], [(700, 1000)])
        self.get(f"/shop/{LIDL}/aisles/shoes", 404)
        self.assertEqual([entry["id"] for entry in self.get(f"/shop/{LIDL}/search?q=banán")["products"]], [BANANA, "5990000000006"])

    def test_plus_and_minus_change_the_family_list(self):
        self.near()
        self.refresher.run_once()
        added = self.put(MILK, 1)["item"]
        self.assertEqual((added["name"], added["amount"], added["aisle"], added["product"], added["count"], added["picture"]), ("Friss tej 2,8% 1 l", "", "dairy", MILK, 1, True))
        self.put(MILK, 3)
        self.put(BANANA, 3)
        self.put(SOAP, 1)
        self.assertEqual(self.names(), [("Friss tej 2,8% 1 l", "3", "dairy"), ("Banán", "1.5 kg", "produce"), ("Szappan 90 g", "", "household")])
        priced, items = self.get("/prices"), self.get("")["items"]
        self.assertEqual([priced["items"][item["id"]][LIDL]["cost"] for item in items[:2]], [885, 1048], "exactly this product, not the cheapest milk")
        self.assertIsNone(self.put(MILK, 0)["item"])
        self.put(MILK, 0)
        self.assertEqual([name for name, *_ in self.names()], ["Banán", "Szappan 90 g"])
        for wrong in (-1, 100, "1", 1.5, True, None):
            self.put(MILK, wrong, 400)
        self.put("nothing", 1, 404)

    def test_an_item_typed_by_hand_counts_for_its_product(self):
        self.near()
        self.refresher.run_once()
        milk = self.post(self.a, self.token, f"{LIST}/items", json={"name": "Tej", "amount": "2 l"}).json["item"]
        self.go(self.a, "PUT", f"{LIST}/items/{milk['id']}/product", json={"product": MILK}, headers={"X-CSRFToken": self.token})
        self.assertEqual(self.get("")["items"][0]["count"], 2)
        self.assertEqual(self.put(MILK, 3)["item"]["id"], milk["id"])
        self.assertEqual(self.names(), [("Tej", "3", "dairy")])
        self.go(self.a, "PATCH", f"{LIST}/items/{milk['id']}", json={"done": True}, headers={"X-CSRFToken": self.token})
        self.assertNotEqual(self.put(MILK, 1)["item"]["id"], milk["id"], "what is in the basket stays there")

    def test_what_was_bought_becomes_the_first_shelf(self):
        self.near()
        self.refresher.run_once()
        for name in ("Vaj", "Tej", "Banán"):
            item = self.post(self.a, self.token, f"{LIST}/items", json={"name": name}).json["item"]
            self.go(self.a, "PATCH", f"{LIST}/items/{item['id']}", json={"done": True}, headers={"X-CSRFToken": self.token})
        self.post(self.a, self.token, f"{LIST}/clear")
        shelf = self.get(f"/shop/{LIDL}")["shelves"][0]
        self.assertEqual((shelf["id"], {entry["id"] for entry in shelf["products"]}), ("usual", {OFFER, MILK, BANANA}))

    def test_a_product_page(self):
        self.near()
        self.refresher.run_once()
        page = self.get(f"/products/{MILK}?shops={LIDL},{TESCO}")
        self.assertEqual((page["product"]["shelf"], [offer["shop"] for offer in page["offers"]]), ("dairy", [LIDL, TESCO]))
        food = self.get(f"/products/{MILK}/nutrition")
        self.assertEqual((food["source"], food["per"], food["pack"], food["values"]["kcal"]), ("label", "ml", 1000, 57))
        self.get(f"/products/{MILK}/nutrition")
        banana = self.get(f"/products/{BANANA}/nutrition")
        self.assertEqual((banana["source"], banana["pack"], banana["values"]["kcal"]), ("typical", None, 89))
        self.assertEqual((self.get(f"/products/{SOAP}/nutrition"), self.get(f"/products/{SAUSAGE}/nutrition")), ({"source": None}, {"source": None}))
        self.assertEqual(self.food, [MILK, SAUSAGE], "each barcode is asked for once, and only for food")

    def test_a_nutrition_site_that_is_down_is_left_alone(self):
        self.near()
        self.refresher.run_once()

        def down(code):
            self.food.append(code)
            raise OSError("down")
        self.app.extensions["grocery_nutrition"].fetch = down
        self.assertEqual(self.get(f"/products/{MILK}/nutrition"), {"source": None})
        self.get(f"/products/{MILK}/nutrition")
        self.assertEqual(self.food, [MILK])

    def test_pictures_come_once_and_only_from_the_tracker(self):
        self.near()
        self.refresher.run_once()
        self.app.extensions["grocery_pictures"].converter._convert = lambda data, scale: data
        for query in ("?small=1", "", "?small=1"):
            answer = self.go(self.a, "GET", f"{LIST}/products/{BANANA}/picture{query}")
            self.assertEqual((answer.status_code, answer.data, answer.mimetype), (200, JPEG, "image/jpeg"))
            answer.close()
        self.assertEqual(len(self.pictures), 1)
        self.get(f"/products/{SAUSAGE}/picture", 404)
        self.get(f"/products/{SAUSAGE}/picture", 404)
        self.assertEqual(len(self.pictures), 2, "a picture the tracker does not have is not asked for again")
        self.assertFalse(self.get(f"/products/{SAUSAGE}")["product"]["picture"])
        self.assertEqual(read_product(raw("x", "Tej", "l", "1", 300) | {"imageUrl": "https://example.com/x.jpg"}, 1)[9], "")


class UpgradeTests(unittest.TestCase):
    def test_prices_from_before_stay_and_are_read_again_for_the_pictures(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        path = Path(folder.name) / "old.sqlite3"
        store = PriceStore(path)
        with store.connect() as db:
            db.execute("DROP TABLE products")
            db.execute("CREATE TABLE products (shop TEXT NOT NULL, id TEXT NOT NULL, category INTEGER NOT NULL, name TEXT NOT NULL, search TEXT NOT NULL, "
                       "pack REAL NOT NULL, unit TEXT NOT NULL, loose INTEGER NOT NULL, price REAL NOT NULL, unit_price REAL NOT NULL, PRIMARY KEY (shop, id))")
            db.execute("INSERT INTO products VALUES ('lidl-1', 'm', 1, 'Tej', 'tej', 1, 'l', 0, 300, 300)")
            db.executemany("INSERT INTO fetched VALUES (?, ?)", [("lidl-1", int(time.time())), ("branches", int(time.time()))])
        store = PriceStore(path)
        self.assertEqual((store.all("lidl-1")[0]["price"], store.borrowed(), "branches" in store.fetched()), (300, {"lidl-1"}, False))
        self.assertEqual(PriceStore(path).borrowed(), {"lidl-1"})


if __name__ == "__main__":
    unittest.main()
