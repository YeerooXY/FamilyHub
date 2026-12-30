"""The Shop screen over HTTP (27 Dec 2026): a shop's shelves, a product's page and picture, and how many of it are on the list.

Everything comes from the price cache; a picture is fetched from the price tracker the first time someone sees it."""
import hashlib
import os
import secrets
import threading
import time

from flask import g, jsonify, request, send_file

from . import public_fetch
from .groceries_aisles import fold
from .grocery_basics import FOODS, missing
from .grocery_catalogue import CHAIN
from .grocery_nutrition import Nutrition, fetch_food
from .grocery_own import plain_found, unpriced
from .grocery_own_routes import shop_offers
from .grocery_prices import PICTURES, match
from .grocery_sites import PHOTOS
from .grocery_shelves import BASICS, SHELF_OF, SHELVES, amount_for, by_kind, count_of, front, label, list_name, offers, once, same, search, usual_first, view
from .recipe_pictures import PictureError, RecipePictures
from .state import state_path

MAX_COUNT, LONG = 99, 60
FOOD_KINDS = {kind for kind, *_ in FOODS.values()}
SMALL = "scale=320:320:force_original_aspect_ratio=decrease"
LARGE = "scale='min(800,iw)':'min(800,ih)':force_original_aspect_ratio=decrease"


class ProductPictures:
    """Product photos in two sizes, named by the product. They can be fetched again, so no backup holds them."""

    def __init__(self, folder, prices, resources, fetch):
        self.folder, self.prices, self.fetch = folder, prices, fetch
        self.converter, self.slots = RecipePictures(folder, resources), threading.BoundedSemaphore(4)

    def path(self, id, small):
        return self.folder / f"{hashlib.sha256(id.encode()).hexdigest()}{'-s' if small else ''}.jpg"

    def get(self, id, small):
        """The file of a picture, or None when the tracker has none."""
        path = self.path(id, small)
        if path.is_file():
            return path
        product = self.prices.anywhere([id]).get(id)
        if not product or not product["picture"].startswith((PICTURES, *PHOTOS)):
            return None
        with self.slots:
            if path.is_file():
                return path
            try:
                data = self.fetch(product["picture"], 6 * 1024 * 1024, accept="image/jpeg,image/png,image/webp", seconds=10)[2]
                large = self.converter._convert(data, LARGE)
                self.folder.mkdir(parents=True, exist_ok=True)
                for picture, target in ((self.converter._convert(large, SMALL), self.path(id, True)), (large, self.path(id, False))):
                    temporary = target.with_suffix("." + secrets.token_hex(8) + ".tmp")
                    try:
                        temporary.write_bytes(picture)
                        os.replace(temporary, target)
                    finally:
                        temporary.unlink(missing_ok=True)
            except public_fetch.Status as error:
                if error.code in (404, 410):
                    self.prices.drop_picture(id)  # the tracker names a picture it does not have
                return None
            except (*public_fetch.ERRORS, PictureError):
                return None
        return path


