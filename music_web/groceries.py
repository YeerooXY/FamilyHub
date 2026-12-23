"""The family's shopping list and saved recipes (17 Dec 2026).

One list for the whole family: every item records who added it, sorts into a shop aisle, and an item added twice
merges its amounts. A move to another aisle is remembered for that item's name. Recipes are shared too; adding one
puts its ingredients on the list, scaled to the portions asked for. A revision number lets a device that already has
the latest list skip the download."""
from contextlib import contextmanager
import json
import sqlite3
import threading
import time
import uuid

from flask import g, jsonify, request

from . import grocery_price_routes
from .groceries_aisles import AISLES, add_amounts, fold, guess_aisle, scale_amount
from .state import state_path

MAX_ITEMS, MAX_RECIPES, MAX_INGREDIENTS = 500, 500, 60
ID_LENGTH = 32


def _text(value, limit, required=True):
    if not isinstance(value, str):
        return None if required or value is not None else ""
    value = " ".join(value.split())
    if (required and not value) or len(value) > limit:
        return None
    return value


def clean_ingredients(value):
    if not isinstance(value, list) or len(value) > MAX_INGREDIENTS:
        return None
    cleaned = []
    for entry in value:
        if not isinstance(entry, dict) or set(entry) - {"name", "amount"}:
            return None
        name, amount = _text(entry.get("name"), 80), _text(entry.get("amount"), 30, required=False)
        if name is None or amount is None:
            return None
        cleaned.append({"name": name, "amount": amount})
    return cleaned


def clean_recipe(data):
    title = _text(data.get("title"), 100)
    portions = data.get("portions")
    ingredients = clean_ingredients(data.get("ingredients"))
    notes = data.get("notes", "")
    if title is None or type(portions) is not int or not 1 <= portions <= 50 or ingredients is None:
        return None
    if not isinstance(notes, str) or len(notes) > 4000:
        return None
    return {"title": title, "portions": portions, "ingredients": ingredients, "notes": notes.strip()}


class GroceryStore:
    def __init__(self, path):
        self.path, self.lock = path, threading.Lock()
        with self.connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, name TEXT NOT NULL, amount TEXT NOT NULL, aisle TEXT NOT NULL, "
                       "added_by TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, done_at INTEGER)")
            db.execute("CREATE TABLE IF NOT EXISTS recipes (id TEXT PRIMARY KEY, data TEXT NOT NULL, created_by TEXT NOT NULL, updated INTEGER NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS aisle_memory (name TEXT PRIMARY KEY, aisle TEXT NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS revision (id INTEGER PRIMARY KEY CHECK (id = 0), value INTEGER NOT NULL)")
            db.execute("INSERT OR IGNORE INTO revision VALUES (0, 0)")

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
        id, name, amount, aisle, added_by, done, created, done_at = row
        return {"id": id, "name": name, "amount": amount, "aisle": aisle, "added_by": added_by, "done": bool(done), "created": created, "done_at": done_at}

    def revision(self):
        with self.lock, self.connect() as db:
            return self._revision(db)

    def items(self):
        with self.lock, self.connect() as db:
            rows = db.execute("SELECT id, name, amount, aisle, added_by, done, created, done_at FROM items ORDER BY created, id").fetchall()
            return self._revision(db), [self._item(row) for row in rows]

    def _add(self, db, name, amount, owner, now):
        """Adds one item or merges it into the same item still to buy. Returns the item, or None when the list is full."""
        key = fold(name)
        for row in db.execute("SELECT id, name, amount, aisle, added_by, done, created, done_at FROM items WHERE done = 0").fetchall():
            if fold(row[1]) == key:
                merged = add_amounts(row[2], amount)
                db.execute("UPDATE items SET amount = ? WHERE id = ?", (merged, row[0]))
                return self._item((*row[:2], merged, *row[3:]))
        if db.execute("SELECT COUNT(*) FROM items").fetchone()[0] >= MAX_ITEMS:
            return None
        remembered = db.execute("SELECT aisle FROM aisle_memory WHERE name = ?", (key,)).fetchone()
        aisle = remembered[0] if remembered else guess_aisle(name)
        row = (uuid.uuid4().hex, name, amount, aisle, owner, 0, now, None)
        db.execute("INSERT INTO items VALUES (?, ?, ?, ?, ?, ?, ?, ?)", row)
        return self._item(row)

    def add(self, name, amount, owner):
        with self.lock, self.connect() as db:
            item = self._add(db, name, amount, owner, int(time.time() * 1000))
            return (self._bump(db) if item else self._revision(db)), item

    def update(self, item_id, changes):
        with self.lock, self.connect() as db:
            row = db.execute("SELECT id, name, amount, aisle, added_by, done, created, done_at FROM items WHERE id = ?", (item_id,)).fetchone()
            if row is None:
                return None, None
            item = self._item(row)
            if "done" in changes:
                item["done"], item["done_at"] = changes["done"], int(time.time() * 1000) if changes["done"] else None
            if "aisle" in changes:
                item["aisle"] = changes["aisle"]
                db.execute("INSERT OR REPLACE INTO aisle_memory VALUES (?, ?)", (fold(item["name"]), item["aisle"]))
            for key in ("name", "amount"):
                if key in changes:
                    item[key] = changes[key]
            db.execute("UPDATE items SET name = ?, amount = ?, aisle = ?, done = ?, done_at = ? WHERE id = ?",
                       (item["name"], item["amount"], item["aisle"], int(item["done"]), item["done_at"], item_id))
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

    def recipes(self):
        with self.lock, self.connect() as db:
            rows = db.execute("SELECT id, data, created_by, updated FROM recipes").fetchall()
        recipes = [{"id": id, **json.loads(data), "created_by": by, "updated": updated} for id, data, by, updated in rows]
        return sorted(recipes, key=lambda recipe: fold(recipe["title"]))

    def save_recipe(self, recipe_id, recipe, owner):
        """Creates (recipe_id None) or replaces a recipe. Returns its id, or None when it is missing or the book is full."""
        now = int(time.time() * 1000)
        with self.lock, self.connect() as db:
            if recipe_id is None:
                if db.execute("SELECT COUNT(*) FROM recipes").fetchone()[0] >= MAX_RECIPES:
                    return None
                recipe_id = uuid.uuid4().hex
                db.execute("INSERT INTO recipes VALUES (?, ?, ?, ?)", (recipe_id, json.dumps(recipe), owner, now))
            elif db.execute("UPDATE recipes SET data = ?, updated = ? WHERE id = ?", (json.dumps(recipe), now, recipe_id)).rowcount == 0:
                return None
            return recipe_id

    def delete_recipe(self, recipe_id):
        with self.lock, self.connect() as db:
            return db.execute("DELETE FROM recipes WHERE id = ?", (recipe_id,)).rowcount > 0

    def add_recipe(self, recipe_id, portions, skip, owner):
        """Puts a recipe's ingredients on the list for the given portions, leaving out the indexes in skip."""
        with self.lock, self.connect() as db:
            row = db.execute("SELECT data FROM recipes WHERE id = ?", (recipe_id,)).fetchone()
            if row is None:
                return None, 0
            recipe, now, added = json.loads(row[0]), int(time.time() * 1000), 0
            factor = portions / recipe["portions"]
            for index, ingredient in enumerate(recipe["ingredients"]):
                if index in skip:
                    continue
                if self._add(db, ingredient["name"], scale_amount(ingredient["amount"], factor), owner, now + index) is None:
                    break
                added += 1
            return (self._bump(db) if added else self._revision(db)), added


