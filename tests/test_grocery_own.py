"""Prices from the shops' own sites, typed by the family and with loyalty cards, and barcodes (28 Dec 2026). The pages here are
small ones made in the shape of the real sites; no test reaches the network."""
import html
import json
import time
import unittest
from unittest import mock

from music_web import grocery_sites
from music_web.grocery_groups import guess_group
from music_web.grocery_own import measured, plain_found, valid
from music_web.grocery_price_store import DAY, day_of
from music_web.grocery_prices import last_night, until_night
from music_web.grocery_shelves import view
from music_web.grocery_sites import group_of, join, measure, read_lidl, read_penny, title
from tests import test_wordle
from tests.test_grocery_prices import CHAINS, LIDL, LIST, PENNY, SHOPS, raw
from tests.test_music_web import Base

ALDI = "aldi-1"
CODE, UNKNOWN, WEIGHED = "5990000000009", "5990000000016", "2000000000008"
TODAY, NOW = day_of(), int(time.time())


def lidl_page(*items):
    """(number, name, price, size, price before, price with the card, days until it starts)"""
    cells = []
    for nat, name, price, size, was, plus, wait in items:
        item = {"itemId": 9, "nat": nat, "fullTitle": name, "keyfacts": {"wonCategoryPrimary": "A/B/C"}, "storeStartDate": NOW + wait * DAY, "storeEndDate": NOW + (wait + 5) * DAY,
                "image": f"https://www.lidl.hu/assets/{nat}.png", "price": {"price": price, "oldPrice": was} | ({} if plus else {"packaging": {"text": size}}),
                "lidlPlus": [{"price": {"price": plus, "packaging": {"text": size}}}] if plus else []}
        cells.append(f'<div data-grid-data="{html.escape(json.dumps(item), quote=True)}"></div>')
    return "<html>" + "".join(cells)


def penny_page(*items):
    """(number, name, price, amount, unit, usual price, card price, first day, last day), in the site's flat form."""
    data = []

    def put(value):
        if isinstance(value, dict):
            value = {key: put(part) for key, part in value.items()}
        elif isinstance(value, list):
            value = [put(part) for part in value]
        data.append(value)
        return len(data) - 1
    for number, name, price, amount, unit, usual, card, start, stop in items:
        entry = {"regular": {"value": price * 100}, "validityStart": start, "validityEnd": stop}
        entry |= {"standard": {"value": usual * 100}} if usual else {}
        entry |= {"loyalty": {"value": card * 100}} if card else {}
        put({"sku": f"86-{number}", "name": name, "amount": amount, "volumeLabelKey": unit, "weightArticle": unit == "kg", "images": [], "price": entry})
    return f'<script type="application/json" id="__NUXT_DATA__">{json.dumps(data)}</script>'


