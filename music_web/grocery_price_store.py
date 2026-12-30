"""The price cache (28 Dec 2026): what each branch sells by the price tracker, with the prices from the shops' own sites and
those the family entered laid over it.

The tracker's rows are per branch and are written anew every night. A shop's site has one price list for the whole
country, so its rows are per chain, each with the days it holds for. A price someone in the family typed stands where
nothing else is known, and in place of a price they reported as wrong until the shop's own changes."""
from contextlib import contextmanager
import math
import sqlite3
import threading
import time

from .groceries_aisles import fold

DAY = 24 * 3600
CHAINS = ("Aldi", "Auchan", "Lidl", "Penny", "Spar", "Tesco")
FIELDS = "id, category, name, search, pack, unit, loose, price, unit_price, picture, was, card"
OVER = "chain, origin, start, stop, seen, instead"
# A branch near someone is read for three days after they last looked, the twelve latest at most.
VISIT, VISITS = 3 * DAY, 12
ONE_PRICE = {"Aldi", "Lidl", "Penny"}
CARDS = {"Lidl": "Lidl Plus", "Penny": "PENNY Kártya", "Tesco": "Clubcard"}
# The tracker lists nothing at all for some branches. The nearest one with prices, of so many within so many metres, stands in for them.
BARE, STAND_INS, REACH = 14 * DAY, 8, 30_000
GONE = 90 * DAY  # a product that left a shop's site keeps its last price for so long
PLAIN = "fresh-"  # the id of a kind of fruit or vegetable as such, "fresh-1001", which no shop's list has


