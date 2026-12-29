"""Fitness entries stored per profile and synced across devices."""
from contextlib import contextmanager
import json
import re
import sqlite3
import threading

from flask import g, jsonify, request

from . import fitness_photos
from .fitness_kinds import HEART, _number, clean_activity, clean_cardio, clean_lift, clean_program
from .fitness_profile import clean_goal, clean_plan, clean_profile, clean_setup, clean_place, clean_workout
from .state import state_path
from .sudoku_kind import clean_sudoku
from .shapes_kind import clean_shapes
from .topple_kind import clean_topple
from .training_kind import clean_training
from .wordfamilies_kind import clean_wordfamilies

ID = re.compile(r"[a-f0-9]{32}")
STOPS = ("Runner", "Ceiling", "Disconnected", "Safety")
MAX_ENTRIES = 5000
PLACES_OWNER = "\0fitness-places"


def clean_beep(data):
    """A beep-test attempt: level and shuttle reached, distance, why it ended and the plan that was used."""
    keys = ("level", "shuttle", "total_shuttles", "distance_m", "stopped_by", "last_speed_kmh", "start_kmh", "step_kmh", "ceiling_level", "rung")
    if not isinstance(data, dict) or set(data) - set(keys):
        return None
    ints = {"level": (1, 40), "shuttle": (0, 60), "total_shuttles": (0, 5000), "ceiling_level": (1, 40), "rung": (0, 40)}
    floats = {"distance_m": (0, 100000), "last_speed_kmh": (0, 30), "start_kmh": (0, 30), "step_kmh": (0, 5)}
    if data.get("stopped_by") not in STOPS:
        return None
    required = {key: bounds for key, bounds in ints.items() if key != "rung" or "rung" in data}
    if any(type(data.get(key)) is not int or not low <= data[key] <= high for key, (low, high) in required.items()):
        return None
    if any(not _number(data.get(key), low, high) for key, (low, high) in floats.items()):
        return None
    return data


def clean_weighin(data):
    if not isinstance(data, dict) or set(data) - {"kg", "body_fat_percent"} or not _number(data.get("kg"), 20, 400):
        return None
    if "body_fat_percent" in data and not _number(data["body_fat_percent"], 2, 70):
        return None
    return data


CLEANERS = {"beep": clean_beep, "weighin": clean_weighin, "lift": clean_lift, "program": clean_program, "cardio": clean_cardio,
            "activity": clean_activity,
            "profile": clean_profile, "setup": clean_setup, "goal": clean_goal, "plan": clean_plan, "workout": clean_workout, "sudoku": clean_sudoku,
            "wordfamilies": clean_wordfamilies, "shapes": clean_shapes, "topple": clean_topple, "training": clean_training}


class FitnessStore:
    def __init__(self, path):
        self.path, self.lock = path, threading.Lock()
        with self.connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS entries (owner TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (owner, id))")

    @contextmanager
    def connect(self):
        """A connection that commits and is closed afterwards, so the file can be backed up or removed on Windows."""
        db = sqlite3.connect(self.path, timeout=10)
        try:
            with db:
                yield db
        finally:
            db.close()

    def list(self, owner, kind=None):
        query, args = "SELECT id, kind, at, data FROM entries WHERE owner = ?", [owner]
        if kind:
            query, args = query + " AND kind = ?", args + [kind]
        with self.lock, self.connect() as db:
            rows = db.execute(query + " ORDER BY at DESC, id LIMIT ?", args + [MAX_ENTRIES]).fetchall()
        return [{"id": id, "kind": kind, "at": at, "data": json.loads(data)} for id, kind, at, data in rows]

    def shared(self, kind, limit=200):
        """Entries of one kind from every profile, newest first, each with its author. Used for the family's shared treadmill patterns."""
        with self.lock, self.connect() as db:
            rows = db.execute("SELECT owner, id, kind, at, data FROM entries WHERE kind = ? ORDER BY at DESC, id LIMIT ?", (kind, limit)).fetchall()
        return [{"id": id, "kind": kind, "at": at, "author": owner, "data": json.loads(data)} for owner, id, kind, at, data in rows]

    def same(self, kind, id):
        """Every profile's entry with one id, oldest first. A board's results share an id, so this is one board across the family."""
        with self.lock, self.connect() as db:
            rows = db.execute("SELECT owner, at, data FROM entries WHERE kind = ? AND id = ? ORDER BY at, owner", (kind, id)).fetchall()
        return [{"id": id, "kind": kind, "at": at, "author": owner, "data": json.loads(data)} for owner, at, data in rows]

    def put(self, owner, id, kind, at, data, expected_at=None):
        """Saves an entry. Sending the same id again replaces it, so a retry from the phone never duplicates a result.
        An app from before heart rates or timed sets were saved leaves them out when it corrects a set, so the saved ones stay."""
        with self.lock, self.connect() as db:
            known = db.execute("SELECT kind, at, data FROM entries WHERE owner = ? AND id = ?", (owner, id)).fetchone()
            if known and known[0] != kind:
                return None
            if expected_at is not None:
                if expected_at != (known[1] if known else 0):
                    return None
                at = max(at, expected_at + 1)
            if not known and db.execute("SELECT COUNT(*) FROM entries WHERE owner = ?", (owner,)).fetchone()[0] >= MAX_ENTRIES:
                return None
            if known and kind in ("lift", "cardio"):
                saved = json.loads(known[2])
                keep = () if any(key in data for key in HEART) else HEART
                # An app from before the heart rate line was saved sends the same numbers without it.
                if not keep and "bpm_line" not in data and all(data[key] == saved.get(key) for key in ("bpm_avg", "bpm_max")):
                    keep = ("bpm_line",)
                if kind == "lift" and "timed" not in data and data["exercise"] == saved["exercise"]:
                    keep = (*keep, "timed")
                data = {**data, **{key: saved[key] for key in keep if key in saved}}
            db.execute("INSERT OR REPLACE INTO entries VALUES (?, ?, ?, ?, ?)", (owner, id, kind, at, json.dumps(data, separators=(",", ":"))))
        return not known

    def family_days(self):
        """Only exercise identifiers and the day type from each member's latest plan."""
        with self.lock, self.connect() as db:
            rows = db.execute("""SELECT owner, id, at, data FROM entries AS p WHERE kind = 'plan'
                AND NOT EXISTS (SELECT 1 FROM entries AS newer WHERE newer.owner = p.owner AND newer.kind = 'plan'
                AND (newer.at > p.at OR (newer.at = p.at AND newer.id < p.id)))""").fetchall()
        return [{"author": owner, "id": id, "at": at, "kind": "family-days", "data": {"days": [
            {"day": day["day"], "type": day["type"], "exercises": [item["exercise"] for item in day["items"]]}
            for day in json.loads(data)["days"] if day["items"]]}} for owner, id, at, data in rows]

    def delete(self, owner, id):
        with self.lock, self.connect() as db:
            return db.execute("DELETE FROM entries WHERE owner = ? AND id = ?", (owner, id)).rowcount > 0


