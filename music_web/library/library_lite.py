"""Opt-in list responses for the music catalogue and playlists."""

from collections import Counter, defaultdict
import re

from flask import g, jsonify, request

from .genres import genre_key, genre_label, most_common_genre
from .library_index import SOURCE_ID, matches, search_words


LIBRARY_FIELDS = (
    'id', 'title', 'channel', 'library_album', 'genre', 'duration', 'saved', 'added_at',
    'download_size', 'playback_version', 'listening_version', 'playback_gain_db', 'preparing',
    'bpm', 'key', 'key_name', 'quality',
)


def lite_recording(track):
    row = {key: track[key] for key in LIBRARY_FIELDS if key in track}
    if 'url' in track and track['url'] != 'https://www.youtube.com/watch?v=' + track['id']:
        row['url'] = track['url']
    for key, legacy in (('loudness_lufs', 'lufs'), ('true_peak_db', 'true_peak')):
        if (value := track.get(key, track.get(legacy))) is not None:
            row[key] = value
    return row


def lite_playlist(playlist, recordings):
    rows = []
    for position, track in enumerate(playlist['tracks']):
        source = track.get('source_id') or (track.get('match') or {}).get('id')
        row = {key: track[key] for key in ('added_by', 'added_at', 'spotify_uri', 'state') if key in track}
        row['position'] = position
        if source:
            row['source_id'] = source
        recording = recordings.get(source)
        if recording is None:
            row.update((key, track[key]) for key in ('title', 'artist', 'album', 'duration') if key in track)
        elif track.get('album') and track['album'] != recording.get('library_album'):
            row['album'] = track['album']
        rows.append(row)
    return {**playlist, 'tracks': rows}


def register(app, get_index, library_tracks, listening_history, api_error):
    cached_generation, cached_body = None, None

    def encode(tracks):
        body = app.json.dumps(dict(lite=True, results=[lite_recording(track) for track in tracks]),
                              separators=(',', ':'))
        return (body + '\n').encode()

    def indexed_body(index):
        nonlocal cached_generation, cached_body
        with index.lock:
            if not index.ready:
                return None
            if cached_generation != index.generation:
                tracks = index.query()
                if tracks is None:
                    return None
                cached_body = encode(tracks)
                cached_generation = index.generation
            return cached_body

    @app.get("/api/library")
    def library():
        query, artist, album, genre, after, identifier = (request.args.get(key, '').strip()
            for key in ('q', 'artist', 'album', 'genre', 'after', 'id'))
        if (any(len(value) > 200 or any(ord(c) < 32 for c in value) for value in (query, artist, album, genre))
                or any(value and not SOURCE_ID.fullmatch(value) for value in (after, identifier))):
            raise api_error('Invalid library filter.')
        paged = bool(query) or 'limit' in request.args or 'after' in request.args
        raw_limit = request.args.get('limit', '50')
        if paged and (not re.fullmatch(r'[0-9]{1,3}', raw_limit) or not 1 <= int(raw_limit) <= 200):
            raise api_error('Choose a page size from 1 to 200.')
        limit = int(raw_limit) if paged else None
        lite = request.args.get('lite') == '1' and not (paged or artist or album or genre or identifier)
        genre = genre_key(genre) if genre else ''
        words = search_words(query)
        if query and not words:
            raise api_error('Enter a title, artist, or album to search.')
        criteria = dict(words=words, artist=artist, album=album, genre=genre, after=after, identifier=identifier)
        index = get_index()
        all_tracks = None
        if lite:
            serialized = indexed_body(index) if index is not None else None
            if serialized is None:
                all_tracks = library_tracks()
                serialized = encode(all_tracks)
        else:
            tracks = index.query(**criteria, limit=limit + 1 if paged else None) if index is not None else None
            if tracks is None:
                all_tracks = library_tracks()
                tracks = [track for track in all_tracks if matches(track, **criteria)] if any(criteria.values()) else all_tracks
            payload = dict(results=tracks[:limit] if paged else tracks)
            if paged:
                payload['next_after'] = tracks[limit - 1]['id'] if len(tracks) > limit else None
        filters = {}
        if request.args.get('genre_filters') == '1':
            filters = genre_filters(index, all_tracks, library_tracks, listening_history)
        if lite:
            if filters:
                # Append listener-specific filter metadata to the shared JSON object.
                metadata = app.json.dumps(filters, separators=(',', ':')).encode()
                serialized = serialized[:-2] + b',' + metadata[1:] + b'\n'
            return app.response_class(serialized, mimetype='application/json')
        return jsonify({**payload, **filters})


def genre_filters(index, all_tracks, library_tracks, listening_history):
    counts = index.genres() if index is not None and all_tracks is None else None
    metadata = None
    if counts is not None:
        ids = {event['recording_id'] for event in listening_history.events(g.user)}
        metadata = index.history_metadata(ids)
    if metadata is None:
        all_tracks = library_tracks() if all_tracks is None else all_tracks
        counts = Counter(track.get('genre') or '' for track in all_tracks).items()
        metadata = {t['id']: {'genre': t.get('genre'), 'channel': t.get('channel', '')} for t in all_tracks}
    keys, votes = {}, defaultdict(Counter)
    for raw, count in sorted(counts):
        key = keys[raw] = genre_key(raw)
        votes[key][genre_label(raw)] += count
    history = listening_history.summary(g.user, metadata)
    plays = {genre_key(label): row["plays"] for label, row in history["genres"].items()}
    genres = [dict(key=key, label=most_common_genre(group), plays=plays.get(key, 0))
              for key, group in votes.items()]
    return dict(genre_keys=keys, genres=genres)
