"""The food diary over HTTP (29 Dec 2026): a day, a month, the saved foods, and finding the figures of something new."""
from calendar import monthrange
from datetime import date, timedelta
import re

from flask import g, jsonify, request

from . import food_sets
from .ai_service import shared
from .food_basics import basics
from .food_finder import MOST, FoodFinder
from .food_recipes import asked, counted
from .food_store import MEALS, FoodStore, clean_food, number, words
from .state import state_path

ID = re.compile(r"[a-f0-9]{32}")
ITEMS = 20


def register(app, cfg, require_family, body, api_error):
    store = FoodStore(state_path(cfg, ".food.sqlite3"))
    store.begin(basics() if cfg.get("FOOD_BASICS", True) else ())
    finder = FoodFinder(cfg.get("FOOD_FINDER") or shared(app, cfg).ask)
    app.extensions["food_store"] = store

    def fresh(response):
        response.cache_control.no_store = True
        return response

    def known(raw):
        if not isinstance(raw, str) or not ID.fullmatch(raw):
            raise api_error("Invalid id.")
        return raw

    def day_in(raw):
        try:
            day = date.fromisoformat(raw if isinstance(raw, str) else "")
        except ValueError:
            raise api_error("Invalid date.") from None
        if not date(2020, 1, 1) <= day <= date.today() + timedelta(days=60):
            raise api_error("Invalid date.")
        return day

    def meal_in(raw):
        if raw not in MEALS:
            raise api_error("Unknown meal.")
        return raw

    def amount_in(raw):
        if not number(raw, .01, 10000):
            raise api_error("Invalid amount.")
        return raw

    def parts_in(raw):
        """How much of each part of a combined food; 0 leaves one out."""
        if raw is not None and (not isinstance(raw, list) or not 1 <= len(raw) <= food_sets.MOST or not all(number(amount, 0, 10000) for amount in raw) or not any(raw)):
            raise api_error("Invalid amount.")
        return raw

    def flag(raw):
        if type(raw) is not bool:
            raise api_error("Invalid change.")
        return raw

    def sent_food(data):
        food = clean_food(data)
        if food is None:
            raise api_error("Give the food a name, an amount and its calories, protein, carbs and fat.")
        return food

    @app.get("/api/food/day")
    def food_day():
        require_family()
        day = day_in(request.args.get("day"))
        return fresh(jsonify(day=day.isoformat(), entries=store.day(g.user, day.isoformat())))

    @app.get("/api/food/month")
    def food_month():
        require_family()
        first = day_in(request.args.get("month", "") + "-01")
        last = first.replace(day=monthrange(first.year, first.month)[1])
        return fresh(jsonify(days=store.days(g.user, first.isoformat(), last.isoformat())))

    @app.get("/api/food/foods")
    def food_foods():
        require_family()
        return fresh(jsonify(foods=store.foods(), usual=store.usual(g.user, date.today())))

    @app.post("/api/food/foods")
    def food_save():
        require_family()
        sent = body(limit=32 * 1024).get("foods")
        if not isinstance(sent, list) or not 1 <= len(sent) <= ITEMS:
            raise api_error("Invalid foods.")
        saved = store.save_foods([sent_food(food) for food in sent])
        if saved is None:
            raise api_error("There is no room for more foods.", 409)
        return fresh(jsonify(foods=saved)), 201

    @app.put("/api/food/foods/<raw_id>")
    def food_change(raw_id):
        require_family()
        data = body(limit=8192)
        id, food, parts = known(raw_id), sent_food(data), parts_in(data.get("parts"))
        changed = store.change_food(id, food, parts)
        if changed is None:
            raise api_error("Another food already has this name.", 409)
        if not changed:
            raise api_error("This food was deleted.", 404)
        return fresh(jsonify(food=changed))

    @app.delete("/api/food/foods/<raw_id>")
    def food_delete(raw_id):
        require_family()
        if not store.drop_food(known(raw_id)):
            raise api_error("This food was deleted.", 404)
        return fresh(jsonify(ok=True))

    @app.post("/api/food/find")
    def food_find():
        require_family()
        note = body(limit=4096).get("text")
        if not isinstance(note, str) or not 2 <= len(note.strip()) <= MOST:
            raise api_error("Write what you ate in a few words.")
        found = finder.find(note.strip(), g.user)
        if found is None:
            raise api_error("The food could not be looked up now.", 503)
        return fresh(jsonify(foods=found[0], unread=found[1]))

    @app.post("/api/food/recipes/<raw_id>")
    def food_recipe(raw_id):
        """A portion of a recipe as a food; the same one until the recipe changes."""
        require_family()
        id = known(raw_id)
        recipe = next((recipe for recipe in app.extensions["recipe_book"][0].recipes() if recipe["id"] == id), None)
        if recipe is None:
            raise api_error("This recipe was deleted.", 404)
        food = store.of_recipe(id)
        if food and food["stamp"] == recipe["updated"]:
            return fresh(jsonify(food=food))
        made = counted(recipe) or asked(recipe, finder, g.user)
        if made is None:
            raise api_error("The food could not be looked up now.", 503)
        made |= {"recipe": id, "stamp": recipe["updated"], "picture": recipe.get("picture") or ""}
        if food and (changed := store.change_food(food["id"], made)):
            return fresh(jsonify(food=changed))
        saved = store.save_foods([made])
        if saved is None:
            raise api_error("There is no room for more foods.", 409)
        return fresh(jsonify(food=saved[0]))

    @app.post("/api/food/entries")
    def food_add():
        require_family()
        data = body(limit=8192)
        items, planned = data.get("items"), flag(data.get("planned", False))
        if not isinstance(items, list) or not 1 <= len(items) <= ITEMS or not all(isinstance(item, dict) for item in items):
            raise api_error("Invalid foods.")
        day = day_in(data.get("day")).isoformat()
        problem = store.add(g.user, day, meal_in(data.get("meal")), [(known(item.get("id")), known(item.get("food")), amount_in(item.get("amount")), parts_in(item.get("parts"))) for item in items], planned)
        if problem == "parts":
            raise api_error("This food has other parts now. Open it again.", 409)
        if problem:
            raise api_error("This food was deleted.", 404) if problem == "food" else api_error("This day is full.", 409)
        return fresh(jsonify(entries=store.day(g.user, day))), 201

    @app.put("/api/food/entries/<raw_id>")
    def food_edit(raw_id):
        require_family()
        id, data = known(raw_id), body(limit=2048)
        checks = {"amount": amount_in, "meal": meal_in, "planned": flag, "fresh": flag, "parts": parts_in}
        if not data or set(data) - set(checks):
            raise api_error("Invalid change.")
        changes = {name: checks[name](value) for name, value in data.items()}
        fresh_food = changes.pop("fresh", False)
        changed = store.change(g.user, id, fresh_food, **changes)
        if changed is None:
            raise api_error("Invalid amount.")
        if not changed:
            raise api_error("This was already removed.", 404)
        return fresh(jsonify(ok=True))

    @app.delete("/api/food/entries/<raw_id>")
    def food_remove(raw_id):
        require_family()
        if not store.drop(g.user, known(raw_id)):
            raise api_error("This was already removed.", 404)
        return fresh(jsonify(ok=True))

    @app.post("/api/food/combine")
    def food_combine():
        """Several foods of a meal become one that can be added again with one press."""
        require_family()
        data = body(limit=4096)
        name, entries = words(data.get("name"), 80), data.get("entries")
        if name is None:
            raise api_error("Give the food a name.")
        if not isinstance(entries, list) or not 2 <= len({known(entry) for entry in entries}) <= food_sets.MOST:
            raise api_error("Choose 2 to 12 foods.")
        done = store.combine(g.user, known(data.get("id")), name, list(dict.fromkeys(map(known, entries))))
        if isinstance(done, str):
            raise {"gone": api_error("These foods changed on another device.", 404), "parts": api_error("Choose 2 to 12 foods."),
                   "name": api_error("Another food already has this name.", 409), "full": api_error("There is no room for more foods.", 507)}[done]
        return fresh(jsonify(food=done[1], entries=store.day(g.user, done[0]))), 201

    @app.post("/api/food/entries/<raw_id>/split")
    def food_split(raw_id):
        require_family()
        day = store.split(g.user, known(raw_id))
        if day is None:
            raise api_error("This was already removed.", 404)
        return fresh(jsonify(entries=store.day(g.user, day)))

    return store
