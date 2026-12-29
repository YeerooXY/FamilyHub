"""Daily Our Word puzzles and profile-scoped results."""
from collections import Counter, defaultdict
from contextlib import closing
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from functools import lru_cache
import hashlib
import json
from math import log2
from pathlib import Path
import re
from threading import Lock, RLock
from time import monotonic
import sqlite3
from zoneinfo import ZoneInfo

from flask import g, jsonify, request

from . import word_explanations
from ..state import StateWriter, state_path, wait_for_write
from . import wordle_routes
from .wordle_statistics import outcomes, players, read_favourites, read_games
from .wordle_rules import (
    ACTIVITY_TIMEOUT,
    ActiveView,
    BOOK_OPENERS,
    BUDAPEST,
    DATA,
    EMPTY_CLUES,
    Finished,
    MAX_GUESSES,
    ONE_DAY,
    TIME_CHECKPOINT,
    WORD_LENGTH,
    accepted_guesses,
    allowed_guesses,
    hard_answers,
    add_clues,
    analyze_guesses,
    average,
    choose_answer,
    family_opener,
    current_day,
    followed_hard_rules,
    grade_guess,
    hard_clue_history,
    keep_clues,
    marks_for,
    member_insights,
    next_reset,
    rank_round,
    review,
    round_key,
    summarize,
    words,
)


