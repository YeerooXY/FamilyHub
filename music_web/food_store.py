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
                row = db.execute("SELECT id FROM foods WHERE key = ?", (key_of(food),)).fetchone()
                if not row and db.execute("SELECT COUNT(*) FROM foods").fetchone()[0] >= MAX_FOODS:
                    db.rollback()
                    return None
                id = row[0] if row else uuid.uuid4().hex
                db.execute("INSERT OR REPLACE INTO foods VALUES (?, ?, ?, ?)", (id, key_of(food), json.dumps(food), now))
                saved.append({"id": id, **food})
        return saved

    def of_recipe(self, id):
        """The food made from a recipe, or None."""
        return next((food for food in self.foods() if food.get("recipe") == id), None)

    def change_food(self, id, food):
        """False when it is gone, None when another food has this name at this place."""
        with self.lock, self.connect() as db:
            row = db.execute("SELECT data FROM foods WHERE id = ?", (id,)).fetchone()
            food = {**{key: value for key, value in json.loads(row[0]).items() if key in KEPT}, **food} if row else food
            if db.execute("SELECT 1 FROM foods WHERE key = ? AND id <> ?", (key_of(food), id)).fetchone():
                return None
            return db.execute("UPDATE foods SET key = ?, data = ?, updated = ? WHERE id = ?", (key_of(food), json.dumps(food), int(time.time() * 1000), id)).rowcount > 0

    def drop_food(self, id):
        with self.lock, self.connect() as db:
            return db.execute("DELETE FROM foods WHERE id = ?", (id,)).rowcount > 0

    # ---- one person's diary ----

    def day(self, owner, day):
        with self.lock, self.connect() as db:
            rows = db.execute("SELECT id, meal, food, amount, planned, data, at FROM diary WHERE owner = ? AND day = ? ORDER BY at, rowid", (owner, day)).fetchall()
        return [{"id": id, "meal": meal, "food": {"id": food, **json.loads(data)}, "amount": amount, "planned": bool(planned), "at": at} for id, meal, food, amount, planned, data, at in rows]

    def add(self, owner, day, meal, items, planned):
        """Writes [(entry id, food id, amount)] into a meal. An id sent twice counts once. Returns 'food' or 'full' when it cannot."""
        now = int(time.time() * 1000)
        with self.lock, self.connect() as db:
            for place, (id, food, amount) in enumerate(items):
                if db.execute("SELECT 1 FROM diary WHERE owner = ? AND id = ?", (owner, id)).fetchone():
                    continue
                row = db.execute("SELECT data FROM foods WHERE id = ?", (food,)).fetchone()
                full = db.execute("SELECT SUM(day = ?), COUNT(*) FROM diary WHERE owner = ?", (day, owner)).fetchone()
                if not row or (full[0] or 0) >= MAX_DAY or full[1] >= MAX_ENTRIES:
                    db.rollback()
                    return "full" if row else "food"
                db.execute("INSERT INTO diary VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", (owner, id, day, meal, food, amount, planned, row[0], now + place))
        return None

    def change(self, owner, id, fresh=False, **changes):
        """Changes amount, meal or planned of an entry; the names come from the caller's code, never from a request.

        fresh takes the food's figures as they are now: the person has just corrected them for this entry."""
        with self.lock, self.connect() as db:
            if fresh and (row := db.execute("SELECT foods.data FROM diary JOIN foods ON foods.id = food WHERE owner = ? AND diary.id = ?", (owner, id)).fetchone()):
                changes["data"] = row[0]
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
