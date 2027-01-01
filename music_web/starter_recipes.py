"""The recipes every family starts with (29 Dec 2026), written for FamilyHub in English and Hungarian, for four portions.

Each goes into the recipe book once: one that somebody deleted or changed stays that way. The book keeps both languages of an
untouched one; whoever edits it saves the language they read, and it becomes an ordinary recipe."""
import hashlib
from pathlib import Path

from .groceries_aisles import fold
from .grocery_groups import _key

HERE = Path(__file__).parent
PICTURES = HERE / "starter_pictures"
MEALS = {"b": "breakfast", "l": "lunch", "d": "dinner", "s": "snack"}
# Amounts are written in English; these are their units in Hungarian. The price list and the arithmetic know both.
UNITS = {"tbsp": "ek", "tsp": "tk", "clove": "gerezd", "cloves": "gerezd", "slices": "szelet"}


def hungarian(amount):
    number, _, unit = amount.partition(" ")
    return f"{number} {UNITS.get(unit, unit)}".strip()


def read(source):
    """[recipe], each with `starter`, its key, and `hu`, the same recipe in Hungarian."""
    recipes = []
    for block in source.strip().split("\n# ")[0:]:
        head, *lines = block.removeprefix("# ").splitlines()
        key, meals, minutes, title, title_hu = head.split("|")
        foods = [line.split("|") for line in lines if line[0] not in "=~"]
        steps, steps_hu = ("\n".join(line[1:].strip().split(" / ")) for line in lines if line.startswith("="))
        recipes.append({
            "title": title, "portions": 4, "notes": steps, "source": "", "picture": "", "starter": key, "minutes": int(minutes), "meals": [MEALS[letter] for letter in meals],
            "ingredients": [{"name": name, "amount": amount} for amount, name, _ in foods],
            "hu": {"title": title_hu, "notes": steps_hu, "ingredients": [{"name": name, "amount": hungarian(amount)} for amount, _, name in foods]}})
    return recipes


SOURCE = (HERE / "starter_recipes.txt").read_text("utf-8")
STARTERS = read(SOURCE)
# The "~" line of each: when its steps start, where, and what lies there. recipe_steps.noted reads it.
PLANS = dict(zip((recipe["starter"] for recipe in STARTERS), (line[2:] for line in SOURCE.splitlines() if line.startswith("~ ")), strict=True))
OTHER = {}
PAIRS = {}  # {a name in either language, folded, also in the singular: (English, Hungarian)}
for _recipe in STARTERS:
    for _one, _two in zip(_recipe["ingredients"], _recipe["hu"]["ingredients"]):
        OTHER[fold(_one["name"])], OTHER[fold(_two["name"])] = fold(_two["name"]), fold(_one["name"])
        for _name in (fold(_one["name"]), fold(_two["name"])):
            PAIRS[_name] = (_one["name"], _two["name"])
for _name, _pair in list(PAIRS.items()):
    if len(_key(_name).split()) == len(_name.split()):  # "red onions" must not answer for "onion"
        PAIRS.setdefault(_key(_name), _pair)


def in_language(recipe, hungarian):
    """The recipe as one language shows it."""
    told = recipe.get("hu")
    recipe = {key: value for key, value in recipe.items() if key != "hu"}
    return {**recipe, **told} if told and hungarian else recipe


def with_pictures(recipes, pictures):
    """The recipes with the names of their pictures, which are put beside the family's own ones when they are not there yet."""
    found = []
    for recipe in recipes:
        file, name = PICTURES / f"{recipe['starter']}.jpg", ""
        if file.is_file():
            data = file.read_bytes()
            name = hashlib.sha256(data).hexdigest()
            if not pictures.has(name):
                pictures.folder.mkdir(parents=True, exist_ok=True)
                for small in (True, False):
                    pictures.path(name, small).write_bytes(data)
        found.append({**recipe, "picture": name})
    return found
