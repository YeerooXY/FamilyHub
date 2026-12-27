"""Fitness setup entries: who the lifter is, what they can train, their goal and the plan made from it."""
from datetime import date
import re

from .fitness_kinds import _int, _keys, _list, _number, _text, feeling

SEXES = ("female", "male", "other")
GOALS = ("lose", "bulk", "cut", "strength", "maintain")
GROUPS = ("chest", "back", "shoulders", "arms", "legs", "core")
DEVICES = ("phone", "watch", "strap", "treadmill")
DAY_TYPES = ("hypertrophy", "strength", "max", "rest")
EQUIPMENT = ("barbell", "rack", "bench", "dumbbell", "kettlebell", "ez-bar", "trap-bar", "plates", "smith", "cable", "machine", "legpress",
             "pullup-bar", "dip-bars", "rings", "bands", "box", "ab-wheel", "medball", "rope", "mat", "wallbars", "swissball", "roller", "suspension", "battle-rope")
CUSTOM_EQUIPMENT = re.compile(r"custom-[a-z0-9]{1,20}")
STRENGTH_ANSWERS = {"push": 6, "pull": 5, "squat": 5, "plank": 5}
OWN_PLACES = ("gym", "home")
EXERCISE = re.compile(r"[a-z][a-z-]{1,29}")
DAY = re.compile(r"\d{4}-\d{2}-\d{2}")


def _date(value, earliest, latest):
    if not isinstance(value, str) or not DAY.fullmatch(value):
        return None
    try:
        parsed = date.fromisoformat(value)
    except ValueError:
        return None
    return value if earliest <= parsed <= latest else None


def clean_profile(data):
    """Birth date, sex and height. Setup is done once these and the later steps are saved."""
    if not _keys(data, ("birth", "sex", "height_cm")):
        return None
    birth = _date(data["birth"], date(1900, 1, 1), date.today())
    if birth is None or data["sex"] not in SEXES or not _number(data["height_cm"], 100, 250):
        return None
    return {"birth": birth, "sex": data["sex"], "height_cm": data["height_cm"]}


def clean_setup(data):
    """Lift days (0 Monday to 6 Sunday), the exercises available per muscle group and the devices the lifter can connect."""
    if not _keys(data, ("days", "exercises", "devices"), ("equipment", "ladders", "strength", "kit", "favourites", "place", "own", "own_id")):
        return None
    days, devices, exercises = data["days"], data["devices"], data["exercises"]
    if not isinstance(days, list) or not 1 <= len(days) <= 7 or not all(_int(day, 0, 6) for day in days) or len(set(days)) != len(days):
        return None
    if not isinstance(devices, list) or len(devices) > len(DEVICES) or any(item not in DEVICES for item in devices) or len(set(devices)) != len(devices):
        return None
    if not isinstance(exercises, dict) or set(exercises) - set(GROUPS):
        return None
    for group, names in exercises.items():
        if not isinstance(names, list) or len(names) > 80:
            return None
        if any(not isinstance(name, str) or not EXERCISE.fullmatch(name) for name in names) or len(set(names)) != len(names):
            return None
    if not any(exercises.values()):
        return None
    result = {"days": sorted(days), "exercises": exercises, "devices": devices}
    if "place" in data:
        if not isinstance(data["place"], str) or not re.fullmatch(r"[a-f0-9]{32}", data["place"]):
            return None
        result["place"] = data["place"]
    if "own_id" in data:
        if data["own_id"] not in OWN_PLACES + ("none",):
            return None
        result["own_id"] = data["own_id"]
    if "own" in data:
        # The equipment of the lifter's own gym and home, each kept while they train somewhere else.
        own = data["own"]
        if not isinstance(own, dict) or set(own) - set(OWN_PLACES):
            return None
        result["own"] = {place: _clean_gear(gear) for place, gear in own.items()}
        if None in result["own"].values():
            return None
    if "equipment" in data:
        owned = data["equipment"]
        # An empty list is valid: no equipment, bodyweight only.
        if not isinstance(owned, list) or len(owned) > 30 or any(not isinstance(item, str) or not (item in EQUIPMENT or CUSTOM_EQUIPMENT.fullmatch(item)) for item in owned) or len(set(owned)) != len(owned):
            return None
        result["equipment"] = owned
    if "ladders" in data:
        ladders = data["ladders"]
        if not isinstance(ladders, dict) or len(ladders) > 40:
            return None
        for key, steps in ladders.items():
            if not isinstance(key, str) or not (key in EQUIPMENT or CUSTOM_EQUIPMENT.fullmatch(key) or EXERCISE.fullmatch(key)):
                return None
            if not isinstance(steps, list) or not 1 <= len(steps) <= 8:
                return None
            for step in steps:
                if not isinstance(step, list) or len(step) != 3 or not all(_number(value, 0, 500) for value in step):
                    return None
                low, gap, high = step
                if low < 0.5 or high < 0.5 or low > high or gap > 100:
                    return None
        result["ladders"] = ladders
    if "strength" in data:
        strength = data["strength"]
        if not isinstance(strength, dict) or set(strength) - set(STRENGTH_ANSWERS)                 or any(not _int(value, 0, STRENGTH_ANSWERS[key] - 1) for key, value in strength.items()):
            return None
        result["strength"] = strength
    if "favourites" in data:
        # Exercises the lifter starred; the plan and swaps prefer them.
        favourites = data["favourites"]
        if not isinstance(favourites, list) or len(favourites) > 200 or len(set(favourites)) != len(favourites) \
                or any(not isinstance(name, str) or not EXERCISE.fullmatch(name) for name in favourites):
            return None
        result["favourites"] = favourites
    if "kit" in data:
        kit = _clean_kit(data["kit"])
        if kit is None:
            return None
        result["kit"] = kit
    return result