def register(app, cfg, require_family, body, api_error, profiles, allow):
    store = FitnessStore(state_path(cfg, ".fitness.sqlite3"))
    app.extensions["fitness_store"] = store
    fitness_photos.register(app, store, require_family, api_error)
    from .game_links import register_inbox
    register_inbox(app, store, profiles, require_family, body, allow, api_error)
    from .sudoku_together import register as register_sudoku_together
    register_sudoku_together(app, store, profiles, require_family, body, allow, api_error)

    @app.get("/api/fitness")
    def fitness_list():
        require_family()
        kind = request.args.get("kind")
        if kind is not None and kind not in CLEANERS:
            raise api_error("Unknown kind of fitness result.")
        response = jsonify(entries=store.list(g.user, kind))
        response.cache_control.no_store = True
        return response

    @app.get("/api/fitness/shared/programs")
    def fitness_shared_programs():
        # Treadmill patterns are shared inside the family: anyone can open one, and changing it saves a copy under their own profile.
        require_family()
        response = jsonify(entries=store.shared("program"))
        response.cache_control.no_store = True
        return response

    @app.get("/api/fitness/shared/workouts")
    def fitness_shared_workouts():
        require_family()
        family = {profile["id"] for profile in profiles.list()} - {g.user}
        response = jsonify(entries=store.list(PLACES_OWNER, "place") + [entry for entry in store.family_days() if entry["author"] in family]
                           + [entry for entry in store.shared("workout") if entry["author"] in family and entry["data"].get("shared")])
        response.cache_control.no_store = True
        return response

    @app.put("/api/fitness/shared/places/<entry_id>")
    def fitness_shared_place(entry_id):
        require_family()
        data = body(limit=8192)
        at, expected = data.get("at"), data.get("expected_at")
        cleaned = clean_place(data.get("data"))
        if not ID.fullmatch(entry_id) or cleaned is None or type(at) is not int or not 0 < at < 4102444800 or type(expected) is not int or not 0 <= expected < 4102444800:
            raise api_error("Invalid workout place.")
        created = store.put(PLACES_OWNER, entry_id, "place", at, cleaned, expected_at=expected)
        if created is None:
            raise api_error("This place has changed. Reload it and try again.", 409)
        return jsonify(ok=True), 201 if created else 200

    @app.get("/api/fitness/shared/<any(shapes, topple):kind>/<entry_id>")
    def fitness_shared_board(kind, entry_id):
        # How everyone solved one board of a game. It would give the board away, so it stays empty until you have solved it too.
        require_family()
        if not ID.fullmatch(entry_id):
            raise api_error("Invalid result id.")
        entries = store.same(kind, entry_id)
        if not any(entry["author"] == g.user for entry in entries):
            entries = []
        response = jsonify(entries=entries)
        response.cache_control.no_store = True
        return response

    @app.put("/api/fitness/<entry_id>")
    def fitness_put(entry_id):
        require_family()
        if not ID.fullmatch(entry_id):
            raise api_error("Invalid result id.")
        data = body(limit=8192)
        kind, at = data.get("kind"), data.get("at")
        if not isinstance(kind, str) or kind not in CLEANERS or type(at) is not int or not 0 < at < 4102444800:
            raise api_error("Invalid fitness result.")
        cleaned = CLEANERS[kind](data.get("data"))
        if cleaned is None:
            raise api_error("Invalid fitness result.")
        created = store.put(g.user, entry_id, kind, at, cleaned)
        if created is None:
            raise api_error("This result could not be saved.", 409)
        return jsonify(ok=True), 201 if created else 200

    @app.delete("/api/fitness/<entry_id>")
    def fitness_delete(entry_id):
        require_family()
        if not ID.fullmatch(entry_id):
            raise api_error("Invalid result id.")
        if not store.delete(g.user, entry_id):
            raise api_error("Result not found.", 404)
        return jsonify(ok=True)
