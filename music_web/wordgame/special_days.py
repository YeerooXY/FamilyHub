"""Special days: an administrator gives a day its own word, and a text and a picture for the page after the puzzle."""
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import re
from tempfile import NamedTemporaryFile

from flask import jsonify, request, send_file

from . import word_explanations as explanations
from ..http_limits import WORDLE_PICTURE_LIMIT
from ..logs import swallowed
from ..state import state_path
from .wordle_rules import ONE_DAY


def drop_unused_pictures(folder, day, overrides):
    """Each picture tried for a day is a file of its own. Once the day is saved, only pictures that a day uses stay."""
    used = {value.get("picture") for value in overrides.values() if isinstance(value, dict)}
    for path in folder.glob(f"{day.isoformat()}*.jpg"):
        if path.name not in used:
            try:
                path.unlink()
            except OSError as error:
                swallowed(__name__, "drop_unused_pictures", error)


def register(app, workspace, puzzles, require_admin, body, api_error, current_day):
    folder = state_path(workspace, ".wordle-pictures")

    def chosen_days(overrides):
        # Somebody who opened today's puzzle has its word already, so the first day that can still change is tomorrow.
        today = current_day()
        first = today if puzzles.memory_answer(today) is None else today + ONE_DAY
        response = jsonify(overrides=overrides, first=first.isoformat())
        response.cache_control.no_store = True
        return response

    @app.get("/api/wordle/overrides")
    def wordle_overrides():
        require_admin()
        return chosen_days(puzzles.overrides())

    @app.put("/api/wordle/overrides")
    def wordle_set_override():
        require_admin()
        data = body(limit=16 * 1024)
        day = explanations.iso_day(data.get("date"))
        word = data.get("word")
        if day is None or day < current_day():
            raise api_error("Choose today or a later day.")
        if word is not None and (not isinstance(word, str) or not re.fullmatch("[A-Za-z]{5}", word.strip())):
            raise api_error("Enter a five-letter English word, or leave it empty to go back to the normal word.")
        word = word.strip().lower() if word else None
        details = {}
        for field in explanations.TEXT_FIELDS:
            value = data.get(field)
            if value is not None:
                if not isinstance(value, str) or len(value) > 400:
                    raise api_error("Use up to 400 characters for each explanation field.")
                if value.strip():
                    details[field] = value.strip()
        if data.get("picture") is not None:
            if not explanations.picture_path(folder, data["picture"]):
                raise api_error("Upload a Wordle picture or choose an existing picture file.")
            details["picture"] = data["picture"]
        overrides = puzzles.set_override(day, dict(word=word, **details) if word and details else word)
        if word:
            drop_unused_pictures(folder, day, overrides)
        return chosen_days(overrides)

    @app.get("/api/wordle/overrides/picture")
    def wordle_chosen_picture():
        require_admin()
        picture = explanations.read_picture(folder, request.args.get("name"))
        if picture is None:
            raise api_error("Picture not found.", 404)
        response = send_file(BytesIO(picture[0]), mimetype=picture[1])
        response.cache_control.no_store = True
        return response

    @app.put("/api/wordle/overrides/picture")
    def wordle_override_picture():
        require_admin()
        day = explanations.iso_day(request.args.get("date"))
        if day is None:
            raise api_error("Choose today or a later day.")
        puzzles.check_override_editable(day)
        data = request.get_data()
        if len(data) > WORDLE_PICTURE_LIMIT:
            raise api_error("Use an image of up to 3 MB.", 413)
        try:
            image = explanations.upload_jpeg(data)
        except OSError:
            raise api_error("Picture conversion is unavailable on the server.", 503) from None
        except ValueError as error:
            raise api_error(str(error)) from None
        # Named after its content: a new picture never replaces the one in use before the day is saved.
        filename = f"{day.isoformat()}-{sha256(image).hexdigest()[:8]}.jpg"
        with puzzles.answer_lock:
            puzzles.check_override_editable(day)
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
