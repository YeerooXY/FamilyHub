"""The signed-in family leaderboard API."""
from flask import g, jsonify, request

from . import leaderboard_games
from . import leaderboard_movies
from . import leaderboard_music
from . import leaderboard_records
from . import leaderboard_wordle
from ..wordgame import wordle
from .leaderboard_periods import PERIODS, daily_window, first_day


STATS = {
    'wordle': (('win_rate', 'percent', True), ('longest_streak', 'days', True), ('avg_guesses', 'guesses', False),
               ('hard_won', 'games', True)),
    'music': (('listening_seconds', 'seconds', True), ('plays', 'plays', True)),
    'movies': (('minutes_watched', 'minutes', True),),
    'sudoku': (('solved', 'puzzles', True), ('best_seconds', 'seconds', False), ('longest_streak', 'days', True),
               ('daily_solved', 'days', True), ('hard_solved', 'puzzles', True), ('hard_seconds', 'seconds', False)),
    'topple': (('fewest_moves', 'puzzles', True), ('solved', 'puzzles', True), ('hard_solved', 'puzzles', True),
               ('hard_seconds', 'seconds', False), ('longest_streak', 'days', True)),
    'shapes': (('hard_seconds', 'seconds', False), ('solved', 'puzzles', True), ('hard_solved', 'puzzles', True),
               ('longest_streak', 'days', True)),
    'wordfamilies': (('flawless', 'puzzles', True), ('solved', 'puzzles', True), ('longest_streak', 'days', True)),
    'records': (('records_held', 'records', True),),
    'all': (('gold', 'places', True), ('silver', 'places', True), ('bronze', 'places', True)),
}
GAMES = ('sudoku', 'topple', 'shapes', 'wordfamilies')
# The boards of the first page, each with the statistic that decides its places.
BOARDS = dict(wordle='hard_won', sudoku='solved', topple='fewest_moves', shapes='hard_seconds',
              wordfamilies='flawless', music='listening_seconds', movies='minutes_watched')


def ordered(profiles, values, stat, higher_is_better):
    def key(profile):
        val = values[profile['id']].get(stat)
        if isinstance(val, tuple):
            val = tuple(-part for part in val)
        elif val is not None and higher_is_better:
            val = -val
        return val is None, 0 if val is None else val, profile['name'].casefold(), profile['id']

    present = sorted((p for p in profiles if p['id'] in values), key=key)
    rows, rank, previous = [], 0, None
    for place, profile in enumerate(present, 1):
        value = values[profile['id']].get(stat)
        if place == 1 or value != previous:
            rank, previous = place, value
        rows.append(dict(profile_id=profile['id'], name=profile['name'], rank=None if value is None else rank,
                         values=values[profile['id']]))
    return rows


def first_page(people, values):
    """The top three of every board, and each person's first, second and third places. Equal scores share a place."""
    boards, places = [], {}
    for category, headline in BOARDS.items():
        definitions = {stat: (unit, higher) for stat, unit, higher in STATS[category]}
        for stat in (headline, *definitions):
            scored = {owner: row for owner, row in values.get(category, {}).items() if row.get(stat)}
            if scored:
                break
        else:
            continue
        unit, higher = definitions[stat]
        top = [row for row in ordered(people, scored, stat, higher) if row['rank'] <= 3]
        for row in top:
            places.setdefault(row['profile_id'], [0, 0, 0])[row['rank'] - 1] += 1
        boards.append(dict(category=category, stat=dict(id=stat, unit=unit, higher_is_better=higher),
                           rows=[dict(profile_id=row['profile_id'], name=row['name'], rank=row['rank'],
                                      values={stat: row['values'][stat]}) for row in top]))
    totals = {owner: dict(zip(('gold', 'silver', 'bronze'), counts)) for owner, counts in places.items()}
    rows = ordered(people, {owner: {'places': tuple(counts)} for owner, counts in places.items()}, 'places',
                   higher_is_better=True)
    return [dict(row, values=totals[row['profile_id']]) for row in rows], boards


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


def register(app, require_family, api_error, allow, profiles, stats, history, puzzles, movie_reader, games=None):
    def read_games(kind):
        return games.shared(kind, leaderboard_games.LIMIT) if games else []

    def every_board(people, visible, period, viewer):
        """The first page reads stored totals only: no film titles, genres or songs."""
        today, puzzle_day = stats.utc().date(), wordle.current_day()
        start = first_day(period, today)
        found = {kind: leaderboard_games.values(kind, read_games(kind), people, start, today) for kind in GAMES}
        guesses, waiting = leaderboard_wordle.values(puzzles, people, puzzle_day, first_day(period, puzzle_day), viewer,
                                                     today_only=period == 'today')
        if not waiting:
            found['wordle'] = guesses
        found['music'] = {owner: {'listening_seconds': round(sum(days.values()), 3)}
                          for owner, days in daily_window(stats.daily_totals(visible), start, today).items()}
        found['movies'] = leaderboard_movies.minutes(daily_window(stats.daily_totals(visible, watched=True), start, today))
        return first_page(people, found)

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
        elif category in GAMES:
            values = leaderboard_games.values(category, read_games(category), people, start, today)
        elif category == 'movies':
            daily = daily_window(stats.daily_totals(visible, watched=True), start, today)
            values, incomplete = leaderboard_movies.values(daily, movie_reader, start.isoformat(), today.isoformat(),
                                                          all_time=period == 'all')
            if incomplete:
                notes.append('Movie titles and genres are unavailable for some profiles.')
            if period != 'all' and any('most_rewatched_title' in row for row in values.values()):
                notes.append('Rewatch rankings use lifetime play counts for titles last watched in this period.')
        elif category == 'all':
            rows, extra['boards'] = every_board(people, visible, period, g.user)
        else:
            values, extra['records'] = leaderboard_records.values(
                stats, history, puzzles, read_games, movie_reader, people, visible, today, wordle.current_day(), period,
                g.user)

        if category != 'all':
            rows = ordered(people, values, sort, sorts[sort])
        if hidden:
            for row in rows:
                row['rank'] = None
        return jsonify(category=category, period=period, as_of=today.isoformat(), sort=sort,
                       stats=[dict(id=stat, unit=unit, higher_is_better=higher) for stat, unit, higher in definitions],
                       rows=rows, me=comparison(rows, g.user, definitions, hidden), hidden=hidden, notes=notes, **extra)
