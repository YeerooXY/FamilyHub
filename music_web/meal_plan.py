"""The family's meals for a week (29 Dec 2026, docs/plans/food/week): filled by the app from the recipe book, changed by anyone.

The app replaces only what it chose itself and what is not on the shopping list yet, so a second filling never throws away a
person's choice. A lunch that repeats the dinner before it is cooked once, with more portions."""
from datetime import date, timedelta
import hashlib
import json
import random
import re

from .food_recipes import counted
from .groceries_aisles import fold, guess_aisle
from .recipe_book import DAYS, MEALS, text

GOALS = ("price", "variety", "protein")
USUAL = {"meals": ["breakfast", "lunch", "dinner"], "people": 4, "goal": "variety", "again": True, "leave_out": []}
WORDS = 20
# What a choice under Leave out means, as the beginnings of words in both languages.
KINDS = {kind: words.split() for kind, words in {
    "fish": "fish hal harcsa catfish salmon lazac tuna tonhal carp ponty trout pisztrang cod tokehal shrimp garnela prawn",
    "pork": "pork sertes diszno bacon szalonna sausage kolbasz frankfurter virsli ham sonka lard zsir salami szalami parizsi oldalas tarja karaj",
    "beef": "beef marha veal borju", "poultry": "chicken csirke turkey pulyka duck kacsa goose liba",
    "mushrooms": "mushroom gomba csiperke", "eggs": "egg tojas",
    "milk": "milk tej cheese sajt trappista feta mozzarella parmesan butter vaj cream turo cottage yoghurt yogurt joghurt kefir",
    "nuts": "nut nuts peanut foldimogyoro mogyoro walnut dio dios almond mandula hazelnut cashew kesu"}.items()}


# How the titles and the sweet ingredients of what nobody cooks for dinner begin, in both languages.
MORNING = "porridge zabkasa muesli muzli granola smoothie turmix omelet omlett rantotta scrambled toast piritos".split()
BAKED = "waffle gofri pancake palacsinta muffin cake torta cookie keksz brownie croissant".split()
SWEET = ("vanil", "cocoa", "kakao", "chocolate", "csokolade", "csoki", "protein powder", "feherjepor", "jam", "lekvar", "powdered sugar", "porcukor")


def clean_settings(data):
    """What someone chose under Fill the week, or None."""
    if not isinstance(data, dict) or set(data) != set(USUAL):
        return None
    meals, out = data["meals"], data["leave_out"]
    if not isinstance(meals, list) or not meals or any(meal not in MEALS for meal in meals) or data["goal"] not in GOALS or type(data["again"]) is not bool:
        return None
    if type(data["people"]) is not int or not 1 <= data["people"] <= 20 or not isinstance(out, list) or len(out) > WORDS:
        return None
    out = [text(word, 30) for word in out]
    if None in out:
        return None
    return {"meals": [meal for meal in MEALS if meal in meals], "people": data["people"], "goal": data["goal"], "again": data["again"], "leave_out": list(dict.fromkeys(out))}


def left_out(recipe, words):
    """Whether the recipe has something the family does not eat. recipe is the stored one, so both languages are read."""
    told = [recipe, recipe.get("hu") or {}]
    names = {word for one in told for name in [one.get("title", ""), *(entry["name"] for entry in one.get("ingredients", ()))] for word in re.findall(r"[a-z]+", fold(name))}
    for word in words:
        for start in KINDS.get(word) or [part[:-1] if len(part) > 3 and part.endswith("s") else part for part in re.findall(r"[a-z]+", fold(word))[-1:]]:
            if any(name == start or len(start) > 2 and name.startswith(start) for name in names):
                return True
    return False


def meals_of(dish):
    """The meals a dish suits. A recipe of the family's own says none: waffles and cakes are for breakfast or a snack, the rest is cooked food."""
    if dish.get("meals"):
        return dish["meals"]
    title = fold(dish["title"])
    foods = [fold(entry["name"]) for entry in dish["ingredients"]]

    def begins(text, starts):
        return any(f" {text}".find(f" {start}") >= 0 for start in starts)
    if begins(title, MORNING):
        return ("breakfast", "snack")
    savoury = any(guess_aisle(food) == "meat" or begins(food, ("onion", "voroshagyma", "hagyma", "garlic", "fokhagyma")) for food in foods)
    return ("breakfast", "snack") if not savoury and (begins(title, BAKED) or any(begins(food, SWEET) for food in foods)) else ("lunch", "dinner")


