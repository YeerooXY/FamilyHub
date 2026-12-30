"""What each person ate, and the family's saved foods (29 Dec 2026, docs/plans/food).

The foods are shared, without a word about who eats them. The diary belongs to one person: every question for it names its owner.
An entry keeps the food as it was that day, so a corrected food never changes the past."""
from collections import defaultdict
from contextlib import contextmanager
from datetime import date, timedelta
import json
import math
import re
import sqlite3
import threading
import time
import uuid

from . import food_sets
from .food_score import WORTH, score
from .groceries_aisles import fold

MEALS = ("breakfast", "lunch", "snack", "dinner", "extras")
PLACES = ("home", "fastfood", "restaurant", "cinema", "bakery", "drinks", "sweets", "shop", "supplements")
UNITS = ("piece", "portion", "bowl", "slice", "cup", "glass", "can", "bottle", "scoop", "spoon", "g", "ml", "dl", "l")
MAIN = ("kcal", "protein", "carbs", "fat")
VALUES = {"kcal": 6000, "protein": 500, "carbs": 900, "fat": 600, "sugar": 900, "saturated": 400, "fibre": 200, "salt": 100}
KEPT = ("recipe", "stamp", "picture")  # which recipe a food was made from, and when that was last changed
MAX_FOODS, MAX_DAY, MAX_ENTRIES = 3000, 60, 40000
USUAL_DAYS, USUAL = 120, 12


def number(value, low, high):
    return type(value) in (int, float) and math.isfinite(value) and low <= value <= high


def words(value, limit, required=True):
    value = " ".join(value.split()) if isinstance(value, str) else None
    return None if value is None or len(value) > limit or required and not value else value


def clean_food(data):
    """A food as it is saved, or None. Its values are those of `amount` in its own unit: 1 piece, 4.8 l, 1 bowl."""
    if not isinstance(data, dict):
        return None
    food = {"name": words(data.get("name"), 80), "place": data.get("place"), "brand": words(data.get("brand", ""), 40, False),
            "icon": words(data.get("icon", ""), 30, False), "unit": data.get("unit"), "amount": data.get("amount")}
    if data.get("hu") is not None:  # what a built-in food is called in Hungarian
        food["hu"] = words(data["hu"], 80)
    values, grams, cost = data.get("values"), data.get("grams"), data.get("cost")
    if None in food.values() or food["place"] not in PLACES or food["unit"] not in UNITS or not re.fullmatch(r"[a-z-]*", food["icon"]) or not number(food["amount"], .01, 10000):
        return None
    if not isinstance(values, dict) or set(values) - set(VALUES) or any(key not in values for key in MAIN):
        return None
    if any(not (value is None and key not in MAIN) and not number(value, 0, VALUES[key]) for key, value in values.items()):
        return None
    if grams is not None and not number(grams, .1, 20000) or cost is not None and not number(cost, 0, 200000):
        return None
    plants = data.get("plants", 0)
    if not number(plants, 0, 100) or any(type(data.get(key, False)) is not bool for key in ("about", "rough", "drink", "sweetened")):
        return None
    food |= {"values": values, "grams": grams, "cost": cost, "plants": plants, **{key: data.get(key, False) for key in ("about", "rough", "drink", "sweetened")}}
    food["score"] = score(values, grams, food["drink"], food["sweetened"], plants)
    return food


def key_of(food):
    return "|".join((food["place"], fold(food["brand"]), fold(food["name"]), food["unit"]))


def eaten(food, amount):
    """The main values of an amount of a food."""
    return {key: food["values"][key] * amount / food["amount"] for key in MAIN}


