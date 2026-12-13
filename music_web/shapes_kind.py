"""A solved Shapes board, stored as a fitness-style entry so every device of a profile sees it."""
import re

from .fitness_kinds import _int

LEVELS = ("Easy", "Medium", "Hard")
SEED = re.compile(r"(?:daily-\d{4}-\d{2}-\d{2}|[A-Za-z0-9-]{8,64})")
KEYS = {"seed", "level", "daily", "active_ms", "moves", "turns"}


def clean_shapes(data):
    """One solved board: which board, how long it took, and how many moves and turns it needed."""
    if not isinstance(data, dict) or set(data) != KEYS:
        return None
    if not isinstance(data["seed"], str) or not SEED.fullmatch(data["seed"]) or data["level"] not in LEVELS:
        return None
    if type(data["daily"]) is not bool or data["daily"] != data["seed"].startswith("daily-"):
        return None
    if not _int(data["active_ms"], 1, 86_400_000) or not _int(data["moves"], 0, 5000) or not _int(data["turns"], 0, 5000):
        return None
    return data
