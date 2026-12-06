"""Fitness setup entries: who the lifter is, what they can train, their goal and the plan made from it."""
from datetime import date
import re

from .fitness_kinds import _int, _keys, _list, _number, _text

SEXES = ("female", "male", "other")
GOALS = ("lose", "bulk", "cut", "strength")
GROUPS = ("chest", "back", "shoulders", "arms", "legs", "core")
DEVICES = ("phone", "watch", "strap", "treadmill")
DAY_TYPES = ("hypertrophy", "strength", "max", "rest")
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
    if not _keys(data, ("days", "exercises", "devices")):
        return None
    days, devices, exercises = data["days"], data["devices"], data["exercises"]
    if not isinstance(days, list) or not 1 <= len(days) <= 7 or len(set(days)) != len(days) or not all(_int(day, 0, 6) for day in days):
        return None
    if not isinstance(devices, list) or len(devices) > len(DEVICES) or len(set(devices)) != len(devices) or any(item not in DEVICES for item in devices):
        return None
    if not isinstance(exercises, dict) or set(exercises) - set(GROUPS):
        return None
    for group, names in exercises.items():
        if not isinstance(names, list) or len(names) > 20 or len(set(names)) != len(names):
            return None
        if any(not isinstance(name, str) or not EXERCISE.fullmatch(name) for name in names):
            return None
    if not any(exercises.values()):
        return None
    return {"days": sorted(days), "exercises": exercises, "devices": devices}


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


def clean_plan(data):
    """A generated week: for each day its type and its exercises with sets, reps, weight and rest."""
    if not _keys(data, ("week", "days")) or _date(data["week"], date(2020, 1, 1), date(2100, 1, 1)) is None:
        return None
    days = _list(data["days"], 7)
    if days is None:
        return None
    seen = set()
    for day in days:
        if not _keys(day, ("day", "type", "items")) or not _int(day["day"], 0, 6) or day["day"] in seen or day["type"] not in DAY_TYPES:
            return None
        seen.add(day["day"])
        items = day["items"]
        if not isinstance(items, list) or len(items) > 10 or (day["type"] == "rest") != (len(items) == 0):
            return None
        for item in items:
            if not _keys(item, ("exercise", "sets", "reps", "kg", "rest_s")) or not isinstance(item["exercise"], str) or not EXERCISE.fullmatch(item["exercise"]):
                return None
            if not (_int(item["sets"], 1, 10) and _int(item["reps"], 1, 30) and _number(item["kg"], 0, 500) and _int(item["rest_s"], 15, 600)):
                return None
    return {"week": data["week"], "days": days}
