"""Daily Our Word routes."""
import re
import secrets
from datetime import datetime, timedelta, timezone
from flask import g, jsonify, request
from . import word_explanations
from . import wordle_history
from ..leaderboards.leaderboard_periods import PERIODS, first_day
from ..state import state_path
from .wordle_collection import GuessedWords
from .wordle_practice import GAME_ID as PRACTICE_GAME, PracticeGames


def register(app, workspace, require_family, profiles, body, api_error, daily_answer=None, *, writer=None, playing=lambda user: None):
    from . import wordle as W
    answer_for = daily_answer if daily_answer is not None else lambda day: W.choose_answer(day, app.secret_key)
    puzzles = W.WordPuzzles(workspace, answer_for, api_error, writer)
    practice = PracticeGames(workspace)
    collection = GuessedWords()
    with puzzles.activity_lock:
        daily_rows = puzzles.memory.execute("SELECT profile, day, guesses FROM progress").fetchall()
    collection.load(daily_rows, practice.guess_rows())

    def unfinished(user, day):
        with puzzles.activity_lock:
            row = puzzles.memory.execute("SELECT status, guess_count FROM progress WHERE profile = ? AND day = ?",
                                         (user, day.isoformat())).fetchone()
        return bool(row and row[0] == "playing" and row[1])

    def playable(value):
        """Today, or yesterday for a word that was still being played at midnight."""
        today = W.current_day()
        return next((day for day in (today, today - W.ONE_DAY) if value == day.isoformat()), None)

    def with_day(state, day, today):
        # Yesterday's word stays open until the end of today.
        return state if day == today else {**state, "past": True, "next_reset": W.next_reset(today)}

    @app.get("/api/wordle/today")
    def wordle_today():
        require_family()
        today = W.current_day()
        playing(g.user)
        # Someone who was guessing at midnight keeps that word until it is finished; the next request gets today's.
        carried = request.args.get("unfinished") == "1" and unfinished(g.user, today - W.ONE_DAY)
        day = today - W.ONE_DAY if carried else today
        state = with_day(puzzles.play(g.user, day), day, today)
        if request.args.get("local") == "1":
            state.update(puzzles.family_boards(g.user, day, profiles.list()))
            state["local_solution"] = puzzles.answer(day, day.isoformat())
        response = jsonify(state)
        response.cache_control.no_store = True
        return response

    @app.get("/api/wordle/family")
    def wordle_family():
        require_family()
        today = W.current_day()
        day = today if request.args.get("date") is None else wordle_history.iso_day(request.args.get("date"))
        if day is None or day > today:
            raise api_error("Use a past date in YYYY-MM-DD format.")
        extra = {}
        if day < today:
            if puzzles.memory_answer(day) is None:
                raise api_error("Nobody played that day's word.", 404)
            extra["word"] = puzzles.memory_answer(day).upper()
        response = jsonify(date=day.isoformat(), **extra,
                           **puzzles.family_boards(g.user, day, profiles.list(), past=day < today))
        response.cache_control.no_store = True
        return response

    @app.get("/api/wordle/history")
    def wordle_history_days():
        require_family()
        before = request.args.get("before")
        cutoff = None if before is None else wordle_history.iso_day(before)
        if before is not None and cutoff is None:
            raise api_error("Use a date in YYYY-MM-DD format.")
        response = jsonify(wordle_history.history(puzzles, g.user, W.current_day(), profiles.list(), cutoff))
        response.cache_control.no_store = True
        return response

    @app.put("/api/wordle/activity")
    def wordle_activity():
        require_family()
        data = body(limit=256)
        view, day, row, count = (data.get(key) for key in ("view", "date", "row", "draft_count"))
        letters = data.get("draft", "")
        if not isinstance(view, str) or not re.fullmatch("[a-f0-9]{32}", view):
            raise api_error("Invalid Wordle view.")
        if not playable(day):
            raise api_error("The puzzle day changed. Open today's puzzle and try again.", 409)
        if (row is not None and (type(row) is not int or not 0 <= row < W.MAX_GUESSES)
                or type(count) is not int or not 0 <= count <= W.WORD_LENGTH
                or not isinstance(letters, str) or not re.fullmatch("[A-Z]{0,%d}" % W.WORD_LENGTH, letters)
                or letters and len(letters) != count):
            raise api_error("Invalid Wordle activity.")
        puzzles.set_activity(g.user, view, day, row, count, letters)
        playing(g.user)
        return jsonify(ok=True)

    @app.post("/api/wordle/guess")
    def wordle_guess():
        require_family()
        data = body(limit=256)
        day = playable(data.get("date"))
        if day is None:
            raise api_error("The puzzle day changed. Open today's puzzle and try again.", 409)
        word = data.get("word")
        if not isinstance(word, str) or not re.fullmatch("[A-Za-z]{5}", word.strip()):
            raise api_error("Enter a five-letter English word.")
        expected = data.get("guess_count")
        if type(expected) is not int or not 0 <= expected <= W.MAX_GUESSES:
            raise api_error("Invalid guess count. Open today's puzzle and try again.")
        measured_ms = data.get("guess_active_ms")
        if measured_ms is not None and (type(measured_ms) is not int or not 0 <= measured_ms <= 25 * 60 * 60 * 1000):
            raise api_error("Invalid guess time.")
        playing(g.user)
        state = puzzles.play(g.user, day, word.strip().lower(), expected, measured_ms)
        collection.add(g.user, [word.strip().lower()], day.isoformat())
        return jsonify(with_day(state, day, W.current_day()))

    def clean_words(data):
        words = data.get("guesses", [])
        return [word.strip().lower() if isinstance(word, str) else word for word in words] if isinstance(words, list) else words

    def require_admin():
        require_family()
        if g.user not in workspace["ADMIN_USERS"]:
            raise api_error("Only an administrator can choose the daily word.", 403)

    word_explanations.register(app, workspace, puzzles, require_family, require_admin, api_error, lambda: W.current_day())

    @app.post("/api/wordle/preview")
    def wordle_preview():
        require_admin()
        data = body(limit=1024)
        day = word_explanations.iso_day(data.get("date"))
        today = W.current_day()
        if day is None or not today < day <= today + timedelta(days=60):
            raise api_error("Choose a day after today, within the next 60 days.")
        response = jsonify(puzzles.preview(day, clean_words(data)))
        response.cache_control.no_store = True
        return response

    @app.get("/api/wordle/random")
    def wordle_random():
        # Free play after the daily word: any answer word, chosen fresh each time. The finished game is saved by practice-review.
        require_family()
        # new=1: only answers nobody in the family has guessed yet (owner, 18 Dec 2026); any answer once none are left.
        # hard=1: every second word is a rare one nobody has guessed yet, the others come from the whole dictionary (owner, 29 Dec 2026).
        answers, only_new, hard = W.words("answers"), request.args.get("new") == "1", request.args.get("hard") == "1"
        guessed = collection.family_words([person["id"] for person in profiles.list()]) if only_new or hard else set()
        if hard:
            rare = sorted(W.hard_answers() - W.accepted_guesses() - guessed)
            if rare and secrets.randbelow(2):
                answers, only_new = rare, False
            else:
                answers = sorted(W.hard_answers() & W.accepted_guesses())
        if only_new:
            fresh = sorted(set(answers) - guessed)
            response = jsonify(word=secrets.choice(fresh or answers), new=bool(fresh))
        else:
            response = jsonify(word=secrets.choice(answers))
        response.cache_control.no_store = True
        return response

    @app.post("/api/wordle/practice-review")
    def wordle_practice_review():
        # Grades a finished free-play game (suggested better words included). The word is one the family
        # already played from /api/wordle/random, so nothing about a daily puzzle is revealed.
        require_family()
        data = body(limit=1024)
        word = data.get("word")
        guesses = clean_words(data)
        allowed = W.allowed_guesses()
        if (not isinstance(word, str) or word not in W.words("answers") and word not in W.hard_answers() or not isinstance(guesses, list)
                or not 1 <= len(guesses) <= W.MAX_GUESSES or len(set(guesses)) != len(guesses)
                or any(not isinstance(item, str) or not re.fullmatch("[a-z]{5}", item) or (item != word and item not in allowed)
                       for item in guesses)
                or (guesses[-1] != word and len(guesses) != W.MAX_GUESSES) or word in guesses[:-1]):
            raise api_error("Send a finished free-play game.")
        # Clients that send a game id keep the result in the player's free-play stats; the daily stats never include it.
        game = data.get("game")
        if game is not None:
            if not isinstance(game, str) or not PRACTICE_GAME.fullmatch(game):
                raise api_error("Invalid free-play game.")
            practice.save(g.user, game, word, guesses)
        collection.add(g.user, guesses, datetime.now(timezone.utc).isoformat(timespec="seconds"))
        response = jsonify(review=W.review(guesses, word))
        response.cache_control.no_store = True
        return response

    @app.get("/api/wordle/collection")
    def wordle_collection():
        require_family()
        today = W.current_day().isoformat()
        with puzzles.activity_lock:
            # Past daily answers keep special-day words (PIGON) in the collection; today's stays out until it is over.
            past = [answer for (answer,) in puzzles.memory.execute("SELECT answer FROM puzzle WHERE day < ?", (today,))]
        response = jsonify(collection.summary(g.user, [person["id"] for person in profiles.list()], past))
        response.cache_control.no_store = True
        return response

    @app.get("/api/wordle/practice-stats")
    def wordle_practice_stats():
        require_family()
        response = jsonify(practice.summary(g.user))
        response.cache_control.no_store = True
        return response

    @app.get("/api/wordle/overrides")
    def wordle_overrides():
        require_admin()
        return jsonify(overrides=puzzles.overrides())

    @app.put("/api/wordle/overrides")
    def wordle_set_override():
        require_admin()
        data = body(limit=16 * 1024)
        chosen_day = word_explanations.iso_day(data.get("date"))
        word = data.get("word")
        if chosen_day is None or chosen_day < W.current_day():
            raise api_error("Choose today or a later day.")
        if word is not None and (not isinstance(word, str) or not re.fullmatch("[A-Za-z]{5}", word.strip())):
            raise api_error("Enter a five-letter English word, or leave it empty to go back to the normal word.")
        word = word.strip().lower() if word else None
        details = {}
        for field in word_explanations.TEXT_FIELDS:
            value = data.get(field)
            if value is not None:
                if not isinstance(value, str) or len(value) > 400:
                    raise api_error("Use up to 400 characters for each explanation field.")
                if value.strip():
                    details[field] = value.strip()
        if data.get("picture") is not None:
            folder = state_path(workspace, ".wordle-pictures")
            if not word_explanations.picture_path(folder, data["picture"]):
                raise api_error("Upload a Wordle picture or choose an existing picture file.")
            details["picture"] = data["picture"]
        if word and details:
            word = dict(word=word, **details)
        return jsonify(overrides=puzzles.set_override(chosen_day, word))

    @app.get("/api/wordle/stats")
    def wordle_stats():
        require_family()
        period, day = request.args.get("period", "all"), W.current_day()
        if period not in PERIODS:
            raise api_error("Choose a supported leaderboard period.")
        response = jsonify(puzzles.stats(g.user, day, profiles.list(), start=first_day(period, day)))
        response.cache_control.no_store = True
        return response

    @app.post("/api/wordle/recap")
    def wordle_recap():
        require_family()
        recap_day = body(limit=256).get("date")
        show = puzzles.claim_recap(g.user, W.current_day(), recap_day, profiles.list())
        return jsonify(show=show)

    @app.route("/api/wordle/settings", methods=["GET", "PUT"])
    def wordle_settings():
        # Keep the saved preference available to older clients. The reveal rule applies to everyone.
        require_family()
        hide = None
        if request.method == "PUT":
            hide = body(limit=256).get("hide_family_until_finished")
            if type(hide) is not bool:
                raise api_error("Choose whether to hide family results.")
        response = jsonify(puzzles.settings(g.user, hide))
        response.cache_control.no_store = True
        return response

    return puzzles
