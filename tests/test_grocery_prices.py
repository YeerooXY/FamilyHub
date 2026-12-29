"""Prices on the shopping list (23 Dec 2026). The price tracker is replaced by a small fake; no test reaches the network."""
import time
import unittest

from music_web.grocery_groups import GROUPS, guess_group
from music_web.grocery_prices import DAY, KEEP, cost, last_night, leaf_categories, match, plan, read_branch, read_product, tidy, wanted
from tests import test_wordle
from tests.test_music_web import Base

LIST = "/api/groceries"
LIDL, PENNY, SPAR = "lidl-1", "penny-1", "spar-1"


def raw(id, name, unit, pack, price, chain="Lidl", discounted=None):
    prices = [{"type": "NORMAL", "amount": price, "unitAmount": price / float(pack)}]
    if discounted:
        prices.append({"type": "DISCOUNTED", "amount": discounted, "unitAmount": discounted / float(pack)})
    prices.append({"type": "LOYALTY", "amount": 1.0, "unitAmount": 1.0})
    return {"id": id, "name": name, "unit": unit, "packaging": pack, "pricesOfChainStores": [{"name": chain, "prices": prices}]}


SOLD = {
    (LIDL, 1): [raw("m1", "Pilos Friss Tej 2,8%,  1l,", "l", "1", 295)],
    (PENNY, 1): [raw("m2", "Sissy ESL tej 2,8% 1l", "l", "1", 295)],
    (SPAR, 1): [raw("m3", "S-Budget ESL tej 2,8% 1 l", "l", "1", 310)],
    (LIDL, 16): [raw("k1", "Sertéskaraj kg", "kg", "1", 1535)],
    (PENNY, 16): [raw("k2", "Sertés karaj kg", "kg", "1", 1535, discounted=1169)],
    (LIDL, 14): [raw("e1", "Tojás M 10 db", "db", "10", 499)],
    (PENNY, 14): [raw("e2", "Tojás M 10db", "db", "10", 749)],
    (SPAR, 14): [raw("e3", "Tojás M 10 db", "db", "10", 529)],
}
CATEGORIES = {"categories": [{"id": "900", "name": "Food", "categoryNodes": [{"id": "1", "name": "Milk"}, {"id": "14", "name": "Eggs"}, {"id": "16", "name": "Pork"}]}]}
SHOPS = [{"uuid": id, "postalCode": "1000", "city": "Budapest", "address": address, "chainStoreUuid": chain}
         for id, chain, address in [(LIDL, "L", "Első utca 1."), (PENNY, "P", "Második utca 2."), (SPAR, "S", "Első utca 3."), ("lidl-2", "L", "Harmadik utca 4."), ("dm-1", "D", "Első utca 5.")]]
CHAINS = [{"uuid": "L", "name": "Lidl"}, {"uuid": "P", "name": "Penny"}, {"uuid": "S", "name": "Spar"}, {"uuid": "D", "name": "dm"}]


def fake_fetch(path, **query):
    if path == "shops":
        return {"shops": SHOPS}
    if path == "chain-stores":
        return {"chainStores": CHAINS}
    if path == "categories":
        return CATEGORIES
    products = SOLD.get((query["shopIds"], int(path.split("/")[1])), [])
    return {"products": products[query["offset"]:query["offset"] + query["limit"]], "count": len(products)}


