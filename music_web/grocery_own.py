"""What the family adds to the shops' prices (28 Dec 2026): a price someone saw, a product scanned by its barcode, and
which loyalty cards each person has. It lives with the shopping list, so it is in the backup."""
import json
import re
import time
import urllib.error
from urllib.request import Request, urlopen

from .groceries_aisles import fold, format_amount
from .grocery_basics import FOODS
from .grocery_groups import GROUPS, guess_group
from .grocery_price_store import CARDS, PLAIN
from .grocery_shelves import KINDS, SHELF_OF, WORDS

FOOD = "https://world.openfoodfacts.org/api/v2/product/{}?fields=product_name_hu,product_name,brands,quantity"
OTHER, FRESH_SHELVES = 1999, {"fruit", "vegetables"}
MAX_PRICE, MAX_OWN = 500_000, 2000


def fetch_name(code):
    """Open Food Facts' name and size for a barcode, or {} when it does not know it."""
    request = Request(FOOD.format(code), headers={"User-Agent": "price-list-reader/1.0", "Accept": "application/json"})
    try:
        with urlopen(request, timeout=8) as answer:
            return json.loads(answer.read(500_000)).get("product") or {}
    except urllib.error.HTTPError as error:
        if error.code == 404:
            return {}
        raise


def valid(code):
    """The barcode in its 8 or 13 digits, or None when its last digit does not fit the others: a misread."""
    code = code.zfill(13) if len(code) == 12 else code
    if not code.isascii() or not code.isdigit() or len(code) not in (8, 13):
        return None
    total = sum(int(digit) * (3 if place % 2 else 1) for place, digit in enumerate(reversed(code)))
    return code if total % 10 == 0 else None


def measured(text):
    """(amount, unit) of a pack from "500 g" or "6 x 0,33 l"; one piece when it says nothing usable."""
    found = re.search(r"(?:(\d+)\s*x\s*)?(\d+(?:[.,]\d+)?)\s*(kg|dkg|g|l|ml|cl|dl)\b", fold(text or ""))
    if not found:
        return 1.0, "db"
    size = float(found[2].replace(",", ".")) * int(found[1] or 1) * {"kg": 1, "dkg": .01, "g": .001, "l": 1, "dl": .1, "cl": .01, "ml": .001}[found[3]]
    return (round(size, 5), "l" if found[3].endswith("l") else "kg") if 0 < size <= 50 else (1.0, "db")


def unpriced(id, category, name, pack=1.0, unit="db", loose=0):
    """A product without a price, in the shape of a row of the price cache."""
    return {"shop": "", "chain": "", "id": id, "category": category, "name": name, "search": fold(name), "pack": pack, "unit": unit, "loose": loose, "price": None,
            "unit_price": None, "picture": "", "was": None, "card": None, "until": None, "ends": None, "seen": None, "family": False}


def is_fresh(category):
    return SHELF_OF.get(category) in FRESH_SHELVES and category in GROUPS


def plain(category):
    """Fruit or vegetables as such, whichever shop has them."""
    name = KINDS[category]["hu"]
    return unpriced(f"{PLAIN}{category}", category, name[:1].upper() + name[1:], 1.0, "kg", 1)


def plain_found(text, products):
    """Fruit and vegetables meant by typed words that none of these products is."""
    typed, here = fold(text).split(), {product["category"] for product in products}
    meant = guess_group(text)
    return [plain(category) for category, names in WORDS.items() if is_fresh(category) and category not in here and typed
            and (meant and meant.id == category or all(any(word.startswith(part) for name in names for word in name.split()) for part in typed) and len("".join(typed)) > 2)][:6]


