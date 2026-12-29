"""One portion of a saved recipe as a food for the diary (29 Dec 2026), worked out from its ingredients' typical figures.

When too much of the dish has no such figures, the finder is asked with the ingredients instead."""
from .food_store import VALUES, clean_food
from .groceries_aisles import fold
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
# Things the price groups do not know, per 100 g, by their folded names in both languages (USDA FoodData Central, public domain).
NAMED = {name: dict(zip(FIELDS, map(float, values.split()), strict=True))
         for line in """
oats;zabpehely|379 13.2 57.7 1 6.5 1.2 10.1 .01
honey;mez|304 .3 82.2 82.1 0 0 .2 .01
jam;lekvar|278 .4 67.8 48.5 .1 0 1.1 .08
peanuts;foldimogyoro|567 25.8 7.6 4.7 49.2 6.3 8.5 .05
tinned tuna;tonhalkonzerv|116 25.5 0 0 .8 .2 0 .6
tinned red beans;vorosbab konzerv|124 7.8 14.7 2 1 .2 5.5 .7
tortillas;tortillalap|306 8.2 47 3.7 8 2 3.5 1.8
tomato juice;paradicsomle|17 .9 3.1 2.6 .3 0 .4 .6
soy sauce;szojaszosz|53 8.1 4.1 .4 .6 .1 .8 13.7
breadcrumbs;zsemlemorzsa|395 13.4 67.5 6.2 5.3 1.2 4.5 1.8
mustard;mustar|60 3.7 1.8 .9 3.3 .2 4 2.8
curry powder;currypor|325 14.3 2.6 2.8 14 1.6 53.2 .13
ground paprika;pirospaprika|282 14.1 19.1 10.3 12.9 2.1 34.9 .17
red onions;lilahagyma|40 1.1 7.6 4.2 .1 0 1.7 .01
mushrooms;gomba|22 3.1 2.3 2 .3 .1 1 .01
pumpkin;sutotok|26 1 6 2.8 .1 .1 .5 0
blueberries;afonya|57 .7 12.1 10 .3 0 2.4 0
parsley root;petrezselyemgyoker|75 1.2 13.1 4.8 .3 .1 4.9 .01
mineral water;asvanyviz|0 0 0 0 0 0 0 0
iceberg lettuce;jegsalata|14 .9 1.8 2 .1 0 1.2 .03
""".strip().splitlines() for names, values in [line.split("|")] for name in names.split(";")}
VEGETABLES = {"red onions", "lilahagyma", "mushrooms", "gomba", "pumpkin", "sutotok", "blueberries", "afonya", "iceberg lettuce", "jegsalata", "tinned red beans", "vorosbab konzerv", "tomato juice", "paradicsomle"}
EATEN = {17: .62, 19: .66, 20: .55, 118: .6}  # what is left of meat without its bones, by price group
WEIGHS = {"tortillas": 62, "tortillalap": 62, "bananas": 118, "banan": 118}  # one piece, in grams, without the peel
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
        name = fold(entry["name"])
        typical = TYPICAL.get(id) or MORE.get(id) or NAMED.get(name)
        kind, value = wanted(entry["amount"], group)
        if kind == "count" and name in WEIGHS:
            grams = value * WEIGHS[name]
        grams *= EATEN.get(id, 1)
        if typical is None:
            unknown += grams
            continue
        known += grams
        plants += grams * (id in PLANTS or name in VEGETABLES)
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
