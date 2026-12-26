"""A strategy learned in a game's training, stored as a fitness-style entry so every device of a profile sees it."""
import re

GAMES = {"sudoku", "topple", "shapes"}
# The app knows the strategies; the server only checks the form, so a new one needs no server update.
STRATEGY = re.compile(r"[a-z][a-z-]{2,30}")


def clean_training(data):
    if not isinstance(data, dict) or set(data) != {"game", "strategy"} or not all(isinstance(value, str) for value in data.values()):
        return None
    return data if data["game"] in GAMES and STRATEGY.fullmatch(data["strategy"]) else None