def register(app, cfg, require_family, body, api_error):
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
        return fresh(jsonify(revision=revision, changed=True, items=items, aisles=list(AISLES)))

    @app.post("/api/groceries/items")
    def groceries_add():
        require_family()
        data = body(limit=1024)
        name, amount = _text(data.get("name"), 80), _text(data.get("amount", ""), 30, required=False)
        if name is None or amount is None:
            raise api_error("Write the item's name, up to 80 letters.")
        revision, item = store.add(name, amount, g.user)
        if item is None:
            raise api_error("The list is full. Clear the items in the basket first.", 409)
        return fresh(jsonify(revision=revision, item=item)), 201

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
            changes["name"] = _text(data["name"], 80)
        if "amount" in data:
            changes["amount"] = _text(data["amount"], 30, required=False)
        if any(value is None for value in changes.values()):
            raise api_error("Invalid change.")
        revision, item = store.update(item_id(raw_id), changes)
        if item is None:
            raise api_error("This item is no longer on the list.", 404)
        return fresh(jsonify(revision=revision, item=item))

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

    @app.get("/api/recipes")
    def recipes_list():
        require_family()
        return fresh(jsonify(recipes=store.recipes()))

    @app.post("/api/recipes")
    def recipes_create():
        require_family()
        recipe = clean_recipe(body(limit=16384))
        if recipe is None:
            raise api_error("Give the recipe a name, 1 to 50 portions and up to 60 ingredients.")
        recipe_id = store.save_recipe(None, recipe, g.user)
        if recipe_id is None:
            raise api_error("The recipe book is full.", 409)
        return fresh(jsonify(id=recipe_id)), 201

    @app.put("/api/recipes/<raw_id>")
    def recipes_update(raw_id):
        require_family()
        recipe = clean_recipe(body(limit=16384))
        if recipe is None:
            raise api_error("Give the recipe a name, 1 to 50 portions and up to 60 ingredients.")
        if store.save_recipe(item_id(raw_id), recipe, g.user) is None:
            raise api_error("This recipe was deleted.", 404)
        return fresh(jsonify(id=raw_id))

    @app.delete("/api/recipes/<raw_id>")
    def recipes_delete(raw_id):
        require_family()
        if not store.delete_recipe(item_id(raw_id)):
            raise api_error("This recipe was deleted.", 404)
        return fresh(jsonify(ok=True))

    @app.post("/api/recipes/<raw_id>/add")
    def recipes_add(raw_id):
        require_family()
        data = body(limit=1024)
        portions, skip = data.get("portions"), data.get("skip", [])
        if type(portions) is not int or not 1 <= portions <= 50 or not isinstance(skip, list) or any(type(i) is not int for i in skip):
            raise api_error("Invalid portions.")
        revision, added = store.add_recipe(item_id(raw_id), portions, set(skip), g.user)
        if revision is None:
            raise api_error("This recipe was deleted.", 404)
        return fresh(jsonify(revision=revision, added=added))

    grocery_price_routes.register(app, cfg, store, require_family, body, api_error, fresh, item_id)
    return store
