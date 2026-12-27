"""What is in a product (27 Dec 2026): the label's figures from Open Food Facts, by barcode, or typical ones for fresh food.

Only the barcode is sent. An answer is kept, so each product is asked for about once in three months."""
import json
import threading
import time
import urllib.error
from urllib.request import Request, urlopen

from .grocery_shelves import SHELF_OF

SOURCE = "https://world.openfoodfacts.org/api/v2/product/{}?fields=nutriments"
FIELDS = ("kcal", "protein", "carbs", "sugar", "fat", "saturated", "fibre", "salt")
NAMES = ("energy-kcal", "proteins", "carbohydrates", "sugars", "fat", "saturated-fat", "fiber", "salt")
MAIN = ("kcal", "protein", "carbs", "fat")
KEPT, RETRY = 90 * 24 * 3600, 600
NOT_FOOD = {"household", "care"}

# Per 100 g, the fields above in order; "-" is unknown. From USDA FoodData Central, SR Legacy (public domain). Its
# carbohydrates include fibre and a European label's do not, so the fibre is taken off here.
TYPICAL = {int(group): dict(zip(FIELDS, (None if value == "-" else float(value) for value in values.split())))
           for line in """
31|89 1.1 20.2 12.2 0.3 0.1 2.6 0
28|52 0.3 11.4 10.4 0.2 0 2.4 0
33|47 0.9 9.4 9.3 0.1 0 2.4 0
32|29 1.1 6.5 2.5 0.3 0 2.8 0.01
29|57 0.4 12.1 9.8 0.1 0 3.1 0
30|32 0.7 5.7 4.9 0.3 0 2 0
34|18 0.9 2.7 2.6 0.2 0 1.2 0.01
41 42|77 2 15.4 0.8 0.1 0 2.1 0.01
40|40 1.1 7.6 4.2 0.1 0 1.7 0.01
35|20 0.9 2.9 2.4 0.2 0.1 1.7 0.01
38|15 0.7 3.1 1.7 0.1 0 0.5 0.01
36|41 0.9 6.8 4.7 0.2 0 2.8 0.17
39|149 6.4 31 1 0.5 0.1 2.1 0.04
97|34 2.8 4 1.7 0.4 0.1 2.6 0.08
45|25 1.9 3 1.9 0.3 0.1 2 0.07
43|25 1.3 3.3 3.2 0.1 0 2.5 0.04
44|27 2 3 2.3 0.1 0 3.1 0.07
18|120 22.5 0 0 2.6 0.6 0 0.11
85|263 16.9 0 - 21.2 7.9 0 0.14
17|215 18.6 0 0 15.1 4.3 0 0.17
19|214 16.4 0.2 0 15.9 4.4 0 0.21
16|198 19.7 0 0 12.6 4.4 0 0.12
86|254 17.2 0 0 20 7.6 0 0.17
21|114 23.7 0.1 0.1 1.5 0.3 0 0.28
20|191 17.5 0 0 12.8 3.5 0 0.21
15|245 17.4 0 - 18.9 6.5 0 0.12
119|186 17.4 0 0 12.4 4.3 0 0.15
118|277 15.5 0 0 23.4 7.5 0 0.2
64|128 21.8 0 - 3.9 1.3 0 0.16
87|129 19.9 1.3 0 4.9 1.6 0 0.1
22|902 0 0 0 100 39.2 0 0
92|119 15.2 0 0 5.9 1.3 0 0.24
91|127 17.8 0 0 5.6 1.1 0 0.12
14|143 12.6 0.7 0.4 9.5 3.1 0 0.35
12 76|717 0.8 0.1 0.1 81.1 50.5 0 0.03
52 53|364 10.3 73.6 0.3 1 0.2 2.7 0.01
54 55|387 0 100 99.8 0 0 0 0
51|884 0 0 0 100 10.3 0 0
120 121|884 0 0 0 100 13.8 0 0.01
95|365 7.1 78.7 0.1 0.7 0.2 1.3 0.01
96|352 24.6 52.7 2 1.1 0.2 10.7 0.01
59|77 5.2 9.1 5 0.4 0.1 4.5 0.27
98|26 2.8 1.8 1.4 0.3 0 3 0.06
50|371 13 71.5 2.7 1.5 0.3 3.2 0.01
""".strip().splitlines() for groups, values in [line.split("|")] for group in groups.split()}


def fetch_food(code):
    """Open Food Facts' figures for a barcode, or {} when it does not know the product."""
    request = Request(SOURCE.format(code), headers={"User-Agent": "price-list-reader/1.0", "Accept": "application/json"})
    try:
        with urlopen(request, timeout=8) as answer:
            return json.loads(answer.read(2_000_000)).get("product") or {}
    except urllib.error.HTTPError as error:
        if error.code == 404:
            return {}
        raise


def barcode(id):
    """The id when it is a shop-independent barcode; those starting with 2 are given out by each shop itself."""
    return id if id.isdigit() and len(id) in (8, 12, 13) and not (len(id) != 8 and id.startswith("2")) else None


def read_food(product):
    """The label per 100 g or ml, or None when a main figure is missing or they contradict each other."""
    given = product.get("nutriments") or {}
    values = {}
    for field, name in zip(FIELDS, NAMES):
        try:
            values[field] = round(float(given[name + "_100g"]), 2)
        except (KeyError, TypeError, ValueError):
            values[field] = None
    if any(values[field] is None for field in MAIN) or not 0 <= values["kcal"] <= 930:
        return None
    if any(value is not None and not 0 <= value <= 100 for field, value in values.items() if field != "kcal"):
        return None
    worked_out = 4 * values["protein"] + 4 * values["carbs"] + 9 * values["fat"] + 2 * (values["fibre"] or 0)
    return values if abs(worked_out - values["kcal"]) <= max(20, .2 * values["kcal"]) else None


class Nutrition:
    def __init__(self, prices, fetch=fetch_food):
        self.prices, self.fetch, self.slots, self.wait = prices, fetch, threading.BoundedSemaphore(2), 0
        with prices.connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS nutrition (id TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL)")

    def _label(self, code):
        with self.prices.lock, self.prices.connect() as db:
            row = db.execute("SELECT data, at FROM nutrition WHERE id = ?", (code,)).fetchone()
        if row and time.time() - row[1] < KEPT:
            return json.loads(row[0])
        if time.time() < self.wait or not self.slots.acquire(timeout=6):
            return row and json.loads(row[0])
        try:
            values = read_food(self.fetch(code))
        except (OSError, ValueError, TypeError, AttributeError):
            self.wait = time.time() + RETRY  # the site is down or has had enough: leave it alone for a while
            return row and json.loads(row[0])
        finally:
            self.slots.release()
        with self.prices.lock, self.prices.connect() as db:
            db.execute("INSERT OR REPLACE INTO nutrition VALUES (?, ?, ?)", (code, json.dumps(values), int(time.time())))
        return values

    def of(self, product):
        """{source, per, values, pack}: figures for 100 g or ml, and the grams or ml in a pack. source is None without any."""
        if SHELF_OF.get(product["category"]) in NOT_FOOD:
            return {"source": None}
        code = barcode(product["id"])
        values, source = self._label(code) if code else None, "label"
        if not values:
            values, source = TYPICAL.get(product["category"]), "typical"
        if not values:
            return {"source": None}
        measured = product["unit"] in ("kg", "l") and not product["loose"]
        return {"source": source, "per": "ml" if product["unit"] == "l" else "g", "values": values,
                "pack": round(product["pack"] * 1000) if measured else None}
