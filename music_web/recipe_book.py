"""The family's recipes, what is at home, and the dinners of the week (24 Dec 2026), in the shopping list's own database.

What someone ticks as being at home is remembered by name for everyone: a few days for fresh things, two months for the
rest. A dinner remembers how many portions of it are already on the list, so adding the week twice adds nothing twice."""
from datetime import date, timedelta
import json
import math
import re
import time
import uuid

from .groceries_aisles import add_amounts, fold, format_amount, guess_aisle, parse_amount, scale_amount
from .grocery_groups import _key, guess_group, tap_water
from .grocery_prices import wanted
from .recipe_lines import clip, read_line
from .starter_recipes import OTHER, PAIRS, UNITS, in_language

MAX_RECIPES, MAX_INGREDIENTS, MAX_DISHES = 500, 60, 4
NOTES, LINE, BODY = 8000, 300, 48 * 1024
DAY = 24 * 3600
FRESH = {"produce", "meat", "dairy", "bakery"}
AT_HOME, AT_HOME_FRESH = 60 * DAY, 3 * DAY
DAYS = 7
MEALS = ("breakfast", "lunch", "dinner", "snack")
KEPT = ("source", "picture", "meals", "minutes", "starter")
COLOURS = {"red", "piros", "yellow", "sarga"}
STAPLES = {"salt", "so", "black pepper", "bors"}  # at home until someone says otherwise, like water


def text(value, limit, required=True):
    if not isinstance(value, str):
        return None if required or value is not None else ""
    value = " ".join(value.split())
    if (required and not value) or len(value) > limit:
        return None
    return value


def typed(line):
    """One line as someone typed it, read by the rules for web pages. Only a line that ends in a colon is left out as a heading."""
    line = " ".join(line.split())
    if not line or line.endswith(":"):
        return []
    return read_line(line) or [{"name": clip(line, 80), "amount": "", "note": ""}]


def clean_ingredients(value):
    """Ingredients as they are saved: each one was sent split already, or as the line someone typed."""
    if not isinstance(value, list) or len(value) > MAX_INGREDIENTS:
        return None
    cleaned = []
    for entry in value:
        if isinstance(entry, str) and len(entry) <= LINE:
            cleaned += typed(entry)
            continue
        if not isinstance(entry, dict) or set(entry) - {"name", "amount", "note"}:
            return None
        name, amount, note = text(entry.get("name"), 80), text(entry.get("amount"), 30, required=False), text(entry.get("note"), 80, required=False)
        if name is None or amount is None or note is None:
            return None
        cleaned.append({"name": name, "amount": amount, **({"note": note} if "note" in entry else {})})
    return cleaned if len(cleaned) <= MAX_INGREDIENTS else None


def clean_recipe(data):
    """A recipe as it is saved, or None. The link, the picture and the notes to ingredients are only in it when they were
    sent: app versions before 3.8 do not know them, and saving from one keeps what is there."""
    title, portions, ingredients, notes = text(data.get("title"), 100), data.get("portions"), clean_ingredients(data.get("ingredients")), data.get("notes", "")
    if title is None or type(portions) is not int or not 1 <= portions <= 50 or ingredients is None or not isinstance(notes, str) or len(notes) > NOTES:
        return None
    recipe = {"title": title, "portions": portions, "ingredients": ingredients, "notes": notes.strip()}
    if "source" in data:
        recipe["source"] = text(data["source"], 500, required=False)
        if recipe["source"] is None or recipe["source"] and not re.fullmatch(r"https?://\S+", recipe["source"]):
            return None
    if "picture" in data:
        recipe["picture"] = text(data["picture"], 64, required=False)
        if recipe["picture"] is None or recipe["picture"] and not re.fullmatch(r"[a-f0-9]{64}", recipe["picture"]):
            return None
    return recipe


def _kept(stored, recipe):
    if not any("note" in entry for entry in recipe["ingredients"]):
        notes = {fold(entry["name"]): entry["note"] for entry in stored["ingredients"] if entry.get("note")}
        recipe["ingredients"] = [{**entry, **({"note": notes[fold(entry["name"])]} if fold(entry["name"]) in notes else {})} for entry in recipe["ingredients"]]
    return {**{key: stored[key] for key in KEPT if key in stored}, **recipe}