def ranks(values):
    """{id: 0 for the lowest value to 1 for the highest}; an unknown one stands in the middle."""
    known = sorted({value for value in values.values() if value is not None})
    return {id: .5 if value is None else known.index(value) / max(1, len(known) - 1) for id, value in values.items()}


class MealPlan:
    def __init__(self, book, costs):
        self.book, self.lock, self.connect, self.costs = book, book.lock, book.connect, costs  # costs([recipe]) is {id: {cost, whole}}
        self.known = {}
        with self.connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS plan_settings (id INTEGER PRIMARY KEY CHECK (id = 0), data TEXT NOT NULL)")

    # ---- what is known about a dish ----

    def food(self, id, recipe, stamp):
        """One portion's figures, worked out once for each version of a recipe."""
        kept = self.known.get(id)
        if kept is None or kept[0] != stamp:
            kept = self.known[id] = (stamp, counted(recipe))
        return kept[1]

    def dishes(self):
        """{id: the stored recipe with what a portion costs and holds}."""
        with self.lock, self.connect() as db:
            rows = db.execute("SELECT id, data, updated FROM recipes").fetchall()
        found = {id: {"id": id, **json.loads(data)} for id, data, _ in rows}
        prices = self.costs(list(found.values()))
        for id, _, updated in rows:
            food = self.food(id, found[id], updated)
            found[id] |= {"kcal": round(food["values"]["kcal"]) if food else None, "protein": food["values"]["protein"] if food else None, "price": prices.get(id)}
        return found

    # ---- settings ----

    def settings(self):
        with self.lock, self.connect() as db:
            row = db.execute("SELECT data FROM plan_settings").fetchone()
        return {**USUAL, **json.loads(row[0])} if row else USUAL

    def keep(self, settings):
        with self.lock, self.connect() as db:
            db.execute("INSERT OR REPLACE INTO plan_settings VALUES (0, ?)", (json.dumps(settings),))

    # ---- the week ----

    def rows(self, first, hungarian=False):
        with self.lock, self.connect() as db:
            return self.book._planned(db, first, hungarian, True)

    def week(self, first, hungarian):
        dishes, rows = self.dishes(), self.rows(first, hungarian)
        dinners = {(row["day"], row["recipe"]) for row, _ in rows if row["meal"] == "dinner"}
        meals = []
        for row, recipe in rows:
            before = (date.fromisoformat(row["day"]) - timedelta(days=1)).isoformat()
            dish = dishes.get(row["recipe"], {})
            meals.append({**row, "auto": bool(row["auto"]), "title": recipe["title"], "picture": recipe.get("picture") or "", "kcal": dish.get("kcal"), "price": dish.get("price"),
                          "cooked": before if row["meal"] == "lunch" and (before, row["recipe"]) in dinners else None})
        with self.lock, self.connect() as db:
            left = len(self.book._ingredients(db, first, True, hungarian, True))
        return {"from": first, "days": DAYS, "meals": meals, "to_add": left, "settings": self.settings()}

    def fits(self, dish, meal, settings):
        return meal in meals_of(dish) and bool(dish["ingredients"]) and not left_out(dish, settings["leave_out"])

    def weigh(self, dishes, goal):
        """{id: how little it suits the goal, 0 to 2}. A dear dish is a little less likely whatever the goal is."""
        cost = ranks({id: dish["price"]["cost"] if dish["price"] else None for id, dish in dishes.items()})
        lean = ranks({id: dish["protein"] / dish["kcal"] if dish["kcal"] else None for id, dish in dishes.items()})
        return {id: 2 * cost[id] if goal == "price" else 2 * (1 - lean[id]) + .3 * cost[id] if goal == "protein" else .4 * cost[id] for id in dishes}

    def fill(self, first, settings, passed, owner, chance=None):
        """Fills the seven days from first. passed are today's meals that are over. Returns how many meals it chose."""
        chance, dishes, start = chance or random.Random(), self.dishes(), date.fromisoformat(first)
        weights, days = self.weigh(dishes, settings["goal"]), [(start + timedelta(days=step)).isoformat() for step in range(DAYS)]
        with self.lock, self.connect() as db:
            db.execute("DELETE FROM dinners WHERE auto AND added = 0 AND day BETWEEN ? AND ?", (days[0], days[-1]))
        taken = {}
        for row, _ in self.rows(first):
            taken.setdefault((row["day"], row["meal"]), []).append(row["recipe"])
        used = [(days.index(day), id) for (day, _), ids in taken.items() for id in ids]
        main = {id: fold(dish["ingredients"][0]["name"]) for id, dish in dishes.items() if dish["ingredients"]}
        spread = 2.5 if settings["goal"] == "variety" else 1.5
        chosen = 0
        for place, day in enumerate(days):
            for meal in MEALS:
                if meal not in settings["meals"] or place == 0 and meal in passed or (day, meal) in taken:
                    continue
                before = taken.get((days[place - 1], "dinner"), ()) if place else ()
                again = [id for id in before if self.fits(dishes[id], "lunch", settings)] if meal == "lunch" and settings["again"] else []
                fitting = [id for id, dish in dishes.items() if self.fits(dish, meal, settings)]
                if not again and not fitting:
                    continue

                def unfit(id):
                    near = sum(spread * 2 / (1 + abs(place - other)) for other, one in used if one == id)
                    alike = sum(.7 for other, one in used if one != id and abs(place - other) <= 1 and main.get(one) == main[id])
                    return near + alike + weights[id] + chance.random()
                id = again[0] if again else min(fitting, key=unfit)
                if not self.book.plan_dinner(day, id, settings["people"], owner, meal, True):
                    continue
                taken[(day, meal)] = [id]
                used.append((place, id))
                chosen += 1
        return chosen

    def ideas(self, day, meal, current=None):
        """Dishes for a meal, the best ones first, going on after the one that is there now, so each asking brings another."""
        settings, dishes = self.settings(), self.dishes()
        weights = self.weigh(dishes, settings["goal"])
        near = {row["recipe"] for row, _ in self.rows((date.fromisoformat(day) - timedelta(days=2)).isoformat()) if abs((date.fromisoformat(row["day"]) - date.fromisoformat(day)).days) <= 2}
        order = sorted((id for id, dish in dishes.items() if self.fits(dish, meal, settings)),
                       key=lambda id: weights[id] + int(hashlib.sha256(f"{day} {meal} {id}".encode()).hexdigest()[:6], 16) / 0xffffff)
        after = order.index(current) + 1 if current in order else 0
        order = [id for id in order[after:] + order[:after] if id != current]
        return [dishes[id] for id in [*(id for id in order if id not in near), *(id for id in order if id in near)]]

    def change(self, id, recipe_id=None, portions=None, another=False):
        """Another dish or other portions. The next day's lunch goes along when it was this dinner again. False when it is gone, None when there is no other dish."""
        with self.lock, self.connect() as db:
            row = db.execute("SELECT day, meal, recipe FROM dinners WHERE id = ?", (id,)).fetchone()
        if row is None:
            return False
        day, meal, before = row
        if another:
            found = self.ideas(day, meal, before)
            if not found:
                return None
            recipe_id = found[0]["id"]
        if not self.book.change_dinner(id, recipe_id, portions):
            return False
        with self.lock, self.connect() as db:
            db.execute("UPDATE dinners SET auto = 0 WHERE id = ?", (id,))
            if recipe_id and recipe_id != before and meal == "dinner":
                after = (date.fromisoformat(day) + timedelta(days=1)).isoformat()
                db.execute("UPDATE dinners SET recipe = ? WHERE day = ? AND meal = 'lunch' AND recipe = ? AND auto AND added = 0", (recipe_id, after, before))
        return True

    def needs(self, first, hungarian):
        """Everything the week needs, the same thing added up: [{id, name, amount, days, home, aisle}]."""
        with self.lock, self.connect() as db:
            rows, aisles = self.book._summed(db, first, False, hungarian, True), dict(db.execute("SELECT name, aisle FROM aisle_memory"))
        return [{"id": str(place), **row, "aisle": aisles.get(fold(row["name"])) or guess_aisle(row["name"])} for place, row in enumerate(rows)]
