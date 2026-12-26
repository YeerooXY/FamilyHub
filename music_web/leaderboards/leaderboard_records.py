"""Family records: who holds each one, what it was and who comes next."""
from collections import Counter, defaultdict
from datetime import date

from . import leaderboard_games
from . import leaderboard_wordle
from .leaderboard_periods import daily_window, first_day
from ..listening.listening_stats import longest_streak

MAX_FILMS = 6


def days_of(daily, scale=lambda seconds: seconds):
    return [dict(owner=owner, day=day, score=-seconds, value=scale(seconds))
            for owner, days in daily.items() for day, seconds in days.items()]


def streaks(daily):
    for owner, days in daily.items():
        if streak := longest_streak(days):
            yield dict(owner=owner, day=streak['end_day'], score=-streak['days'], value=streak['days'],
                       detail=dict(start=streak['day']))


def listening(daily):
    family = Counter()
    for days in daily.values():
        family.update(days)
    everyone = {None: dict(family)} if family else {}
    yield 'family-day', 'Busiest family day', 'music', days_of(everyone)
    yield 'personal-day', 'Biggest solo day', 'music', days_of(daily)
    yield 'family-streak', 'Longest family streak', 'music', list(streaks(everyone))
    yield 'listening-streak', 'Longest listening streak', 'music', list(streaks(daily))


def main_song(history, owners, day):
    """The song played longest on one day."""
    heard, tracks = Counter(), {}
    for owner in owners:
        for event in history.events(owner):
            if event['started_at'][:10] == day and event['listened_seconds'] > 0:
                heard[event['recording_id']] += event['listened_seconds']
                tracks[event['recording_id']] = event.get('track', {})
    if not heard:
        return None
    ident = min(heard, key=lambda key: (-heard[key], key))
    saved = {key: value for key, value in history.track_metadata({ident}).get(ident, {}).items() if value}
    track = {**tracks[ident], **saved}
    return dict(song=track['title'], artist=track.get('channel') or None) if track.get('title') else None


def films(reader, owner, day):
    """Titles whose latest play was on that day. Jellyfin keeps only the latest play of each title."""
    names = [item[4] or item[1] for item in reader([owner]).get(owner) or () if item[0] == day]
    titles = list(dict.fromkeys(filter(None, names)))[:MAX_FILMS]
    return dict(films=titles) if titles else None


def holding(candidates, names):
    def entry(item):
        owner = item['owner']
        return dict(holder=dict(profile_id=owner, name=names[owner] if owner else 'Family'), value=item['value'])

    def order(item):
        return item['score'], item['day'], item['owner'] or ''

    if not candidates:
        return None
    best = min(candidates, key=order)
    others = [item for item in candidates if item['owner'] != best['owner']]
    result = dict(entry(best), day=best['day'])
    if best.get('detail'):
        result['detail'] = best['detail']
    if others:
        result['next'] = entry(min(others, key=order))
    return result


def values(stats, history, puzzles, read_games, movie_reader, profiles, visible, today, puzzle_day, period, viewer):
    names = {p['id']: p['name'] for p in profiles}
    music = stats.daily_totals(visible)
    watched = stats.daily_totals(visible, watched=True)
    games, _, _ = leaderboard_wordle.results(puzzles, profiles, puzzle_day, date.min)
    # Someone who has not finished today's puzzle never reads its answer here.
    finished_today = any(game.day == puzzle_day.isoformat() for game in games.get(viewer, ()))
    stored = {}

    def read(kind):
        if kind not in stored:
            stored[kind] = read_games(kind)
        return stored[kind]

    def holders(window):
        start = first_day(window, today)
        wordle_start = first_day(window, puzzle_day).isoformat()
        wordle_games = defaultdict(list, {owner: [game for game in rows if game.day >= wordle_start]
                                         for owner, rows in games.items()})
        yield from listening(daily_window(music, start, today))
        yield from leaderboard_wordle.records(wordle_games, profiles)
        yield from leaderboard_games.records(read, names, start, today)
        yield ('movies-day', 'Most minutes watched in one day', 'movies',
               days_of(daily_window(watched, start, today), lambda seconds: round(seconds / 60, 3)))

    records = {}
    for window, field in (('all', 'all_time'), (period, 'period')):
        if window == 'all' and field == 'period':
            for entry in records.values():
                entry['period'] = entry['all_time']
            continue
        for ident, title, category, candidates in holders(window):
            if held := holding(candidates, names):
                entry = records.setdefault(ident, dict(id=ident, title_key=title, category=category,
                                                      period=None, all_time=None))
                entry[field] = held

    details = {}
    for ident, entry in records.items():
        for held in (entry['all_time'], entry['period']):
            if held is None:
                continue
            owner, day = held['holder']['profile_id'], held['day']
            if 'word' in held.get('detail', {}) and day == puzzle_day.isoformat() and not finished_today:
                held['detail'].pop('word')
            if ident not in ('family-day', 'personal-day', 'movies-day'):
                continue
            if (ident, owner, day) not in details:
                details[ident, owner, day] = (films(movie_reader, owner, day) if ident == 'movies-day' else
                                              main_song(history, [owner] if owner else [p['id'] for p in visible], day))
            if detail := details[ident, owner, day]:
                held['detail'] = detail
    counts = Counter(entry['period']['holder']['profile_id'] for entry in records.values() if entry['period'])
    return {owner: {'records_held': count} for owner, count in counts.items() if owner}, list(records.values())