def register(app, cfg, groceries, prices, mine, own, read, refresher, choices, favourites, shop_view, resources, require_family, body, api_error, fresh):
    pictures = ProductPictures(state_path(cfg, ".grocery-pictures"), prices, resources, cfg.get("GROCERY_PICTURE_FETCH", public_fetch.fetch))
    nutrition = Nutrition(prices, cfg.get("GROCERY_FOOD_FETCH", fetch_food))
    app.extensions.update(grocery_pictures=pictures, grocery_nutrition=nutrition)

    def find_shop(id):
        found = prices.branches(ids=prices.instead([id[:40]]))
        if not found:
            raise api_error("This shop is no longer in the price list. Choose another one.", 404)
        if found[0]["id"] not in choices.shops() and prices.visit([found[0]["id"]]):
            read()
        return shop_view(found[0], prices.fetched())

    def answer(shop, **more):
        return fresh(jsonify(shop=shop, fetching=not shop["ready"] and not shop["empty"] and not refresher.failed, failed=refresher.failed, **more))

    def stock(paid, shop):
        """What a shop sells, each product once: of two under one name and price, the one the family chose or likes."""
        return once(paid.all(shop["id"]), {*favourites.liked(), *[choice.get("product") for choice in choices.all().values()]})

    def usual(kinds, products):
        """What the family buys most, as this shop sells it, or None before anything was bought."""
        by_id, remembered, found = {product["id"]: product for product in products}, choices.all(), {}
        for name in groceries.bought(40):
            group, product = match(name, "", remembered.get(fold(name)))
            chosen = by_id.get(product) if product else next(iter(usual_first(kinds.get(group, []), group)), None) if group else None
            if chosen:
                found.setdefault(chosen["id"], chosen)
        return list(found.values())

    @app.get("/api/groceries/shop/<shop_id>")
    def grocery_shelves(shop_id):
        """The first products of every shelf of one branch."""
        require_family()
        shop = find_shop(shop_id)
        paid = mine()
        products = stock(paid, shop)
        marked = favourites.marked(paid, shop, products)
        kinds, shelves, shown = by_kind([*products, *marked]), [], set()

        def shelf(id, found, total):
            if found:
                shelves.append({"id": id, "count": total, "products": [view(product) for product in found]})
        if request.args.get("liked") == "1":  # apps from before 28 Dec 2026 have no name for these shelves
            remembered = choices.all()
            often = [match(name, "", remembered.get(fold(name))) for name in groceries.bought(20)]
            reduced = favourites.on_offer(paid, app.extensions["grocery_shops_asked"](), shop["chain"], often)
            shelf("liked-offers", reduced, len(reduced))
            shown = {product["id"] for product in reduced}
            liked = favourites.shelf(paid, shop, products)
            shelf("liked", liked, len(liked))
        bought = usual(kinds, [*products, *marked])
        if len(bought) < 3:  # too few for a shelf of their own
            basics = [entry for group in BASICS for entry in usual_first(kinds.get(group, []), group)[:1]]
            bought = list({product["id"]: product for product in [*bought, *basics]}.values())
            shelf("basics", bought[:12], len(bought))
        else:
            shelf("usual", bought[:20], len(bought))
        reduced = offers(products, 1000)
        shelf("offers", [product for product in reduced if product["id"] not in shown][:12], len(reduced))
        for id, (_, groups) in SHELVES.items():
            shelf(id, front(kinds, groups), sum(len(kinds.get(group, [])) for group in groups))
        aisles = [{"id": id, "picture": next((product["id"] for product in front(kinds, groups, 4) if product["picture"]), None)}
                  for id, (_, groups) in SHELVES.items() if any(group in kinds for group in groups)]
        return answer(shop, aisles=aisles, shelves=shelves)

    @app.get("/api/groceries/shop/<shop_id>/aisles/<aisle>")
    def grocery_shelf(shop_id, aisle):
        """One aisle: its kinds of products, and the products of one kind or a mix of all."""
        require_family()
        if aisle not in SHELVES and aisle != "offers":
            raise api_error("Unknown aisle.", 404)
        shop, kind = find_shop(shop_id), request.args.get("kind", type=int)
        paid = mine()
        products = stock(paid, shop)
        if aisle == "offers":
            return answer(shop, id=aisle, kinds=[], products=[view(product) for product in offers(products, LONG)])
        products += favourites.marked(paid, shop, products)
        kinds, groups = by_kind(products), SHELVES[aisle][1]
        found = usual_first(kinds.get(kind, []), kind)[:2 * LONG] if kind in groups else front(kinds, groups, LONG)
        more = prices.kinds_elsewhere() | FOOD_KINDS
        if kind in groups and (kind in FOOD_KINDS or kind not in kinds):  # then what another shop has of this kind, and everyday foods without a price
            found += elsewhere(shop, products, usual_first(prices.elsewhere(category=kind), kind))[:2 * LONG]
            found += [unpriced(*entry) for entry in missing([*products, *found], kind)]
        return answer(shop, id=aisle, kinds=[{"id": group, "label": label(group)} for group in groups if group in kinds or group in more], products=[view(product) for product in found])

    @app.get("/api/groceries/shop/<shop_id>/search")
    def grocery_shop_search(shop_id):
        require_family()
        shop = find_shop(shop_id)
        text = request.args.get("q", "")[:60]
        paid = mine()
        products = stock(paid, shop)
        products += favourites.marked(paid, shop, products)
        found = search(products, text, LONG)
        known = {product["id"] for product in found}  # then what this shop has no price for: fruit, vegetables and scanned products
        more = [*plain_found(text, found), *[product for product in own.search(text) if product["id"] not in known]]
        more += elsewhere(shop, [*products, *more], search(prices.elsewhere(text), text, LONG))
        more += [unpriced(*entry) for entry in missing([*products, *more], text=text)[:20]]
        return answer(shop, products=[view(product) for product in [*found, *more]])

    def elsewhere(shop, here, found):
        """Products of another shop's catalogue that this one does not list, with where their price is from."""
        known = {product["id"] for product in here} | {same(product) for product in here}
        return [] if shop["chain"] == CHAIN else [{**product, "at": product["chain"]} for product in once(found) if product["id"] not in known and same(product) not in known]

    def find_product(id):
        product = mine().anywhere([id[:40]]).get(id) or own.find(id[:40])
        if not product:
            raise api_error("This product is no longer sold at your shops.", 404)
        return product

    @app.get("/api/groceries/products/<id>")
    def grocery_product(id):
        """One product with its price at each of the shops asked for; the first of them that has it says what the page shows."""
        require_family()
        product, shops = find_product(id), app.extensions["grocery_shops_asked"]()
        paid, sold = mine(), favourites.sold_at(id)
        per, offers_ = shop_offers(paid, shops, product)
        chains = {branch["id"]: branch["chain"] for branch in prices.branches(ids=shops)}
        for offer in offers_:
            if offer["price"] is None and chains.get(offer["shop"]) in sold:
                offer["sold"] = True
        online = None if CHAIN in chains.values() else next(iter(prices.catalogue(id)), None)
        if online:
            share = online["unit_price"] / online["price"] if per and online["unit"] == "kg" else 1
            online = {"chain": CHAIN, "price": round(online["price"] * share), "was": round(online["was"] * share) if online["was"] else None, "seen": online["seen"]}
        shop = request.args.get("at", "")
        product = next((entry for entry in paid.product([shop], id)), product) if shop in shops else product
        if product["price"] is not None and not any(offer["price"] for offer in offers_):
            product = {**product, "at": product["chain"]}
        return fresh(jsonify(product=view(product) | {"shelf": SHELF_OF.get(product["category"], "pantry"), "label": label(product["category"])}, per=per, offers=offers_, online=online, liked=id in favourites.liked()))

    @app.get("/api/groceries/products/<id>/nutrition")
    def grocery_product_nutrition(id):
        require_family()
        return fresh(jsonify(nutrition.of(find_product(id))))

    @app.get("/api/groceries/products/<id>/picture")
    def grocery_product_picture(id):
        require_family()
        path = pictures.get(id[:40], request.args.get("small") == "1")
        if path is None:
            raise api_error("Picture not found.", 404)
        return send_file(path, mimetype="image/jpeg")

    @app.put("/api/groceries/products/<id>")
    def grocery_product_count(id):
        """Puts so many of a product on the list, or takes it off with 0. The number is the whole amount, so a repeated or late request does no harm."""
        require_family()
        count = body(limit=256).get("count")
        if type(count) is not int or not 0 <= count <= MAX_COUNT:
            raise api_error("Choose an amount from 0 to 99.")
        product = find_product(id)
        aisle = SHELVES[SHELF_OF.get(product["category"], "pantry")][0]
        revision, item = groceries.set_product(id, list_name(product), amount_for(product, count) if count else None, aisle, g.user)
        if count and item is None:
            raise api_error("The list is full. Clear the items in the basket first.", 409)
        return fresh(jsonify(revision=revision, item=item and mark([item])[0]))

    def mark(items):
        """Adds to each item the product it stands for, how many presses of + its amount is, and whether there is a photo."""
        remembered = choices.all()
        meant = {item["id"]: (remembered.get(fold(item["name"])) or {}).get("product") for item in items}
        known = prices.anywhere({id for id in meant.values() if id}) if any(meant.values()) else {}
        for item in items:
            id = meant[item["id"]]
            if product := known.get(id) or id and own.find(id):
                item.update(product=product["id"], count=count_of(product, item["amount"]), picture=bool(product["picture"]))
        return items

    return mark