class FoodStore:
    def __init__(self, path):
        self.path, self.lock = path, threading.Lock()
        with self.connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS foods (id TEXT PRIMARY KEY, key TEXT NOT NULL UNIQUE, data TEXT NOT NULL, updated INTEGER NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS diary (owner TEXT NOT NULL, id TEXT NOT NULL, day TEXT NOT NULL, meal TEXT NOT NULL, food TEXT NOT NULL, amount REAL NOT NULL, "
                       "planned INTEGER NOT NULL, data TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (owner, id))")
            db.execute("CREATE TABLE IF NOT EXISTS begun (name TEXT PRIMARY KEY)")
            db.execute("CREATE INDEX IF NOT EXISTS diary_day ON diary (owner, day)")

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=10)
        try:
            with db:
                yield db
        finally:
            db.close()

    # ---- the family's foods ----

    def begin(self, foods):
        """Puts the built-in foods in, each once: one that somebody deleted or changed stays that way."""
        with self.lock, self.connect() as db:
            for food in foods:
                if db.execute("INSERT OR IGNORE INTO begun VALUES (?)", (key_of(food),)).rowcount:
                    db.execute("INSERT OR IGNORE INTO foods VALUES (?, ?, ?, ?)", (uuid.uuid4().hex, key_of(food), json.dumps(food), int(time.time() * 1000)))

    def foods(self):
        with self.lock, self.connect() as db:
            rows = db.execute("SELECT id, data FROM foods").fetchall()
        return sorted(({"id": id, **json.loads(data)} for id, data in rows), key=lambda food: fold(food["name"]))

    def save_foods(self, foods):
        """Saves foods and returns them with their ids, or None when there is no room. The same thing at the same place stays one food."""
        now, saved = int(time.time() * 1000), []
        with self.lock, self.connect() as db:
            for food in foods:
                row = db.execute("SELECT id, data FROM foods WHERE key = ?", (key_of(food),)).fetchone()
                if row and json.loads(row[1]).get("parts"):  # a combined food of this name keeps its parts
                    saved.append({"id": row[0], **json.loads(row[1])})
                    continue
                if not row and db.execute("SELECT COUNT(*) FROM foods").fetchone()[0] >= MAX_FOODS:
                    db.rollback()
                    return None
                id = row[0] if row else uuid.uuid4().hex
                db.execute("INSERT OR REPLACE INTO foods VALUES (?, ?, ?, ?)", (id, key_of(food), json.dumps(food), now))
                food_sets.renew(db, id, food, now)
                saved.append({"id": id, **food})
        return saved

    def of_recipe(self, id):
        """The food made from a recipe, or None."""
        return next((food for food in self.foods() if food.get("recipe") == id), None)

    def change_food(self, id, food, amounts=None):
        """The food as it is saved now, False when it is gone, None when another food has this name at this place.

        A combined food takes the name and the place; its figures come from its parts, with other amounts when they are given."""
        now = int(time.time() * 1000)
        with self.lock, self.connect() as db:
            row = db.execute("SELECT data FROM foods WHERE id = ?", (id,)).fetchone()
            food = {**{key: value for key, value in json.loads(row[0]).items() if key in KEPT}, **food} if row else food
            whole = json.loads(row[0]) if row else {}
            if whole.get("parts"):
                named = {key: food[key] for key in ("name", "hu", "place", "brand") if key in food}
                food = food_sets.changed({**{key: value for key, value in whole.items() if key != "hu"}, **named}, amounts or [part["amount"] for part in whole["parts"]]) or whole
            if db.execute("SELECT 1 FROM foods WHERE key = ? AND id <> ?", (key_of(food), id)).fetchone():
                return None
            if not db.execute("UPDATE foods SET key = ?, data = ?, updated = ? WHERE id = ?", (key_of(food), json.dumps(food), now, id)).rowcount:
                return False
            food_sets.renew(db, id, food, now)
            return {"id": id, **food}

    def drop_food(self, id):
        with self.lock, self.connect() as db:
            return db.execute("DELETE FROM foods WHERE id = ?", (id,)).rowcount > 0

    # ---- one person's diary ----

    def day(self, owner, day):
        with self.lock, self.connect() as db:
            rows = db.execute("SELECT id, meal, food, amount, planned, data, at FROM diary WHERE owner = ? AND day = ? ORDER BY at, rowid", (owner, day)).fetchall()
        return [{"id": id, "meal": meal, "food": {"id": food, **json.loads(data)}, "amount": amount, "planned": bool(planned), "at": at} for id, meal, food, amount, planned, data, at in rows]

    def add(self, owner, day, meal, items, planned):
        """Writes [(entry id, food id, amount, amounts of its parts or None)] into a meal. An id sent twice counts once.

        Returns 'food', 'parts' or 'full' when it cannot."""
        now = int(time.time() * 1000)
        with self.lock, self.connect() as db:
            for place, (id, food, amount, parts) in enumerate(items):
                if db.execute("SELECT 1 FROM diary WHERE owner = ? AND id = ?", (owner, id)).fetchone():
                    continue
                row = db.execute("SELECT data FROM foods WHERE id = ?", (food,)).fetchone()
                full = db.execute("SELECT SUM(day = ?), COUNT(*) FROM diary WHERE owner = ?", (day, owner)).fetchone()
                if not row or (full[0] or 0) >= MAX_DAY or full[1] >= MAX_ENTRIES:
                    db.rollback()
                    return "full" if row else "food"
                data = json.dumps(food_sets.changed(json.loads(row[0]), parts)) if parts else row[0]
                if data == "null":
                    db.rollback()
                    return "parts"
                db.execute("INSERT INTO diary VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", (owner, id, day, meal, food, amount, planned, data, now + place))
        return None

    def combine(self, owner, id, name, entries):
        """Makes one food of some of a meal's entries and puts it in their place. Returns (day, food), or 'gone', 'parts', 'name' or 'full'."""
        now, marks = int(time.time() * 1000), ", ".join("?" * len(entries))
        with self.lock, self.connect() as db:
            if done := db.execute("SELECT day, food, data FROM diary WHERE owner = ? AND id = ?", (owner, id)).fetchone():
                return done[0], {"id": done[1], **json.loads(done[2])}  # sent twice
            rows = db.execute(f"SELECT day, meal, planned, food, data, amount, at FROM diary WHERE owner = ? AND id IN ({marks}) ORDER BY at, rowid", (owner, *entries)).fetchall()
            if len(rows) != len(entries) or len({row[:3] for row in rows}) != 1:
                return "gone"
            parts = food_sets.flat([({"id": row[3], **json.loads(row[4])}, row[5]) for row in rows])
            if not 2 <= len(parts) <= food_sets.MOST:
                return "parts"
            food, whole = food_sets.made(name, parts), uuid.uuid4().hex
            if db.execute("SELECT 1 FROM foods WHERE key = ?", (key_of(food),)).fetchone():
                return "name"
            if db.execute("SELECT COUNT(*) FROM foods").fetchone()[0] >= MAX_FOODS:
                return "full"
            db.execute("INSERT INTO foods VALUES (?, ?, ?, ?)", (whole, key_of(food), json.dumps(food), now))
            db.execute(f"DELETE FROM diary WHERE owner = ? AND id IN ({marks})", (owner, *entries))
            db.execute("INSERT INTO diary VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", (owner, id, *rows[0][:2], whole, 1, rows[0][2], json.dumps(food), rows[0][6]))
            return rows[0][0], {"id": whole, **food}

    def split(self, owner, id):
        """Puts a combined entry's foods back into the meal one by one. Returns the day, or None when there is nothing to split."""
        with self.lock, self.connect() as db:
            row = db.execute("SELECT day, meal, planned, data, amount, at FROM diary WHERE owner = ? AND id = ?", (owner, id)).fetchone()
            parts = food_sets.flat([(json.loads(row[3]), row[4])]) if row and json.loads(row[3]).get("parts") else []
            if not parts:
                return None
            db.execute("DELETE FROM diary WHERE owner = ? AND id = ?", (owner, id))
            for part in parts:
                food = {key: value for key, value in part["food"].items() if key != "id"}
                db.execute("INSERT INTO diary VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", (owner, uuid.uuid4().hex, *row[:2], part["food"].get("id", ""), part["amount"], row[2], json.dumps(food), row[5]))
            return row[0]

    def change(self, owner, id, fresh=False, parts=None, **changes):
        """Changes amount, meal or planned of an entry; the names come from the caller's code, never from a request.

        fresh takes the food's figures as they are now: the person has just corrected them for this entry.
        parts are the amounts in a combined food; None says that they do not fit it."""
        with self.lock, self.connect() as db:
            if fresh and (row := db.execute("SELECT foods.data FROM diary JOIN foods ON foods.id = food WHERE owner = ? AND diary.id = ?", (owner, id)).fetchone()):
                changes["data"] = row[0]
            if parts:
                row = db.execute("SELECT data FROM diary WHERE owner = ? AND id = ?", (owner, id)).fetchone()
                food = food_sets.changed(json.loads(row[0]), parts) if row else None
                if food is None:
                    return None if row else False
                changes["data"] = json.dumps(food)
            if not changes:
                return db.execute("SELECT 1 FROM diary WHERE owner = ? AND id = ?", (owner, id)).fetchone() is not None
            fields = ", ".join(f"{name} = ?" for name in changes)
            return db.execute(f"UPDATE diary SET {fields} WHERE owner = ? AND id = ?", (*changes.values(), owner, id)).rowcount > 0

    def drop(self, owner, id):
        with self.lock, self.connect() as db:
            return db.execute("DELETE FROM diary WHERE owner = ? AND id = ?", (owner, id)).rowcount > 0

    def days(self, owner, first, last):
        """{day: the main values eaten, and `quality`, 1 to 5: the letters weighted by their calories}. Plans do not count."""
        with self.lock, self.connect() as db:
            rows = db.execute("SELECT day, amount, data FROM diary WHERE owner = ? AND day BETWEEN ? AND ? AND NOT planned", (owner, first, last)).fetchall()
        days = defaultdict(lambda: {**dict.fromkeys(MAIN, 0), "graded": 0, "worth": 0})
        for day, amount, data in rows:
            food, total = json.loads(data), days[day]
            values = eaten(food, amount)
            for key in MAIN:
                total[key] += values[key]
            if food["score"]:
                total["graded"] += values["kcal"]
                total["worth"] += values["kcal"] * WORTH[food["score"]]
        return {day: {**{key: round(total[key], 1) for key in MAIN}, "quality": round(total["worth"] / total["graded"], 2) if total["graded"] else None}
                for day, total in sorted(days.items())}

    def usual(self, owner, today):
        """{meal: food ids}: what this person has at each meal, most often first. The last two weeks count double."""
        first, recent = (today - timedelta(days=USUAL_DAYS)).isoformat(), (today - timedelta(days=14)).isoformat()
        with self.lock, self.connect() as db:
            rows = db.execute("SELECT meal, food, SUM(1 + (day >= ?)) AS times, MAX(at) AS last FROM diary JOIN foods ON foods.id = food "
                              "WHERE owner = ? AND day >= ? AND NOT planned GROUP BY meal, food ORDER BY times DESC, last DESC", (recent, owner, first)).fetchall()
        usual = {meal: [] for meal in MEALS}
        for meal, food, *_ in rows:
            if len(usual[meal]) < USUAL:
                usual[meal].append(food)
        return usual
