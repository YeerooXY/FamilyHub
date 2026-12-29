"""Post-puzzle definitions, translations and pictures."""
from collections import deque
from contextlib import closing
from datetime import date
from hashlib import sha256
from http.client import HTTPException
from io import BytesIO
import json
from pathlib import Path
import re
import sqlite3
import subprocess
from tempfile import NamedTemporaryFile
from threading import Lock, Thread
from time import monotonic, sleep, time
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, build_opener

from flask import Response, g, jsonify, request, send_file, url_for

from ..library.catalog_search import NoRedirect
from ..http_limits import WORDLE_PICTURE_LIMIT
from ..movie.movie_metadata import GuideText
from ..resources import lower_background_priority
from ..state import state_path
from .wiktionary_hu import hungarian_words
from .wordle_rules import hard_answers, words as word_deck
from ..logs import swallowed

try:
    from PIL import Image
except ImportError:
    Image = None


DICTIONARY = "https://api.dictionaryapi.dev/api/v2/entries/en/"
WIKTIONARY = "https://en.wiktionary.org/api/rest_v1/page/definition/"
WIKIPEDIA = "https://en.wikipedia.org/api/rest_v1/page/summary/"
TRANSLATE_SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "translate_hu.py"
THUMBNAIL_LIMIT = 1 << 20
RETRY_SECONDS = 24 * 60 * 60
TEXT_FIELDS = ("meaning_en", "meaning_hu", "phonetic")

# shortcut: conservative gloss matching skips some objects, extend with a reliable sense classifier if needed.
PHYSICAL_NOUN = re.compile(
    r"^(?:an? |the )?(?:(?:item|kind|piece|type|species|variety) of )?"
    r"(?:[a-z-]+,? ){0,3}?(?:animal|bird|fish|insect|mammal|reptile|plant|tree|flower|"
    r"fruit|vegetable|fungus|mineral|rock|tool|implement|instrument|device|machine|"
    r"vehicle|vessel|container|building|furniture|seat|utensil|garment|cloth|fabric|food|"
    r"substance|material)\b",
    re.IGNORECASE,
)
NON_PHYSICAL_GLOSS = re.compile(
    r"\b(?:abstract|act|amount|concept|degree|figurative|financial|idea|intangible|legal|measure|"
    r"metaphorical|method|of|process|quality|state|value)\b",
    re.IGNORECASE,
)


