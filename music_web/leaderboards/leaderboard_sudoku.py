"""Leaderboard Sudoku totals from the solved puzzles stored with the fitness results."""
from datetime import date, datetime, timezone

from ..listening.listening_stats import longest_streak


def solved(entries, start, today):
    """Each profile's solved puzzles in the period, one result per puzzle (the fastest if it was solved twice)."""
    per_owner = {}
    for entry in entries:
        data = entry['data']
        day = datetime.fromtimestamp(entry['at'], timezone.utc).date()
        if not start <= day <= today:
            continue
        seen = per_owner.setdefault(entry['author'], {})
        if data['seed'] not in seen or data['active_ms'] < seen[data['seed']]['active_ms']:
            seen[data['seed']] = dict(data, day=day)
    return per_owner


def values(entries, profiles, start, today):
    per_owner = solved(entries, start, today)
    totals = {}
    for profile in profiles:
        puzzles = list(per_owner.get(profile['id'], {}).values())
        if not puzzles:
            continue
        days = {date.fromisoformat(p['seed'][6:16]).isoformat(): 1 for p in puzzles if p['daily']}
        streak = longest_streak(days) if days else None
        row = dict(solved=len(puzzles), best_seconds=round(min(p['active_ms'] for p in puzzles) / 1000),
                   daily_solved=len(days), longest_streak=streak['days'] if streak else 0)
        totals[profile['id']] = row
    return totals