class ReaderTests(unittest.TestCase):
    def test_lidl(self):
        found = read_lidl(lidl_page(("0000001", "Édes-burgonya", 699, "/kg", None, 444, 0), ("0000002", "PILOS Tejföl", 399, "450 g", 449, None, 0),
                                    ("0000003", "LET'S HAVE A PARTY! Füstölt sajt", 999, "2 x 100 g", None, None, 3)), ["vegetables", "dairy"], 1103)
        rows = [entry[2] for entry in found]
        self.assertEqual([(row[0], row[1], row[2], row[4:9], row[10], row[11]) for row in rows], [
            ("lidl-0000001", 1001, "Édesburgonya", (1, "kg", 1, 699, 699), None, 444), ("lidl-0000002", 6, "Pilos Tejföl", (.45, "kg", 0, 399, 886.67), 449, None),
            ("lidl-0000003", 1103, "Let's Have A Party! Füstölt sajt", (.2, "kg", 0, 999, 4995), None, None)])
        self.assertEqual(found[2][0], day_of(NOW + 3 * DAY))

    def test_penny(self):
        page = penny_page(("7", "ÉDESBURGONYA", 389, "1", "kg", 599, None, "2026-12-28", "2026-12-31"), ("8", "SISSY TRAPPISTA SAJT", 900, "300", "gr", None, 800, "2026-12-28", "2026-12-31"),
                          ("9", "PRÓBA ÜDÍTŐ +50 FT BETÉTDÍJ", 279, "1.5", "lt", None, None, "", ""))
        self.assertEqual([(row[0], row[1], row[2], row[4:9], row[10], row[11]) for _, _, row in read_penny(page, ["vegetables", "dairy"], 1103)], [
            ("penny-7", 1001, "Édesburgonya", (1, "kg", 1, 389, 389), 599, None), ("penny-8", 105, "Sissy trappista sajt", (.3, "kg", 0, 900, 3000), None, 800),
            ("penny-9", 1103, "Próba üdítő", (1.5, "l", 0, 279, 186), None, None)])

    def test_names_sizes_and_groups(self):
        self.assertEqual([measure(text) for text in ("750g / csomag", "6 x 0,5 l", "/kg", "/ db", "250 / 300 g", "", None)], [(.75, "kg"), (3, "l"), (1, "kg"), (1, "db"), (.25, "kg"), None, None])
        self.assertEqual(title("TUC Kréker"), "TUC Kréker")
        for name, shelves, pack, group in (("Füstölt sajt", ["dairy"], 1, 1), ("Alma", ["frozen"], 1, 1), ("Sertéstarja", ["meat"], .1, 1), ("Sertéstarja", ["meat"], 1, 119),
                                           ("Tisztított vaj", ["dairy"], .5, 1103), ("Világos sör", ["drinks"], .5, 1111)):
            self.assertEqual(group_of(name, shelves, 1, pack), group, name)
        self.assertEqual([guess_group(name).id for name in ("sweet potato", "Édesburgonya", "padlizsán", "zucchini", "Gomba")], [1001, 1001, 1005, 1003, 1002])
        self.assertIsNone(guess_group("mushroom soup"))

    def test_a_product_both_list_is_one_product(self):
        listed = {"id": CODE, "category": 105, "name": "Pilos Trappista sajt 300 g", "search": "pilos trappista sajt 300 g", "pack": .3, "unit": "kg", "loose": 0, "price": 869, "was": None, "picture": "x"}
        found = read_lidl(lidl_page(("0000004", "PILOS Trappista sajt", 769, "300 g", 869, None, 0), ("0000005", "PILOS Trappista sajt", 500, "300 g", None, None, 0)), ["dairy"], 1103)
        self.assertEqual([(entry[3], entry[10]) for entry in join(found, [listed])], [(CODE, 769), ("lidl-0000005", 500)], "the same name at a price the tracker does not know is left apart")

    def test_the_night_begins_at_one(self):
        for hour, back in ((0, 23), (1, 0), (15, 14)):
            now = time.mktime((2026, 12, 28, hour, 0, 0, 0, 0, -1))
            self.assertEqual((now - last_night(now), last_night(now) + DAY - now), (back * 3600, until_night(now)), hour)

    def test_barcodes(self):
        self.assertEqual([valid(code) for code in (CODE, "5990000000006", "96385074", "036000291452", "abc", "")], [CODE, None, "96385074", "0036000291452", None, None])
        self.assertEqual([measured(text) for text in ("6 x 0,33 l", "500 g", "Paper", "9999 kg")], [(1.98, "l"), (.5, "kg"), (1, "db"), (1, "db")])

    def test_fruit_and_vegetables_without_a_price_are_found(self):
        self.assertEqual([entry["id"] for entry in plain_found("padli", [])], ["fresh-1005"])
        self.assertEqual(plain_found("padli", [{"category": 1005}]), [])
        self.assertEqual((plain_found("", []), plain_found("vaj", [])), ([], []))
        self.assertIsNone(view(plain_found("padlizsán", [])[0])["price"])


