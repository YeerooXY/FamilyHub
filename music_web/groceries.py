"""The family's shopping list (17 Dec 2026).

One list for the whole family: every item records who added it, sorts into a shop aisle, and an item added twice
merges its amounts. A move to another aisle is remembered for that item's name. A revision number lets a device that
already has the latest list skip the download. Recipes are in recipe_book.py and share this database."""
from contextlib import contextmanager
import json
import sqlite3
import threading
import time
import uuid

from flask import g, jsonify, request

from . import grocery_bills, grocery_price_routes, grocery_trips, phone_notices, recipe_routes
from .groceries_aisles import AISLES, add_amounts, fold, guess_aisle
from .recipe_book import text
from .state import state_path

MAX_ITEMS = 500
ID_LENGTH = 32
COLUMNS = "id, name, amount, aisle, added_by, done, created, done_at, done_by"


class GroceryStore:
    def __init__(self, path):
        self.path, self.lock = path, threading.Lock()
        with self.connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, name TEXT NOT NULL, amount TEXT NOT NULL, aisle TEXT NOT NULL, "
                       "added_by TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, done_at INTEGER)")
            db.execute("CREATE TABLE IF NOT EXISTS purchases (name TEXT PRIMARY KEY COLLATE NOCASE, times INTEGER NOT NULL)")
            db.execute("""CREATE TRIGGER IF NOT EXISTS record_purchase AFTER DELETE ON items
                          WHEN OLD.done = 1 BEGIN
                          INSERT INTO purchases VALUES (OLD.name, 1)
                          ON CONFLICT(name) DO UPDATE SET times = times + 1;
                          END""")
            db.execute("CREATE TABLE IF NOT EXISTS aisle_memory (name TEXT PRIMARY KEY, aisle TEXT NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS revision (id INTEGER PRIMARY KEY CHECK (id = 0), value INTEGER NOT NULL)")
            db.execute("INSERT OR IGNORE INTO revision VALUES (0, 0)")
            if "done_by" not in {row[1] for row in db.execute("PRAGMA table_info(items)")}:  # who put it in the basket, 27 Dec 2026
                db.execute("ALTER TABLE items ADD COLUMN done_by TEXT")

    def bought(self, limit=8):
        """What the family buys, the most frequent first."""
        with self.lock, self.connect() as db:
            return [row[0] for row in db.execute("SELECT name FROM purchases ORDER BY times DESC, name LIMIT ?", (limit,))]

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=10)
        try:
            with db:
                yield db
        finally:
            db.close()

    @staticmethod
    def _bump(db):
        db.execute("UPDATE revision SET value = value + 1")
        return db.execute("SELECT value FROM revision").fetchone()[0]

    @staticmethod
    def _revision(db):
        return db.execute("SELECT value FROM revision").fetchone()[0]

    @staticmethod
    def _item(row):
        id, name, amount, aisle, added_by, done, created, done_at, done_by = row
        return {"id": id, "name": name, "amount": amount, "aisle": aisle, "added_by": added_by, "done": bool(done), "created": created, "done_at": done_at, "done_by": done_by}

    def revision(self):
        with self.lock, self.connect() as db:
            return self._revision(db)

    def items(self):
        with self.lock, self.connect() as db:
            rows = db.execute(f"SELECT {COLUMNS} FROM items ORDER BY created, id").fetchall()
            return self._revision(db), [self._item(row) for row in rows]

    def _add(self, db, name, amount, owner, now):
        """Adds one item or merges it into the same item still to buy. Returns the item, or None when the list is full."""
        key = fold(name)
        for row in db.execute(f"SELECT {COLUMNS} FROM items WHERE done = 0").fetchall():
            if fold(row[1]) == key:
                merged = add_amounts(row[2], amount)
                db.execute("UPDATE items SET amount = ? WHERE id = ?", (merged, row[0]))
                return self._item((*row[:2], merged, *row[3:]))
        if db.execute("SELECT COUNT(*) FROM items").fetchone()[0] >= MAX_ITEMS:
            return None
        remembered = db.execute("SELECT aisle FROM aisle_memory WHERE name = ?", (key,)).fetchone()
        aisle = remembered[0] if remembered else guess_aisle(name)
        row = (uuid.uuid4().hex, name, amount, aisle, owner, 0, now, None, None)
        db.execute(f"INSERT INTO items ({COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", row)
        return self._item(row)

    def add(self, name, amount, owner):
        with self.lock, self.connect() as db:
            item = self._add(db, name, amount, owner, int(time.time() * 1000))
            return (self._bump(db) if item else self._revision(db)), item

    def set_product(self, product, name, amount, aisle, owner):
        """Puts a product from the Shop screen on the list with this amount, or takes it off when amount is None.

        Its name on the list then means exactly this product, for the prices too. Returns (revision, item or None)."""
        with self.lock, self.connect() as db:
            meant = {key: json.loads(data).get("product") for key, data in db.execute("SELECT name, data FROM price_choices")}
            rows = db.execute(f"SELECT {COLUMNS} FROM items WHERE done = 0 ORDER BY created, id").fetchall()
            same = [row for row in rows if meant.get(fold(row[1])) == product]
            if amount is None:
                db.executemany("DELETE FROM items WHERE id = ?", [(row[0],) for row in same])
                return (self._bump(db) if same else self._revision(db)), None
            if same:  # an item typed by hand that means this product counts too; two of them become one
                db.execute("UPDATE items SET amount = ? WHERE id = ?", (amount, same[0][0]))
                db.executemany("DELETE FROM items WHERE id = ?", [(row[0],) for row in same[1:]])
                return self._bump(db), self._item((*same[0][:2], amount, *same[0][3:]))
            if db.execute("SELECT COUNT(*) FROM items").fetchone()[0] >= MAX_ITEMS:
                return self._revision(db), None
            taken, plain, number = {fold(row[1]) for row in rows}, name, 1
            while fold(name) in taken:  # two products of one name, both on the list
                number += 1
                name = f"{plain[:74]} ({number})"
            db.execute("INSERT OR REPLACE INTO price_choices VALUES (?, ?)", (fold(name), json.dumps({"product": product})))
            remembered = db.execute("SELECT aisle FROM aisle_memory WHERE name = ?", (fold(name),)).fetchone()
            row = (uuid.uuid4().hex, name, amount, remembered[0] if remembered else aisle, owner, 0, int(time.time() * 1000), None, None)
            db.execute(f"INSERT INTO items ({COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", row)
            return self._bump(db), self._item(row)

    def update(self, item_id, changes, user):
        with self.lock, self.connect() as db:
            row = db.execute(f"SELECT {COLUMNS} FROM items WHERE id = ?", (item_id,)).fetchone()
            if row is None:
                return None, None
            item = self._item(row)
            if "done" in changes:
                # The same tick sent twice, after a lost answer in the shop, keeps the first one's time and person.
                if changes["done"] != item["done"]:
                    item["done_at"], item["done_by"] = (int(time.time() * 1000), user) if changes["done"] else (None, None)
                item["done"] = changes["done"]
            if "aisle" in changes:
                item["aisle"] = changes["aisle"]
                db.execute("INSERT OR REPLACE INTO aisle_memory VALUES (?, ?)", (fold(item["name"]), item["aisle"]))
            for key in ("name", "amount"):
                if key in changes:
                    item[key] = changes[key]
            db.execute("UPDATE items SET name = ?, amount = ?, aisle = ?, done = ?, done_at = ?, done_by = ? WHERE id = ?",
                       (item["name"], item["amount"], item["aisle"], int(item["done"]), item["done_at"], item["done_by"], item_id))
            return self._bump(db), item

    def delete(self, item_id):
        with self.lock, self.connect() as db:
            if db.execute("DELETE FROM items WHERE id = ?", (item_id,)).rowcount == 0:
                return None
            return self._bump(db)

    def clear_done(self):
        with self.lock, self.connect() as db:
            removed = db.execute("DELETE FROM items WHERE done = 1").rowcount
            return (self._bump(db) if removed else self._revision(db)), removed


