"""Read finished games and favourite guesses with the Wordle reveal rule."""
import json
from collections import defaultdict
from datetime import date

from .wordle_rules import PLAYER_WINDOW, Finished, followed_hard_rules


def players(db, day, profiles, viewer=None):
    """Profiles that played a daily word in the last week, plus the viewer; a TV or test profile never blocks results."""
    since = (date.fromisoformat(day) - PLAYER_WINDOW).isoformat()
    active = {owner for owner, in db.execute("SELECT DISTINCT profile FROM progress WHERE day > ? AND day <= ?", (since, day))}
    return [person for person in profiles if person["id"] in active or person["id"] == viewer]


def read_games(db, start, end, profile, reveal):
    finished = defaultdict(list)
    for owner, day, status, guesses, answer, active_ms, raw_times in db.execute("""
        SELECT progress.profile, progress.day, progress.status, progress.guesses, puzzle.answer,
               progress.active_ms, progress.guess_times_ms
        FROM progress JOIN puzzle USING(day)
        WHERE progress.status IN ('won', 'lost') AND progress.day BETWEEN ? AND ?
            AND (progress.profile = ? OR progress.day < ? OR ?) ORDER BY progress.day
        """, (start, end, profile, end, reveal)):
        words = tuple(json.loads(guesses))
        finished[owner].append(Finished(day, status, words, answer, active_ms,
                                        tuple(json.loads(raw_times)) if raw_times else (),
                                        followed_hard_rules(words, answer)))
    return finished


def read_favourites(db, start, end, profile, reveal):
    favourites = defaultdict(list)
    for owner, word, count in db.execute("""
        SELECT progress.profile, value, count(*) FROM progress, json_each(progress.guesses)
        WHERE day BETWEEN ? AND ? AND (progress.profile = ? OR day < ? OR ?)
        GROUP BY progress.profile, value ORDER BY count(*) DESC, value
        """, (start, end, profile, end, reveal)):
        if len(favourites[owner]) < 10:
            favourites[owner].append(dict(word=word, count=count))
    return favourites


def outcomes(games):
    return [(game.day, game.status, len(game.guesses)) for game in games]
