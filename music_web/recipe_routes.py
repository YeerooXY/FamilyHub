"""The recipe book over HTTP (24 Dec 2026): recipes, reading one from a link, pictures, prices, what is at home, and the week."""
from datetime import date, timedelta
import threading

from flask import g, jsonify, request, send_file

from . import meal_plan_routes, public_fetch
from .ai_service import shared
from .recipe_book import BODY, RecipeBook, clean_recipe, text
from .recipe_helper import RecipeHelper
from .recipe_pictures import PictureError, RecipePictures
from .recipe_reader import METHOD, link_of, read_link
from .recipe_steps import RecipeSteps
from .groceries_aisles import scale_amount
from .starter_recipes import STARTERS, with_pictures
from .state import state_path

PICTURE = 900 * 1024  # under the 1 MB body limit; the app sends a 1280 px JPEG
TEXT = 12000
INVALID = "Give the recipe a name, 1 to 50 portions and up to 60 ingredients."


def register(app, cfg, groceries, prices, resources, require_family, body, api_error, fresh, item_id):
    fetch = cfg.get("RECIPE_FETCH", public_fetch.fetch)
    book, pictures = RecipeBook(groceries), RecipePictures(state_path(cfg, ".recipe-pictures"), resources, fetch)
    app.extensions["recipe_book"] = (book, pictures)
    if cfg.get("RECIPE_STARTERS", True):
        book.begin(with_pictures(STARTERS, pictures))
    meal_plan_routes.register(app, book, prices, require_family, body, api_error, fresh, item_id)
    ask = cfg.get("RECIPE_HELPER") or shared(app, cfg).ask
    reading, helper, steps = threading.BoundedSemaphore(2), RecipeHelper(ask), RecipeSteps(book, ask)

    def sent_recipe():
        recipe = clean_recipe(body(limit=BODY))
        if recipe is None:
            raise api_error(INVALID)
        if recipe.get("picture") and not pictures.has(recipe["picture"]):
            recipe["picture"] = ""  # it waited too long to be saved; the recipe itself matters more
        return recipe

    def hungarian():
        return request.args.get("lang") == "hu"

    def find(raw):
        wanted = item_id(raw)
        for recipe in book.recipes(hungarian()):
            if recipe["id"] == wanted:
                return recipe
        raise api_error("This recipe was deleted.", 404)

    def portions_in(data, name="portions"):
        portions = data.get(name)
        if type(portions) is not int or not 1 <= portions <= 50:
            raise api_error("Invalid portions.")
        return portions

    def first_day():
        try:
            return date.fromisoformat(request.args.get("from", "")).isoformat()
        except ValueError:
            raise api_error("Invalid date.") from None

    @app.get("/api/recipes")
    def recipes_list():
        require_family()
        return fresh(jsonify(recipes=book.recipes(hungarian())))

    @app.post("/api/recipes")
    def recipes_create():
        require_family()
        recipe_id = book.save(None, sent_recipe(), g.user)
        if recipe_id is None:
            raise api_error("The recipe book is full.", 409)
        return fresh(jsonify(id=recipe_id, recipe=find(recipe_id))), 201

    @app.put("/api/recipes/<raw_id>")
    def recipes_update(raw_id):
        require_family()
        if book.save(item_id(raw_id), sent_recipe(), g.user) is None:
            raise api_error("This recipe was deleted.", 404)
        return fresh(jsonify(id=raw_id, recipe=find(raw_id)))

    @app.delete("/api/recipes/<raw_id>")
    def recipes_delete(raw_id):
        require_family()
        if not book.delete(item_id(raw_id)):
            raise api_error("This recipe was deleted.", 404)
        return fresh(jsonify(ok=True))

    @app.get("/api/recipes/<raw_id>/guide")
    def recipes_guide(raw_id):
        """The steps with their places and times, and what a portion holds."""
        require_family()
        return fresh(jsonify(steps.guide(find(raw_id))))

    @app.post("/api/recipes/<raw_id>/guide")
    def recipes_plan(raw_id):
        """The same, after the steps were timed; that can take half a minute once for each recipe."""
        require_family()
        return fresh(jsonify(steps.plan(find(raw_id), g.user)))

    @app.post("/api/recipes/<raw_id>/add")
    def recipes_add(raw_id):
        require_family()
        data = body(limit=1024)
        skip = data.get("skip", [])
        if not isinstance(skip, list) or any(type(i) is not int for i in skip):
            raise api_error("Invalid portions.")
        revision, added = book.add(item_id(raw_id), portions_in(data), set(skip), g.user, hungarian())
        if revision is None:
            raise api_error("This recipe was deleted.", 404)
        return fresh(jsonify(revision=revision, added=added))

    @app.put("/api/recipes/home")
    def recipes_home():
        """Remembers for the family that something is at home, or that it is not."""
        require_family()
        data = body(limit=1024)
        name = text(data.get("name"), 80)
        if name is None or type(data.get("home")) is not bool:
            raise api_error("Invalid change.")
        book.mark_home(name, data["home"])
        return fresh(jsonify(ok=True))

    # ---- from a link or a text ----

    def told(text):
        """The recipe in a pasted text. When none comes of it, the text itself waits under Method, so nothing is lost."""
        found = helper.read(text, g.user)
        recipe = {"title": "", "portions": 4, "ingredients": [], "notes": text.strip()[:METHOD], **(found if found and found["ingredients"] else {}), "source": link_of(text) or "", "picture": ""}
        return fresh(jsonify(recipe=recipe, reason=None if recipe["ingredients"] else "unread" if found is None else "none"))

    @app.post("/api/recipes/read")
    def recipes_read():
        """A recipe page ready for the editor. A page that cannot be read comes back with the reason and whatever it did say.
        A pasted text is read too; one with a few words around a link ("Look at this: https://...") stands for the link."""
        require_family()
        data = body(limit=4 * TEXT + 1024)
        sent, text = data.get("link"), data.get("text")
        if text is not None:
            if not isinstance(text, str) or not text.strip() or len(text) > TEXT:
                raise api_error("Paste the text of one recipe.")
            sent = text if link_of(text) and len(" ".join(text.split())) - len(link_of(text)) < 160 else None
            if sent is None:
                return told(text)
        link = link_of(sent) if isinstance(sent, str) else None
        if link is None:
            raise api_error("Paste the link of a recipe page.")
        for recipe in book.recipes():
            if recipe.get("source") == link:
                return fresh(jsonify(saved=recipe["id"]))
        if not reading.acquire(blocking=False):
            raise api_error("The server is busy. Try again in a moment.", 503)
        try:
            recipe, reason = {"title": "", "portions": 4, "ingredients": [], "notes": "", "source": link, "picture": ""}, None
            try:
                recipe, words = read_link(link, fetch)
                if not recipe["ingredients"]:
                    found = helper.read(words, g.user)
                    if found and found["ingredients"]:
                        recipe |= {**found, "title": found["title"] or recipe["title"], "notes": found["notes"] or recipe["notes"]}
                reason = None if recipe["ingredients"] else "empty"
            except public_fetch.Status as error:
                reason = "missing" if error.code in (404, 410) else "refused"
            except public_fetch.ERRORS:
                reason = "unreachable"
            if recipe["picture"]:
                recipe["picture"] = pictures.bring(recipe["picture"])
                pictures.tidy({saved.get("picture") for saved in book.recipes()} | {recipe["picture"]})
        finally:
            reading.release()
        return fresh(jsonify(recipe=recipe, reason=reason))

    # ---- pictures ----

    @app.post("/api/recipes/pictures")
    def recipes_picture_add():
        require_family()
        data = request.get_data()
        if len(data) > PICTURE:
            raise api_error("Use a picture of up to 900 KB.", 413)
        try:
            digest = pictures.save(data)
        except PictureError as error:
            raise api_error(str(error)) from None
        pictures.tidy({saved.get("picture") for saved in book.recipes()} | {digest})
        return fresh(jsonify(picture=digest)), 201

    @app.get("/api/recipes/pictures/<digest>")
    def recipes_picture(digest):
        require_family()
        if not pictures.has(digest):
            raise api_error("Picture not found.", 404)
        return send_file(pictures.path(digest, request.args.get("small") == "1"), mimetype="image/jpeg")

    # ---- prices ----

    @app.get("/api/recipes/prices")
    def recipes_prices():
        require_family()
        return fresh(jsonify(prices=prices.portions(book.recipes())))

    @app.get("/api/recipes/<raw_id>/prices")
    def recipes_price(raw_id):
        """What buying the ingredients costs, in the shape of the list's prices; an ingredient's id is its place."""
        require_family()
        recipe = find(raw_id)
        portions, skip = request.args.get("portions", type=int) or recipe["portions"], {part for part in request.args.get("skip", "").split(",") if part}
        factor = min(max(portions, 1), 50) / recipe["portions"]
        rows = [{"id": str(index), "name": entry["name"], "amount": scale_amount(entry["amount"], factor), "done": str(index) in skip}
                for index, entry in enumerate(recipe["ingredients"])]
        return fresh(jsonify(**prices.rows(rows), portion=prices.portions([recipe]).get(recipe["id"])))

    # ---- the week ----

    @app.get("/api/recipes/week")
    def recipes_week():
        require_family()
        return fresh(jsonify(book.week(first_day())))

    @app.get("/api/recipes/week/prices")
    def recipes_week_prices():
        require_family()
        rows = [{"id": str(index), **row, "done": False} for index, row in enumerate(book.week_ingredients(first_day()))]
        return fresh(jsonify(rows=[{key: row[key] for key in ("id", "name", "amount")} for row in rows], **prices.rows(rows)))

    @app.post("/api/recipes/week")
    def recipes_week_plan():
        require_family()
        data = body(limit=1024)
        try:
            day = date.fromisoformat(data.get("day") or "")
        except (TypeError, ValueError):
            raise api_error("Invalid date.") from None
        if not date.today() - timedelta(days=2) <= day <= date.today() + timedelta(days=60):
            raise api_error("Choose a day in the coming weeks.")
        dinner = book.plan_dinner(day.isoformat(), item_id(str(data.get("recipe"))), portions_in(data), g.user)
        if dinner is None:
            raise api_error("This recipe was deleted.", 404)
        if not dinner:
            raise api_error("This day already has four dishes.", 409)
        return fresh(jsonify(id=dinner)), 201

    @app.put("/api/recipes/week/<raw_id>")
    def recipes_week_change(raw_id):
        require_family()
        data = body(limit=1024)
        if not data or set(data) - {"recipe", "portions"}:
            raise api_error("Invalid change.")
        recipe_id = item_id(str(data["recipe"])) if "recipe" in data else None
        if not book.change_dinner(item_id(raw_id), recipe_id, portions_in(data) if "portions" in data else None):
            raise api_error("This dinner is no longer in the plan.", 404)
        return fresh(jsonify(ok=True))

    @app.delete("/api/recipes/week/<raw_id>")
    def recipes_week_drop(raw_id):
        require_family()
        if not book.drop_dinner(item_id(raw_id)):
            raise api_error("This dinner is no longer in the plan.", 404)
        return fresh(jsonify(ok=True))

    @app.post("/api/recipes/week/add")
    def recipes_week_add():
        require_family()
        added = book.add_week(first_day(), g.user)
        if added is None:
            raise api_error("The list is full. Clear the items in the basket first.", 409)
        return fresh(jsonify(revision=added[0], added=added[1]))