def register(app, cfg, require_family, body, api_error, resources=None, profile_names=dict):
    store = GroceryStore(state_path(cfg, ".groceries.sqlite3"))
    app.extensions["grocery_store"] = store

    def fresh(response):
        response.cache_control.no_store = True
        return response

    def item_id(value):
        if len(value) != ID_LENGTH or not value.isalnum():
            raise api_error("Invalid item id.")
        return value

    @app.get("/api/groceries")
    def groceries_list():
        require_family()
        since = request.args.get("since", type=int)
        if since is not None and since == store.revision():
            return fresh(jsonify(revision=since, changed=False))
        revision, items = store.items()
        return fresh(jsonify(revision=revision, changed=True, items=prices.mark(items), usual=store.bought(), aisles=list(AISLES), **trips.state()))

    @app.post("/api/groceries/items")
    def groceries_add():
        require_family()
        data = body(limit=1024)
        name, amount = text(data.get("name"), 80), text(data.get("amount", ""), 30, required=False)
        if name is None or amount is None:
            raise api_error("Write the item's name, up to 80 letters.")
        revision, item = store.add(name, amount, g.user)
        if item is None:
            raise api_error("The list is full. Clear the items in the basket first.", 409)
        return fresh(jsonify(revision=revision, item=prices.mark([item])[0])), 201

    @app.patch("/api/groceries/items/<raw_id>")
    def groceries_update(raw_id):
        require_family()
        data = body(limit=1024)
        if not data or set(data) - {"done", "aisle", "name", "amount"}:
            raise api_error("Invalid change.")
        changes = {}
        if "done" in data:
            if type(data["done"]) is not bool:
                raise api_error("Invalid change.")
            changes["done"] = data["done"]
        if "aisle" in data:
            if data["aisle"] not in AISLES:
                raise api_error("Unknown aisle.")
            changes["aisle"] = data["aisle"]
        if "name" in data:
            changes["name"] = text(data["name"], 80)
        if "amount" in data:
            changes["amount"] = text(data["amount"], 30, required=False)
        if any(value is None for value in changes.values()):
            raise api_error("Invalid change.")
        revision, item = store.update(item_id(raw_id), changes, g.user)
        if item is None:
            raise api_error("This item is no longer on the list.", 404)
        return fresh(jsonify(revision=revision, item=prices.mark([item])[0]))

    @app.delete("/api/groceries/items/<raw_id>")
    def groceries_delete(raw_id):
        require_family()
        revision = store.delete(item_id(raw_id))
        if revision is None:
            raise api_error("This item is no longer on the list.", 404)
        return fresh(jsonify(revision=revision))

    @app.post("/api/groceries/clear")
    def groceries_clear():
        require_family()
        revision, removed = store.clear_done()
        return fresh(jsonify(revision=revision, removed=removed))

    phones = phone_notices.register(app, cfg, store, require_family, body, api_error, fresh)
    trips = grocery_trips.register(app, store, profile_names, phones, require_family, api_error, fresh)
    grocery_bills.register(app, store, require_family, body, api_error, fresh, item_id)
    prices = grocery_price_routes.register(app, cfg, store, resources, require_family, body, api_error, fresh, item_id)
    recipe_routes.register(app, cfg, store, prices, resources, require_family, body, api_error, fresh, item_id)
    return store
