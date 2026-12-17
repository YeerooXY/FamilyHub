"""Finished free-play games, kept per profile and apart from the daily results."""
import json
import re
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from threading import Lock

from ..state import state_path
from .wordle_rules import MAX_GUESSES

GAME_ID = re.compile("[a-f0-9]{32}")
RECENT = 10


class PracticeGames:
    def __init__(self, workspace):
        self.database = state_path(workspace, ".wordle-practice.sqlite3")
        self.lock = Lock()
        with self.lock, closing(self.connect()) as db, db:
            db.execute("""
                CREATE TABLE IF NOT EXISTS practice_game (
                    profile TEXT NOT NULL,
                    game TEXT NOT NULL,
                    finished_at TEXT NOT NULL,
                    word TEXT NOT NULL,
                    status TEXT NOT NULL,
                    guesses TEXT NOT NULL,
                    PRIMARY KEY (profile, game)
                )""")

    def connect(self):
        return sqlite3.connect(self.database, timeout=5)

    def save(self, profile, game, word, guesses):
        """Store one finished game. Sending the same game id again changes nothing."""
        status = "won" if guesses[-1] == word else "lost"
        finished_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
        with self.lock, closing(self.connect()) as db, db:
            db.execute("INSERT OR IGNORE INTO practice_game VALUES (?, ?, ?, ?, ?, ?)",
                       (profile, game, finished_at, word, status, json.dumps(guesses)))

    def guess_rows(self):
        with self.lock, closing(self.connect()) as db:
            return db.execute("SELECT profile, finished_at, guesses FROM practice_game").fetchall()

    def summary(self, profile, since=None):
        with self.lock, closing(self.connect()) as db:
            rows = db.execute("""
                SELECT finished_at, word, status, guesses FROM practice_game
                WHERE profile = ? AND finished_at >= ? ORDER BY finished_at, rowid
                """, (profile, since or "")).fetchall()
        distribution = [0] * MAX_GUESSES
        best = run = 0
        for _, _, status, guesses in rows:
            if status == "won":
                distribution[len(json.loads(guesses)) - 1] += 1
                run += 1
                best = max(best, run)
            else:
                run = 0
        won = sum(distribution)
        recent = [dict(finished_at=at, word=word, status=status, guesses=len(json.loads(guesses)))
                  for at, word, status, guesses in reversed(rows[-RECENT:])]
        return dict(played=len(rows), won=won, current_streak=run, best_streak=best, distribution=distribution,
                    average_guesses=round(sum((i + 1) * n for i, n in enumerate(distribution)) / won, 1) if won else None,
                    recent=recent)
