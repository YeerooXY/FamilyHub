"""A solved Sudoku, stored as a fitness-style entry so every device of a profile sees it."""
import re

from .fitness_kinds import _int

LEVELS = ("Easy", "Medium", "Hard", "Impossible")
SEED = re.compile(r"(?:daily-\d{4}-\d{2}-\d{2}|[A-Za-z0-9-]{8,64})")
UNIT_ORDER = re.compile(r"(?:[rcbRCB][1-9])(?: [rcbRCB][1-9]){0,26}")
KEYS = {"seed", "level", "daily", "active_ms", "moves", "mistakes", "undos", "note_toggles", "units", "unit_order"}


def clean_sudoku(data):
    """One solved puzzle: which puzzle, how long it took and how it was played (the order rows, columns and boxes were finished in)."""
    if not isinstance(data, dict) or set(data) - KEYS:
        return None
    if not isinstance(data.get("seed"), str) or not SEED.fullmatch(data["seed"]) or data.get("level") not in LEVELS:
        return None
    if type(data.get("daily")) is not bool or data["daily"] != data["seed"].startswith("daily-"):
        return None
    for key, high in (("active_ms", 86_400_000), ("moves", 5000), ("mistakes", 5000), ("undos", 5000), ("note_toggles", 20000)):
        if key in data and not _int(data[key], 0, high):
            return None
    if "active_ms" not in data or data["active_ms"] < 1:
        return None
    units = data.get("units", {})
    if not isinstance(units, dict) or set(units) - {"row", "col", "box"} or any(not _int(count, 0, 9) for count in units.values()):
        return None
    order = data.get("unit_order", "")
    if not isinstance(order, str) or (order and not UNIT_ORDER.fullmatch(order)):
        return None
    return data
