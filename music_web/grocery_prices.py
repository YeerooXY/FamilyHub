"""Shop prices for the shopping list (23 Dec 2026), from the official price tracker, arfigyelo.gvh.hu.

Once a day the server reads what the family's chosen branches sell and keeps it in a small cache. Asking per branch
gives that branch's own prices, so an Express shop is not shown with a hypermarket's prices. The shopping list itself
never leaves the server: matching and totals are worked out here."""
from contextlib import contextmanager
from itertools import combinations
import json
import logging
import math
import re
import sqlite3
import threading
import time
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from .groceries_aisles import fold, format_amount, parse_amount
from .grocery_groups import GROUPS, TINNED, guess_group
from .grocery_shelves import BASICS

SOURCE = "https://arfigyelo.gvh.hu/api/"
PICTURES = "https://cdnarfigyeloprodweu.azureedge.net/"
PAGE, DAY = 100, 24 * 3600
MAX_AGE, RETRY, PAUSE = 20 * 3600, 1800, 0.15
AGAIN, KEEP, EMPTY = 3 * 3600, 14 * DAY, 12
CHAINS = ("Aldi", "Auchan", "Lidl", "Penny", "Spar", "Tesco")
# Kitchen measures in grams or millilitres. Nobody buys a spoonful, so for the shop a spoon only says that some is needed.
SPOONS = {"tbsp": 15, "ek": 15, "tsp": 5, "tk": 5, "kk": 5, "mk": 2, "csipet": 1, "pinch": 1, "pinches": 1, "keshegynyi": 1}
MEASURES = {"cup": 200, "cups": 200, "bogre": 200, "gerezd": 5, "clove": 5, "cloves": 5, "szelet": 30, "slice": 30, "slices": 30, "rasher": 15, "rashers": 15,
            "marek": 30, "handful": 30, "handfuls": 30, "knob": 15, "knobs": 15}
TINS = {"tin", "tins", "can", "cans", "konzerv"}
PIECES = TINS | {"", "db", "pcs", "piece", "pieces", "csomag", "doboz", "pack", "packs", "fej", "szal", "csokor", "uveg", "tasak", "zacsko", "tabla", "pohar",
                 "head", "heads", "jar", "jars", "stick", "sticks", "szem"}
FIELDS = "id, category, name, search, pack, unit, loose, price, unit_price, picture, was"
# A branch near someone is read for three days after they last looked, the twelve latest at most.
VISIT, VISITS = 3 * DAY, 12
ONE_PRICE = {"Aldi", "Lidl", "Penny"}
log = logging.getLogger(__name__)


def fetch_json(path, **query):
    request = Request(SOURCE + path + ("?" + urlencode(query) if query else ""), headers={"User-Agent": "price-list-reader/1.0"})
    with urlopen(request, timeout=30) as answer:
        return json.load(answer)


def tidy(name):
    """Tracker names as people read them: no stray commas, codes or capitals ('TESCO TEJFÖL 12% QQ')."""
    name = re.sub(r"\bQQ\b|^\d+\.\s", "", " ".join(re.sub(r'[\\"¨„”*]', "", name).split())).replace(" ,", ",")
    name = re.sub(r",(?=[^\s\d])", ", ", re.sub(r",(?:\s*,)+", ",", name)).strip(" ,.")
    name = re.sub(r"(\d)\s?(kg|dkg|g|l|ml|cl|dl|db|lap)\b", lambda found: f"{found[1]} {found[2].lower()}", name, flags=re.IGNORECASE)
    letters = [letter for letter in name if letter.isalpha()]
    if letters and sum(letter.isupper() for letter in letters) > 0.7 * len(letters):
        name = name.capitalize()
    return re.sub(r"\bs-budget\b", "S-Budget", name[:1].upper() + name[1:], flags=re.IGNORECASE)


# Meat, fish, cheese, cold cuts, fruit and vegetables: a one-kilo entry there is a price per kilo, unless its name says "1 kg".
FRESH = {10, *range(15, 22), *range(24, 46), 64, *range(85, 94), 97, *range(105, 116), 118, 119}


def is_loose(name, unit, pack, category):
    """Sold by weight at the counter or the scales, so half a kilo costs half."""
    folded = fold(name)
    return unit == "kg" and pack == 1 and ("ledig" in folded or category in FRESH and not re.search(r"\b(?:1\s*kg|1000\s*g)", folded))