class WordPuzzles:
    def __init__(self, workspace, answer_for, error, writer=None):
        self.database = state_path(workspace, ".word-puzzles.sqlite3")
        self.overrides_file = state_path(workspace, ".wordle-overrides.json")
        self.writer = writer or StateWriter()
        self.memory = sqlite3.connect(":memory:", check_same_thread=False)
        self.answer_lock = Lock()
        self.answer_for = answer_for
        self.error = error
        self.activity = {}
        self.activity_lock = RLock()
        with closing(self.connect()) as db, db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS puzzle (
                    day TEXT PRIMARY KEY,
                    answer TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS progress (
                    profile TEXT NOT NULL,
                    day TEXT NOT NULL REFERENCES puzzle(day),
                    guesses TEXT NOT NULL,
                    guess_count INTEGER NOT NULL,
                    status TEXT NOT NULL,
                    active_ms INTEGER,
                    guess_times_ms TEXT,
                    row_active_ms INTEGER,
                    PRIMARY KEY (profile, day)
                );
                CREATE TABLE IF NOT EXISTS wordle_settings (
                    profile TEXT PRIMARY KEY,
                    hide_family_until_finished INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS wordle_recap (
                    profile TEXT PRIMARY KEY,
                    day TEXT NOT NULL
                );
            """)

            db.execute("BEGIN IMMEDIATE")
            columns = {column[1] for column in db.execute("PRAGMA table_info(progress)")}
            if "active_ms" not in columns:
                db.execute("ALTER TABLE progress ADD COLUMN active_ms INTEGER")
            if "guess_times_ms" not in columns:
                db.execute("ALTER TABLE progress ADD COLUMN guess_times_ms TEXT")
            if "row_active_ms" not in columns:
                db.execute("ALTER TABLE progress ADD COLUMN row_active_ms INTEGER")
            active = db.execute("SELECT profile, day, guesses FROM progress WHERE day = ? AND status = 'playing'",
                                (current_day().isoformat(),)).fetchall()
            for profile, day, raw in active:
                guesses = json.loads(raw)
                unique = list(dict.fromkeys(guesses))
                if len(unique) < len(guesses):
                    db.execute("UPDATE progress SET guesses = ?, guess_count = ? WHERE profile = ? AND day = ?",
                               (json.dumps(unique), len(unique), profile, day))

            db.commit()
            db.backup(self.memory)

    def connect(self):
        return sqlite3.connect(self.database, timeout=5)

    def _write(self, statement, values):
        with self.memory:
            self.memory.execute(statement, values)

        def persist():
            with closing(self.connect()) as db, db:
                db.execute(statement, values)

        return self.writer.submit(self.database.name, persist)

    def overrides(self):
        """Load chosen words, including overrides with owner-supplied explanations."""
        try:
            data = json.loads(self.overrides_file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
        if not isinstance(data, dict):
            return {}
        return {day: value for day, value in data.items()
                if isinstance(word := word_explanations.override_word(value), str) and re.fullmatch("[a-z]{5}", word)}

    def check_override_editable(self, day):
        if day < current_day():
            raise self.error("Choose today or a later day.")
        with self.activity_lock:
            started = self.memory.execute("SELECT 1 FROM puzzle WHERE day = ?", (day.isoformat(),)).fetchone()
        if started:
            raise self.error("That day's puzzle has already started. Choose a later day.", 409)

    def set_override(self, day, word):
        key = day.isoformat()
        with self.answer_lock:
            self.check_override_editable(day)
            chosen = self.overrides()
            if word is None:
                chosen.pop(key, None)
            else:
                chosen[key] = word
            partial = self.overrides_file.with_name(self.overrides_file.name + ".tmp")
            partial.write_text(json.dumps(chosen, indent=1, sort_keys=True) + chr(10), encoding="utf-8")
            partial.replace(self.overrides_file)
        return chosen

    def memory_answer(self, day):
        with self.activity_lock:
            row = self.memory.execute("SELECT answer FROM puzzle WHERE day = ?", (day.isoformat(),)).fetchone()
        return row[0] if row else None

    def answer(self, day, key, *, wait=True):
        statement = "SELECT answer FROM puzzle WHERE day = ?"
        with self.activity_lock:
            known = self.memory.execute(statement, (key,)).fetchone()
        if known:
            return known[0]
        with self.answer_lock:
            with self.activity_lock:
                known = self.memory.execute(statement, (key,)).fetchone()
            if known:
                return known[0]
            candidate = word_explanations.override_word(self.overrides().get(key)) or self.answer_for(day)
            if not isinstance(candidate, str) or not re.fullmatch("[a-z]{5}", candidate):
                raise self.error("Today's puzzle is unavailable. Try again later.", 503)
            with self.activity_lock:
                done = self._write("INSERT OR IGNORE INTO puzzle VALUES (?, ?)", (key, candidate))
        if wait:
            wait_for_write(done)
        return candidate

    def peek_answer(self, day, key):
        """The answer for a day without creating its puzzle row, so an administrator can still change the word."""
        with self.activity_lock:
            known = self.memory.execute("SELECT answer FROM puzzle WHERE day = ?", (key,)).fetchone()
        if known:
            return known[0]
        candidate = word_explanations.override_word(self.overrides().get(key)) or self.answer_for(day)
        if not isinstance(candidate, str) or not re.fullmatch("[a-z]{5}", candidate):
            raise self.error("That day's puzzle is unavailable. Try again later.", 503)
        return candidate

    def preview(self, day, words):
        """Score a practice game against a later day's answer. Nothing is saved."""
        key = day.isoformat()
        answer = self.peek_answer(day, key)
        if not isinstance(words, list) or len(words) > 6 or len(set(words)) != len(words):
            raise self.error("Send up to six different words.")
        allowed = allowed_guesses()
        for word in words:
            if not isinstance(word, str) or not re.fullmatch("[a-z]{5}", word) or (word != answer and word not in allowed):
                raise self.error("That word is outside the guess list.")
        rows = [marks_for(word, answer) for word in words]
        won = bool(words) and words[-1] == answer
        status = "won" if won else "lost" if len(words) == 6 else "playing"
        result = dict(date=key, status=status, guesses=[dict(word=word, marks=marks) for word, marks in zip(words, rows)])
        if status != "playing":
            result["answer"] = answer
            result["review"] = review(words, answer, opener=family_opener(day, answer))
        return result

    def play(self, profile, day, word=None, expected_guesses=None, measured_ms=None):
        key = day.isoformat()
        answer = self.answer(day, key, wait=word is None)
        if word is not None and word != answer and word not in allowed_guesses():
            raise self.error("That word is outside the guess list.")
        done = None
        with self.activity_lock:
            record = self.memory.execute("""
                SELECT guesses, status, active_ms, guess_times_ms, row_active_ms
                FROM progress WHERE profile = ? AND day = ?
                """, (profile, key)).fetchone()
            guesses, status, active_ms, raw_times, row_active_ms = (
                (json.loads(record[0]), *record[1:]) if record else ([], "playing", None, None, None))
            guess_times = json.loads(raw_times) if raw_times else []
            if word is not None and expected_guesses != len(guesses):
                if type(expected_guesses) is not int or not 0 <= expected_guesses < len(guesses) or guesses[expected_guesses] != word:
                    raise self.error("This puzzle changed on another device. Refresh and try again.", 409)
            elif word is not None:
                if status != "playing":
                    raise self.error("You've finished today's puzzle.", 409)
                if word in guesses:
                    raise self.error("Already guessed.")
                activity = self.activity.get(profile)
                now = monotonic()
                current_view = activity and activity.day == key and activity.row == len(guesses)
                elapsed = self.elapsed(activity, now) if current_view else None
                if measured_ms is None and (row_active_ms is not None or elapsed is not None):
                    measured_ms = (row_active_ms or 0) + (elapsed or 0)
                if measured_ms is not None:
                    active_ms = (active_ms or 0) - (row_active_ms or 0) + measured_ms
                guess_times.extend([None] * (len(guesses) - len(guess_times)))
                guess_times.append(measured_ms)
                guesses.append(word)
                status = "won" if word == answer else "lost" if len(guesses) == MAX_GUESSES else "playing"
                done = self._write("""
                    INSERT INTO progress (profile, day, guesses, guess_count, status, active_ms, guess_times_ms)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(profile, day) DO UPDATE SET
                        guesses=excluded.guesses, guess_count=excluded.guess_count, status=excluded.status,
                        active_ms=excluded.active_ms, guess_times_ms=excluded.guess_times_ms, row_active_ms=NULL
                    """, (profile, key, json.dumps(guesses), len(guesses), status, active_ms, json.dumps(guess_times)))
                if activity and activity.day == key:
                    if status != "playing":
                        del self.activity[profile]
                    elif current_view and now - activity.seen < ACTIVITY_TIMEOUT:
                        self.activity[profile] = ActiveView(activity.view, key, len(guesses), 0, now, activity.seen)
        wait_for_write(done)
        opener = family_opener(day, answer)
        result = dict(date=key, next_reset=next_reset(day), status=status, special=key in self.overrides(),
                      max_guesses=MAX_GUESSES, word_length=WORD_LENGTH, opener=opener,
                      guesses=[dict(word=guess, marks=marks_for(guess, answer)) for guess in guesses])
        if status != "playing":
            result["answer"] = answer
            result["active_ms"] = active_ms
            result["review"] = review(guesses, answer, guess_times, opener)
        return result

    def settings(self, profile, hide=None):
        done = None
        with self.activity_lock:
            if hide is not None:
                done = self._write("""
                    INSERT INTO wordle_settings VALUES (?, ?)
                    ON CONFLICT(profile) DO UPDATE SET hide_family_until_finished=excluded.hide_family_until_finished
                """, (profile, hide))
            else:
                hide = self.hides_family(self.memory, profile)
        wait_for_write(done)
        return dict(hide_family_until_finished=hide)

    @staticmethod
    def hides_family(db, profile):
        row = db.execute("SELECT hide_family_until_finished FROM wordle_settings WHERE profile = ?", (profile,)).fetchone()
        return bool(row and row[0])

    @staticmethod
    def finished(db, profile, day):
        row = db.execute("SELECT status FROM progress WHERE profile = ? AND day = ?", (profile, day)).fetchone()
        return bool(row and row[0] in ("won", "lost"))

    def everyone_finished(self, db, day, profiles, viewer=None):
        playing = players(db, day, profiles, viewer)
        return bool(playing) and all(self.finished(db, person["id"], day) for person in playing)

    def family_boards(self, profile, day, profiles, past=False):
        """past: a finished day, where every board is shown because nobody can still play it."""
        key = day.isoformat()
        with self.activity_lock:
            db = self.memory
            reveal = past or self.everyone_finished(db, key, profiles, profile)
            # A player who has finished already knows the answer, so every board spoils nothing: finished
            # boards and the ones still being played, which they can watch fill in (owner, 12 Dec 2026).
            viewer_done = self.finished(db, profile, key)
            records = db.execute("""
                SELECT profile, guesses, answer, status, active_ms, guess_times_ms FROM progress
                JOIN puzzle USING(day) WHERE day = ? AND (profile = ? OR ? OR ?)
                """, (key, profile, reveal, viewer_done))
            boards = {owner: (json.loads(guesses), answer, status, active_ms, raw_times)
                      for owner, guesses, answer, status, active_ms, raw_times in records}
            now = monotonic()
            live = {owner: view for owner, view in self.activity.items()
                    if view.day == key and now - view.seen < ACTIVITY_TIMEOUT} if viewer_done and not past else {}
        family = []
        for person in profiles:
            owner = person["id"]
            if owner != profile and owner not in boards:
                continue
            guesses, answer, status, active_ms, raw_times = boards.get(owner, ([], None, "playing", None, None))
            rows = [marks_for(word, answer) for word in guesses]
            entry = dict(id=owner, name=person["name"], rows=rows, finished=status != "playing",
                         guesses=[dict(word=word, marks=marks) for word, marks in zip(guesses, rows)])
            if status == "playing" and owner != profile and owner in live:
                # On the puzzle screen now: the letters of the next guess as they are typed. Only a viewer who has
                # finished gets them, so they spoil nothing (owner, 13 Dec 2026).
                entry.update(playing_now=True, draft_count=live[owner].count, draft=live[owner].letters)
            if status != "playing":
                entry["active_ms"] = active_ms
                if reveal or viewer_done:
                    entry["review"] = review(guesses, answer, json.loads(raw_times) if raw_times else None, family_opener(day, answer))
            family.append(entry)
        return dict(family=family, family_revealed=reveal)

    def claim_recap(self, profile, day, recap_day, profiles):
        if recap_day != (day - ONE_DAY).isoformat():
            return False
        with self.activity_lock:
            db = self.memory
            seen = db.execute("SELECT day FROM wordle_recap WHERE profile = ?", (profile,)).fetchone()
            if seen and seen[0] >= recap_day:
                return False
            if not any(self.finished(db, person["id"], recap_day) for person in profiles):
                return False
            done = self._write("""
                INSERT INTO wordle_recap VALUES (?, ?)
                ON CONFLICT(profile) DO UPDATE SET day=excluded.day WHERE excluded.day > wordle_recap.day
                """, (profile, recap_day))
        wait_for_write(done)
        return True

    def set_activity(self, profile, view, day, row, count, letters=""):
        done = None
        with self.activity_lock:
            before = self.activity.get(profile)
            same_day = before is not None and before.day == day
            if row is None and (not same_day or before.view != view):
                return
            if not same_day and self.finished(self.memory, profile, day):
                return
            now = monotonic()
            checkpoint = now
            if same_day:
                expired = now - before.seen >= ACTIVITY_TIMEOUT
                if row is None or row != before.row or expired or now - before.checkpoint >= TIME_CHECKPOINT:
                    elapsed = self.elapsed(before, now)
                    if elapsed:
                        done = self._write("""
                            INSERT INTO progress (profile, day, guesses, guess_count, status, active_ms, row_active_ms)
                            SELECT ?, day, '[]', 0, 'playing', ?, ? FROM puzzle WHERE day = ?
                            ON CONFLICT(profile, day) DO UPDATE SET
                                active_ms=COALESCE(progress.active_ms, 0) + excluded.active_ms,
                                row_active_ms=COALESCE(progress.row_active_ms, 0) + excluded.row_active_ms
                            WHERE progress.status = 'playing' AND progress.guess_count = ?
                            """, (profile, elapsed, elapsed, day, before.row))
                else:
                    checkpoint = before.checkpoint
            if row is not None:
                self.activity[profile] = ActiveView(view, day, row, count, checkpoint, now, letters)
            else:
                del self.activity[profile]
        wait_for_write(done)

    @staticmethod
    def elapsed(view, now):
        # A stale view stopped sending evidence of play at its last heartbeat.
        through = now if now - view.seen < ACTIVITY_TIMEOUT else view.seen
        return max(0, round((through - view.checkpoint) * 1000))

    def stats(self, profile, day, profiles, *, start=date.min):
        key = day.isoformat()
        with self.activity_lock:
            db = self.memory
            reveal = self.everyone_finished(db, key, profiles, profile)
            members = len(players(db, key, profiles, profile))
            # Earlier days are open to everyone; only today's boards wait until every player has finished.
            seen = db.execute("SELECT day FROM wordle_recap WHERE profile = ?", (profile,)).fetchone()
            finished = read_games(db, start.isoformat(), key, profile, reveal)
            favorites = read_favourites(db, start.isoformat(), key, profile, reveal)
        results = {owner: outcomes(games) for owner, games in finished.items()}
        personal = results.get(profile, [])
        history = [dict(date=key, status=status, guesses=guesses)
                   for key, status, guesses in reversed(personal)]
        family = [dict(profile_id=p["id"], name=p["name"], favorite_guesses=favorites[p["id"]],
                       **summarize(results.get(p["id"], []), day))
                  for p in profiles]
        today_results = [status for person in profiles for played_day, status, _ in results.get(person["id"], ())
                         if played_day == key]
        family_totals = dict(played=sum(person["played"] for person in family),
                             won=sum(person["won"] for person in family),
                             distribution=[sum(person["distribution"][index] for person in family)
                                           for index in range(MAX_GUESSES)],
                             today=dict(completed=len(today_results), won=today_results.count("won"),
                                        members=members) if reveal else None)
        insights = self.insights(day, profiles, finished)
        if seen and insights["recap"] and seen[0] >= insights["recap"]["date"]:
            insights["recap"] = None
        return dict(personal=summarize(personal, day), family=family,
                    family_totals=family_totals, history=history, insights=insights)

    def standings(self, day, profiles):
        key = day.isoformat()
        games = defaultdict(list)
        with self.activity_lock:
            db = self.memory
            reveal = self.everyone_finished(db, key, profiles)
            for owner, played_day, status, guesses in db.execute("""
                SELECT profile, day, status, guess_count FROM progress
                WHERE status IN ('won', 'lost') AND (day < ? OR (day = ? AND ?)) ORDER BY day
                """, (key, key, reveal)):
                games[owner].append((played_day, status, guesses))
        rows = []
        for person in profiles:
            history = games[person["id"]]
            if history:
                totals = summarize(history, day)
                rows.append(dict(id=person["id"], name=person["name"], won=totals["won"],
                                 current_streak=totals["current_streak"],
                                 average_guesses=average([guesses for _, status, guesses in history if status == "won"]),
                                 today=history[-1][1] if reveal else None))
        return sorted(rows, key=lambda row: (-row["won"], -row["current_streak"],
                                             row["average_guesses"] or MAX_GUESSES + 1, row["name"].casefold()))

    @staticmethod
    def insights(day, profiles, finished):
        """Round results, streaks and averages. A round is a finished day with at least two players. Today is left
        out until the day ends, so nobody wins a round by finishing first."""
        today = day.isoformat()
        by_day = defaultdict(dict)
        for person in profiles:
            for game in finished[person["id"]]:
                by_day[game.day][person["id"]] = game
        rounds_won, rounds_played = Counter(), Counter()
        for round_day, games in by_day.items():
            if round_day >= today or len(games) < 2:
                continue
            ranks = rank_round(games)
            for owner in games:
                rounds_played[owner] += 1
                rounds_won[owner] += ranks[owner] == 1 and games[owner].status == "won"
        members = {person["id"]: member_insights(finished[person["id"]], rounds_won[person["id"]],
                                                 rounds_played[person["id"]]) for person in profiles}
        names = {person["id"]: person["name"] for person in profiles}
        solved_days = sorted(round_day for round_day, games in by_day.items()
                             if any(game.status == "won" for game in games.values()))
        streak = summarize([(round_day, "won", 1) for round_day in solved_days], day)
        recap = None
        yesterday = (day - ONE_DAY).isoformat()
        if yesterday in by_day:
            games = by_day[yesterday]
            ranks = rank_round(games)
            order = sorted(games, key=lambda owner: (ranks[owner], names[owner].casefold()))
            recap = dict(
                date=yesterday, answer=next(iter(games.values())).answer,
                missed=[names[person["id"]] for person in profiles if person["id"] not in games],
                results=[dict(profile_id=owner, name=names[owner], status=games[owner].status,
                              guesses=len(games[owner].guesses), active_ms=games[owner].active_ms,
                              hard=games[owner].hard, rank=ranks[owner],
                              winner=ranks[owner] == 1 and games[owner].status == "won" and len(games) > 1)
                         for owner in order])
        return dict(members=members,
                    family=dict(current_streak=streak["current_streak"], best_streak=streak["best_streak"],
                                rounds=sum(1 for round_day, games in by_day.items()
                                           if round_day < today and len(games) > 1)),
                    recap=recap)


def register(app, workspace, require_family, profiles, body, api_error, daily_answer=None, *, writer=None, playing=lambda user: None):
    return wordle_routes.register(app, workspace, require_family, profiles, body, api_error, daily_answer, writer=writer, playing=playing)
