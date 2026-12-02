"""Music leaderboard values from listening totals and retained events."""
from .leaderboard_periods import daily_window


def top(bucket, minimum=1):
    return min((name for name, row in bucket.items() if row['plays'] >= minimum),
               key=lambda name: (-bucket[name]['plays'], name.casefold(), name), default=None)


def values(stats, history, profiles, start, today, *, all_time):
    start_key, end_key = start.isoformat(), today.isoformat()
    result = {}
    for owner, daily in daily_window(stats.daily_totals(profiles), start, today).items():
        seconds = sum(daily.values())
        events = [event for event in history.events(owner)
                  if start_key <= event['started_at'][:10] <= end_key
                  and (event['listened_seconds'] > 0 or event['outcome'] == 'completed')]
        plays = history.recorded_plays(owner) if all_time else len(events)
        if not seconds and not plays:
            continue
        row = dict(listening_seconds=round(seconds, 3), plays=plays)
        tracks = {}
        for event in events:
            track = tracks.setdefault(event['recording_id'], {})
            track.update({key: value for key, value in event.get('track', {}).items() if value})
        metadata = history.track_metadata(set(tracks)) if tracks else {}
        metadata = {ident: {key: value for key, value in track.items() if value}
                    for ident, track in metadata.items()}
        summary = history.summary(owner, metadata, events=events)
        replayed = top(summary['recordings'], minimum=2)
        title = metadata.get(replayed, {}).get('title') or tracks.get(replayed, {}).get('title')
        summary['genres'].pop('Unsorted', None)
        for key, value in (
            ('most_replayed_song', title),
            ('favourite_artist', top(summary['artists'])),
            ('favourite_genre', top(summary['genres'])),
        ):
            if value:
                row[key] = value
        result[owner] = row
    return result
