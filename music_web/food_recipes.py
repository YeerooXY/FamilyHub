"""One portion of a saved recipe as a food for the diary (29 Dec 2026), worked out from its ingredients' typical figures.

When too much of the dish has no such figures, the finder is asked with the ingredients instead."""
from .food_store import VALUES, clean_food
from .grocery_groups import GROUPS, tap_water
from .grocery_nutrition import FIELDS, TYPICAL
from .grocery_prices import match, wanted
from .recipe_costs import weight

UNKNOWN = .1
PLANTS = {*range(28, 46), 56, 59, 96, 98} - {41, 42}  # fruit, vegetables and pulses by price group; potatoes do not count for the letter
# Dairy and cured meat per 100 g. The price pages read these from the product's own label, so the shared table leaves them out.
MORE = {int(group): dict(zip(FIELDS, map(float, values.split()), strict=True))
        for line in """
1 3 69|57 3.2 4.7 4.7 2.8 1.8 0 .1
2|46 3.3 4.8 4.8 1.5 1 0 .1
5|205 2.8 3.5 3.5 20 12.8 0 .1
6|134 3 3.8 3.8 12 7.6 0 .1
7 8|62 3.6 4.6 4.6 3.2 2.1 0 .12
9|140 14 3.6 3.6 8 5.1 0 .08
105 106 109 110|350 25 .5 .5 27.5 18 0 1.6
108|410 25 .5 .5 34 21.5 0 1.8
113|270 16.5 1 1 22.5 15 0 2.5
114|240 18 1.5 1 18 12 0 .5
11|540 .2 .4 .3 60 17 0 .7
81|124 3.2 4.2 4.2 10.5 6.7 0 .1
82|292 2.3 3 3 30 19.2 0 .08
88|430 21 1.5 .8 38 14.5 0 3.6
46 47 48 49|255 8.5 49 3 1.8 .4 4 1.2
56|80 2.7 14 4.5 1.3 .2 2.4 .5
26 27|110 18 1.5 1 3.5 1.3 0 2.2
23|270 12 2 .5 24 9 0 2.1
24|255 11 2.5 .5 22.5 8.5 0 2.2
90|330 15 .8 .5 30 11 0 2.8
""".strip().splitlines() for groups, values in [line.split("|")] for group in groups.split()}
SOUPS = ("leves", "soup")


def picture_of(title):
    return "soup" if title.casefold().endswith(SOUPS) else "plate"


def dish(recipe, values, grams, plants):
    values = {key: None if values.get(key) is None else round(min(values[key], limit), 1) for key, limit in VALUES.items()}
    return clean_food({"name": recipe["title"][:80], "place": "home", "brand": "", "icon": picture_of(recipe["title"]), "unit": "portion", "amount": 1, "values": values,
                       "grams": round(grams, 1) if grams else None, "cost": None, "plants": round(min(plants, 100)), "about": True, "rough": True})


def counted(recipe):
    """The food, or None when more than a tenth of the dish has no known figures."""
    total, known, unknown, plants = dict.fromkeys(VALUES, 0), 0, 0, 0
    for entry in recipe["ingredients"]:
        if not entry["amount"] or tap_water(entry["name"]):
            continue
        id, _ = match(entry["name"], entry["amount"], None)
        group = GROUPS.get(id)
        grams = weight(entry, wanted(entry["amount"], group), group)
        typical = TYPICAL.get(id) or MORE.get(id)
        if typical is None:
            unknown += grams
            continue
        known += grams
        plants += grams * (id in PLANTS)
        for key in VALUES:
            total[key] += (typical[key] or 0) * grams / 100
    if not known or unknown > UNKNOWN * (known + unknown):
        return None
    portions = recipe["portions"]
    return dish(recipe, {key: value / portions for key, value in total.items()}, known / portions, 100 * plants / known)


def asked(recipe, finder, who):
    """The finder's figures, added up when it splits the dish into its parts."""
    parts = ", ".join(f"{entry['amount']} {entry['name']}".strip() for entry in recipe["ingredients"])
    found = finder.find(f"1 of {recipe['portions']} portions of one dish, as one food: {recipe['title']}. The whole dish holds {parts}", who)
    if not found or not found[0]:
        return None
    foods = found[0]
    grams = sum(food["grams"] or 0 for food in foods)
    values = {key: None if any(food["values"].get(key) is None for food in foods) else sum(food["values"][key] for food in foods) for key in VALUES}
    return dish(recipe, values, grams, sum(food["plants"] * (food["grams"] or 0) for food in foods) / grams if grams else 0)