def iso_day(value):
    if isinstance(value, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        try:
            return date.fromisoformat(value)
        except ValueError:
            pass
    return None


def override_word(value):
    return value.get("word") if isinstance(value, dict) else value


def text_value(value):
    return value.strip() if isinstance(value, str) and value.strip() else None


def picture_path(folder, name):
    if (not isinstance(name, str) or not 1 <= len(name) <= 255 or name.endswith((" ", "."))
            or re.search(r'[\\/:*?"<>|\x00-\x1f]', name)):
        return None
    path = folder / name
    try:
        if not folder.is_symlink() and not path.is_symlink() and path.is_file():
            return path
    except OSError as error:
        swallowed(__name__, "picture_path", error)
    return None


def fetch(url, limit):
    req = Request(url, headers={"User-Agent": "FamilyHub/2 (family project)"})
    try:
        with build_opener(NoRedirect).open(req, timeout=5) as response:
            return response.read(limit + 1)
    except HTTPError as error:
        error.close()
        raise


def objects(value):
    return (item for item in value if isinstance(item, dict)) if isinstance(value, list) else ()


def dictionary_entry(data):
    phonetic = None
    senses = []
    for entry in objects(data):
        phonetic = phonetic or text_value(entry.get("phonetic")) or next(
            (text for sound in objects(entry.get("phonetics")) if (text := text_value(sound.get("text")))), None)
        for meaning in objects(entry.get("meanings")):
            for definition in objects(meaning.get("definitions")):
                if text := text_value(definition.get("definition")):
                    senses.append((text_value(meaning.get("partOfSpeech")) or "", text))
    return phonetic, senses


def wiktionary_entry(data):
    senses = []
    for entry in objects(data.get("en") if isinstance(data, dict) else None):
        for definition in objects(entry.get("definitions")):
            if text := text_value(definition.get("definition")):
                parser = GuideText()
                parser.feed(text)
                parser.close()
                if definition_text := re.sub(r"\s+([.,;:!?])", r"\1", " ".join(parser.parts)):
                    senses.append((text_value(entry.get("partOfSpeech")) or "", definition_text))
    return senses


def tangible(word, senses):
    if word in {"worth", "about"}:
        return False
    noun = next((definition for part, definition in senses if part.casefold() == "noun"), "")
    match = PHYSICAL_NOUN.match(noun)
    return bool(match and not NON_PHYSICAL_GLOSS.search(
        re.sub(r"\b(?:item|kind|piece|type|species|variety) of ", "", match[0], flags=re.IGNORECASE)))


def image_type(data):
    if len(data) >= 16 and data.startswith(b"\xff\xd8\xff") and data.endswith(b"\xff\xd9"):
        return "image/jpeg"
    if (len(data) >= 45 and data.startswith(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")
            and data.endswith(b"\x00\x00\x00\x00IEND\xaeB\x60\x82")):
        return "image/png"
    raise ValueError("Use a valid JPEG or PNG image.")


def resize_image(data):
    mime = image_type(data)
    if Image is None:
        return data, mime
    try:
        with Image.open(BytesIO(data), formats=("JPEG", "PNG")) as image:
            if image.width * image.height > 16_000_000:
                raise ValueError("Use an image of up to 16 megapixels.")
            image.thumbnail((640, 640))
            output = BytesIO()
            image.convert("RGB").save(output, "JPEG")
    except (OSError, SyntaxError, Image.DecompressionBombError) as error:
        raise ValueError("Use a valid JPEG or PNG image.") from error
    return output.getvalue(), "image/jpeg"


def upload_jpeg(data):
    if Image is not None:
        return resize_image(data)[0]
    input_format = "png_pipe" if image_type(data) == "image/png" else "jpeg_pipe"
    try:
        result = subprocess.run(
            ["ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "pipe",
             "-threads", "1", "-max_pixels", "16000000", "-f", input_format, "-i", "pipe:0",
             "-filter_threads", "1", "-vf",
             "scale=w='min(640,iw)':h='min(640,ih)':force_original_aspect_ratio=decrease",
             "-frames:v", "1", "-threads", "1", "-c:v", "mjpeg", "-f", "image2pipe", "pipe:1"],
            input=data, capture_output=True, timeout=8, check=True)
    except subprocess.SubprocessError as error:
        raise ValueError("Use a valid JPEG or PNG image of up to 16 megapixels.") from error
    if image_type(result.stdout) != "image/jpeg":
        raise ValueError("The image could not be converted to JPEG.")
    return result.stdout


def translate(python, definition, timeout):
    if timeout <= 0:
        return None
    try:
        result = subprocess.run([python, str(TRANSLATE_SCRIPT)], input=definition, capture_output=True,
                                encoding="utf-8", errors="replace", timeout=timeout, check=True)
    except (OSError, subprocess.SubprocessError):
        return None
    return text_value(result.stdout)


class Explanations:
    def __init__(self, cfg, fetcher, logger):
        self.database = state_path(cfg, ".wordle-explanations.sqlite3")
        self.pictures = state_path(cfg, ".wordle-pictures")
        self.translator = cfg.get("WORDLE_TRANSLATOR")
        self.meshy = cfg.get("WORDLE_MESHY_ENABLED") is True
        self.fetch = fetcher
        self.hungarian_fetch = cfg.get("WORDLE_HUNGARIAN_FETCH") or fetcher
        self.log = logger
        self.lock = Lock()
        self.queue = deque()
        self.pending = set()
        self.worker = None
        self.next_fetch = 0
        with closing(self.connect()) as db, db:
            db.execute("""CREATE TABLE IF NOT EXISTS explanation (
                word TEXT PRIMARY KEY, payload TEXT NOT NULL, retry_at REAL NOT NULL,
                image BLOB, mime TEXT
            )""")

    def connect(self):
        return sqlite3.connect(self.database, timeout=5)

    def get(self, word, past):
        with self.lock, closing(self.connect()) as db:
            row = db.execute("SELECT payload, retry_at FROM explanation WHERE word = ?", (word,)).fetchone()
            cached = json.loads(row[0]) if row else None
            fresh = row and (not past or not row[1] or row[1] > time())
            # Entries saved before Hungarian words existed are shown as they are and filled in behind.
            if fresh and (not past or "hungarian" in cached or not cached.get("meanings")):
                return cached
            if past and word not in self.pending:
                self.pending.add(word)
                self.queue.append((word, cached or {}))
                if self.worker is None:
                    self.worker = Thread(target=self.run, name="wordle-explanations", daemon=True)
                    self.worker.start()
        return cached if fresh else None

    def run(self):
        lower_background_priority()
        while True:
            with self.lock:
                if not self.queue:
                    self.worker = None
                    return
                word, previous = self.queue.popleft()
            try:
                payload, retry, image, mime = self.lookup(word, previous)
                with closing(self.connect()) as db, db:
                    # A refresh without a new picture keeps the one already saved.
                    db.execute("""INSERT INTO explanation VALUES (?, ?, ?, ?, ?) ON CONFLICT(word) DO UPDATE SET
                                  payload = excluded.payload, retry_at = excluded.retry_at,
                                  image = COALESCE(excluded.image, image), mime = COALESCE(excluded.mime, mime)""",
                               (word, json.dumps(payload), time() + RETRY_SECONDS if retry else 0, image, mime))
            except (OSError, ValueError, sqlite3.Error):
                self.log.exception("Could not cache Wordle explanation")
            finally:
                with self.lock:
                    self.pending.remove(word)

    def download(self, url, limit, fetch=None):
        sleep(max(0, self.next_fetch - monotonic()))
        self.next_fetch = monotonic() + 1
        raw = (fetch or self.fetch)(url, limit)
        if len(raw) > limit:
            raise ValueError("Wordle source response exceeded its limit")
        return raw

    def json_source(self, url):
        try:
            return json.loads(self.download(url, THUMBNAIL_LIMIT))
        except (OSError, HTTPException, ValueError, RecursionError):
            return None

    def hungarian(self, payload, word):
        """Adds Hungarian words; after a failed request the key stays missing, so a later view tries again."""
        try:
            payload["hungarian"] = hungarian_words(lambda url, limit: self.download(url, limit, self.hungarian_fetch),
                                                   word)
        except (OSError, HTTPException, ValueError, RecursionError) as error:
            swallowed(__name__, "hungarian", error)

    def lookup(self, word, previous):
        if previous.get("meanings"):
            payload = previous
            if "hungarian" not in payload:
                self.hungarian(payload, word)
                if previous.get("picture") or not tangible(word, [(m.get("part_of_speech"), m.get("definition_en"))
                                                                  for m in payload["meanings"]]):
                    return payload, False, None, None
        else:
            phonetic, senses = dictionary_entry(self.json_source(DICTIONARY + word))
            credit = None
            if not senses:
                senses = wiktionary_entry(self.json_source(WIKTIONARY + word))
                if senses:
                    credit = "Wiktionary"
            if not senses:
                return dict(phonetic=phonetic, meanings=[], picture=None), True, None, None
            translation_deadline = monotonic() + 20
            meanings = [dict(part_of_speech=part, definition_en=definition,
                             definition_hu=translate(self.translator, definition, translation_deadline - monotonic())
                             if self.translator else None)
                        for part, definition in list(dict.fromkeys(senses))[:3]]
            payload = dict(phonetic=phonetic, meanings=meanings, picture=None)
            if credit:
                payload["credit"] = credit
            self.hungarian(payload, word)
            if not tangible(word, senses):
                return payload, False, None, None

        image, mime, retry = self.wikipedia_picture(word)
        credit = "Image: Wikipedia"
        if image is None and self.meshy:
            # Meshy gap-fill belongs here, after the tangible noun check.
            image, mime = self.meshy_picture(word)
            if image:
                credit, retry = "Image: Meshy", False
        if image:
            payload["picture"] = dict(url=f"/api/wordle/explanation/picture/{word}.jpg", credit=credit)
        return payload, retry, image, mime

    def wikipedia_picture(self, word):
        data = self.json_source(WIKIPEDIA + word)
        if data is None:
            return None, None, True
        if isinstance(data, dict) and data.get("type") == "standard":
            thumb = data.get("thumbnail")
            source = thumb.get("source") if isinstance(thumb, dict) else None
            if isinstance(source, str):
                try:
                    url = urlsplit(source)
                    if url.scheme == "https" and url.netloc == "upload.wikimedia.org":
                        return (*resize_image(self.download(source, THUMBNAIL_LIMIT)), False)
                except (OSError, HTTPException):
                    return None, None, True
                except ValueError:
                    pass
        return None, None, False

    def meshy_picture(self, word):
        return None, None

    def cached_picture(self, word):
        with closing(self.connect()) as db:
            return db.execute("SELECT image, mime FROM explanation WHERE word = ? AND image IS NOT NULL",
                              (word,)).fetchone()


def register(app, cfg, puzzles, require_family, require_admin, api_error, current_day):
    explanations = Explanations(cfg, cfg.get("WORDLE_EXPLANATION_FETCH", fetch), app.logger)

    def allowed(day, today):
        if day != today:
            return day < today
        with puzzles.activity_lock:
            return puzzles.finished(puzzles.memory, g.user, day.isoformat())

    @app.get("/api/wordle/explanation")
    def wordle_explanation():
        require_family()
        day, today = iso_day(request.args.get("date")), current_day()
        if day is None:
            raise api_error("Use a date in YYYY-MM-DD format.")
        if not allowed(day, today):
            return Response("The explanation is available after you finish the puzzle.", 403, mimetype="text/plain")
        key = day.isoformat()
        word = puzzles.answer(day, key)
        override = puzzles.overrides().get(key)
        special = override_word(override) == word
        result = dict(date=key, word=word, special=special, phonetic=None, meanings=[], picture=None, pending=False)
        if special:
            if isinstance(override, dict):
                english = text_value(override.get("meaning_en"))
                hungarian = text_value(override.get("meaning_hu"))
                if english or hungarian:
                    result["meanings"] = [dict(part_of_speech="", definition_en=english or "", definition_hu=hungarian)]
                result["phonetic"] = text_value(override.get("phonetic"))
                if picture_path(explanations.pictures, override.get("picture")):
                    result["picture"] = dict(url=url_for("wordle_explanation_picture", word=word, date=key),
                                             credit="Image: FamilyHub")
        else:
            cached = explanations.get(word, True)
            if cached is None:
                result["pending"] = True
            else:
                result.update(cached)
        return jsonify(result)

    @app.get("/api/wordle/explanation/word")
    def wordle_explanation_word():
        # A free-play word (any word from the answer list) belongs to no day, so any family member may ask for it.
        require_family()
        word = request.args.get("word", "")
        if not re.fullmatch(r"[a-z]{5}", word) or word not in word_deck("answers") and word not in hard_answers():
            raise api_error("Choose a word from the free-play list.")
        cached = explanations.get(word, True)
        result = dict(date="practice", word=word, special=False, phonetic=None, meanings=[], picture=None, pending=cached is None)
        if cached is not None:
            result.update(cached)
        response = jsonify(result)
        response.cache_control.no_store = True
        return response

    @app.get("/api/wordle/explanation/picture/<word>.jpg")
    def wordle_explanation_picture(word):
        require_family()
        missing = api_error("Picture not found.", 404)
        if not re.fullmatch(r"[a-z]{5}", word):
            raise missing
        if "date" in request.args:
            day = iso_day(request.args["date"])
            if day is None or not allowed(day, current_day()):
                raise missing
            override = puzzles.overrides().get(day.isoformat())
            if not isinstance(override, dict) or override_word(override) != word:
                raise missing
            if puzzles.answer(day, day.isoformat()) != word:
                raise missing
            path = picture_path(explanations.pictures, override.get("picture"))
            if path is None:
                raise missing
            try:
                with path.open("rb") as stream:
                    data = stream.read(WORDLE_PICTURE_LIMIT + 1)
                if len(data) > WORDLE_PICTURE_LIMIT:
                    raise missing
                mime = image_type(data)
            except (OSError, ValueError):
                raise missing from None
        else:
            picture = explanations.cached_picture(word)
            if picture is None:
                raise missing
            data, mime = picture
        response = send_file(BytesIO(data), mimetype=mime, etag=sha256(data).hexdigest(), max_age=86400 * 30)
        response.cache_control.public = None
        response.cache_control.private = True
        response.vary.add("Cookie")
        return response

    @app.put("/api/wordle/overrides/picture")
    def wordle_override_picture():
        require_admin()
        day = iso_day(request.args.get("date"))
        if day is None:
            raise api_error("Choose today or a later day.")
        puzzles.check_override_editable(day)
        data = request.get_data()
        if len(data) > WORDLE_PICTURE_LIMIT:
            raise api_error("Use an image of up to 3 MB.", 413)
        try:
            image = upload_jpeg(data)
        except OSError:
            raise api_error("Picture conversion is unavailable on the server.", 503) from None
        except ValueError as error:
            raise api_error(str(error)) from None
        filename = f"{day.isoformat()}.jpg"
        with puzzles.answer_lock:
            puzzles.check_override_editable(day)
            folder = explanations.pictures
            if folder.is_symlink():
                raise api_error("The Wordle pictures folder is unavailable.", 503)
            folder.mkdir(mode=0o700, parents=True, exist_ok=True)
            with NamedTemporaryFile(dir=folder, suffix=".tmp", delete=False) as stream:
                temporary = Path(stream.name)
                try:
                    stream.write(image)
                    stream.close()
                    temporary.replace(folder / filename)
                finally:
                    stream.close()
                    temporary.unlink(missing_ok=True)
        return jsonify(picture=filename)
