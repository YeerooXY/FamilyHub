"""Prices the family enters, loyalty cards and barcodes over HTTP (28 Dec 2026)."""
from flask import g, jsonify, request

from .grocery_basics import FOODS
from .grocery_nutrition import barcode
from .grocery_own import MAX_PRICE, is_fresh, plain, valid
from .grocery_price_store import CARDS, PLAIN
from .grocery_shelves import SHELF_OF, label, view


def sold_as(paid, shops, product):
    """{shop: product} for the prices beside each other on a product's page: the same product, and for fruit and
    vegetables the cheapest of their kind, because every shop has bananas of its own. The kilo decides, or the piece."""
    found = {entry["shop"]: entry for entry in paid.product(shops, product["id"])}
    if is_fresh(product["category"]):
        unit = "kg" if product["price"] is None else product["unit"]
        for entry in sorted(paid.group(shops, product["category"]), key=lambda entry: (entry["unit"] != unit, entry["unit_price"])):
            found.setdefault(entry["shop"], entry)
    return found


def shop_offers(paid, shops, product):
    """("kg" when the prices are for a kilo, a row for every shop). A shop without a price stays when someone could enter one:
    another shop's own product, a "lidl-" number, is not sold there at all."""
    found, fresh = sold_as(paid, shops, product), is_fresh(product["category"])
    kilo = fresh and (product["price"] is None or product["unit"] == "kg")
    everywhere, rows = fresh or product["id"] in FOODS or bool(barcode(product["id"])), []
    for shop in shops:
        entry = found.get(shop)
        if entry is None:
            if everywhere:
                rows.append({"shop": shop, "price": None})
            continue
        by_weight = kilo and entry["unit"] == "kg"
        rows.append({"shop": shop, "price": round(entry["unit_price"] if by_weight else entry["price"]),
                     "was": round(entry["was"] * (entry["unit_price"] / entry["price"] if by_weight else 1)) if entry["was"] else None,
                     "unit": "" if by_weight or not kilo else entry["unit"], **{key: entry[key] for key in ("with", "until", "seen", "family") if entry.get(key)}})
    return "kg" if kilo else "", rows


def register(app, prices, own, favourites, mine, asked, require_family, body, api_error, fresh):
    def cards_of():
        have = own.cards(g.user)
        return [{"id": card, "chain": chain, "on": card in have} for chain, card in CARDS.items()]

    @app.get("/api/groceries/cards")
    def grocery_cards():
        require_family()
        return fresh(jsonify(cards=cards_of()))

    @app.put("/api/groceries/cards")
    def grocery_choose_cards():
        """The loyalty cards of the person who asks; their prices count for them alone."""
        require_family()
        cards = body(limit=512).get("cards")
        if not isinstance(cards, list) or not all(isinstance(card, str) and card in CARDS.values() for card in cards) or len(set(cards)) != len(cards):
            raise api_error("Choose from the listed cards.")
        revision = own.choose_cards(g.user, cards)
        return fresh(jsonify(revision=revision, cards=cards_of()))

    def target(id, shop):
        """(chain, what the price is for at this shop, the price in its own list): the product shown for the shop on the page."""
        branch = next(iter(prices.branches(ids=[str(shop)[:40]])), None)
        if branch is None:
            raise api_error("This shop is no longer in the price list. Choose another one.", 404)
        product = prices.anywhere([id[:40]]).get(id) or own.find(id[:40])
        if product is None:
            raise api_error("This product is no longer sold at your shops.", 404)
        here = sold_as(prices, [branch["id"]], product).get(branch["id"])
        if here is None and is_fresh(product["category"]):
            here = plain(product["category"])
        return branch["chain"], here or {**product, "family": False}, here and here["price"]

    def switch(id):
        """(the product's number, on or off) of a switch on a product's page."""
        on = body(limit=256).get("on")
        if type(on) is not bool:
            raise api_error("Invalid choice.")
        if on and not (prices.anywhere([id[:40]]).get(id) or own.find(id[:40])):
            raise api_error("This product is no longer sold at your shops.", 404)
        return id[:40], on

    @app.put("/api/groceries/products/<id>/liked")
    def grocery_like(id):
        """One of the family's favourites, or no longer."""
        require_family()
        id, on = switch(id)
        if not favourites.like(id, on, g.user):
            raise api_error("The favourites are full. Remove one first.", 409)
        return fresh(jsonify(on=on))

    @app.put("/api/groceries/products/<id>/sold")
    def grocery_sold_here(id):
        """Someone saw this product at a shop that does not list it, or takes that back."""
        require_family()
        branch = next(iter(prices.branches(ids=[request.args.get("shop", "")[:40]])), None)
        if branch is None:
            raise api_error("This shop is no longer in the price list. Choose another one.", 404)
        id, on = switch(id)
        if not favourites.sell(branch["chain"], id, on, g.user):
            raise api_error("The family has marked too many products. Remove one first.", 409)
        return fresh(jsonify(on=on))

    @app.put("/api/groceries/products/<id>/price")
    def grocery_enter_price(id):
        """What someone in the family saw at a shop: for a kilo, for one, or for a pack of so many grams."""
        require_family()
        data = body(limit=512)
        price, per, grams = data.get("price"), data.get("per", ""), data.get("grams")
        if type(price) is not int or not 1 <= price <= MAX_PRICE:
            raise api_error("Enter the price in forints.")
        if per not in ("", "kg", "each", "pack") or grams is not None and (type(grams) is not int or not 5 <= grams <= 50_000):
            raise api_error("Enter the weight of the pack in grams.")
        chain, product, listed = target(id, data.get("shop"))
        return fresh(jsonify(revision=own.enter(chain, product, listed, price, per, grams, g.user)))

    @app.delete("/api/groceries/products/<id>/price")
    def grocery_forget_price(id):
        require_family()
        chain, product, _ = target(id, request.args.get("shop", ""))
        return fresh(jsonify(revision=own.forget(chain, product["id"])))

    def shown(product):
        return fresh(jsonify(product=view(product) | {"shelf": SHELF_OF.get(product["category"], "pantry"), "label": label(product["category"])}))

    def read_code(raw):
        code = valid(raw[:20])
        if code is None:
            raise api_error("This barcode could not be read. Scan it again.")
        return code

    @app.get("/api/groceries/barcodes/<raw>")
    def grocery_barcode(raw):
        """The product of a barcode: from the shops' lists, from what the family scanned, or by its name at Open Food Facts.
        product is null when nobody knows it; scales says the code was printed by a shop for one weighed bag."""
        require_family()
        code = read_code(raw)
        product = mine().anywhere([code]).get(code) or mine().anywhere([code.lstrip("0")]).get(code.lstrip("0")) or own.find(code)
        if product is None and barcode(code) is None:
            return fresh(jsonify(product=None, scales=True))
        product = product or own.look_up(code, g.user)
        return shown(product) if product else fresh(jsonify(product=None))

    @app.put("/api/groceries/barcodes/<raw>")
    def grocery_name_barcode(raw):
        """The name someone types for a product that no list knows."""
        require_family()
        code, name = read_code(raw), body(limit=512).get("name")
        if not isinstance(name, str) or not 2 <= len(name.strip()) <= 80 or code.startswith(PLAIN):
            raise api_error("Enter the product's name.")
        return shown(own.find(code) or own.add(code, name, g.user))
