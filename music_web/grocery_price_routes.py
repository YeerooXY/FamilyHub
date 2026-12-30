"""Prices on the shopping list: what each item costs at the family's shops, where the list is cheapest, and which
product an item means (23 Dec 2026). The chosen branches and products belong to the family and live with the list."""
import json
from types import SimpleNamespace

from flask import g, jsonify, request

from . import grocery_own_routes, grocery_shop_routes
from .groceries_aisles import fold
from .grocery_groups import GROUPS
from .grocery_own import OwnPrices, fetch_name
from .grocery_price_store import CardPrices, PriceStore
from .grocery_prices import Refresher, cost, fetch_json, match, plan, price_item, wanted
from .grocery_catalogue import CatalogueReader
from .grocery_favourites import Favourites
from .grocery_sites import PAUSE as SITE_PAUSE, SiteReader, fetch_page
from .recipe_costs import portion
from .state import state_path

MAX_SHOPS = 6
NEAR = 15_000  # metres; a chain whose nearest branch is further away is left out, unless that leaves fewer than three


class PriceChoices:
    """The family's branches and remembered products, in the shopping list's own database."""

    def __init__(self, groceries, prices):
        self.groceries, self.prices = groceries, prices
        with groceries.connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS price_shops (position INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE)")
            db.execute("CREATE TABLE IF NOT EXISTS price_choices (name TEXT PRIMARY KEY, data TEXT NOT NULL)")

    def shops(self):
        """The family's branches, with a stand-in for one that lists no prices."""
        return self.prices.instead(self.kept())

    def kept(self):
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