def joined(name, first, second):
    """Two amounts of a thing as one. "1.8 kg" and "2" peppers are 1.98 kg when it is known what one weighs."""
    amount = add_amounts(first, second)
    if " + " in amount:
        kind, grams = wanted(amount, guess_group(name))
        if kind == "weight":
            liquid = any(parsed and parsed[1] == "ml" for parsed in map(parse_amount, amount.split(" + ")))  # 1.7 kg of milk and 3.6 l are litres
            return format_amount(round(grams, -1) or grams, "ml" if liquid else "g")
    return amount


def bought(name, amount):
    """The amount as a shop sells it: 31 tablespoons of oil are 470 ml, and 64 slices of bread 2 kg."""
    parsed = parse_amount(amount)
    if parsed and parsed[1] in ("slice", "slices", "szelet") and parsed[0] >= 12:
        kind, grams = wanted(amount, guess_group(name))
        return format_amount(math.ceil(grams / 100) * 100, "g") if kind == "weight" else amount
    if parsed and parsed[1] in ("tbsp", "ek") and parsed[0] >= 7 and any(word.endswith(("oil", "olaj")) for word in fold(name).split()):
        return format_amount(round(parsed[0] * 15, -1), "ml")
    return amount


def spoken(entry, hungarian):
    """An ingredient in the reader's language when it is a known one, so "milk" and "tej" of two recipes are one thing to buy."""
    name, amount = entry["name"], entry["amount"]
    pair = PAIRS.get(fold(name))
    if not pair and not COLOURS & set(fold(name).split()):  # a red onion is another thing than an onion
        pair = PAIRS.get(_key(re.sub(r"^(a |an |egy )?(pinch of|bit of|csipet|kevés|medium|közepes) ", "", name.lower())))
    number, _, unit = amount.partition(" ")
    for english, magyar in UNITS.items():
        if unit == (english if hungarian else magyar):
            amount = f"{number} {magyar if hungarian else english}"
            break
    return (pair[hungarian] if pair else name), amount


