"""What the shopping cost (27 Dec 2026): one row per receipt, typed in after a trip or later. In the shopping list's
own database, so the nightly backup has it."""
from datetime import date, timedelta
import time
import uuid

from flask import g, jsonify

from .recipe_book import text

MAX_TOTAL, MAX_BILLS = 10_000_000, 5000


def clean(data, api_error):
    """{total, shop, day}: whole forints, where, and the day as 2026-12-27."""
    total, shop, day = data.get("total"), text(data.get("shop", ""), 40, required=False), data.get("day")
    if type(total) is not int or not 0 < total <= MAX_TOTAL:
        raise api_error("Write the total in forints.")
    try:
        when = date.fromisoformat(day)
    except (TypeError, ValueError):
        raise api_error("Choose a day.") from None
    if shop is None or when > date.today() + timedelta(days=1) or when.year < 2000:
        raise api_error("Choose a shop and a day.")
    return total, shop, when.isoformat()


class BillStore:
    def __init__(self, groceries):
        self.groceries = groceries
        with groceries.connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS bills (id TEXT PRIMARY KEY, day TEXT NOT NULL, total INTEGER NOT NULL, shop TEXT NOT NULL, user TEXT NOT NULL, created INTEGER NOT NULL)")

    def all(self):
        with self.groceries.lock, self.groceries.connect() as db:
            return [dict(zip(("id", "day", "total", "shop", "user"), row)) for row in
                    db.execute("SELECT id, day, total, shop, user FROM bills ORDER BY day DESC, created DESC LIMIT ?", (MAX_BILLS,))]

    def add(self, total, shop, day, user):
        with self.groceries.lock, self.groceries.connect() as db:
            db.execute("INSERT INTO bills VALUES (?, ?, ?, ?, ?, ?)", (uuid.uuid4().hex, day, total, shop, user, int(time.time() * 1000)))
            self.groceries._bump(db)

    def change(self, id, total, shop, day):
        with self.groceries.lock, self.groceries.connect() as db:
            found = db.execute("UPDATE bills SET total = ?, shop = ?, day = ? WHERE id = ?", (total, shop, day, id)).rowcount
            self.groceries._bump(db)
            return bool(found)

    def delete(self, id):
        with self.groceries.lock, self.groceries.connect() as db:
            found = db.execute("DELETE FROM bills WHERE id = ?", (id,)).rowcount
            self.groceries._bump(db)
            return bool(found)


def register(app, groceries, require_family, body, api_error, fresh, item_id):
    bills = BillStore(groceries)

    def answer(status=200):
        return fresh(jsonify(bills=bills.all())), status

    @app.get("/api/groceries/bills")
    def grocery_bills():
        require_family()
        return answer()

    @app.post("/api/groceries/bills")
    def grocery_bill_add():
        require_family()
        bills.add(*clean(body(limit=1024), api_error), g.user)
        return answer(201)

    @app.put("/api/groceries/bills/<raw_id>")
    def grocery_bill_change(raw_id):
        require_family()
        if not bills.change(item_id(raw_id), *clean(body(limit=1024), api_error)):
            raise api_error("This bill was already deleted.", 404)
        return answer()

    @app.delete("/api/groceries/bills/<raw_id>")
    def grocery_bill_delete(raw_id):
        require_family()
        if not bills.delete(item_id(raw_id)):
            raise api_error("This bill was already deleted.", 404)
        return answer()
