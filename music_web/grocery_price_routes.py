"""Prices on the shopping list: what each item costs at the family's shops, where the list is cheapest, and which
product an item means (23 Dec 2026). The chosen branches and products belong to the family and live with the list."""
import json
from types import SimpleNamespace

from flask import jsonify, request

from .groceries_aisles import fold
from .grocery_groups import GROUPS
from .grocery_prices import PriceStore, Refresher, cost, fetch_json, match, plan, price_item, wanted
from .recipe_costs import portion
from .state import state_path

MAX_SHOPS = 6


class PriceChoices:
    """The family's branches and remembered products, in the shopping list's own database."""

    def __init__(self, groceries):
        self.groceries = groceries
        with groceries.connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS price_shops (position INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE)")
            db.execute("CREATE TABLE IF NOT EXISTS price_choices (name TEXT PRIMARY KEY, data TEXT NOT NULL)")

    def shops(self):
        with self.groceries.lock, self.groceries.connect() as db:
            return [row[0] for row in db.execute("SELECT id FROM price_shops ORDER BY position")]

    def choose_shops(self, ids):
        with self.groceries.lock, self.groceries.connect() as db:
            db.execute("DELETE FROM price_shops")
            db.executemany("INSERT INTO price_shops VALUES (?, ?)", enumerate(ids))
            return self.groceries._bump(db)

    def all(self):
        with self.groceries.lock, self.groceries.connect() as db:
            return {name: json.loads(data) for name, data in db.execute("SELECT name, data FROM price_choices")}

    def remember(self, name, choice):
        with self.groceries.lock, self.groceries.connect() as db:
            if choice is None:
                db.execute("DELETE FROM price_choices WHERE name = ?", (fold(name),))
            else:
                db.execute("INSERT OR REPLACE INTO price_choices VALUES (?, ?)", (fold(name), json.dumps(choice)))
            return self.groceries._bump(db)