def read_product(raw, category):
    """One tracker product at one branch as a cache row, or None when it has no price anyone can pay there."""
    kinds = {price["type"]: price for chain in raw.get("pricesOfChainStores", []) for price in chain["prices"]}
    offers = [kinds[kind] for kind in ("NORMAL", "DISCOUNTED") if kind in kinds]
    try:
        pack = float(str(raw["packaging"]).replace(",", "."))
    except (KeyError, TypeError, ValueError):
        return None
    if not offers or pack <= 0:
        return None
    best = min(offers, key=lambda price: price["amount"])
    if best["amount"] <= 0:
        return None
    unit = (raw.get("unit") or "db").lower()
    name, loose = tidy(raw["name"]), is_loose(raw["name"], unit, pack, category)
    if loose:
        name = re.sub(r"[\s,/]*\b(?:(?:1\s*)?kg|l[eé]dig|kimért)$", "", re.sub(r"[\s,/]*\b(?:1\s*)?kg$", "", name)) or name  # its price already says "a kilo"
    usual = kinds["NORMAL"]["amount"] if "NORMAL" in kinds else 0
    picture = raw.get("imageUrl") or ""
    return (raw["id"], category, name, fold(name), pack, unit, int(loose), best["amount"], best["unitAmount"],
            picture if picture.startswith(PICTURES) else "", usual if usual > best["amount"] else None)


