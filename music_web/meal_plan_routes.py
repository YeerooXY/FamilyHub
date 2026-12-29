"""The week of meals over HTTP (29 Dec 2026). Every change answers with the whole week, so no screen shows half of one."""
from datetime import date, timedelta

from flask import g, jsonify, request

from .meal_plan import MealPlan, clean_settings
from .recipe_book import MEALS


def register(app, book, prices, require_family, body, api_error, fresh, item_id):
    plan = MealPlan(book, prices.portions)
    app.extensions["meal_plan"] = plan

    def hungarian():
        return request.args.get("lang") == "hu"

    def day_in(raw):
        try:
            day = date.fromisoformat(raw if isinstance(raw, str) else "")
        except ValueError:
            raise api_error("Invalid date.") from None
        if not date.today() - timedelta(days=2) <= day <= date.today() + timedelta(days=60):
            raise api_error("Choose a day in the coming weeks.")
        return day.isoformat()

    def first_day():
        return day_in(request.args.get("from"))

    def meal_in(raw):
        if raw not in MEALS:
            raise api_error("Unknown meal.")
        return raw

    def portions_in(data):
        portions = data.get("portions")
        if type(portions) is not int or not 1 <= portions <= 50:
            raise api_error("Invalid portions.")
        return portions

    def week():
        return fresh(jsonify(plan.week(first_day(), hungarian())))

    @app.get("/api/plan")
    def plan_week():
        require_family()
        return week()

    @app.post("/api/plan/fill")
    def plan_fill():
        require_family()
        data, first = body(limit=4096), first_day()
        settings, passed = clean_settings(data.get("settings")), data.get("passed", [])
        if settings is None or not isinstance(passed, list) or any(meal not in MEALS for meal in passed):
            raise api_error("Choose the meals, 1 to 20 people and what matters most.")
        plan.keep(settings)
        plan.fill(first, settings, passed, g.user)
        return week()

    @app.get("/api/plan/ideas")
    def plan_ideas():
        require_family()
        told = book.recipes(hungarian())
        titles = {recipe["id"]: recipe["title"] for recipe in told}
        found = plan.ideas(day_in(request.args.get("day")), meal_in(request.args.get("meal")), request.args.get("current"))
        return fresh(jsonify(ideas=[{"id": dish["id"], "title": titles[dish["id"]], "picture": dish.get("picture") or "", "kcal": dish["kcal"], "price": dish["price"], "minutes": dish.get("minutes")}
                                    for dish in found if dish["id"] in titles]))

    @app.post("/api/plan/meals")
    def plan_add():
        require_family()
        data = body(limit=1024)
        first_day()
        added = book.plan_dinner(day_in(data.get("day")), item_id(str(data.get("recipe"))), portions_in(data), g.user, meal_in(data.get("meal")))
        if added is None:
            raise api_error("This recipe was deleted.", 404)
        if not added:
            raise api_error("This meal already has four dishes.", 409)
        return week(), 201

    @app.put("/api/plan/meals/<raw_id>")
    def plan_change(raw_id):
        require_family()
        data = body(limit=1024)
        first_day()
        if not data or set(data) - {"recipe", "portions", "another"} or type(data.get("another", False)) is not bool:
            raise api_error("Invalid change.")
        changed = plan.change(item_id(raw_id), item_id(str(data["recipe"])) if "recipe" in data else None, portions_in(data) if "portions" in data else None, data.get("another", False))
        if changed is None:
            raise api_error("There is no other dish for this meal.", 409)
        if not changed:
            raise api_error("This meal is no longer in the plan.", 404)
        return week()

    @app.delete("/api/plan/meals/<raw_id>")
    def plan_drop(raw_id):
        require_family()
        first_day()
        if not book.drop_dinner(item_id(raw_id)):
            raise api_error("This meal is no longer in the plan.", 404)
        return week()

    @app.get("/api/plan/needs")
    def plan_needs():
        require_family()
        rows = plan.needs(first_day(), hungarian())
        return fresh(jsonify(needs=rows, **prices.rows([{"id": row["id"], "name": row["name"], "amount": row["amount"], "done": row["home"]} for row in rows])))

    @app.post("/api/plan/list")
    def plan_list():
        require_family()
        added = book.add_week(first_day(), g.user, hungarian(), True)
        if added is None:
            raise api_error("The list is full. Clear the items in the basket first.", 409)
        return fresh(jsonify(revision=added[0], added=added[1]))
