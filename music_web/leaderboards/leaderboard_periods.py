"""Calendar boundaries for leaderboard statistics."""
from datetime import date, timedelta


PERIODS = ('today', 'week', 'month', 'all')


def first_day(period, today):
    if period == 'today':
        return today
    if period == 'week':
        return today - timedelta(days=today.weekday())
    if period == 'month':
        return today.replace(day=1)
    return date.min


def daily_window(daily, start, today):
    start, end = start.isoformat(), today.isoformat()
    return {owner: {day: seconds for day, seconds in days.items() if start <= day <= end and seconds > 0}
            for owner, days in daily.items()}
