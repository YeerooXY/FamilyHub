"""A solved Topple board, stored as a fitness-style entry so every device of a profile sees it."""
import re

from .fitness_kinds import _int
from .shapes_kind import LEVELS, SEED

KEYS = {"seed", "level", "daily", "active_ms", "best", "path"}
# Every move in order: up, right, down or left.
PATH = re.compile(r"[URDL]{1,2000}")


def clean_topple(data):
    """One solved board: which board, how long it took, the fewest moves it can be solved in, and the moves made."""
    if not isinstance(data, dict) or set(data) != KEYS or not isinstance(data["seed"], str) or not isinstance(data["path"], str):
        return None
    if not SEED.fullmatch(data["seed"]) or data["level"] not in LEVELS or not PATH.fullmatch(data["path"]):
        return None
    if type(data["daily"]) is not bool or data["daily"] != data["seed"].startswith("daily-"):
        return None
    if not _int(data["active_ms"], 1, 86_400_000) or not _int(data["best"], 1, len(data["path"])):
        return None
    return data