class MatchingTests(unittest.TestCase):
    def test_names_mean_a_group_only_as_a_whole(self):
        for name, label in [("Milk", 1), ("tej", 1), ("Friss tej", 1), ("Tomatoes", 34), ("Red onions", 1008), ("lilahagyma", 1008), ("Onions", 40), ("cabbage", guess_group("káposzta").id), ("Pork chops", 16), ("tojás", 14), ("Potatoes", 41)]:
            self.assertEqual(guess_group(name).id, label, name)
        for name, label in [("Szoba-hőmérsékletű vaj", 12), ("langyos tej", 1), ("tojássárgája", 14), ("skinless, boneless chicken breasts", 18), ("egész csirke", 17)]:
            self.assertEqual(guess_group(name).id, label, name)
        self.assertEqual((match("lencse", "1 konzerv", None)[0], match("lencse", "300 g", None)[0], match("kukorica", "1 konzerv", None)[0]), (None, 96, 56))
        for name in ["Paprika powder", "tomato sauce", "fűszerpaprika", "milk chocolate", "hummus", "Vajas keksz", ""]:
            self.assertIsNone(guess_group(name), name)

    def test_amounts(self):
        self.assertEqual(wanted("1.5 kg"), ("weight", 1500))
        self.assertEqual(wanted("2 l"), ("weight", 2000))
        self.assertEqual(wanted("6"), ("count", 6))
        self.assertEqual(wanted("2 tbsp"), ("spoon", 30))
        self.assertEqual((wanted("2 gerezd"), wanted("1 cup"), wanted("2 fej"), wanted("1 pohár")), (("weight", 10), ("weight", 200), ("count", 2), ("count", 1)))
        self.assertEqual(wanted("2 fej + 200 g", GROUPS[40]), ("weight", 420), "two onions and 200 g more")
        self.assertEqual((wanted("2 + 1 db"), wanted("2 + 200 g", GROUPS[14]), wanted("1 marok")), (("count", 3), ("pack", None), ("pack", None)))
        self.assertEqual(wanted(""), ("pack", None))

    def test_costs(self):
        product = lambda unit, pack, price, loose=False: {"unit": unit, "pack": pack, "price": price, "loose": loose}
        self.assertEqual(cost(product("l", 1, 300), wanted("2 l"), GROUPS[1]), 600)
        self.assertEqual(cost(product("kg", 1, 1600, True), wanted("500 g"), GROUPS[18]), 800, "by weight, half a kilo is half")
        self.assertEqual(cost(product("kg", .45, 359), wanted("500 g"), GROUPS[6]), 359, "a 450 g pot does")
        self.assertEqual(cost(product("kg", .175, 149), wanted(""), GROUPS[6]), 447, "without an amount every shop prices the same usual one")
        self.assertEqual(cost(product("db", 10, 500), wanted("10"), GROUPS[14]), 500)
        self.assertEqual(cost(product("db", 10, 500), wanted("12"), GROUPS[14]), 1000)
        self.assertAlmostEqual(cost(product("kg", 1, 400, True), wanted("5"), GROUPS[31]), 360, msg="five bananas are about 900 g")
        self.assertEqual(cost(product("db", 5, 499), wanted("1 kg"), GROUPS[31]), 499, "a bunch of five is about a kilo")
        self.assertEqual(cost(product("kg", .4, 159), wanted("1"), GROUPS[46]), 159, "one bread is one loaf")
        self.assertEqual(cost(product("kg", 1, 2000, True), wanted("2 gerezd"), GROUPS[39]), 100, "two cloves of garlic take a whole bulb")
        self.assertEqual(cost(product("kg", .4, 159), wanted("2")), 318, "a product picked by hand, twice")
        self.assertIsNone(cost(product("db", 10, 500), wanted("1 kg"), GROUPS[14]))

    def test_products_read_as_people_read_them(self):
        self.assertEqual(tidy("Pilos Friss Tej 2,8%,  1l,"), "Pilos Friss Tej 2,8%, 1 l")
        self.assertEqual([tidy(name) for name in ("S-BUDGET citrom 500G", "s-budget körte,, 1KG", "Dárdás virsli**")], ["S-Budget citrom 500 g", "S-Budget körte, 1 kg", "Dárdás virsli"])
        self.assertEqual([read_product(raw("b", name, "kg", "1", 699), 31)[2] for name in ("Banán lédig", "Banán kg", "Banán lédig 1kg")], ["Banán"] * 2 + ["Banán"])
        self.assertEqual(tidy("TESCO TEJFÖL 12% 175 g QQ"), "Tesco tejföl 12% 175 g")
        row = read_product(raw("k", "Karaj kg", "kg", "1", 1500, discounted=1200), 16)
        self.assertEqual((row[6], row[7]), (1, 1200), "a loyalty price is not everyone's price")
        self.assertEqual(read_product(raw("p", "Paradicsom 1kg", "kg", "1", 499), 34)[6], 0, "a one-kilo pack is not sold by weight")
        self.assertIsNone(read_product({"id": "x", "name": "x", "packaging": None, "pricesOfChainStores": []}, 1))
        self.assertEqual(leaf_categories(CATEGORIES), [1, 14, 16])

    def test_plan_never_favours_a_shop_that_lacks_things(self):
        singles, pair = plan(["a", "b"], {"1": {"a": 100, "b": 90}, "2": {"a": 500}, "3": {}})
        self.assertEqual([(entry["shop"], entry["total"], entry["missing"]) for entry in singles], [("a", 600, []), ("b", 90, ["2"])])
        self.assertEqual((pair["total"], pair["saves"], pair["second"]), (590, 10, ["1"]))
        singles, pair = plan(["a", "b"], {"1": {"a": 100, "b": 100}, "2": {"a": 50, "b": 60}})
        self.assertIsNone(pair, "a second shop that saves nothing is not suggested")
        self.assertEqual(plan([], {"1": {}}), ([], None))