def clean_place(data):
    """Shared equipment and available machines, without personal strength or body data."""
    if not _keys(data, ("name", "equipment", "exercises"), ("ladders", "kit")):
        return None
    name = _text(data["name"], 1, 60)
    gear = _clean_gear({key: value for key, value in data.items() if key != "name"})
    return None if name is None or gear is None else {"name": name, **gear}


def _clean_gear(data):
    """What one place has: its equipment, the exercises it allows and the weights that can be loaded."""
    if not _keys(data, ("equipment", "exercises"), ("ladders", "kit")):
        return None
    setup = clean_setup({"days": [0], "devices": [], **data})
    return setup and {key: value for key, value in setup.items() if key not in ("days", "devices")}


BARS = ("barbell", "ez-bar", "trap-bar", "swiss-bar", "safety-bar")
WEIGHT_KEY = re.compile(r"\d{1,3}(\.\d{1,2})?")


def _counts(items):
    """Weight (as text, like "1.25") to how many the lifter owns: at most 40 sizes, 0 to 50 of each."""
    if not isinstance(items, dict) or len(items) > 40:
        return None
    for key, count in items.items():
        if not isinstance(key, str) or not WEIGHT_KEY.fullmatch(key) or not 0.5 <= float(key) <= 200 or not _int(count, 0, 50):
            return None
    return items


def _clean_kit(kit):
    """The bar weight, the plates per size and the dumbbells per weight."""
    if not _keys(kit, ("bar",), ("plates", "dumbbells", "bars")) or not _number(kit["bar"], 0, 40):
        return None
    result = {"bar": kit["bar"]}
    for name in ("plates", "dumbbells"):
        if name in kit:
            counts = _counts(kit[name])
            if counts is None:
                return None
            result[name] = counts
    if "bars" in kit:
        bars = kit["bars"]
        # Each kind lists the weights of the bars owned, such as a 10 kg and a 20 kg barbell.
        if not isinstance(bars, dict) or any(key not in BARS or not isinstance(weights, list) or not 1 <= len(weights) <= 6
                                             or not all(_number(kg, 5, 40) for kg in weights) for key, weights in bars.items()):
            return None
        result["bars"] = bars
    return result


def clean_goal(data):
    """Lose weight, bulk, cut or get stronger by a date, with a target weight where the goal changes weight."""
    if not _keys(data, ("type", "start", "end", "start_kg"), ("target_kg",)) or data["type"] not in GOALS:
        return None
    start, end = _date(data["start"], date(2020, 1, 1), date(2100, 1, 1)), _date(data["end"], date(2020, 1, 1), date(2100, 1, 1))
    if start is None or end is None or not start < end or not _number(data["start_kg"], 20, 400):
        return None
    result = {"type": data["type"], "start": start, "end": end, "start_kg": data["start_kg"]}
    if "target_kg" in data:
        if not _number(data["target_kg"], 20, 400):
            return None
        result["target_kg"] = data["target_kg"]
    elif data["type"] in ("lose", "bulk", "cut"):
        return None
    return result


def clean_workout(data):
    """A workout someone put together: its name, exercises with sets and reps (seconds for timed work) and whether the family sees it. No weights."""
    if not _keys(data, ("name", "items"), ("shared",)) or type(data.get("shared", False)) is not bool:
        return None
    name, items = _text(data["name"], 1, 40), _list(data["items"], 10)
    if name is None or items is None:
        return None
    for item in items:
        if not _keys(item, ("exercise", "sets", "reps")) or not isinstance(item["exercise"], str) or not EXERCISE.fullmatch(item["exercise"]):
            return None
        if not (_int(item["sets"], 1, 10) and _int(item["reps"], 1, 600)):
            return None
    if len({item["exercise"] for item in items}) != len(items):
        return None
    return {**data, "name": name}


def clean_plan(data):
    """A generated week: for each day its type and its exercises with sets, reps, weight and rest."""
    if not _keys(data, ("week", "days")) or _date(data["week"], date(2020, 1, 1), date(2100, 1, 1)) is None:
        return None
    days = _list(data["days"], 7)
    if days is None:
        return None
    seen = set()
    for day in days:
        if not _keys(day, ("day", "type", "items"), ("strong", "light")) or not _int(day["day"], 0, 6) or day["day"] in seen or day["type"] not in DAY_TYPES:
            return None
        if not feeling(day):
            return None
        seen.add(day["day"])
        items = day["items"]
        if not isinstance(items, list) or len(items) > 10 or (day["type"] == "rest") != (len(items) == 0):
            return None
        for item in items:
            if not _keys(item, ("exercise", "sets", "reps", "kg", "rest_s"), ("rest_before_strong",)) or not isinstance(item["exercise"], str) or not EXERCISE.fullmatch(item["exercise"]):
                return None
            if not (_int(item["sets"], 1, 10) and _int(item["reps"], 0, 60) and _number(item["kg"], 0, 500) and _int(item["rest_s"], 15, 600)):
                return None
            if "rest_before_strong" in item and (not day.get("strong") or not _int(item["rest_before_strong"], 15, 600)):
                return None
    return {"week": data["week"], "days": days}
