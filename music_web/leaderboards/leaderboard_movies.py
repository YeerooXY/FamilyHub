"""Movie leaderboard metadata from read-only per-profile Jellyfin item queries."""
import http.client
import json
import secrets
import urllib.parse
import urllib.request
from collections import Counter
from datetime import datetime, timezone
from threading import Lock
from time import monotonic

from ..movie.movie_session import authenticate, logout
from ..logs import swallowed


PAGE_SIZE = 200
MAX_ITEMS = 10000
MAX_BYTES = 2 << 20
READ_ERRORS = (OSError, http.client.HTTPException, ValueError, KeyError, TypeError, AttributeError)


def remaining(deadline):
    timeout = deadline - monotonic()
    if timeout <= 0:
        raise TimeoutError()
    return timeout


def watched_items(base, accounts, owner, deadline):
    opener, viewer, authorization = authenticate(base, accounts, owner, secrets.token_hex(16),
                                                 remaining(deadline), device_name='FamilyHub Leaderboard')
    try:
        results, offset = [], 0
        while offset < MAX_ITEMS:
            query = urllib.parse.urlencode(dict(userId=viewer, recursive='true', includeItemTypes='Movie,Episode',
                isPlayed='true', fields='Genres', enableUserData='true', enableImages='false',
                sortBy='SortName', startIndex=offset, limit=PAGE_SIZE))
            request = urllib.request.Request(base + '/Items?' + query, headers={'Authorization': authorization})
            with opener.open(request, timeout=remaining(deadline)) as reply:
                body = reply.read(MAX_BYTES + 1)
            if len(body) > MAX_BYTES:
                raise ValueError('Movie history response is too large')
            data = json.loads(body)
            items = data['Items']
            if not isinstance(items, list) or len(items) > PAGE_SIZE:
                raise ValueError('Invalid movie history page')
            results.extend(item_summary(item) for item in items)
            offset += len(items)
            if not items or offset >= data.get('TotalRecordCount', offset + int(len(items) == PAGE_SIZE)):
                return results
        raise ValueError('Movie history exceeds the item limit')
    finally:
        try:
            logout(opener, base, authorization, .5)
        except READ_ERRORS as error:
            swallowed(__name__, "watched_items", error)


def item_summary(item):
    user = item.get('UserData') or {}
    name = item.get('Name')
    count = user.get('PlayCount')
    day = ''
    if played := user.get('LastPlayedDate'):
        timestamp = datetime.fromisoformat(played.replace('Z', '+00:00'))
        if timestamp.tzinfo is not None:
            day = timestamp.astimezone(timezone.utc).date().isoformat()
    labels = item.get('Genres') or []
    if not isinstance(labels, list):
        raise ValueError('Invalid movie genre list')
    genres = tuple(genre.strip() for genre in labels if isinstance(genre, str) and genre.strip())
    series = item.get('SeriesName')
    series = series if isinstance(series, str) else ''
    return day, name if isinstance(name, str) else '', count if type(count) is int else 0, genres, series


def movie_reader(base, accounts, cached_search):
    slot = Lock()

    def read(owners):
        if not base or not slot.acquire(blocking=False):
            return {}
        try:
            deadline = monotonic() + 4
            result = {}

            def fetch(owner):
                try:
                    return watched_items(base, accounts, owner, min(deadline, monotonic() + 1.5))
                except READ_ERRORS:
                    return None

            for owner in owners:
                if accounts.get(owner):
                    result[owner] = cached_search(('leaderboard-items', owner), 60, lambda: fetch(owner))
            return result
        finally:
            slot.release()

    return read


def minutes(daily):
    return {owner: {'minutes_watched': round(sum(days.values()) / 60, 3)} for owner, days in daily.items() if days}


def values(daily, reader, start, today, *, all_time):
    rows = minutes(daily)
    histories = reader(daily)
    for owner, items in histories.items():
        if items is None:
            continue
        row = rows.get(owner, {'minutes_watched': 0})
        genres, rewatched = Counter(), []
        for day, title, count, labels, _ in items:
            if count <= 0 or day > today or (not day and not all_time) or (day and day < start):
                continue
            if title and count > 1:
                rewatched.append((-count, title.casefold(), title))
            # Only the most recent play can be placed in a bounded period.
            genres.update({genre: count if all_time else 1 for genre in labels})
        if rewatched:
            row['most_rewatched_title'] = min(rewatched)[2]
        if genres:
            row['favourite_genre'] = min(genres, key=lambda genre: (-genres[genre], genre.casefold(), genre))
        if row.keys() != {'minutes_watched'} or owner in rows:
            rows[owner] = row
    return rows, any(histories.get(owner) is None for owner in rows) or any(
        items is None for items in histories.values())
