"""A solved Shapes board, stored as a fitness-style entry so every device of a profile sees it."""
import re

from .fitness_kinds import _int

LEVELS = ("Easy", "Medium", "Hard", "Impossible")
SEED = re.compile(r"(?:daily-\d{4}-\d{2}-\d{2}|[A-Za-z0-9-]{8,64})")
KEYS = {"seed", "level", "daily", "active_ms", "moves", "turns"}
OPTIONAL = {"steps", "hints"}
# One step: the piece, its turn and flip, the board row and column of its top-left corner, and the play time in milliseconds.
STEP = ((0, 23), (0, 7), (0, 15), (0, 15), (0, 86_400_000))


def _step(step):
    return isinstance(step, list) and len(step) == len(STEP) and all(_int(value, low, high) for value, (low, high) in zip(step, STEP))


def clean_shapes(data):
    """One solved board: which board, how long it took, how many moves and turns it needed, and the order the pieces went down in.

    Apps from before 3.3 send no steps. How many hints it took is there only when there were any."""
    if not isinstance(data, dict) or set(data) - OPTIONAL != KEYS:
        return None
    if "hints" in data and not _int(data["hints"], 1, 5000):
        return None
    if "steps" in data:
        steps = data["steps"]
        if not isinstance(steps, list) or not 1 <= len(steps) <= 24 or not all(map(_step, steps)) or len({step[0] for step in steps}) != len(steps):
            return None
    if not isinstance(data["seed"], str) or not SEED.fullmatch(data["seed"]) or data["level"] not in LEVELS:
        return None
    if type(data["daily"]) is not bool or data["daily"] != data["seed"].startswith("daily-"):
        return None
    if not _int(data["active_ms"], 1, 86_400_000) or not _int(data["moves"], 0, 5000) or not _int(data["turns"], 0, 5000):
        return None
    return data
