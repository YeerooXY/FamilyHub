"""Recipes out of plain text (28 Dec 2026): a post, a message, or a page whose recipe has no list the reader knows.

A language model does it, in a service of its own (scripts/server/install-recipe-helper.sh) that sees nothing of the family's
files: the text goes in through a socket and one JSON object comes back. Every value in it is checked here like a typed one."""
import json
import logging
import socket
import threading

from .recipe_book import text as short
from .recipe_lines import clip, read_line
from .recipe_reader import METHOD

SOCKET = "/run/familyhub-recipes.sock"
MOST = 24000  # letters of a page or a message that are read
SECONDS = 45
log = logging.getLogger(__name__)


def ask(text, path=SOCKET):
    """What the service answers. Raises OSError when it is not there, busy for too long, or silent."""
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as line:
        line.settimeout(SECONDS)
        line.connect(path)
        line.sendall(text.encode("utf-8"))
        line.shutdown(socket.SHUT_WR)
        answer = bytearray()
        while part := line.recv(65536):
            answer += part
            if len(answer) > 200_000:
                raise OSError("The answer is too long.")
    return answer.decode("utf-8")


def ingredient(entry):
    """One ingredient as our own rules write it, so its amount scales and finds a price. None when it has no name."""
    name, amount, note = (short(entry.get(key) or "", limit, required=False) for key, limit in (("name", 80), ("amount", 30), ("note", 80)))
    if not name:
        return None
    read = read_line(f"{amount} {name}") if amount else []
    counted = read[0] if len(read) == 1 and read[0]["amount"] else None
    said = [counted["note"] if counted else amount, note]  # "kevés" counts nothing, so it stands with the notes
    return {"name": name, "amount": counted["amount"] if counted else "", "note": clip(", ".join(part for part in said if part), 80)}


def recipe_from(answer):
    """{title, portions, ingredients, notes} of the service's answer, empty when the text held no recipe. Raises ValueError."""
    found = json.loads(answer)
    if not isinstance(found, dict) or not isinstance(found.get("ingredients"), list) or not isinstance(found.get("steps"), list):
        raise ValueError("The answer is no recipe.")
    portions = found.get("portions")
    return {"title": clip(" ".join(str(found.get("title") or "").split()), 100), "portions": portions if type(portions) is int and 1 <= portions <= 50 else 4,
            "ingredients": [entry for entry in map(ingredient, filter(lambda entry: isinstance(entry, dict), found["ingredients"][:60])) if entry],
            "notes": clip("\n".join(" ".join(step.split()) for step in found["steps"] if isinstance(step, str) and step.strip()), METHOD)}


class RecipeHelper:
    def __init__(self, ask=ask):
        self.ask, self.lock = ask, threading.Lock()

    def read(self, text):
        """The recipe in a text, or None when the helper cannot say: not installed, signed out, or over its limit."""
        if not self.lock.acquire(timeout=SECONDS / 2):  # one at a time: the service renews its sign-in as it runs
            return None
        try:
            return recipe_from(self.ask(text[:MOST]))
        except (OSError, ValueError, AttributeError) as error:
            log.warning("The recipe helper gave no recipe: %s", type(error).__name__)
            return None
        finally:
            self.lock.release()
