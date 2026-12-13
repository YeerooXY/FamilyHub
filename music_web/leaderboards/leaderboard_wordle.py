"""Leaderboard Wordle totals and records from the existing result store."""
from ..listening.listening_stats import longest_streak
from ..wordgame.wordle_rules import member_insights, summarize, words_before_win
from ..wordgame.wordle_statistics import outcomes, read_favourites, read_games


def results(puzzles, profiles, today, start, viewer=None, *, today_only=False):
    key = today.isoformat()
    with puzzles.activity_lock:
        db = puzzles.memory
        reveal = puzzles.everyone_finished(db, key, profiles)
        waiting = not reveal and today_only
        owner = viewer if waiting else None
        games = read_games(db, start.isoformat(), key, owner, reveal)
        favourites = read_favourites(db, start.isoformat(), key, owner, reveal) if viewer else {}
    return games, favourites, waiting


def values(puzzles, profiles, today, start, viewer, *, today_only):
    games, favourites, waiting = results(puzzles, profiles, today, start, viewer, today_only=today_only)
    totals = {}
    for profile in profiles:
        owner = profile['id']
        if (waiting and owner != viewer) or (not waiting and not games[owner]):
            continue
        history = games[owner]
        summary = summarize(outcomes(history), today)
        insights = member_insights(history, 0, 0)
        row = dict(longest_streak=summary['best_streak'], hard_played=insights['hard_played'],
                   hard_won=insights['hard_won'])
        if insights['win_percent'] is not None:
            row['win_rate'] = insights['win_percent']
        if insights['average_guesses'] is not None:
            row['avg_guesses'] = insights['average_guesses']
        if favourites[owner]:
            row['favourite_word'] = favourites[owner][0]['word']
        totals[owner] = row
    return totals, waiting


def records(games, profiles):
    streaks, times, guesses, luck = [], [], [], []
    for profile in profiles:
        owner = profile['id']
        wins = [game for game in games[owner] if game.status == 'won']
        streak = longest_streak({game.day: 1 for game in wins})
        if streak:
            streaks.append((-streak['days'], streak['end_day'], owner))
        times.extend((game.active_ms, game.day, owner) for game in wins if game.active_ms and game.active_ms > 0)
        guesses.extend((len(game.guesses), game.day, owner) for game in wins)
        # The luckiest win: the most words still possible when the answer was typed. Wins after the third guess
        # rarely beat more than a handful, so they are left out to keep a cold start quick.
        luck.extend((-words_before_win(tuple(game.guesses), game.answer), game.day, owner)
                    for game in wins if len(game.guesses) <= 3)

    for ident, title, candidates in (
        ('wordle-streak', 'Longest Wordle streak', streaks),
        ('wordle-fastest', 'Fastest Wordle win', times),
        ('wordle-fewest-guesses', 'Fewest guesses in a Wordle win', guesses),
        ('wordle-luckiest', 'Luckiest Wordle win', luck),
    ):
        if candidates:
            value, day, owner = min(candidates)
            yield dict(id=ident, title=title, owner=owner, day=day, value=abs(value))
