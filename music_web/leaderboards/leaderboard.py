"""The signed-in family leaderboard API."""
from flask import g, jsonify, request

from . import leaderboard_movies
from . import leaderboard_music
from . import leaderboard_records
from . import leaderboard_sudoku
from . import leaderboard_wordle
from ..wordgame import wordle
from .leaderboard_periods import PERIODS, daily_window, first_day


STATS = {
    'wordle': (('win_rate', 'percent', True), ('longest_streak', 'days', True), ('avg_guesses', 'guesses', False),
               ('hard_won', 'games', True)),
    'music': (('listening_seconds', 'seconds', True), ('plays', 'plays', True)),
    'movies': (('minutes_watched', 'minutes', True),),
    'sudoku': (('solved', 'puzzles', True), ('best_seconds', 'seconds', False), ('longest_streak', 'days', True),
               ('daily_solved', 'days', True)),
    'records': (('records_held', 'records', True),),
}


def ordered(profiles, values, stat, higher_is_better):
    def key(profile):
        val = values[profile['id']].get(stat)
        score = float('inf') if val is None else -val if higher_is_better else val
        return score, profile['name'].casefold(), profile['id']

    present = sorted((p for p in profiles if p['id'] in values), key=key)
    return [dict(profile_id=p['id'], name=p['name'], rank=rank if stat in values[p['id']] else None,
                 values=values[p['id']]) for rank, p in enumerate(present, 1)]


def comparison(rows, viewer, stats, hidden):
    own = next((row for row in rows if row['profile_id'] == viewer), None)
    result = dict(rank=None, gap={})
    if hidden or own is None:
        return result
    result['rank'] = own['rank']
    for stat, _, higher in stats:
        if stat in own['values']:
            numbers = (row['values'][stat] for row in rows if stat in row['values'])
            value = own['values'][stat]
            gap = max(numbers) - value if higher else value - min(numbers)
            result['gap'][stat] = round(gap, 3)
    return result


def register(app, require_family, api_error, allow, profiles, stats, history, puzzles, movie_reader, sudoku=None):
    @app.get('/api/leaderboard')
    def leaderboard():
        require_family()
        category = request.args.get('category', 'wordle')
        period = request.args.get('period', 'all')
        if category not in STATS:
            raise api_error('Choose a supported leaderboard category.')
        if period not in PERIODS:
            raise api_error('Choose a supported leaderboard period.')
        definitions = STATS[category]
        sorts = {stat: higher for stat, _, higher in definitions}
        sort = request.args.get('sort', definitions[0][0])
        if sort not in sorts:
            raise api_error('Choose a supported leaderboard statistic.')
        if not allow('leaderboard:' + g.user, 30, 60):
            raise api_error('Wait a minute before refreshing the leaderboard.', 429)

        people = profiles.list()
        preferences = profiles.read()['preferences']
        visible = [p for p in people if not preferences.get(p['id'], {}).get('listening_history_paused')]
        today = wordle.current_day() if category == 'wordle' else stats.utc().date()
        start = first_day(period, today)
        hidden, notes, extra = None, [], {}

        if category == 'wordle':
            values, waiting = leaderboard_wordle.values(puzzles, people, today, start, g.user,
                                                        today_only=period == 'today')
            if waiting:
                hidden = {'reason': 'wordle_today_waiting'}
        elif category == 'music':
            values = leaderboard_music.values(stats, history, visible, start, today, all_time=period == 'all')
            if period == 'all':
                notes.append('Music rankings cover the last 12 months.')
        elif category == 'sudoku':
            values = leaderboard_sudoku.values(sudoku.shared('sudoku', 5000) if sudoku else [], visible, start, today)
        elif category == 'movies':
            daily = daily_window(stats.daily_totals(visible, watched=True), start, today)
            values, incomplete = leaderboard_movies.values(daily, movie_reader, start.isoformat(), today.isoformat(),
                                                          all_time=period == 'all')
            if incomplete:
                notes.append('Movie titles and genres are unavailable for some profiles.')
            if period != 'all' and any('most_rewatched_title' in row for row in values.values()):
                notes.append('Rewatch rankings use lifetime play counts for titles last watched in this period.')
        else:
            values, extra['records'] = leaderboard_records.values(
                stats, puzzles, people, visible, today, wordle.current_day(), period)

        rows = ordered(people, values, sort, sorts[sort])
        if hidden:
            for row in rows:
                row['rank'] = None
        return jsonify(category=category, period=period, as_of=today.isoformat(), sort=sort,
                       stats=[dict(id=stat, unit=unit, higher_is_better=higher) for stat, unit, higher in definitions],
                       rows=rows, me=comparison(rows, g.user, definitions, hidden), hidden=hidden, notes=notes, **extra)