class OwnPrices:
    def __init__(self, groceries, prices, fetch=fetch_name):
        self.groceries, self.prices, self.fetch = groceries, prices, fetch
        with groceries.connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS own_products (id TEXT PRIMARY KEY, name TEXT NOT NULL, category INTEGER NOT NULL, pack REAL NOT NULL, unit TEXT NOT NULL, "
                       "added_by TEXT NOT NULL, at INTEGER NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS own_prices (chain TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, category INTEGER NOT NULL, pack REAL NOT NULL, unit TEXT NOT NULL, "
                       "loose INTEGER NOT NULL, price REAL NOT NULL, instead REAL, by_user TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (chain, id))")
            db.execute("CREATE TABLE IF NOT EXISTS loyalty_cards (user TEXT NOT NULL, card TEXT NOT NULL, PRIMARY KEY (user, card))")
        self.lay()

    def _rows(self, statement, *values):
        with self.groceries.lock, self.groceries.connect() as db:
            return db.execute(statement, values).fetchall()

    def lay(self):
        """Puts the family's prices over the shops' in the price cache, which can be thrown away at any time."""
        rows = self._rows("SELECT chain, id, name, category, pack, unit, loose, price, instead, at FROM own_prices")
        self.prices.replace_family([(chain, at, instead, id, category, name, fold(name), pack, unit, loose, price, round(price / pack, 2), "", None, None)
                                    for chain, id, name, category, pack, unit, loose, price, instead, at in rows])

    # ---- cards ----

    def cards(self, user):
        return {row[0] for row in self._rows("SELECT card FROM loyalty_cards WHERE user = ?", user)}

    def choose_cards(self, user, cards):
        with self.groceries.lock, self.groceries.connect() as db:
            db.execute("DELETE FROM loyalty_cards WHERE user = ?", (user,))
            db.executemany("INSERT INTO loyalty_cards VALUES (?, ?)", [(user, card) for card in cards])
            return self.groceries._bump(db)

    # ---- products ----

    def find(self, id):
        """A product no shop lists: fruit and vegetables as such, an everyday food, or one that was scanned."""
        if id in FOODS:
            return unpriced(id, *FOODS[id][:2])
        if id.startswith(PLAIN) and id[len(PLAIN):].isdigit():
            category = int(id[len(PLAIN):])
            return plain(category) if is_fresh(category) else None
        found = self._rows("SELECT id, category, name, pack, unit FROM own_products WHERE id = ?", id)
        return unpriced(*found[0]) if found else None

    def search(self, text):
        words = fold(text).split()
        return [unpriced(*row) for row in self._rows("SELECT id, category, name, pack, unit FROM own_products ORDER BY at DESC") if words and all(word in fold(row[2]) for word in words)][:12]

    def look_up(self, code, user):
        """The product of a barcode nobody has here yet, by its name at Open Food Facts, or None."""
        try:
            food = self.fetch(code)
        except (OSError, ValueError, TypeError, AttributeError):
            return None
        name = str(food.get("product_name_hu") or food.get("product_name") or "").strip()
        if not name:
            return None
        brand = str(food.get("brands") or "").split(",")[0].strip()
        if brand and fold(brand) not in fold(name):
            name = f"{brand} {name}"
        return self.add(code, name, user, str(food.get("quantity") or ""))

    def add(self, code, name, user, size=""):
        name = " ".join(name.split())[:80]
        pack, unit = measured(size) if size else measured(name)
        group = guess_group(name)
        with self.groceries.lock, self.groceries.connect() as db:
            if db.execute("SELECT COUNT(*) FROM own_products").fetchone()[0] >= MAX_OWN:
                db.execute("DELETE FROM own_products WHERE id = (SELECT id FROM own_products WHERE id NOT IN (SELECT id FROM own_prices) ORDER BY at LIMIT 1)")
            db.execute("INSERT OR REPLACE INTO own_products VALUES (?, ?, ?, ?, ?, ?, ?)", (code, name, group.id if group else OTHER, pack, unit, user, int(time.time())))
        return self.find(code)

    # ---- prices ----

    def enter(self, chain, product, listed, price, per, grams, user):
        """What someone saw at a shop. listed is what the shop's price list says about it now, which this replaces until it changes."""
        id, name, pack, unit, loose = product["id"], product["name"], product["pack"], product["unit"], product["loose"]
        if per == "kg":
            pack, unit, loose = 1.0, "kg", 1
        elif per == "each":
            pack, unit, loose = 1.0, "db", 0
        elif per == "pack" and grams:
            pack, unit, loose = grams / 1000, "kg", 0
        elif loose:  # sold by weight: the price typed is that of a kilo
            pack, unit = 1.0, "kg"
        if per in ("each", "pack") and is_fresh(product["category"]) and pack != 1:
            name = f"{name} {format_amount(pack * 1000, 'g')}"
        with self.groceries.lock, self.groceries.connect() as db:
            if product["family"]:  # a second correction still stands in for the shop's own price
                listed = (db.execute("SELECT instead FROM own_prices WHERE chain = ? AND id = ?", (chain, id)).fetchone() or (None,))[0]
            db.execute("INSERT OR REPLACE INTO own_prices VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                       (chain, id, name, product["category"], pack, unit, loose, price, listed, user, int(time.time())))
            revision = self.groceries._bump(db)
        self.lay()
        return revision

    def forget(self, chain, id):
        with self.groceries.lock, self.groceries.connect() as db:
            db.execute("DELETE FROM own_prices WHERE chain = ? AND id = ?", (chain, id))
            revision = self.groceries._bump(db)
        self.lay()
        return revision


assert set(CARDS.values()) == {"Lidl Plus", "PENNY Kártya", "Clubcard"}