def register(app, cfg, groceries, require_family, body, api_error, fresh, item_id):
    prices = PriceStore(state_path(cfg, ".grocery-prices.sqlite3"))
    choices = PriceChoices(groceries)
    refresher = Refresher(prices, choices.shops, cfg.get("GROCERY_PRICE_FETCH", fetch_json), cfg.get("GROCERY_PRICE_PAUSE", 0.15))
    app.extensions["grocery_prices"] = (prices, refresher)
    if choices.shops():
        refresher.start()

    def shop_view(shop, fetched):
        """updated is this branch's own date. empty: it listed nothing today and has no older prices either."""
        ready = shop["id"] in fetched
        return {**shop, "ready": ready, "updated": fetched.get(shop["id"]), "empty": not ready and shop["id"] in refresher.later}

    def chosen(fetched=None):
        fetched = prices.fetched() if fetched is None else fetched
        return [shop_view(shop, fetched) for shop in prices.branches(ids=choices.shops())]

    def find_item(raw):
        wanted_id = item_id(raw)
        for item in groceries.items()[1]:
            if item["id"] == wanted_id:
                return item
        raise api_error("This item is no longer on the list.", 404)

    def price_rows(items):
        """What rows of {id, name, amount, done} cost at the family's branches, and where all of them are cheapest."""
        fetched, remembered = prices.fetched(), choices.all()
        shops = chosen(fetched)
        ids = [shop["id"] for shop in shops if shop["ready"]]
        priced = {item["id"]: price_item(prices, ids, item["name"], item["amount"], remembered.get(fold(item["name"]))) for item in items}
        # A branch with no prices at all (the tracker lists a few) takes no part in the totals.
        ids = [id for id in ids if any(id in found for found in priced.values())]
        singles, pair = plan(ids, {item["id"]: {shop: offer["cost"] for shop, offer in priced[item["id"]].items()} for item in items if not item["done"]})
        return dict(
            shops=shops, fetching=any(not shop["ready"] and not shop["empty"] for shop in shops) and not refresher.failed, failed=refresher.failed,
            updated=min((fetched[shop["id"]] for shop in shops if shop["ready"]), default=None),
            items={id: found for id, found in priced.items() if found}, totals=singles if any(priced.values()) else [], pair=pair)

    def portion_prices(recipes):
        """{recipe id: what a portion costs}, each product group read once however many recipes use it."""
        fetched, remembered, known = prices.fetched(), choices.all(), {}
        ids = [id for id in choices.shops() if id in fetched]

        def products(group, product):
            if group is None and product is None:
                return []
            if (group, product) not in known:
                known[group, product] = prices.product(ids, product) if product else prices.group(ids, group)
            return known[group, product]
        found = {recipe["id"]: portion(recipe, ids, products, remembered) for recipe in recipes} if ids else {}
        return {id: price for id, price in found.items() if price}

    @app.get("/api/groceries/prices")
    def grocery_prices():
        require_family()
        revision, items = groceries.items()
        return fresh(jsonify(revision=revision, **price_rows(items)))

    @app.post("/api/groceries/nearby")
    def grocery_nearby():
        require_family()
        point = body(limit=256)
        lat, lon = point.get("lat"), point.get("lon")
        if type(lat) not in (int, float) or type(lon) not in (int, float) or not (-90 <= lat <= 90 and -180 <= lon <= 180):
            raise api_error("Invalid location.")
        try:
            refresher.load_branches()
        except (OSError, ValueError, KeyError, TypeError):
            if not prices.fetched().get("branches"):
                raise api_error("Try searching by postcode.", 503) from None
        return fresh(jsonify(chosen=chosen(), found=prices.nearby(lat, lon)))

    @app.get("/api/groceries/shops")
    def grocery_shops():
        require_family()
        search = request.args.get("q", "")[:60]
        if search.strip():
            try:
                refresher.load_branches()
            except (OSError, ValueError, KeyError, TypeError):
                if not prices.fetched().get("branches"):
                    raise api_error("The list of shops could not be loaded. Try again later.", 503) from None
        return fresh(jsonify(chosen=chosen(), found=prices.branches(search=search) if search.strip() else []))

    @app.put("/api/groceries/shops")
    def grocery_choose_shops():
        require_family()
        ids = body(limit=1024).get("ids")
        if not isinstance(ids, list) or len(ids) > MAX_SHOPS or not all(isinstance(id, str) for id in ids) or len(set(ids)) != len(ids):
            raise api_error("Choose up to 6 shops.")
        found = prices.branches(ids=ids) if ids else []
        if len(found) != len(ids) or len({shop["chain"] for shop in found}) != len(found):
            raise api_error("Choose one branch of each shop.")
        revision = choices.choose_shops(ids)
        if ids:
            refresher.start()
        return fresh(jsonify(revision=revision, chosen=chosen()))

    def offers(products, need, group):
        """One line per product with its cheapest branch, cheapest first."""
        best = {}
        for product in products:
            total = cost(product, need, group)
            if total is not None and (product["id"] not in best or total < best[product["id"]]["cost"]):
                best[product["id"]] = {"product": product["id"], "name": product["name"], "shop": product["shop"], "cost": round(total),
                                       "unit_price": round(product["unit_price"], 1), "unit": product["unit"]}
        return sorted(best.values(), key=lambda offer: offer["cost"])

    def group_option(group, ids, item):
        found = price_item(prices, ids, item["name"], item["amount"], {"group": group.id})
        cheapest = min(found.values(), key=lambda offer: offer["cost"], default=None)
        return {"group": group.id, "label": group.label(), "cost": cheapest and cheapest["cost"],
                "unit_price": cheapest and cheapest["unit_price"], "unit": cheapest and cheapest["unit"]}

    @app.get("/api/groceries/items/<raw_id>/products")
    def grocery_products(raw_id):
        """What an item can mean: its group, the cheapest product at each branch, or a search over everything sold there."""
        require_family()
        item, search = find_item(raw_id), request.args.get("q", "")[:60]
        fetched = prices.fetched()
        ids = [id for id in choices.shops() if id in fetched]
        choice = choices.all().get(fold(item["name"]))
        group_id, product_id = match(item["name"], item["amount"], choice)
        need = wanted(item["amount"])
        if search.strip():
            words = fold(search).split()
            groups = [group for group in GROUPS.values() if all(any(word in fold(text) for text in (group.en, group.hu, *group.names)) for word in words)][:3]
            found = offers(prices.search(ids, search), need, None)[:12]
        else:
            groups = [GROUPS[group_id]] if group_id else []
            found = offers(prices.group(ids, group_id), need, GROUPS[group_id]) if group_id else []
            # The cheapest at each branch first, then the next cheapest anywhere, five in all.
            firsts = {offer["shop"]: offer for offer in reversed(found)}.values()
            found = sorted([*firsts, *[offer for offer in found if offer not in firsts][:max(0, 5 - len(firsts))]], key=lambda offer: offer["cost"])
            if product_id and all(offer["product"] != product_id for offer in found):
                found = offers(prices.product(ids, product_id), need, None) + found
        selected = "none" if choice == {} else f"product:{product_id}" if product_id else f"group:{group_id}" if group_id else "none"
        return fresh(jsonify(selected=selected, groups=[group_option(group, ids, item) for group in groups], products=found))

    @app.put("/api/groceries/items/<raw_id>/product")
    def grocery_choose_product(raw_id):
        """Remembers what the item's name means for the whole family: a group, a product, or no price."""
        require_family()
        item, data = find_item(raw_id), body(limit=1024)
        group, product = data.get("group"), data.get("product")
        if data == {"flexible": True}:
            return fresh(jsonify(revision=choices.remember(item["name"], None)))
        if set(data) - {"group", "product"} or (group is not None and group not in GROUPS) or (group and product):
            raise api_error("Invalid choice.")
        if product is not None and (not isinstance(product, str) or not prices.product(choices.shops(), product)):
            raise api_error("This product is no longer sold at your shops.", 404)
        choice = {"group": group} if group else {"product": product} if product else {}
        return fresh(jsonify(revision=choices.remember(item["name"], choice)))

    return SimpleNamespace(rows=price_rows, portions=portion_prices)