class PriceRouteTests(Base):
    extra = {"FAMILY_PROFILES": True, "GROCERY_PRICE_FETCH": fake_fetch, "GROCERY_PRICE_PAUSE": 0}
    selected = test_wordle.DailyWordTests.selected

    def put(self, client, token, path, **kw):
        return self.go(client, "PUT", path, headers={"X-CSRFToken": token}, **kw)

    def choose(self, client, token, *ids):
        self.go(client, "GET", f"{LIST}/shops?q=utca")
        answer = self.put(client, token, f"{LIST}/shops", json={"ids": list(ids)})
        self.assertEqual(answer.status_code, 200)
        self.app.extensions["grocery_prices"][1].run_once()

    def test_list_is_priced_at_the_chosen_branches(self):
        a, token = self.selected("sample-a")
        for name, amount in [("Milk", "2 l"), ("Pork chops", "1 kg"), ("Eggs", "10"), ("Paprika powder", "")]:
            self.post(a, token, f"{LIST}/items", json={"name": name, "amount": amount})
        empty = self.go(a, "GET", f"{LIST}/prices").json
        self.assertEqual((empty["shops"], empty["items"], empty["totals"], empty["pair"]), ([], {}, [], None))
        found = self.go(a, "GET", f"{LIST}/shops?q=első").json["found"]
        self.assertEqual([shop["id"] for shop in found], [LIDL, SPAR], "a shop that sells no groceries here stays out")
        before = self.go(a, "GET", LIST).json["revision"]
        self.choose(a, token, LIDL, PENNY, SPAR)
        self.assertGreater(self.go(a, "GET", LIST).json["revision"], before, "other devices hear about the new shops")

        ids = {item["name"]: item["id"] for item in self.go(a, "GET", LIST).json["items"]}
        priced = self.go(a, "GET", f"{LIST}/prices").json
        self.assertFalse(priced["fetching"])
        self.assertEqual(priced["items"][ids["Milk"]][LIDL]["cost"], 590)
        self.assertNotIn(ids["Paprika powder"], priced["items"])
        self.assertEqual([(entry["shop"], entry["total"]) for entry in priced["totals"]], [(PENNY, 2508), (LIDL, 2624), (SPAR, 1149)], "a shop that lacks something comes last")
        self.assertEqual(priced["totals"][2]["missing"], [ids["Pork chops"]])
        self.assertEqual((priced["pair"]["total"], set(priced["pair"]["shops"]), priced["pair"]["saves"]), (2258, {LIDL, PENNY}, 250))

        self.go(a, "PATCH", f"{LIST}/items/{ids['Eggs']}", json={"done": True}, headers={"X-CSRFToken": token})
        after = self.go(a, "GET", f"{LIST}/prices").json
        self.assertEqual(after["totals"][0]["total"], 1759, "what is in the basket is no longer in the totals")
        self.assertIn(ids["Eggs"], after["items"], "but keeps its price")

    def test_family_choice_is_remembered_by_name(self):
        a, token = self.selected("sample-a")
        self.choose(a, token, LIDL, PENNY)
        milk = self.post(a, token, f"{LIST}/items", json={"name": "Milk", "amount": "1 l"}).json["item"]["id"]
        options = self.go(a, "GET", f"{LIST}/items/{milk}/products").json
        self.assertEqual((options["selected"], options["groups"][0]["cost"], len(options["products"])), ("group:1", 295, 2))
        path = f"{LIST}/items/{milk}/product"
        self.assertEqual(self.put(a, token, path, json={"product": "m2"}).status_code, 200)
        self.assertEqual(list(self.go(a, "GET", f"{LIST}/prices").json["items"][milk]), [PENNY])
        self.assertEqual(self.go(a, "GET", f"{LIST}/items/{milk}/products").json["selected"], "product:m2")
        self.assertEqual(self.put(a, token, path, json={}).status_code, 200)
        self.assertEqual(self.go(a, "GET", f"{LIST}/prices").json["items"], {}, "no price when the family says so")
        for bad in [{"product": "nope"}, {"group": 99999}, {"group": 1, "product": "m2"}, {"other": 1}]:
            self.assertIn(self.put(a, token, path, json=bad).status_code, (400, 404), bad)
        found = self.go(a, "GET", f"{LIST}/items/{milk}/products?q=tojas").json
        self.assertEqual({entry["product"] for entry in found["products"]}, {"e1", "e2"})
        self.assertEqual(found["groups"][0]["group"], 14)

    def test_shop_choice_is_checked_and_a_failure_keeps_the_prices(self):
        a, token = self.selected("sample-a")
        self.choose(a, token, LIDL)
        for ids in (["nowhere"], [LIDL, "lidl-2"], [LIDL, LIDL], "x"):
            self.assertEqual(self.put(a, token, f"{LIST}/shops", json={"ids": ids}).status_code, 400, ids)
        milk = self.post(a, token, f"{LIST}/items", json={"name": "Milk"}).json["item"]["id"]
        store, refresher = self.app.extensions["grocery_prices"]

        def broken(path, **query):
            raise OSError("down")
        refresher.fetch = broken
        with store.connect() as db:
            db.execute("UPDATE fetched SET at = 1")
        with self.assertLogs("music_web.grocery_prices", "ERROR"):
            refresher.run_once()
        answer = self.go(a, "GET", f"{LIST}/prices").json
        self.assertTrue(answer["failed"])
        self.assertEqual(answer["items"][milk][LIDL]["cost"], 295)

    def test_a_closed_shop_keeps_its_last_prices(self):
        """24 Dec 2026: the tracker listed no Penny at all and no Spar but the one at the airport."""
        a, token = self.selected("sample-a")
        self.choose(a, token, LIDL, PENNY)
        milk = self.post(a, token, f"{LIST}/items", json={"name": "Milk"}).json["item"]["id"]
        store, refresher = self.app.extensions["grocery_prices"]
        asked = []

        def closed(path, **query):
            asked.append((path, query.get("shopIds")))
            return {"products": [], "count": 0} if query.get("shopIds") == PENNY else fake_fetch(path, **query)

        def age(seconds):
            with store.connect() as db:
                db.execute("UPDATE fetched SET at = ?", (int(time.time() - seconds),))
        refresher.fetch = closed
        age(3 * DAY)
        refresher.run_once()
        answer = self.go(a, "GET", f"{LIST}/prices").json
        shops = {shop["id"]: shop for shop in answer["shops"]}
        self.assertEqual({shop: offer["cost"] for shop, offer in answer["items"][milk].items()}, {LIDL: 295, PENNY: 295})
        self.assertGreater(shops[LIDL]["updated"] - shops[PENNY]["updated"], 2 * DAY, "each shop says how old its prices are")
        self.assertEqual((answer["fetching"], answer["failed"], shops[PENNY]["empty"]), (False, False, False))

        asked.clear()
        refresher.run_once()
        self.assertEqual(asked, [], "a closed shop is left alone for a few hours")
        refresher.later[PENNY] = 0
        refresher.fetch = fake_fetch
        refresher.run_once()
        shops = {shop["id"]: shop for shop in self.go(a, "GET", f"{LIST}/prices").json["shops"]}
        self.assertLess(time.time() - shops[PENNY]["updated"], 60, "it is asked again and has prices once it is open")

        refresher.fetch = closed
        age(KEEP + DAY)
        refresher.run_once()
        answer = self.go(a, "GET", f"{LIST}/prices").json
        shops = {shop["id"]: shop for shop in answer["shops"]}
        self.assertEqual(list(answer["items"][milk]), [LIDL], "prices two weeks old no longer say anything")
        self.assertEqual((answer["fetching"], shops[PENNY]["ready"], shops[PENNY]["empty"]), (False, False, True))

    def test_a_shop_chosen_on_a_day_it_is_closed_does_not_load_for_ever(self):
        a, token = self.selected("sample-a")
        self.go(a, "GET", f"{LIST}/shops?q=utca")
        refresher = self.app.extensions["grocery_prices"][1]
        refresher.fetch = lambda path, **query: {"products": [], "count": 0} if "shopIds" in query else fake_fetch(path, **query)
        self.put(a, token, f"{LIST}/shops", json={"ids": [PENNY]})
        refresher.run_once()
        answer = self.go(a, "GET", f"{LIST}/prices").json
        self.assertEqual((answer["fetching"], answer["shops"][0]["empty"], answer["totals"]), (False, True, []))

    def test_an_empty_branch_is_not_asked_for_every_group(self):
        asked = []

        def nothing(path, **query):
            asked.append(path)
            return {"products": [], "count": 0}
        self.assertEqual(read_branch(nothing, PENNY, range(1, 137), 0), [])
        self.assertEqual(len(asked), 12)

        def one_milk(path, **query):
            asked.append(path)
            return {"products": [raw("m", "Tej", "l", "1", 300)], "count": 1} if path.endswith("/3") else {"products": [], "count": 0}
        asked.clear()
        self.assertEqual(len(read_branch(one_milk, PENNY, range(1, 137), 0)), 1)
        self.assertEqual(len(asked), 136, "a shop that sells something is read to the end")

    def test_a_smaller_list_is_saved_when_it_is_still_a_list(self):
        store, refresher = self.app.extensions["grocery_prices"]
        rows = [(f"p{n}", 1, "x", "x", 1.0, "l", 0, 100.0, 100.0, "", None, None) for n in range(90)]
        refresher.keep(LIDL, rows)
        refresher.keep(LIDL, rows[:40])
        self.assertEqual((store.held(LIDL)[0], refresher.later), (40, {}))
        refresher.keep(LIDL, rows[:10])
        self.assertEqual((store.held(LIDL)[0], list(refresher.later)), (40, [LIDL]), "a quarter of a list is a gap")
        self.assertTrue(0 <= time.time() - last_night() < 25 * 3600)


if __name__ == "__main__":
    unittest.main()
