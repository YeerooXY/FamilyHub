"""The one door to the paid language model (28 Dec 2026). Every AI feature goes through ask(), so all share the same limits:
the family's monthly amount, a number of questions per person and day, and a check for harmful text before anything is read.

The model gets a text and answers in a fixed form. It has no tools, no files and no names: a person is a hash without the key."""
from datetime import datetime, timezone
import hashlib
import hmac
import json
import logging
import os
from pathlib import Path
import threading
import urllib.error
import urllib.request

from .state import state_path

API = "https://api.openai.com/v1/"
MODEL, CHECK = "gpt-6-luna", "omni-moderation-latest"
READ, WRITTEN = 0.10, 0.50  # millionths of a dollar for each token, 28 Dec 2026
MONTH = 1_000_000  # millionths of a dollar: 1 dollar for the whole family
PERSON = 40  # questions a day
ANSWER, SECONDS = 4000, 45
KEY_FILE = "/etc/familyhub-music-web/openai-key"
log = logging.getLogger(__name__)


class NoAnswer(Exception):
    """No answer to work with; the message is a short cause for the log, without any text of the person's."""


class Harmful(NoAnswer):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_):
        return None


def send(path, data, key):
    request = urllib.request.Request(API + path, json.dumps(data).encode("utf-8"), {"Authorization": "Bearer " + key, "Content-Type": "application/json"})
    with urllib.request.build_opener(NoRedirect).open(request, timeout=SECONDS) as reply:
        raw = reply.read(400_001)
    if len(raw) > 400_000:
        raise ValueError("too long")
    return json.loads(raw)


def text_of(reply):
    """The text of a finished answer. An answer that was cut or refused does not follow its form, so it counts as none."""
    if reply.get("status") != "completed":
        raise NoAnswer("unfinished")
    parts = [part for item in reply.get("output", ()) if item.get("type") == "message" for part in item.get("content", ())]
    if any(part.get("type") == "refusal" for part in parts):
        raise Harmful("refused")
    return "".join(part.get("text", "") for part in parts if part.get("type") == "output_text")


class Ledger:
    """What the month cost and how often each person asked today. An amount is set aside before a question and settled after it."""

    def __init__(self, path, now=lambda: datetime.now(timezone.utc)):
        self.path, self.now, self.lock = Path(path), now, threading.Lock()

    def _read(self):
        now = self.now()
        month, day = now.strftime("%Y-%m"), now.strftime("%Y-%m-%d")
        try:
            kept = json.loads(self.path.read_text("utf-8"))
        except FileNotFoundError:
            kept = {}
        except (OSError, ValueError):
            raise NoAnswer("the spending record cannot be read") from None  # never spend without knowing how much is gone
        return {"month": month, "spent": kept["spent"] if kept.get("month") == month else 0,
                "day": day, "people": kept["people"] if kept.get("day") == day else {}}

    def _write(self, kept):
        spare = self.path.with_name(self.path.name + ".new")
        spare.write_text(json.dumps(kept), "utf-8")
        os.replace(spare, self.path)

    def reserve(self, who, amount):
        with self.lock:
            kept = self._read()
            if kept["spent"] + amount > MONTH:
                raise NoAnswer("the month's amount is used up")
            if kept["people"].get(who, 0) >= PERSON:
                raise NoAnswer("one person's questions for today are used up")
            kept["spent"] += amount
            kept["people"][who] = kept["people"].get(who, 0) + 1
            self._write(kept)
            return kept["month"]

    def settle(self, month, reserved, real):
        with self.lock:
            kept = self._read()
            if kept["month"] == month:
                kept["spent"] = max(0, kept["spent"] - reserved + real)
                self._write(kept)


def shared(app, cfg):
    """The app's one service: a second one would keep its own lock on the spending record."""
    return app.extensions.setdefault("ai_service", AiService(cfg))


class AiService:
    def __init__(self, cfg, send=send):
        self.key_file, self.send = Path(cfg.get("OPENAI_KEY_FILE", KEY_FILE)), send
        self.ledger, self.busy = Ledger(state_path(cfg, ".ai-spending.json")), threading.BoundedSemaphore(2)

    def ask(self, who, instructions, text, name, schema):
        """The model's answer as the JSON text of `schema`. Raises NoAnswer; Harmful when the text or the answer was refused."""
        try:
            key = self.key_file.read_text("ascii").strip()
        except (OSError, ValueError):
            key = ""
        if not key:
            raise NoAnswer("no key")
        if not self.busy.acquire(timeout=SECONDS / 2):
            raise NoAnswer("busy")
        try:
            person = hmac.new(key.encode("ascii"), who.encode("utf-8"), hashlib.sha256).hexdigest()[:32]
            most = (len(instructions) + len(text) + len(json.dumps(schema))) * READ + ANSWER * WRITTEN  # never more tokens than letters
            month = self.ledger.reserve(person, most)
            checked = self.send("moderations", {"model": CHECK, "input": text}, key)
            if checked["results"][0]["flagged"]:
                self.ledger.settle(month, most, 0)
                raise Harmful("harmful text")
            reply = self.send("responses", {
                "model": MODEL, "store": False, "max_output_tokens": ANSWER, "reasoning": {"effort": "low"}, "safety_identifier": person,
                "input": [{"role": "system", "content": instructions}, {"role": "user", "content": text}],
                "text": {"format": {"type": "json_schema", "name": name, "strict": True, "schema": schema}}}, key)
            used = reply["usage"]
            self.ledger.settle(month, most, used["input_tokens"] * READ + used["output_tokens"] * WRITTEN)
            return text_of(reply)
        except urllib.error.HTTPError as error:
            with error:
                raise NoAnswer(f"HTTP {error.code}") from None
        except (OSError, ValueError, KeyError, IndexError, TypeError, AttributeError) as error:
            raise NoAnswer(type(error).__name__) from None  # what was set aside stays counted: the question may have cost it
        finally:
            self.busy.release()
