"""Who does the shopping (27 Dec 2026).

Someone takes the family's list to the shop, or asks another person to. Everyone sees who is shopping and what is in
their basket. This lives in the shopping list's own database and moves its revision, so every device hears of it with
the list itself."""
import time

from flask import g, jsonify

HOUR = 3600 * 1000
FORGOTTEN, OLD_ASK = 8 * HOUR, 48 * HOUR  # nobody shops for eight hours: the phone was put away without finishing


class TripStore:
    def __init__(self, groceries):
        self.groceries = groceries
        with groceries.connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS shoppers (user TEXT PRIMARY KEY, started INTEGER NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS shopping_asks (user TEXT PRIMARY KEY, by_user TEXT NOT NULL, at INTEGER NOT NULL)")

    def state(self):
        now = int(time.time() * 1000)
        with self.groceries.lock, self.groceries.connect() as db:
            return {"shoppers": [{"user": user, "started": started} for user, started in
                                 db.execute("SELECT user, started FROM shoppers WHERE started > ? ORDER BY started", (now - FORGOTTEN,))],
                    "asks": [{"user": user, "by": by, "at": at} for user, by, at in
                             db.execute("SELECT user, by_user, at FROM shopping_asks WHERE at > ? ORDER BY at", (now - OLD_ASK,))]}

    def start(self, user):
        with self.groceries.lock, self.groceries.connect() as db:
            db.execute("INSERT OR REPLACE INTO shoppers VALUES (?, ?)", (user, int(time.time() * 1000)))
            db.execute("DELETE FROM shopping_asks WHERE user = ?", (user,))
            return self.groceries._bump(db)

    def finish(self, user):
        """Ends the trip and takes what this person bought off the list. The last shopper takes every ticked item along."""
        with self.groceries.lock, self.groceries.connect() as db:
            db.execute("DELETE FROM shoppers WHERE user = ? OR started <= ?", (user, int(time.time() * 1000) - FORGOTTEN))
            others = db.execute("SELECT COUNT(*) FROM shoppers").fetchone()[0]
            removed = db.execute("DELETE FROM items WHERE done = 1" + (" AND done_by = ?" if others else ""), (user,) if others else ()).rowcount
            return self.groceries._bump(db), removed

    def ask(self, user, by):
        with self.groceries.lock, self.groceries.connect() as db:
            db.execute("INSERT OR REPLACE INTO shopping_asks VALUES (?, ?, ?)", (user, by, int(time.time() * 1000)))
            return self.groceries._bump(db)

    def drop_ask(self, user, by):
        """The person asked says no, or the one who asked takes it back."""
        with self.groceries.lock, self.groceries.connect() as db:
            db.execute("DELETE FROM shopping_asks WHERE user = ? AND (user = ? OR by_user = ?)", (user, by, by))
            return self.groceries._bump(db)


def register(app, groceries, profile_names, phones, require_family, api_error, fresh):
    trips = TripStore(groceries)

    @app.post("/api/groceries/trip")
    def grocery_trip_start():
        require_family()
        return fresh(jsonify(revision=trips.start(g.user), **trips.state()))

    @app.post("/api/groceries/trip/finish")
    def grocery_trip_finish():
        require_family()
        revision, removed = trips.finish(g.user)
        return fresh(jsonify(revision=revision, removed=removed, **trips.state()))

    @app.get("/api/groceries/asks")
    def grocery_asks():
        """Whether someone asked this person to do the shopping."""
        require_family()
        return fresh(jsonify(asks=[ask for ask in trips.state()["asks"] if ask["user"] == g.user]))

    @app.put("/api/groceries/asks/<user>")
    def grocery_ask(user):
        require_family()
        if user == g.user or user not in (names := profile_names()):
            raise api_error("Choose someone else in the family.")
        if any(shopper["user"] == user for shopper in trips.state()["shoppers"]):
            raise api_error("They are already shopping.", 409)
        new = not any(ask["user"] == user and ask["by"] == g.user for ask in trips.state()["asks"])
        revision = trips.ask(user, g.user)
        if new:  # asking again changes nothing, so the phone stays quiet
            phones.send_later(user, "asked", names.get(g.user) or g.user)
        return fresh(jsonify(revision=revision, **trips.state()))

    @app.delete("/api/groceries/asks/<user>")
    def grocery_ask_drop(user):
        require_family()
        return fresh(jsonify(revision=trips.drop_ask(user, g.user), **trips.state()))

    return trips