def register(app, cfg, groceries, resources, require_family, body, api_error, fresh, item_id):
    prices = PriceStore(state_path(cfg, ".grocery-prices.sqlite3"))
    choices = PriceChoices(groceries, prices)
    refresher = Refresher(prices, lambda: [*choices.shops(), *prices.instead(prices.visited()), *choices.kept(), *prices.visited()], cfg.get("GROCERY_PRICE_FETCH", fetch_json), cfg.get("GROCERY_PRICE_PAUSE", 0.15))
    app.extensions["grocery_prices"] = (prices, refresher)
    own = OwnPrices(groceries, prices, cfg.get("GROCERY_NAME_FETCH", fetch_name))
    # A server whose tracker is replaced, a test, reads no shop's site unless it brings a stand-in for that as well.
    site_fetch = cfg.get("GROCERY_SITE_FETCH", None if "GROCERY_PRICE_FETCH" in cfg else fetch_page)
    sites = SiteReader(prices, lambda: {shop["chain"] for shop in prices.branches(ids=[*choices.shops(), *prices.visited()])}, site_fetch, cfg.get("GROCERY_SITE_PAUSE", SITE_PAUSE))
    app.extensions["grocery_sites"] = sites
    favourites = Favourites(groceries, prices, own)

    def wanted_most():
        """The products whose price should be today's: favourites, those marked at a shop, and what the family has on its list or often buys."""
        remembered = choices.all()
        names = [item["name"] for item in groceries.items()[1]] + groceries.bought(40)
        return [*favourites.wanted(), *[product for name in names if (product := (remembered.get(fold(name)) or {}).get("product"))]]
    catalogue = CatalogueReader(prices, choices.shops, site_fetch, first=wanted_most)
    app.extensions["grocery_catalogue"] = catalogue

    def read():
        refresher.start()
        if site_fetch:
            sites.start()
        if site_fetch is fetch_page:
            catalogue.start()
    if choices.shops() or prices.visited():
        read()

    def mine():
        """The prices as the person who asks pays them, with the loyalty cards they have."""
        return CardPrices(prices, own.cards(g.user))

    def shop_view(shop, fetched):
        """updated is this branch's own date. empty: it listed nothing today and has no older prices either."""
        ready = shop["id"] in fetched
        return {**shop, "ready": ready, "updated": fetched.get(shop["id"]), "empty": not ready and shop["id"] in prices.bare()}

    def asked():
        """The branches of this request: those near the person who asks, kept on their device, or the family's own."""
        ids = list(dict.fromkeys(request.args.get("shops", "")[:400].split(",")))[:MAX_SHOPS]
        ids = prices.instead([shop["id"] for shop in prices.branches(ids=ids)])
        if not ids:
            return choices.shops()
        if set(ids) - set(choices.shops()) and prices.visit(ids):
            read()
        return ids
    app.extensions["grocery_shops_asked"] = asked

    def chosen(fetched=None, ids=None):
        fetched = prices.fetched() if fetched is None else fetched
        return [shop_view(shop, fetched) for shop in prices.branches(ids=choices.shops() if ids is None else ids)]

    def find_item(raw):
        wanted_id = item_id(raw)
        for item in groceries.items()[1]:
            if item["id"] == wanted_id:
                return item
        raise api_error("This item is no longer on the list.", 404)

    def price_rows(items):
        """What rows of {id, name, amount, done} cost at the branches asked for, and where all of them are cheapest."""
        fetched, remembered = prices.fetched(), choices.all()
        shops = chosen(fetched, asked())
        ids = [shop["id"] for shop in shops if shop["ready"]]
        paid = mine()
        priced = {item["id"]: price_item(paid, ids, item["name"], item["amount"], remembered.get(fold(item["name"]))) for item in items}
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
        ids, paid = [id for id in choices.shops() if id in fetched], mine()

        def products(group, product):
            if group is None and product is None:
                return []
            if (group, product) not in known:
                known[group, product] = paid.product(ids, product) if product else paid.group(ids, group)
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
        """The nearest branch of each chain, from where the person is or from a town they name. The place is used once and not kept."""
        require_family()
        place = body(limit=512)
        lat, lon, town = place.get("lat"), place.get("lon"), place.get("place")
        if set(place) == {"place"} and isinstance(town, str) and town.strip():
            point = None
        elif type(lat) in (int, float) and type(lon) in (int, float) and -90 <= lat <= 90 and -180 <= lon <= 180:
            point = lat, lon
        else:
            raise api_error("Invalid location.")
        try:
            refresher.load_branches()
        except (OSError, ValueError, KeyError, TypeError):
            if not prices.fetched().get("branches"):
                raise api_error("The list of shops could not be loaded. Try again later.", 503) from None
        point = point or prices.centre(town[:60])
        if point is None:
            raise api_error("No shop was found there. Try a town or a postcode.", 404)
        around = prices.nearby(*point)
        places = {shop["id"]: shop for shop in prices.branches(ids=[id for _, id in around[:400]])}
        nearest, all_near = {}, [{**places[id], "distance": distance} for distance, id in around[:400] if id in places]
        for shop in all_near:
            nearest.setdefault(shop["chain"], shop)
        by_id = {shop["id"]: shop for shop in all_near}
        nearest = {chain: by_id.get(prices.instead([shop["id"]])[0], shop) for chain, shop in nearest.items()}
        near = [shop for place, shop in enumerate(nearest.values()) if place < 3 or shop["distance"] <= NEAR][:MAX_SHOPS]
        ids = [shop["id"] for shop in near]
        if ids and not choices.shops():
            choices.choose_shops(ids)  # the first shops anyone picks price the family's recipes too, until they choose others
        if ids and prices.visit(ids):
            read()
        fetched = prices.fetched()
        return fresh(jsonify(chosen=chosen(), found=all_near[:20], near=[shop_view(shop, fetched) for shop in near]))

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
            read()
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
        found = price_item(mine(), ids, item["name"], item["amount"], {"group": group.id})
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
        need, paid = wanted(item["amount"]), mine()
        if search.strip():
            words = fold(search).split()
            groups = [group for group in GROUPS.values() if all(any(word in fold(text) for text in (group.en, group.hu, *group.names)) for word in words)][:3]
            found = offers(paid.search(ids, search), need, None)[:12]
        else:
            groups = [GROUPS[group_id]] if group_id else []
            found = offers(paid.group(ids, group_id), need, GROUPS[group_id]) if group_id else []
            # The cheapest at each branch first, then the next cheapest anywhere, five in all.
            firsts = {offer["shop"]: offer for offer in reversed(found)}.values()
            found = sorted([*firsts, *[offer for offer in found if offer not in firsts][:max(0, 5 - len(firsts))]], key=lambda offer: offer["cost"])
            if product_id and all(offer["product"] != product_id for offer in found):
                found = offers(paid.product(ids, product_id), need, None) + found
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

    mark = grocery_shop_routes.register(app, cfg, groceries, prices, mine, own, read, refresher, choices, favourites, shop_view, resources, require_family, body, api_error, fresh)
    grocery_own_routes.register(app, prices, own, favourites, mine, asked, require_family, body, api_error, fresh)
    return SimpleNamespace(rows=price_rows, portions=portion_prices, mark=mark)