def day_of(at=None):
    return time.strftime("%Y-%m-%d", time.localtime(at))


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
            db.execute("CREATE TABLE IF NOT EXISTS bare (shop TEXT PRIMARY KEY, at REAL NOT NULL)")
            if "picture" not in {row[1] for row in db.execute("PRAGMA table_info(products)")}:  # 27 Dec 2026: read again for them, with the prices kept
                db.execute("ALTER TABLE products ADD COLUMN picture TEXT NOT NULL DEFAULT ''")
                db.execute("ALTER TABLE products ADD COLUMN was REAL")
                db.execute("INSERT OR IGNORE INTO borrowed SELECT name FROM fetched WHERE name != 'branches'")
            if "card" not in {row[1] for row in db.execute("PRAGMA table_info(products)")}:  # 28 Dec 2026
                db.execute("ALTER TABLE products ADD COLUMN card REAL")
            db.execute("CREATE TABLE IF NOT EXISTS over (chain TEXT NOT NULL, origin TEXT NOT NULL, start TEXT NOT NULL, stop TEXT NOT NULL, seen INTEGER NOT NULL, instead REAL, "
                       "id TEXT NOT NULL, category INTEGER NOT NULL, name TEXT NOT NULL, search TEXT NOT NULL, pack REAL NOT NULL, unit TEXT NOT NULL, loose INTEGER NOT NULL, "
                       "price REAL NOT NULL, unit_price REAL NOT NULL, picture TEXT NOT NULL, was REAL, card REAL, PRIMARY KEY (chain, id, origin, start))")
            db.execute("CREATE INDEX IF NOT EXISTS over_by_group ON over (chain, category)")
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

    def bare(self):
        """The branches that listed nothing when they were last asked."""
        with self.lock, self.connect() as db:
            return {row[0] for row in db.execute("SELECT shop FROM bare WHERE at > ?", (time.time() - BARE,))}

    def instead(self, ids):
        """The same branches, with the nearest one of its chain in place of each that lists nothing."""
        bare = self.bare()
        return list(dict.fromkeys(self._stand_in(id, bare) if id in bare else id for id in ids))

    def _stand_in(self, id, bare):
        with self.lock, self.connect() as db:
            place = db.execute("SELECT lat, lon FROM coordinates WHERE id = ? AND lat IS NOT NULL AND lon IS NOT NULL", (id,)).fetchone()
            chain = {row[0] for row in db.execute("SELECT id FROM branches WHERE chain = (SELECT chain FROM branches WHERE id = ?)", (id,))}
        near = [other for distance, other in self.nearby(*place) if other in chain and distance <= REACH] if place else []
        return next((other for other in near[:STAND_INS + 1] if other not in bare), id)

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
            db.execute("DELETE FROM bare WHERE shop = ?", (shop,))
            self._insert(db, shop, rows)
            if not rows:
                db.execute("INSERT INTO bare VALUES (?, ?)", (shop, time.time()))
            else:
                db.execute("INSERT INTO fetched VALUES (?, ?)", (shop, int(time.time())))

    @staticmethod
    def _insert(db, shop, rows):
        db.executemany(f"INSERT OR REPLACE INTO products (shop, {FIELDS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [(shop, *row) for row in rows])

    def add_products(self, shop, rows):
        """The first part of a branch that is being read for the first time; its prices count once all of it is here."""
        with self.lock, self.connect() as db:
            self._insert(db, shop, rows)

    @staticmethod
    def _product(row):
        return dict(zip(("shop", "chain", *FIELDS.split(", ")), row)) | {"until": None, "ends": None, "seen": None, "family": False}

    # ---- prices from the shops' sites and from the family ----

    def save_over(self, chain, origin, rows):
        """Adds rows of (start, stop, instead, *FIELDS). One with the same product and first day is replaced."""
        now = int(time.time())
        with self.lock, self.connect() as db:
            db.executemany(f"INSERT OR REPLACE INTO over ({OVER}, {FIELDS}) VALUES (?, ?, ?, ?, ?, ?, {', '.join('?' * len(FIELDS.split(', ')))})",
                           [(chain, origin, start, stop, now, instead, *row) for start, stop, instead, *row in rows])
            if origin == "site":
                # Of the days gone by only the latest price of each product is of use.
                db.execute("DELETE FROM over WHERE origin = 'site' AND (seen < ? OR EXISTS (SELECT 1 FROM over newer WHERE newer.chain = over.chain AND newer.id = over.id "
                           "AND newer.origin = 'site' AND newer.start > over.start AND newer.start <= ?))", (now - GONE, day_of()))
                db.execute("INSERT OR REPLACE INTO fetched VALUES (?, ?)", (f"site {chain}", now))
            elif origin == "catalogue":
                db.execute("DELETE FROM over WHERE origin = 'catalogue' AND seen < ?", (now - GONE,))

    def note(self, name, at):
        """Remembers a time under a name of its own beside those of the shops' readings."""
        with self.lock, self.connect() as db:
            db.execute("INSERT OR REPLACE INTO fetched VALUES (?, ?)", (name, int(at)))

    def replace_family(self, rows):
        """All prices the family entered, as (chain, at, instead, *FIELDS). They are kept with the shopping list; this is a copy."""
        with self.lock, self.connect() as db:
            db.execute("DELETE FROM over WHERE origin = 'family'")
            db.executemany(f"INSERT OR REPLACE INTO over ({OVER}, {FIELDS}) VALUES (?, 'family', '', '', ?, ?, {', '.join('?' * len(FIELDS.split(', ')))})", rows)
            db.execute("UPDATE over SET picture = COALESCE((SELECT picture FROM over other WHERE other.id = over.id AND other.picture != '' LIMIT 1), '') WHERE origin = 'family'")

    def kinds_elsewhere(self):
        """The kinds of products that the catalogue of another shop has."""
        with self.lock, self.connect() as db:
            return {row[0] for row in db.execute("SELECT DISTINCT category FROM over WHERE origin = 'catalogue'")}

    def catalogue(self, id=None):
        """All of the catalogue, or its one product with this number."""
        with self.lock, self.connect() as db:
            rows = db.execute(f"SELECT '', chain, {FIELDS}, seen FROM over WHERE origin = 'catalogue' AND (? IS NULL OR id = ?)", (id, id)).fetchall()
        return [self._dated(self._product(row[:-1]) | {"seen": row[-1]}) for row in rows]

    def elsewhere(self, text="", category=None, limit=400):
        """The catalogue's products for typed words or of one kind, with the price at that shop."""
        words = [word.replace("%", "").replace("_", "") for word in fold(text).split()]
        if not words and category is None:
            return []
        where = " AND ".join([*["search LIKE ?"] * len(words), *["category = ?"] * (category is not None)])
        with self.lock, self.connect() as db:
            rows = db.execute(f"SELECT '', chain, {FIELDS}, seen FROM over WHERE origin = 'catalogue' AND {where} ORDER BY price LIMIT ?",
                              [*[f"%{word}%" for word in words], *([category] if category is not None else []), limit]).fetchall()
        return [self._dated(self._product(row[:-1]) | {"seen": row[-1]}) for row in rows]

    @staticmethod
    def _dated(product):
        """Says when a price was read once that is a few days ago."""
        return {**product, "seen": product["seen"] if time.time() - product["seen"] > 3 * DAY else None}

    def tracked(self, chain):
        """What the tracker lists for a chain, each product once, to find a site's product among them."""
        with self.lock, self.connect() as db:
            rows = db.execute(f"SELECT '', '', {FIELDS} FROM products WHERE shop IN (SELECT id FROM branches WHERE chain = ?) GROUP BY id", (chain,)).fetchall()
        return [self._product(row) for row in rows]

    @staticmethod
    def _settle(listed, over, today):
        """The one price that holds today, from the tracker's row (or None) and the rows laid over it. None when it is not sold yet."""
        family = next((row for row in over if row["origin"] == "family"), None)
        site = max((row for row in over if row["origin"] == "site" and row["start"] <= today), key=lambda row: row["start"], default=None)
        found = listed or next((PriceStore._dated(row) for row in over if row["origin"] == "catalogue"), None)
        if site and (not site["stop"] or site["stop"] >= today):
            found = {**site, "until": site["stop"] or None if site["was"] else None, "ends": site["stop"] or None, "seen": site["seen"] if time.time() - site["seen"] > 3 * DAY else None}
        elif site and not found:  # the offer is over and the site says no more: its usual price, with the day it was seen
            usual = site["was"] or site["price"]
            found = {**site, "price": usual, "unit_price": site["unit_price"] * usual / site["price"], "was": None, "card": None}
        if family and (not found or found["price"] == family["instead"]):
            found = {**family, "picture": family["picture"] or (found or {}).get("picture", "")}
        return found and {key: value for key, value in found.items() if key not in ("origin", "start", "stop", "instead")}

    # ---- questions ----

    def all(self, shop):
        return self._select([shop], "1", [], 20000)

    def anywhere(self, ids):
        """{id: product} as any branch lists it, for a product that the shops at hand may not sell."""
        ids = list(ids)
        with self.lock, self.connect() as db:
            shops = [row[0] for row in db.execute(f"SELECT shop FROM products WHERE id IN ({','.join('?' * len(ids))}) GROUP BY shop", ids)]
            shops += [row[0] for row in db.execute(f"SELECT branches.id FROM over JOIN branches USING (chain) WHERE over.id IN ({','.join('?' * len(ids))}) GROUP BY chain", ids)]
        return {product["id"]: product for product in self._select(list(dict.fromkeys(shops)), f"id IN ({','.join('?' * len(ids))})", ids, 20000)}

    def drop_picture(self, id):
        with self.lock, self.connect() as db:
            db.execute("UPDATE products SET picture = '' WHERE id = ?", (id,))
            db.execute("UPDATE over SET picture = '' WHERE id = ?", (id,))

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
        marks, today = ",".join("?" * len(shops)), day_of()
        with self.lock, self.connect() as db:
            rows = db.execute(f"SELECT shop, chain, {', '.join('products.' + field for field in FIELDS.split(', '))} FROM products LEFT JOIN branches ON branches.id = shop "
                              f"WHERE shop IN ({marks}) AND {where.replace('id ', 'products.id ').replace('search ', 'products.search ')}", [*shops, *values]).fetchall()
            names = {id: chain for id, chain in db.execute(f"SELECT id, chain FROM branches WHERE id IN ({marks})", shops)}
            over = db.execute(f"SELECT {OVER}, {FIELDS} FROM over WHERE chain IN ({','.join('?' * len(names))}) AND {where}", [*names.values(), *values]).fetchall()
        listed, laid = {(row[0], row[2]): self._product(row) for row in rows}, {}
        for row in over:
            entry = dict(zip([*OVER.split(", "), *FIELDS.split(", ")], row))
            laid.setdefault((entry["chain"], entry["id"]), []).append(entry | {"until": None, "ends": None, "family": entry["origin"] == "family"})
        for shop, chain in names.items():
            for id in [id for named, id in laid if named == chain]:
                found = self._settle(listed.get((shop, id)), laid[chain, id], today)
                if found:
                    listed[shop, id] = {**found, "shop": shop, "chain": chain}
        return sorted(listed.values(), key=lambda product: product["price"])[:limit]


class CardPrices:
    """The price cache as someone with these loyalty cards pays: the same questions, with the card's price where there is one."""

    def __init__(self, store, cards):
        self.store, self.cards = store, cards

    def _pay(self, product):
        card = CARDS.get(product["chain"])
        if not product["card"] or card not in self.cards or product["card"] >= product["price"]:
            return product
        return {**product, "price": product["card"], "unit_price": product["unit_price"] * product["card"] / product["price"],
                "was": product["was"] or product["price"], "with": card, "until": product["ends"]}

    def all(self, shop):
        return [self._pay(product) for product in self.store.all(shop)]

    def anywhere(self, ids):
        return {id: self._pay(product) for id, product in self.store.anywhere(ids).items()}

    def group(self, shops, category):
        return [self._pay(product) for product in self.store.group(shops, category)]

    def product(self, shops, id):
        return [self._pay(product) for product in self.store.product(shops, id)]

    def search(self, shops, text, limit=30):
        return [self._pay(product) for product in self.store.search(shops, text, limit)]
