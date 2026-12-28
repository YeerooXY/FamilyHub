"""Leaderboard totals and records of the games stored with the fitness results."""
from datetime import date, datetime, timezone

from ..listening.listening_stats import longest_streak

LIMIT = 5000


def seconds(result):
    return round(result['active_ms'] / 1000)


def result_order(kind, data):
    """The better of two results for one board sorts first."""
    if kind == 'topple':
        return len(data['path']), data['active_ms']
    if kind == 'wordfamilies':
        return not data['won'], data['mistakes'], data['active_ms']
    return bool(data.get('hints')), data['active_ms']


def solved(kind, entries, start, today):
    """Each profile's solved boards in the period, the best result per board."""
    per_owner = {}
    for entry in entries:
        data = entry['data']
        day = datetime.fromtimestamp(entry['at'], timezone.utc).date()
        if not start <= day <= today or not data.get('won', True):
            continue
        boards = per_owner.setdefault(entry['author'], {})
        known = boards.get(data['seed'])
        if known is None or result_order(kind, data) < result_order(kind, known):
            boards[data['seed']] = dict(data, day=day.isoformat())
    return {owner: list(boards.values()) for owner, boards in per_owner.items()}


def hard_times(boards):
    """Hard boards solved without a hint."""
    return [board for board in boards if board.get('level') == 'Hard' and not board.get('hints')]


def values(kind, entries, profiles, start, today):
    per_owner = solved(kind, entries, start, today)
    totals = {}
    for profile in profiles:
        boards = per_owner.get(profile['id'])
        if not boards:
            continue
        days = {date.fromisoformat(board['seed'][6:16]).isoformat(): 1 for board in boards if board['daily']}
        streak = longest_streak(days)
        row = dict(solved=len(boards), longest_streak=streak['days'] if streak else 0)
        if kind == 'wordfamilies':
            row['flawless'] = sum(not board['mistakes'] for board in boards)
        else:
            row['hard_solved'] = sum(board['level'] in ('Hard', 'Impossible') for board in boards)
            if timed := hard_times(boards):
                row['hard_seconds'] = min(map(seconds, timed))
        if kind == 'topple':
            row['fewest_moves'] = sum(len(board['path']) == board['best'] for board in boards)
        if kind == 'sudoku':
            row.update(best_seconds=min(map(seconds, boards)), daily_solved=len(days))
        totals[profile['id']] = row
    return totals


def records(read, names, start, today):
    """Candidates for each game record. `read` returns the stored results of one game."""
    def candidates(kind, choose, score, value):
        return [dict(owner=owner, day=board['day'], score=score(board), value=value(board))
                for owner, boards in solved(kind, read(kind), start, today).items() if owner in names
                for board in choose(boards)]

    def time(board):
        return board['active_ms']

    def moves(board):
        return len(board['path'])

    yield 'sudoku-hard', 'Fastest hard Sudoku', 'sudoku', candidates('sudoku', hard_times, time, time)
    yield 'shapes-hard', 'Fastest hard Shapes board', 'shapes', candidates('shapes', hard_times, time, time)
    yield ('topple-longest', 'Longest Topple board in the fewest moves', 'topple',
           candidates('topple', lambda boards: [board for board in boards if moves(board) == board['best']],
                      lambda board: -moves(board), moves))
    yield ('wordfamilies-flawless', 'Fastest Word Families without a mistake', 'wordfamilies',
           candidates('wordfamilies', lambda boards: [board for board in boards if not board['mistakes']], time, time))
