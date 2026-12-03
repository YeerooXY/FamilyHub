"""Records from the same daily totals and revealed games as the ranked rows."""
from collections import Counter, defaultdict
from datetime import date

from . import leaderboard_wordle
from .leaderboard_periods import daily_window, first_day
from ..listening.listening_stats import listening_records


def movie_record(watched):
    days = [(-seconds, day, owner) for owner, daily in watched.items() for day, seconds in daily.items()]
    if days:
        seconds, day, owner = min(days)
        yield dict(id='movies-day', title='Most minutes watched in one day', owner=owner, day=day,
                   value=round(-seconds / 60, 3))


def values(stats, puzzles, profiles, visible, today, puzzle_day, period):
    names = {p['id']: p['name'] for p in profiles}
    music = stats.daily_totals(visible)
    watched = stats.daily_totals(visible, watched=True)
    games, _, _ = leaderboard_wordle.results(puzzles, profiles, puzzle_day, date.min)

    def holders(window):
        start = first_day(window, today)
        wordle_start = first_day(window, puzzle_day).isoformat()
        wordle_games = defaultdict(list, {owner: [game for game in rows if game.day >= wordle_start]
                                         for owner, rows in games.items()})
        return {
            'music': listening_records(daily_window(music, start, today), visible, today, week_only=False),
            'wordle': leaderboard_wordle.records(wordle_games, profiles),
            'movies': movie_record(daily_window(watched, start, today)),
        }

    records = {}
    for window, field in (('all', 'all_time'), (period, 'period')):
        if window == 'all' and field == 'period':
            for entry in records.values():
                entry['period'] = entry['all_time']
            continue
        for category, data in holders(window).items():
            for item in data:
                ident = item['id']
                owner = item.get('owner')
                title = 'Top listener' if ident == 'week-listener' else item['title']
                entry = records.setdefault(ident, dict(id=ident, title_key=title, category=category,
                                                      period=None, all_time=None))
                entry[field] = dict(holder=dict(profile_id=owner, name=names[owner] if owner else 'Family'),
                                    value=item.get('value', item.get('days', item.get('seconds'))),
                                    day=item.get('end_day', item['day']) if 'days' in item else item['day'])
    counts = Counter(entry['period']['holder']['profile_id'] for entry in records.values() if entry['period'])
    return {owner: {'records_held': count} for owner, count in counts.items() if owner}, list(records.values())
