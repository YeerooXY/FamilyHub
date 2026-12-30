"""The family's favourite products, what they cost less today, and the shops someone saw them in (28 Dec 2026).
It lives with the shopping list, so it is in the backup."""
from collections import Counter
import re
import time

from .groceries_aisles import fold
from .grocery_groups import GROUPS
from .grocery_own import OTHER
from .grocery_shelves import SHELF_OF, WORDS, once, same

MAX_LIKED, MAX_SOLD, SIMILAR, SHOWN = 200, 2000, 3, 20
KINDS = 3  # a word on more kinds of food than this is a brand, such as a shop's own
RARE = .012  # a word in more names than this says too little: "szeletelt", "sajt"


def words(name):
    return {word for word in re.split(r"[^a-z]+", fold(name)) if len(word) > 3}


FOOD_WORDS = {word for names in WORDS.values() for name in names for word in words(name)}  # "trappista" says what it is, on whatever kind


class Favourites:
    def __init__(self, groceries, prices, own):
        self.groceries, self.prices, self.own = groceries, prices, own
        with groceries.connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS liked_products (id TEXT PRIMARY KEY, by_user TEXT NOT NULL, at INTEGER NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS sold_here (chain TEXT NOT NULL, id TEXT NOT NULL, by_user TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (chain, id))")

    def _rows(self, statement, *values):
        with self.groceries.lock, self.groceries.connect() as db:
            return db.execute(statement, values).fetchall()

    def _set(self, table, keys, on, user, most):
        """Adds or removes one row. False when the table is full."""
        where = " AND ".join(f"{key} = ?" for key in keys)
        with self.groceries.lock, self.groceries.connect() as db:
            if not on:
                db.execute(f"DELETE FROM {table} WHERE {where}", list(keys.values()))
            elif not db.execute(f"SELECT 1 FROM {table} WHERE {where}", list(keys.values())).fetchone():
                if db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] >= most:
                    return False
                db.execute(f"INSERT INTO {table} VALUES ({', '.join('?' * (len(keys) + 2))})", [*keys.values(), user, int(time.time())])
            return True

    def like(self, id, on, user):
        return self._set("liked_products", {"id": id}, on, user, MAX_LIKED)

    def sell(self, chain, id, on, user):
        return self._set("sold_here", {"chain": chain, "id": id}, on, user, MAX_SOLD)

    def liked(self):
        return [row[0] for row in self._rows("SELECT id FROM liked_products ORDER BY at DESC, id")]

    def sold_at(self, id):
        """The chains where someone saw this product."""
        return {row[0] for row in self._rows("SELECT chain FROM sold_here WHERE id = ?", id)}

    def wanted(self):
        """What the family cares about most: its favourites, what it marked at a shop and what is on the list."""
        return list(dict.fromkeys([*self.liked(), *[row[0] for row in self._rows("SELECT id FROM sold_here ORDER BY at DESC")]]))

    def named(self, paid, ids):
        """These products as any shop lists them, or as the family knows them, in this order."""
        found = paid.anywhere(ids) if ids else {}
        return [product for product in (found.get(id) or self.own.find(id) for id in ids) if product]

    def marked(self, paid, shop, products):
        """What someone saw at this shop that its own list lacks, with where the price is from."""
        here = {product["id"] for product in products}
        ids = [row[0] for row in self._rows("SELECT id FROM sold_here WHERE chain = ? ORDER BY at DESC", shop["chain"]) if row[0] not in here]
        return [elsewhere(product, shop["chain"]) for product in self.named(paid, ids)]

    def shelf(self, paid, shop, products):
        """The favourites, as this shop sells them or else as another does."""
        here = {product["id"]: product for product in products}
        return [here.get(product["id"]) or elsewhere(product, shop["chain"]) for product in self.named(paid, self.liked())]

    def on_offer(self, paid, shops, chain, bought):
        """What costs less today of the favourites and of what the family often buys, at any of its shops, then products like them.
        bought is a list of (kind, product) as the shopping list means them. Every product once, where it is cheapest."""
        pool = [product for shop in shops for product in paid.all(shop)]
        pool += [product for product in self.prices.catalogue() if not product["seen"]]  # an offer read days ago may be over
        cheapest, least = {}, {}
        for product in pool:
            for key in (product["id"], same(product)):
                least[key] = min(product["price"], least.get(key, product["price"]))
        for product in once(pool, self.liked()):
            if product["price"] > min(least[product["id"]], least[same(product)]):
                continue  # another shop asks less for it without an offer
            if product["was"] and product["price"] < product["was"] and (product["id"] not in cheapest or product["price"] < cheapest[product["id"]]["price"]):
                cheapest[product["id"]] = product
        if not cheapest:
            return []
        offers = sorted(cheapest.values(), key=lambda product: product["price"] / product["was"])
        said = {product["id"]: words(product["name"]) for product in offers}
        names = {product["id"]: (product["category"], words(product["name"])) for product in pool}
        often = Counter(word for _, spoken in names.values() for word in spoken)
        kinds = Counter(word for word, _ in {(word, kind) for kind, spoken in names.values() for word in spoken})
        rare = max(3, RARE * len(names))
        wanted = [(product["id"], product["category"], {word for word in words(product["name"]) if often[word] <= rare and (kinds[word] <= KINDS or word in FOOD_WORDS)})
                  for product in self.named(paid, list(dict.fromkeys([*self.liked(), *[product for _, product in bought if product]])))]
        wanted += [(None, kind, set()) for kind, product in bought if kind and not product]
        exact, alike = [cheapest[id] for id, *_ in wanted if id in cheapest], []
        for _, kind, meant in wanted:
            like = [product for product in offers if kind in GROUPS and product["category"] == kind
                    or meant & said[product["id"]] and (OTHER in (kind, product["category"]) or SHELF_OF.get(product["category"]) == SHELF_OF.get(kind))]
            alike += like[:SIMILAR]
        found = list({product["id"]: product for product in [*exact, *alike]}.values())[:SHOWN]
        return [elsewhere(product, chain) for product in found]


def elsewhere(product, chain):
    """The product with the shop its price is from, when that is not the one on the screen."""
    return product if product["chain"] == chain or product["price"] is None else {**product, "at": product["chain"]}