class RecipeBook:
    def __init__(self, groceries):
        self.groceries, self.lock, self.connect = groceries, groceries.lock, groceries.connect
        with self.connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS recipes (id TEXT PRIMARY KEY, data TEXT NOT NULL, created_by TEXT NOT NULL, updated INTEGER NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS at_home (name TEXT PRIMARY KEY, until INTEGER NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS dinners (id TEXT PRIMARY KEY, day TEXT NOT NULL, recipe TEXT NOT NULL, portions INTEGER NOT NULL, "
                       "added INTEGER NOT NULL DEFAULT 0, planned_by TEXT NOT NULL, created INTEGER NOT NULL)")
            if "meal" not in {row[1] for row in db.execute("PRAGMA table_info(dinners)")}:  # every meal of the day, 29 Dec 2026
                db.execute("ALTER TABLE dinners ADD COLUMN meal TEXT NOT NULL DEFAULT 'dinner'")
                db.execute("ALTER TABLE dinners ADD COLUMN auto INTEGER NOT NULL DEFAULT 0")  # chosen by the app, not by a person
            db.execute("CREATE TABLE IF NOT EXISTS begun_recipes (name TEXT PRIMARY KEY)")
            db.execute("CREATE TABLE IF NOT EXISTS recipe_plans (recipe TEXT PRIMARY KEY, mark TEXT NOT NULL, data TEXT NOT NULL)")  # recipe_steps

    def begin(self, starters):
        """Puts the starter recipes in, each once."""
        now = int(time.time() * 1000)
        with self.lock, self.connect() as db:
            for recipe in starters:
                if db.execute("INSERT OR IGNORE INTO begun_recipes VALUES (?)", (recipe["starter"],)).rowcount:
                    db.execute("INSERT INTO recipes VALUES (?, ?, '', ?)", (uuid.uuid4().hex, json.dumps(recipe), now))

    @staticmethod
    def _home(db):
        marks, now = dict(db.execute("SELECT name, until FROM at_home")), time.time()

        def at_home(name):
            until = marks.get(fold(name))
            return tap_water(name) or fold(name) in STAPLES if until is None else until > now
        return at_home

    def recipes(self, hungarian=False):
        """Every recipe by name, each with the places of the ingredients that are at home."""
        with self.lock, self.connect() as db:
            rows, at_home = db.execute("SELECT id, data, created_by, updated FROM recipes").fetchall(), self._home(db)
        recipes = [{"id": id, **in_language(json.loads(data), hungarian), "created_by": by, "updated": updated} for id, data, by, updated in rows]
        for recipe in recipes:
            recipe["home"] = [index for index, entry in enumerate(recipe["ingredients"]) if at_home(entry["name"])]
        return sorted(recipes, key=lambda recipe: fold(recipe["title"]))

    def save(self, recipe_id, recipe, owner):
        """Creates (recipe_id None) or replaces a recipe. Returns its id, or None when it is missing or the book is full."""
        now = int(time.time() * 1000)
        with self.lock, self.connect() as db:
            if recipe_id is None:
                if db.execute("SELECT COUNT(*) FROM recipes").fetchone()[0] >= MAX_RECIPES:
                    return None
                recipe_id = uuid.uuid4().hex
                db.execute("INSERT INTO recipes VALUES (?, ?, ?, ?)", (recipe_id, json.dumps(recipe), owner, now))
            elif row := db.execute("SELECT data FROM recipes WHERE id = ?", (recipe_id,)).fetchone():
                db.execute("UPDATE recipes SET data = ?, updated = ? WHERE id = ?", (json.dumps(_kept(json.loads(row[0]), recipe)), now, recipe_id))
            else:
                return None
            return recipe_id

    def delete(self, recipe_id):
        with self.lock, self.connect() as db:
            db.execute("DELETE FROM dinners WHERE recipe = ?", (recipe_id,))
            db.execute("DELETE FROM recipe_plans WHERE recipe = ?", (recipe_id,))
            return db.execute("DELETE FROM recipes WHERE id = ?", (recipe_id,)).rowcount > 0

    def add(self, recipe_id, portions, skip, owner, hungarian=False):
        """Puts a recipe's ingredients on the list for the given portions, leaving out the indexes in skip."""
        with self.lock, self.connect() as db:
            row = db.execute("SELECT data FROM recipes WHERE id = ?", (recipe_id,)).fetchone()
            if row is None:
                return None, 0
            recipe, now, added = in_language(json.loads(row[0]), hungarian), int(time.time() * 1000), 0
            for index, ingredient in enumerate(recipe["ingredients"]):
                if index in skip:
                    continue
                if self.groceries._add(db, ingredient["name"], scale_amount(ingredient["amount"], portions / recipe["portions"]), owner, now + index) is None:
                    break
                added += 1
            return (self.groceries._bump(db) if added else self.groceries._revision(db)), added

    def mark_home(self, name, here):
        with self.lock, self.connect() as db:
            key, now = fold(name), int(time.time())
            db.execute("DELETE FROM at_home WHERE until <= ? AND until > 0", (now,))
            for key in {key, OTHER.get(key, key)}:  # someone who reads the other language ticked the same thing
                if here:
                    row = db.execute("SELECT aisle FROM aisle_memory WHERE name = ?", (key,)).fetchone()
                    fresh = (row[0] if row else guess_aisle(name)) in FRESH
                    db.execute("INSERT OR REPLACE INTO at_home VALUES (?, ?)", (key, now + (AT_HOME_FRESH if fresh else AT_HOME)))
                elif tap_water(name) or key in STAPLES:  # always at home until someone says it is to be bought
                    db.execute("INSERT OR REPLACE INTO at_home VALUES (?, 0)", (key,))
                else:
                    db.execute("DELETE FROM at_home WHERE name = ?", (key,))

    # ---- the week of dinners, as app versions before 3.22 show it; meal_plan.py has every meal ----

    @staticmethod
    def _planned(db, first, hungarian=False, everything=False):
        """The dinners of the seven days from first, or every meal, each with its recipe."""
        last = (date.fromisoformat(first) + timedelta(days=DAYS - 1)).isoformat()
        rows = db.execute("SELECT dinners.id, day, recipe, portions, added, planned_by, recipes.data, meal, auto FROM dinners JOIN recipes ON recipes.id = recipe "
                          "WHERE day BETWEEN ? AND ? AND (? OR meal = 'dinner') ORDER BY day, created, dinners.rowid", (first, last, everything)).fetchall()
        return [({"id": id, "day": day, "recipe": recipe, "portions": portions, "added": added, "planned_by": by, **({"meal": meal, "auto": auto} if everything else {})}, in_language(json.loads(data), hungarian))
                for id, day, recipe, portions, added, by, data, meal, auto in rows]

    def _ingredients(self, db, first, only_new, hungarian=False, everything=False):
        """What the week needs from the shops, the same thing added up: [{name, amount}]. only_new leaves out what is on the list."""
        return [{"name": row["name"], "amount": row["amount"]} for row in self._summed(db, first, only_new, hungarian, everything) if not row["home"]]

    def _summed(self, db, first, only_new, hungarian, everything):
        """Every ingredient of the week once: [{name, amount, days, home}]. Versions before 3.22 get the names as they are written."""
        at_home, rows = self._home(db), {}
        for dinner, recipe in self._planned(db, first, hungarian, everything):
            portions = dinner["portions"] - (dinner["added"] if only_new else 0)
            if portions <= 0:
                continue
            for entry in recipe["ingredients"]:
                name, amount = spoken(entry, hungarian) if everything else (entry["name"], entry["amount"])
                row = rows.setdefault(fold(name), {"name": name, "amount": "", "days": [], "home": False})
                row["home"] |= at_home(name) or at_home(entry["name"])
                row["amount"] = joined(name, row["amount"], scale_amount(amount, portions / recipe["portions"]))
                if dinner["day"] not in row["days"]:
                    row["days"].append(dinner["day"])
        return [{**row, "amount": bought(row["name"], row["amount"])} for row in rows.values()]

    def week(self, first):
        with self.lock, self.connect() as db:
            return {"from": first, "days": DAYS, "dinners": [dinner for dinner, _ in self._planned(db, first)], "to_add": len(self._ingredients(db, first, True))}

    def week_ingredients(self, first):
        with self.lock, self.connect() as db:
            return self._ingredients(db, first, False)

    def plan_dinner(self, day, recipe_id, portions, owner, meal="dinner", auto=False):
        """A dish on a day. Returns its id, None when the recipe is gone, or "" when the day has the most dishes allowed."""
        with self.lock, self.connect() as db:
            if db.execute("SELECT 1 FROM recipes WHERE id = ?", (recipe_id,)).fetchone() is None:
                return None
            if db.execute("SELECT COUNT(*) FROM dinners JOIN recipes ON recipes.id = recipe WHERE day = ? AND meal = ?", (day, meal)).fetchone()[0] >= MAX_DISHES:
                return ""
            db.execute("DELETE FROM dinners WHERE day < ?", ((date.today() - timedelta(days=60)).isoformat(),))
            id = uuid.uuid4().hex
            db.execute("INSERT INTO dinners VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)", (id, day, recipe_id, portions, owner, int(time.time() * 1000), meal, auto))
            return id

    def change_dinner(self, id, recipe_id=None, portions=None):
        """Another dish or another number of portions. A new dish starts with nothing on the list."""
        with self.lock, self.connect() as db:
            row = db.execute("SELECT recipe, portions, added FROM dinners WHERE id = ?", (id,)).fetchone()
            if row is None or recipe_id and db.execute("SELECT 1 FROM recipes WHERE id = ?", (recipe_id,)).fetchone() is None:
                return False
            other = recipe_id and recipe_id != row[0]
            db.execute("UPDATE dinners SET recipe = ?, portions = ?, added = ? WHERE id = ?", (recipe_id or row[0], portions or row[1], 0 if other else row[2], id))
            return True

    def drop_dinner(self, id):
        with self.lock, self.connect() as db:
            return db.execute("DELETE FROM dinners WHERE id = ?", (id,)).rowcount > 0

    def add_week(self, first, owner, hungarian=False, everything=False):
        """Puts what the week still needs on the shopping list: (revision, how many), or None when the list has no room."""
        with self.lock, self.connect() as db:
            rows, now = self._ingredients(db, first, True, hungarian, everything), int(time.time() * 1000)
            for index, row in enumerate(rows):
                if self.groceries._add(db, row["name"], row["amount"], owner, now + index) is None:
                    db.rollback()
                    return None
            for dinner, _ in self._planned(db, first, everything=everything):
                db.execute("UPDATE dinners SET added = MAX(added, portions) WHERE id = ?", (dinner["id"],))
            return (self.groceries._bump(db) if rows else self.groceries._revision(db)), len(rows)
