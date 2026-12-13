"""A finished Word Families game, stored as a fitness-style entry so every device of a profile sees it."""
import re

from .fitness_kinds import _int

SEED = re.compile(r"(?:daily-\d{4}-\d{2}-\d{2}|[A-Za-z0-9-]{8,64})")
ORDER = re.compile(r"[1-4]{0,4}")
KEYS = {"seed", "daily", "won", "mistakes", "active_ms", "order"}


def clean_wordfamilies(data):
    """One game: which puzzle, whether it was solved, the mistakes made, the time spent and the order the groups were found in."""
    if not isinstance(data, dict) or set(data) != KEYS:
        return None
    if not isinstance(data["seed"], str) or not SEED.fullmatch(data["seed"]):
        return None
    if type(data["daily"]) is not bool or data["daily"] != data["seed"].startswith("daily-") or type(data["won"]) is not bool:
        return None
    if not _int(data["mistakes"], 0, 4) or not _int(data["active_ms"], 1, 86_400_000):
        return None
    order = data["order"]
    if not isinstance(order, str) or not ORDER.fullmatch(order) or len(set(order)) != len(order):
        return None
    # A win finds all four groups with at most three mistakes; a loss has made four mistakes.
    if data["won"] != (len(order) == 4) or (data["won"] and data["mistakes"] > 3) or (not data["won"] and data["mistakes"] != 4):
        return None
    return data
