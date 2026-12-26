"""Past daily words and how the family did on each, for the Wordle results screen."""
from datetime import date

from .wordle_rules import ONE_DAY

PAGE = 14


def iso_day(value):
    try:
        return date.fromisoformat(value) if isinstance(value, str) and len(value) == 10 else None
    except ValueError:
        return None


def history(puzzles, profile, today, profiles, before=None, limit=PAGE):
    """Newest first. A word the viewer can still finish (today's, or yesterday's left half guessed) stays out, so the list
    never shows an unsolved answer."""
    names = {person["id"]: person["name"] for person in profiles}
    cutoff = min(before, today + ONE_DAY) if before else today + ONE_DAY
    with puzzles.activity_lock:
        db = puzzles.memory
        days = db.execute("SELECT day, answer FROM puzzle WHERE day < ? ORDER BY day DESC LIMIT ?",
                          (cutoff.isoformat(), limit + 3)).fetchall()
        yesterday = (today - ONE_DAY).isoformat()
        halfway = db.execute("SELECT 1 FROM progress WHERE profile = ? AND day = ? AND status = 'playing' AND guess_count > 0",
                             (profile, yesterday)).fetchone()
        days = [row for row in days if not (row[0] == today.isoformat() and not puzzles.finished(db, profile, row[0])
                                            or halfway and row[0] == yesterday)]
        more = len(days) > limit
        days = days[:limit]
        keys = [day for day, _ in days]
        marks = ",".join("?" * len(keys))
        results = db.execute(f"SELECT day, profile, status, guess_count FROM progress WHERE day IN ({marks})",
                             keys).fetchall() if keys else []
    played = {}
    for day, owner, status, count in results:
        if owner in names and (status in ("won", "lost") or day != today.isoformat() or owner == profile):
            played.setdefault(day, []).append(dict(id=owner, name=names[owner], status=status, guesses=count))
    rows = []
    for day, answer in days:
        family = sorted(played.get(day, []), key=lambda row: (row["status"] != "won", row["guesses"], row["name"]))
        you = next((row for row in family if row["id"] == profile), None)
        rows.append(dict(date=day, word=answer.upper(), you=you, family=family))
    return dict(days=rows, more=more)