class OwnRouteTests(Base):
    selected = test_wordle.DailyWordTests.selected

    def setUp(self):
        self.asked, self.names, self.broken = [], [], set()
        self.pages = {"h10071012": lidl_page(("0000001", "Édes-burgonya", 699, "/kg", None, 444, 0), ("0000002", "Avokádó", 1399, "700 g", None, None, 3)),
                      "3476": penny_page(("7", "ÉDESBURGONYA", 389, "1", "kg", 599, None, TODAY, TODAY))}
        self.extra = {"FAMILY_PROFILES": True, "GROCERY_PRICE_FETCH": self.tracker, "GROCERY_PRICE_PAUSE": 0, "GROCERY_SITE_FETCH": self.site, "GROCERY_SITE_PAUSE": 0,
                      "GROCERY_NAME_FETCH": self.name}
        super().setUp()
        self.prices, self.refresher = self.app.extensions["grocery_prices"]
        self.sites = self.app.extensions["grocery_sites"]
        self.refresher.start = self.sites.start = lambda: None  # the tests read when they want to
        self.a, self.token = self.selected("sample-a")
        self.go(self.a, "GET", f"{LIST}/shops?q=utca")
        self.send("PUT", "shops", {"ids": [LIDL, PENNY, ALDI]})
        self.refresher.run_once()
        self.sites.run_once()

    def tracker(self, path, **query):
        if path == "shops":
            return {"shops": [*SHOPS, {"uuid": ALDI, "postalCode": "1000", "city": "Budapest", "address": "Aldi utca 1.", "chainStoreUuid": "A"}]}
        if path == "chain-stores":
            return {"chainStores": [*CHAINS, {"uuid": "A", "name": "Aldi"}]}
        if path == "categories":
            return {"categories": [{"id": "900", "categoryNodes": [{"id": "1"}, {"id": "31"}]}]}
        found = {"1": [raw(CODE, "Friss tej 2,8% 1 l", "l", "1", 300)], "31": [raw(f"{query['shopIds']}-b", "Banán lédig", "kg", "1", 699)]}[path.split("/")[1]]
        found[0]["pricesOfChainStores"][0]["prices"][-1] = {"type": "LOYALTY", "amount": 280.0, "unitAmount": 280.0}
        return {"products": found if query["offset"] == 0 else [], "count": 1}

    def site(self, url):
        self.asked.append(url)
        if any(part in url for part in self.broken):
            raise OSError("down")
        return next((page for part, page in self.pages.items() if part in url), penny_page() if "penny" in url else lidl_page())

    def name(self, code):
        self.names.append(code)
        if code == UNKNOWN:
            return {}
        return {"product_name": "Próba keksz", "brands": "Minta, Más", "quantity": "180 g"}

    def send(self, method, path, data=None, status=200):
        answer = self.go(self.a, method, f"{LIST}/{path}", headers={"X-CSRF-Token": self.token}, json=data)
        self.assertEqual(answer.status_code, status, (path, answer.data[:200]))
        return answer.json

    def offers(self, id, **more):
        answer = self.send("GET", f"products/{id}?shops={LIDL},{PENNY},{ALDI}" + "".join(f"&{key}={value}" for key, value in more.items()))
        return answer["per"], {entry["shop"]: {key: value for key, value in entry.items() if key != "shop" and value} for entry in answer["offers"]}

    def test_a_site_adds_what_the_tracker_lacks(self):
        self.assertEqual({url.split("/")[2] for url in self.asked[:2]}, {"www.lidl.hu", "www.penny.hu"}, "the shops take turns")
        found = self.send("GET", f"shop/{LIDL}/search?q=édesb")["products"]
        self.assertEqual([(entry["id"], entry["price"]) for entry in found], [("lidl-0000001", 350)], "for half a kilo, and without the card's price")
        self.assertEqual(self.send("GET", f"shop/{LIDL}/search?q=avok")["products"][0]["price"], None, "an offer that starts in three days is no price yet")
        self.assertEqual(self.offers("lidl-0000001"), ("kg", {LIDL: {"price": 699}, PENNY: {"price": 389, "was": 599, "until": TODAY}, ALDI: {}}))
        item = self.send("POST", "items", {"name": "sweet potato", "amount": "1 kg"}, 201)["item"]["id"]
        self.assertEqual({shop: offer["cost"] for shop, offer in self.send("GET", "prices")["items"][item].items()}, {LIDL: 699, PENNY: 389})

    def test_each_site_is_read_once_a_night(self):
        self.asked.clear()
        self.sites.run_once()
        self.assertEqual(self.asked, [])
        with self.prices.connect() as db:
            db.execute("UPDATE fetched SET at = 1 WHERE name LIKE 'site %'")
        self.broken = {"lidl.hu"}
        with self.assertLogs("music_web.grocery_sites", "ERROR"):
            self.sites.run_once()
        self.assertEqual(sum("lidl.hu" in url for url in self.asked), 3, "a site that is down is left alone")
        self.assertEqual((self.sites.due(), self.offers("lidl-0000001")[1][LIDL]["price"]), (["Lidl"], 699), "with its last prices kept")

    def test_an_offer_ends_with_its_day(self):
        with mock.patch("music_web.grocery_price_store.day_of", lambda at=None: day_of(NOW + 10 * DAY)):
            penny = self.offers("lidl-0000001")[1][PENNY]
            self.assertEqual((penny["price"], "was" in penny, "until" in penny, penny["seen"] >= NOW), (599, False, False, True), "then the usual price stays, with its day")
        self.send("PUT", "cards", {"cards": ["Lidl Plus"]})
        with mock.patch("music_web.grocery_price_store.day_of", lambda at=None: day_of(NOW + 3 * DAY)):
            self.assertEqual(self.offers("lidl-0000002")[1][LIDL], {"price": 1999}, "1 399 Ft for 700 g, as a kilo")

    def test_loyalty_prices_are_for_who_has_the_card(self):
        self.assertFalse(any(card["on"] for card in self.send("GET", "cards")["cards"]))
        answer = self.send("PUT", "cards", {"cards": ["Lidl Plus", "Clubcard"]})
        self.assertEqual([(card["id"], card["on"]) for card in answer["cards"]], [("Lidl Plus", True), ("PENNY Kártya", False), ("Clubcard", True)])
        self.assertEqual(self.offers("lidl-0000001")[1][LIDL], {"price": 444, "was": 699, "with": "Lidl Plus", "until": day_of(NOW + 5 * DAY)})
        shown = self.send("GET", f"shop/{LIDL}/search?q=édesb")["products"][0]
        self.assertEqual((shown["price"], shown["was"], shown["with"]), (222, 350, "Lidl Plus"))
        self.assertEqual({shop: entry["price"] for shop, entry in self.offers(CODE)[1].items() if entry}, {LIDL: 280, PENNY: 300, ALDI: 300}, "the tracker's own card price too")
        b, token = self.selected("sample-b")
        found = self.go(b, "GET", f"{LIST}/shop/{LIDL}/search?q=édesb").json["products"][0]
        self.assertEqual((found["price"], found.get("with")), (350, None))
        for wrong in (["Other"], "Lidl Plus", ["Clubcard", "Clubcard"]):
            self.send("PUT", "cards", {"cards": wrong}, 400)

    def test_the_family_enters_a_price(self):
        self.assertEqual([(entry["id"], entry["price"]) for entry in self.send("GET", f"shop/{ALDI}/search?q=padlizsán")["products"]], [("fresh-1005", None), ("food-padlizsankrem", None)])
        self.send("PUT", "products/fresh-1005/price", {"shop": ALDI, "price": 899, "per": "kg"})
        row = self.offers("fresh-1005")[1]
        self.assertEqual((row[ALDI]["price"], row[ALDI]["family"], row[LIDL]), (899, True, {}))
        self.assertEqual(self.send("GET", f"shop/{ALDI}/search?q=padlizsán")["products"][0]["price"], 450)
        self.send("PUT", "products/fresh-1005", {"count": 2})
        item = self.go(self.a, "GET", LIST).json["items"][0]
        self.assertEqual((item["name"], item["amount"], item["product"], item["count"]), ("Padlizsán", "1 kg", "fresh-1005", 2))
        self.assertEqual({shop: offer["cost"] for shop, offer in self.send("GET", "prices")["items"][item["id"]].items()}, {ALDI: 899})
        self.send("PUT", "products/fresh-1005/price", {"shop": ALDI, "price": 500, "per": "pack", "grams": 400})
        self.assertEqual(self.offers("fresh-1005")[1][ALDI]["price"], 1250, "a pack of 400 g as a kilo")
        self.send("DELETE", f"products/fresh-1005/price?shop={ALDI}")
        self.assertEqual(self.offers("fresh-1005")[1][ALDI], {})
        for wrong in ({"price": 0}, {"price": "9"}, {"price": 9, "per": "x"}, {"price": 9, "per": "pack", "grams": 1}):
            self.send("PUT", "products/fresh-1005/price", {"shop": ALDI, **wrong}, 400)
        self.send("PUT", "products/fresh-9999/price", {"shop": ALDI, "price": 9}, 404)
        self.send("PUT", "products/fresh-1005/price", {"shop": "nowhere", "price": 9}, 404)

    def test_a_wrong_price_is_replaced_until_the_shop_changes_it(self):
        self.send("PUT", f"products/{CODE}/price", {"shop": LIDL, "price": 350})
        self.send("PUT", f"products/{CODE}/price", {"shop": LIDL, "price": 340})
        self.assertEqual({shop: entry["price"] for shop, entry in self.offers(CODE)[1].items()}, {LIDL: 340, PENNY: 300, ALDI: 300})
        with self.prices.connect() as db:
            db.execute("UPDATE products SET price = 320 WHERE shop = ?", (LIDL,))
        self.assertEqual(self.offers(CODE)[1][LIDL]["price"], 320)
        self.send("PUT", "products/lidl-0000001/price", {"shop": PENNY, "price": 450, "per": "kg"})
        self.assertEqual(self.offers("lidl-0000001")[1][PENNY]["price"], 450, "the price goes to the product shown for that shop")

    def test_a_scanned_product(self):
        self.assertEqual(self.send("GET", f"barcodes/{CODE}")["product"]["name"], "Friss tej 2,8%")
        code = "5990000000023"
        found = self.send("GET", f"barcodes/{code}")["product"]
        self.assertEqual((found["name"], found["price"]), ("Minta Próba keksz", None))
        self.send("GET", f"barcodes/{code}")
        self.assertEqual(self.names, [code], "a name is asked for once")
        self.send("PUT", f"products/{code}/price", {"shop": ALDI, "price": 499})
        self.assertEqual(self.send("GET", f"shop/{ALDI}/search?q=próba")["products"][0]["price"], 499)
        self.assertIsNone(self.send("GET", f"shop/{PENNY}/search?q=próba")["products"][0]["price"])
        self.assertEqual(self.send("PUT", f"products/{code}", {"count": 1})["item"]["name"], "Minta Próba keksz 180 g")
        self.assertIsNone(self.send("GET", f"barcodes/{UNKNOWN}")["product"])
        self.assertEqual(self.send("PUT", f"barcodes/{UNKNOWN}", {"name": "Házi lekvár 300 g"})["product"]["name"], "Házi lekvár")
        self.assertTrue(self.send("GET", f"barcodes/{WEIGHED}")["scales"])
        self.send("GET", "barcodes/5990000000006", status=400)
        self.send("PUT", f"barcodes/{UNKNOWN}", {"name": " "}, 400)

    def test_every_address_asks_for_the_family(self):
        client = self.app.test_client()
        for method, path in (("GET", "cards"), ("PUT", "cards"), ("GET", f"barcodes/{CODE}"), ("PUT", f"barcodes/{CODE}"), ("PUT", f"products/{CODE}/price"), ("DELETE", f"products/{CODE}/price")):
            self.assertIn(self.go(client, method, f"{LIST}/{path}", headers={"X-CSRF-Token": self.token}, json={}).status_code, (401, 403), path)


if __name__ == "__main__":
    unittest.main()
