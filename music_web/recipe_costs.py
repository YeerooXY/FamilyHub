"""What a portion of a recipe costs (24 Dec 2026): the part of each pack the dish uses, at the one shop where it is cheapest.

The shopping total counts whole packs; a card in the recipe book compares dishes, so 30 g of butter counts as 30 g."""
from .groceries_aisles import fold, guess_aisle
from .grocery_groups import GROUPS, tap_water
from .grocery_prices import BASE, match, wanted

SOLID = {"produce", "meat", "dairy", "bakery"}


def share(product, need, group):
    """The price of the needed amount as this product, whatever its pack holds. None when the two cannot be compared."""
    kind, value = need
    counted = product["unit"] not in BASE
    size = product["pack"] * (1 if counted else BASE[product["unit"]])
    if counted and group and group.piece:
        size, counted = size * group.piece, False
    if kind in ("weight", "spoon"):
        return None if counted else product["price"] * value / size
    if kind == "count" and counted:
        return product["price"] * value / size
    usual = (group.piece if kind == "count" and group and group.piece else group.usual) if group else size
    return product["price"] * (value if kind == "count" else 1) * usual / size


def weight(entry, need, group):
    """About how much of the dish an ingredient is, in grams, to judge how much of it has a price."""
    kind, value = need
    if kind in ("weight", "spoon"):
        return value
    piece = (group.piece or (60 if group.id == 14 else group.usual)) if group else 120 if guess_aisle(entry["name"]) in SOLID else 10
    return piece * (value if kind == "count" else 1)


def portion(recipe, shops, products, remembered):
    """{cost, whole} of one portion in forints, or None when too little of the dish has a price to say anything.

    whole is false when something that matters has no price, so the real figure is higher. products(group, product) gives
    the offers at the shops; remembered is what the family's names mean."""
    priced, known, unknown = [], 0, 0
    for entry in recipe["ingredients"]:
        if not entry["amount"] or tap_water(entry["name"]):
            continue
        group_id, product_id = match(entry["name"], entry["amount"], remembered.get(fold(entry["name"])))
        group = GROUPS.get(group_id)
        need, offers = wanted(entry["amount"], group), {}
        for product in products(group_id, product_id):
            worth = share(product, need, group)
            if worth is not None:
                offers[product["shop"]] = min(worth, offers.get(product["shop"], worth))
        if offers:
            priced.append(offers)
            known += weight(entry, need, group)
        else:
            unknown += weight(entry, need, group)
    if not priced or unknown * 2 > known:
        return None
    totals = [(sum(shop not in offers for offers in priced), sum(offers.get(shop, 0) for offers in priced)) for shop in shops]
    missing, total = min(totals)
    return {"cost": round(total / recipe["portions"]), "whole": not missing and unknown * 20 <= known}