class PriceStore:
    """The tracker's branches and what each chosen branch sells. Everything here can be fetched again."""

    def __init__(self, path):
        self.path, self.lock = path, threading.Lock()
        with self.connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS branches (id TEXT PRIMARY KEY, chain TEXT NOT NULL, city TEXT NOT NULL, address TEXT NOT NULL, search TEXT NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS products (shop TEXT NOT NULL, id TEXT NOT NULL, category INTEGER NOT NULL, name TEXT NOT NULL, search TEXT NOT NULL, "
                       "pack REAL NOT NULL, unit TEXT NOT NULL, loose INTEGER NOT NULL, price REAL NOT NULL, unit_price REAL NOT NULL, PRIMARY KEY (shop, id))")
            db.execute("CREATE INDEX IF NOT EXISTS products_by_group ON products (shop, category)")
            db.execute("CREATE INDEX IF NOT EXISTS products_by_id ON products (id)")
            db.execute("CREATE TABLE IF NOT EXISTS fetched (name TEXT PRIMARY KEY, at INTEGER NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS coordinates (id TEXT PRIMARY KEY, lat REAL, lon REAL)")
            db.execute("CREATE TABLE IF NOT EXISTS visits (shop TEXT PRIMARY KEY, at REAL NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS borrowed (shop TEXT PRIMARY KEY)")
            if "picture" not in {row[1] for row in db.execute("PRAGMA table_info(products)")}:  # 27 Dec 2026: read again for them, with the prices kept
                db.execute("ALTER TABLE products ADD COLUMN picture TEXT NOT NULL DEFAULT ''")
                db.execute("ALTER TABLE products ADD COLUMN was REAL")
                db.execute("INSERT OR IGNORE INTO borrowed SELECT name FROM fetched WHERE name != 'branches'")
            if not db.execute("SELECT 1 FROM coordinates LIMIT 1").fetchone():
                db.execute("DELETE FROM fetched WHERE name = 'branches'")  # a list of branches from before their places were kept

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=10)
        try:
            with db:
                yield db
        finally:
            db.close()

    def fetched(self):
        with self.lock, self.connect() as db:
            return dict(db.execute("SELECT name, at FROM fetched"))

    def save_branches(self, shops, chains):
        names = {chain["uuid"]: chain["name"] for chain in chains}
        rows = []
        for shop in shops:
            chain = names.get(shop["chainStoreUuid"])
            if chain in CHAINS:
                city, address = " ".join(shop["city"].split()), " ".join(shop["address"].split())
                rows.append((shop["uuid"], chain, f"{shop['postalCode']} {city}", address, fold(f"{chain} {shop['postalCode']} {city} {address}")))
        if not rows:
            raise ValueError("The price tracker listed no shops")
        with self.lock, self.connect() as db:
            db.execute("DELETE FROM coordinates")
            db.executemany("INSERT OR REPLACE INTO coordinates VALUES (?, ?, ?)",
                           [(s["uuid"], s["location"]["latitude"], s["location"]["longitude"])
                            for s in shops if s.get("location") and {"latitude", "longitude"} <= s["location"].keys()])
            db.execute("DELETE FROM branches")
            db.executemany("INSERT OR REPLACE INTO branches VALUES (?, ?, ?, ?, ?)", rows)
            db.execute("INSERT OR REPLACE INTO fetched VALUES ('branches', ?)", (int(time.time()),))

    def nearby(self, lat, lon):
        """Every branch with a known place as (metres, id), the nearest first."""
        with self.lock, self.connect() as db:
            places = db.execute("SELECT id, lat, lon FROM coordinates WHERE lat IS NOT NULL AND lon IS NOT NULL").fetchall()
        return sorted((round(111_320 * math.hypot(y - lat, (x - lon) * math.cos(math.radians(lat)))), id) for id, y, x in places)

    def centre(self, text):
        """The middle of the branches in a town, postcode or street: (lat, lon), or None when there is none."""
        ids = [shop["id"] for shop in self.branches(search=text, limit=2000)]
        with self.lock, self.connect() as db:
            places = [place for id in ids for place in db.execute("SELECT lat, lon FROM coordinates WHERE id = ? AND lat IS NOT NULL AND lon IS NOT NULL", (id,))]
        # The middle one of each, so a namesake at the other end of the country does not pull the place away.
        return tuple(sorted(values)[len(values) // 2] for values in zip(*places)) if places else None

    def visit(self, ids):
        """Branches someone looks at from where they are now: read like the family's own while they are of use.
        False when all of them were noted within the hour."""
        now = time.time()
        with self.lock, self.connect() as db:
            recent = {row[0] for row in db.execute("SELECT shop FROM visits WHERE at > ?", (now - 3600,))}
            if recent.issuperset(ids):
                return False
            db.executemany("INSERT OR REPLACE INTO visits VALUES (?, ?)", [(id, now - place / 1000) for place, id in enumerate(ids)])
            db.execute("DELETE FROM visits WHERE at < ?", (now - VISIT,))
            for id in ids:
                self._borrow(db, id)
        return True

    def visited(self):
        with self.lock, self.connect() as db:
            return [row[0] for row in db.execute("SELECT shop FROM visits WHERE at > ? ORDER BY at DESC LIMIT ?", (time.time() - VISIT, VISITS))]

    def _borrow(self, db, shop):
        """A branch that was never read shows another one's prices until it is, where a chain has one price list for all."""
        row = db.execute("SELECT chain FROM branches WHERE id = ?", (shop,)).fetchone()
        if row is None or row[0] not in ONE_PRICE or db.execute("SELECT 1 FROM fetched WHERE name = ?", (shop,)).fetchone():
            return
        other = db.execute("SELECT name, at FROM fetched JOIN branches ON branches.id = name WHERE chain = ? ORDER BY at DESC LIMIT 1", row).fetchone()
        if other:
            db.execute("DELETE FROM products WHERE shop = ?", (shop,))
            db.execute(f"INSERT INTO products (shop, {FIELDS}) SELECT ?, {FIELDS} FROM products WHERE shop = ?", (shop, other[0]))
            db.execute("INSERT INTO fetched VALUES (?, ?)", (shop, other[1]))
            db.execute("INSERT OR IGNORE INTO borrowed VALUES (?)", (shop,))

    def borrowed(self):
        with self.lock, self.connect() as db:
            return {row[0] for row in db.execute("SELECT shop FROM borrowed")}

    def branches(self, ids=None, search="", limit=20):
        with self.lock, self.connect() as db:
            if ids is not None:
                found = {row[0]: row for row in db.execute(f"SELECT id, chain, city, address FROM branches WHERE id IN ({','.join('?' * len(ids))})", ids)}
                rows = [found[id] for id in ids if id in found]
            else:
                words = [word.replace("%", "").replace("_", "") for word in fold(search).split()]
                where = " AND ".join(["search LIKE ?"] * len(words)) or "0"
                rows = db.execute(f"SELECT id, chain, city, address FROM branches WHERE {where} ORDER BY chain, city, address LIMIT ?",
                                  [f"%{word}%" for word in words] + [limit]).fetchall()
        return [{"id": id, "chain": chain, "city": city, "address": address} for id, chain, city, address in rows]

    def held(self, shop):
        """How many products of a branch are here, and when they were read."""
        with self.lock, self.connect() as db:
            count = db.execute("SELECT COUNT(*) FROM products WHERE shop = ?", (shop,)).fetchone()[0]
            return count, (db.execute("SELECT at FROM fetched WHERE name = ?", (shop,)).fetchone() or (0,))[0]

    def save_products(self, shop, rows):
        with self.lock, self.connect() as db:
            db.execute("DELETE FROM products WHERE shop = ?", (shop,))
            db.execute("DELETE FROM fetched WHERE name = ?", (shop,))
            db.execute("DELETE FROM borrowed WHERE shop = ?", (shop,))
            self._insert(db, shop, rows)
            if rows:
                db.execute("INSERT INTO fetched VALUES (?, ?)", (shop, int(time.time())))

    @staticmethod
    def _insert(db, shop, rows):
        db.executemany(f"INSERT OR REPLACE INTO products (shop, {FIELDS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [(shop, *row) for row in rows])

    def add_products(self, shop, rows):
        """The first part of a branch that is being read for the first time; its prices count once all of it is here."""
        with self.lock, self.connect() as db:
            self._insert(db, shop, rows)

    @staticmethod
    def _product(row):
        return dict(zip(("shop", *FIELDS.split(", ")), row))

    def all(self, shop):
        return self._select([shop], "1", [], 20000)

    def anywhere(self, ids):
        """{id: product} as any branch lists it, for a product that the shops at hand may not sell."""
        with self.lock, self.connect() as db:
            rows = db.execute(f"SELECT shop, {FIELDS} FROM products WHERE id IN ({','.join('?' * len(ids))})", list(ids)).fetchall()
        return {product["id"]: product for product in map(self._product, rows)}

    def drop_picture(self, id):
        with self.lock, self.connect() as db:
            db.execute("UPDATE products SET picture = '' WHERE id = ?", (id,))

    def group(self, shops, category):
        return self._select(shops, "category = ?", [category])

    def product(self, shops, id):
        return self._select(shops, "id = ?", [id])

    def search(self, shops, text, limit=30):
        words = [word.replace("%", "").replace("_", "") for word in fold(text).split()]
        return self._select(shops, " AND ".join(["search LIKE ?"] * len(words)), [f"%{word}%" for word in words], limit) if words else []

    def _select(self, shops, where, values, limit=5000):
        if not shops:
            return []
        with self.lock, self.connect() as db:
            rows = db.execute(f"SELECT shop, {FIELDS} FROM products WHERE shop IN ({','.join('?' * len(shops))}) "
                              f"AND {where} ORDER BY price LIMIT ?", [*shops, *values, limit]).fetchall()
        return [self._product(row) for row in rows]


def read_branch(fetch, shop, categories, pause=PAUSE, partly=None):
    """Everything one branch sells in the tracker, a page at a time with a short pause between requests.

    The tracker lists some chains only at the shops that are open that day: on 24 Dec 2026 the one Spar with prices was
    at the airport. A branch with nothing in the first groups (milk, butter, eggs) is not asked for the other hundred."""
    rows, told = {}, 0
    for number, category in enumerate(categories):
        if partly and number % 5 == 4 and len(rows) > told:
            partly(list(rows.values())[told:])
            told = len(rows)
        if number == EMPTY and not rows:
            break
        offset = 0
        while True:
            answer = fetch(f"products-by-category/{category}", limit=PAGE, offset=offset, order="unitAmount_asc", shopIds=shop)
            page = answer.get("products", [])
            for raw in page:
                row = read_product(raw, category)
                if row:
                    rows[row[0]] = row
            offset += PAGE
            time.sleep(pause)
            if len(page) < PAGE or offset >= answer.get("count", 0):
                break
    return list(rows.values())


def leaf_categories(node):
    """The tracker's product groups: the entries of its category tree that hold no further groups."""
    if isinstance(node, list):
        return [id for entry in node for id in leaf_categories(entry)]
    if not isinstance(node, dict):
        return []
    children = [value for value in node.values() if isinstance(value, list) and value]
    if children:
        return [id for value in children for id in leaf_categories(value)]
    return [int(node["id"])] if str(node.get("id", "")).isdigit() else []


# ---- what an item costs ----

SHORT = 0.26  # a 450 g pot does for "500 g", and four apples for a kilo
BASE = {"kg": 1000, "g": 1, "l": 1000, "ml": 1, "dkg": 10, "dl": 100, "cl": 10}


def wanted(amount, group=None):
    """('weight', grams or ml), ('count', n), ('spoon', grams), or ('pack', None) for an unclear amount.

    "2 + 200 g", two recipes added up, is a weight when the group knows what one piece weighs."""
    parts = (amount or "").split(" + ")
    if len(parts) > 1:
        parts = [wanted(part) for part in parts]
        if all(kind == "count" for kind, _ in parts):
            return "count", sum(value for _, value in parts)
        piece = group.piece if group else None
        grams = [value * piece if kind == "count" and piece else None if kind == "count" else value for kind, value in parts]
        return ("pack", None) if None in grams else ("weight", sum(grams))
    parsed = parse_amount(amount)
    if not parsed:
        return "pack", None
    value, unit = parsed
    unit = fold(unit)
    if unit in ("g", "ml"):
        return "weight", value
    if unit in PIECES:
        return "count", max(value, 0)
    if unit in MEASURES:
        return "weight", value * MEASURES[unit]
    return ("spoon", value * SPOONS[unit]) if unit in SPOONS else ("pack", None)


def cost(product, need, group=None):
    """What buying the needed amount as this product costs, in forints. None when it cannot be compared.

    Without an amount every shop is asked for the same usual one, so a small pack does not win over a large one."""
    kind, value = need
    pack, price, piece = product["pack"], product["price"], group.piece if group else None
    counted = product["unit"] not in BASE
    size = pack if counted else pack * BASE[product["unit"]]
    if counted and piece:
        size, counted = pack * piece, False
    if kind == "weight":
        if counted:  # eggs by the kilo: only a product picked by hand is worth one pack's price
            return None if group else price
    elif group and counted:
        value = value if kind == "count" else group.usual
    elif group:
        value = value * (piece or group.usual) if kind == "count" else group.usual
    else:  # a product picked by hand: "2" means two of it
        value = (value if kind == "count" else 1) * (1 if counted else size)
        size = 1 if counted and size > 1 and kind != "count" else size
    if product["loose"]:
        return price * max(value, piece or 0) / size  # two cloves of garlic still take a bulb
    return price * max(1, math.ceil(value / size - (1e-6 if counted else SHORT)))


def assumed(product, need, group):
    """The amount a price was worked out for when the list does not say it: "Bananas, 6" is about 900 g."""
    kind, value = need
    if kind == "weight" or product["unit"] not in BASE:
        return None
    if kind == "count":
        return format_amount(value * (group.piece if group and group.piece else 1000), "g") if product["loose"] else None
    return format_amount(group.usual, "ml" if product["unit"] in ("l", "ml") else "g") if group else "1 kg" if product["loose"] else None


def match(name, amount, choice):
    """What an item means: the family's choice for its name, else its group. (group id, product id)"""
    if choice is not None:
        return choice.get("group"), choice.get("product")
    group = guess_group(name)
    if group is None or (group.piece and wanted(amount)[0] == "spoon"):
        return None, None  # "2 tbsp paprika" is the spice, not the vegetable
    if fold((parse_amount(amount) or (0, ""))[1]) in TINS and group.id not in TINNED:
        return None, None  # a tin of lentils is not the bag of dry ones
    return group.id, None


def price_item(store, shops, name, amount, choice):
    """{shop: {cost, product...}} for one item: the cheapest way to buy it at each branch."""
    group_id, product_id = match(name, amount, choice)
    group = GROUPS.get(group_id) if group_id else None
    products = store.product(shops, product_id) if product_id else store.group(shops, group_id) if group else []
    best, need = {}, wanted(amount, group)
    for product in products:
        total = cost(product, need, group)
        if total is None:
            continue
        total = round(total)
        if product["shop"] not in best or total < best[product["shop"]]["cost"]:
            best[product["shop"]] = {"cost": total, "product": product["id"], "name": product["name"], "unit_price": round(product["unit_price"], 1),
                                     "unit": product["unit"], "for": assumed(product, need, group), "picture": bool(product["picture"])}
    return best


def plan(shops, priced):
    """Totals for each shop and the best pair. priced is {item id: {shop: cost}}; items without any price stay out.

    A shop that lacks something says so, and shops that have more of the list come first, so a short list never looks
    like a cheap one."""
    known = {id: costs for id, costs in priced.items() if costs}
    singles = []
    for shop in shops:
        missing = [id for id, costs in known.items() if shop not in costs]
        singles.append({"shop": shop, "total": sum(costs[shop] for costs in known.values() if shop in costs), "missing": missing})
    singles.sort(key=lambda entry: (len(entry["missing"]), entry["total"]))
    pair = None
    if singles and known:
        for a, b in combinations([entry["shop"] for entry in singles], 2):
            parts = {id: {shop: costs[shop] for shop in (a, b) if shop in costs} for id, costs in known.items()}
            missing = [id for id, costs in parts.items() if not costs]
            total = sum(min(costs.values()) for costs in parts.values() if costs)
            if pair is None or (len(missing), total) < (len(pair["missing"]), pair["total"]):
                # The first shop keeps everything that costs the same at both, so the second trip stays short.
                counts = {shop: sum(1 for costs in parts.values() if costs and costs.get(shop, math.inf) == min(costs.values())) for shop in (a, b)}
                main, second = (a, b) if counts[a] >= counts[b] else (b, a)
                at = {id: second if costs.get(second, math.inf) < costs.get(main, math.inf) else main for id, costs in parts.items() if costs}
                pair = {"shops": [main, second], "total": total, "missing": missing, "at": at}
        best = singles[0]
        if pair and (second_items := [id for id, shop in pair["at"].items() if shop == pair["shops"][1]]):
            fuller = len(pair["missing"]) < len(best["missing"])
            pair["saves"] = 0 if fuller else best["total"] - pair["total"]
            pair["second"] = second_items
            if not fuller and pair["saves"] <= 0:
                pair = None
        else:
            pair = None
    return singles, pair


class Refresher:
    """Reads prices in the background: once a day, and at once for a branch the family has just chosen."""

    def __init__(self, store, chosen, fetch=fetch_json, pause=PAUSE):
        self.store, self.chosen, self.fetch, self.pause = store, chosen, fetch, pause
        self.wake, self.thread, self.lock, self.categories = threading.Event(), None, threading.Lock(), None
        self.failed = False
        self.later = {}  # a branch that listed nothing today: when to ask it again

    def due(self, now=None):
        now, fetched = now or time.time(), self.store.fetched()
        borrowed = self.store.borrowed()
        shops = [shop for shop in dict.fromkeys(self.chosen()) if (now - fetched.get(shop, 0) > MAX_AGE or shop in borrowed) and now >= self.later.get(shop, 0)]
        return sorted(shops, key=lambda shop: shop in fetched)  # one without any prices first

    def keep(self, shop, rows):
        """Saves what a branch listed. One that is closed today lists nothing or next to nothing, so its last prices stay
        with their date, for two weeks at most, and it is asked again in a few hours."""
        held, at = self.store.held(shop)
        if rows and len(rows) * 3 >= held:
            self.later.pop(shop, None)
        else:
            self.later[shop] = time.time() + AGAIN
            log.info("A shop listed %s products after %s; the last prices stay", len(rows), held)
            if time.time() - at < KEEP:
                return
        self.store.save_products(shop, rows)

    def load_branches(self):
        if time.time() - self.store.fetched().get("branches", 0) > 7 * DAY:
            self.store.save_branches(self.fetch("shops")["shops"], self.fetch("chain-stores")["chainStores"])

    def run_once(self):
        """Reads every branch that is due. A failure keeps the prices already here."""
        self.failed, tried = False, set()
        while shop := next((shop for shop in self.due() if shop not in tried), None):  # one that was chosen meanwhile does not wait for the rest
            tried.add(shop)
            try:
                if self.categories is None:
                    # What most lists hold comes first, so a branch read for the first time soon has something to show.
                    self.categories = sorted(set(leaf_categories(self.fetch("categories"))), key=lambda id: (BASICS.index(id) if id in BASICS else len(BASICS), id))
                partly = None if self.store.held(shop)[0] else lambda rows, shop=shop: self.store.add_products(shop, rows)
                self.keep(shop, read_branch(self.fetch, shop, self.categories, self.pause, partly))
            except (OSError, ValueError, KeyError, TypeError, sqlite3.Error):
                log.exception("Shop prices could not be read")
                self.failed = True

    def start(self):
        """Starts the daily reading the first time a branch is chosen; a server without chosen shops asks nothing."""
        with self.lock:
            if self.thread is None:
                self.thread = threading.Thread(target=self._loop, name="grocery-prices", daemon=True)
                self.thread.start()
        self.wake.set()

    def _loop(self):
        while True:
            self.wake.clear()
            self.run_once()
            self.wake.wait(RETRY)
