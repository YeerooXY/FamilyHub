"""Register movie episode and completed-download notifications."""
import logging
import re
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

from flask import g, jsonify

from . import movie_media


log = logging.getLogger('music_web.movie.movies')


def register(app, ctx):
    allow, audio_library, body, cfg = ctx.allow, ctx.audio_library, ctx.body, ctx.cfg
    movie_dismissals, request_user, seerr_call = ctx.movie_dismissals, ctx.request_user, ctx.seerr_call
    cached_search, poster_key = ctx.cached_search, ctx.poster_key
    posters_enabled, tmdb_get = ctx.posters_enabled, ctx.tmdb_get

    @app.post('/api/movies/notifications')
    def movie_notifications():
        if g.user not in cfg.get('JELLYFIN_PROFILES', {}):
            return jsonify(error='Movies are unavailable for this profile.'), 403
        data = body(1024)
        episodes, downloads, ticket = (data.get(name) for name in ('episodeSince', 'downloadSince', 'ticket'))
        if (set(data) - {'episodeSince', 'downloadSince', 'ticket'} or any(
                value is not None and (type(value) is not int or not 0 <= value <= 2**53 - 1) for value in (episodes, downloads))
                or episodes and (not isinstance(ticket, str) or not movie_media.TICKET.fullmatch(ticket))):
            return jsonify(error='Could not check for notifications. Sync again.'), 400
        if not allow('movie-notifications:' + g.user, 12, 60):
            return jsonify(error='Wait a minute before syncing movie notifications.'), 429
        checkpoint = time.time_ns() // 1_000_000
        result = dict(checkpoint=checkpoint, episodes=None, downloads=None)

        def new_since(value, since):
            if not isinstance(value, str):
                return False
            try:
                added = datetime.fromisoformat(value.replace('Z', '+00:00'))
                if added.tzinfo is None:
                    added = added.replace(tzinfo=timezone.utc)
                return since < int(added.timestamp() * 1000) <= checkpoint
            except (ValueError, OverflowError, OSError):
                return False

        if episodes == 0:
            result['episodes'] = []
        elif episodes:
            library = audio_library(ticket)
            try:
                feeds = [('UserItems/Resume', {'includeItemTypes': 'Episode', 'mediaTypes': 'Video'}),
                         ('Items', {'includeItemTypes': 'Episode', 'recursive': 'true', 'filters': 'IsResumable',
                                    'sortBy': 'DatePlayed', 'sortOrder': 'Descending'}),
                         ('Shows/NextUp', {'enableResumable': 'false', 'disableFirstEpisode': 'true'})]
                series = set()
                hidden = movie_dismissals(g.user)
                for resource, extra in feeds:
                    params = {**extra, 'limit': 20, 'enableImages': 'false'}
                    page = library(resource, params, timeout=3)
                    if not isinstance(page, dict) or not isinstance(page.get('Items'), list):
                        raise ValueError('Invalid continue watching feed')
                    movie_media.mark_dismissed_items(page, hidden, resource, list(params.items()))
                    for item in page['Items'][:20]:
                        series_id = item.get('SeriesId') if isinstance(item, dict) else None
                        if isinstance(series_id, str) and re.fullmatch(movie_media.DISMISS_ID, series_id):
                            series.add(series_id)
                items = library('Items', {'ids': ','.join(sorted(series)), 'includeItemTypes': 'Series',
                                'fields': 'DateLastMediaAdded', 'enableImages': 'false', 'recursive': 'true',
                                'limit': len(series)}, timeout=3).get('Items') if series else []
                if not isinstance(items, list):
                    raise ValueError('Invalid series data')
                result['episodes'] = [row['Name'][:150] for row in items[:40] if isinstance(row, dict) and row.get('Id') in series
                                      and isinstance(row.get('Name'), str) and new_since(row.get('DateLastMediaAdded'), episodes)]
            except (OSError, ValueError, TypeError, AttributeError) as error:
                log.warning('movie notification check failed type=episodes cause=%s', type(error).__name__)

        user = request_user()
        if downloads == 0 or downloads is not None and user is None:
            result['downloads'] = []
        elif downloads:
            try:
                _, page = seerr_call('request?' + urllib.parse.urlencode(
                    {'take': 40, 'requestedBy': user, 'sort': 'modified', 'filter': 'completed'}), user)
                if not isinstance(page, dict) or not isinstance(page.get('results'), list):
                    raise ValueError('Invalid download requests')
                ready = {}
                for row in page['results'][:40]:
                    if not isinstance(row, dict) or row.get('status') != 5 or not new_since(row.get('updatedAt'), downloads):
                        continue
                    owner, media = row.get('requestedBy'), row.get('media')
                    if not isinstance(owner, dict) or owner.get('id') != user or not isinstance(media, dict):
                        continue
                    ident, kind = media.get('tmdbId'), row.get('type')
                    availability = media.get('status4k' if row.get('is4k') is True else 'status')
                    if (type(ident) is int and 0 < ident < 10**10 and
                            (kind == 'movie' and availability == 5 or kind == 'tv' and availability in (4, 5))):
                        ready[(kind, ident)] = None

                def title(entry):
                    kind, ident = entry
                    field = 'title' if kind == 'movie' else 'name'

                    def lookup():
                        name = tmdb_get(f'{kind}/{ident}', poster_key).get(field) if posters_enabled else None
                        return name[:150] if isinstance(name, str) and name else None

                    return cached_search(('notification-title', kind, ident), 7 * 86400, lookup)
                names = []
                if ready:
                    with ThreadPoolExecutor(max_workers=4) as pool:
                        names = list(pool.map(title, list(ready)[:4]))
                result['downloads'] = [name or '' for name in names] + [''] * max(0, len(ready) - len(names))
            except (OSError, ValueError, TypeError, AttributeError) as error:
                log.warning('movie notification check failed type=downloads cause=%s', type(error).__name__)
        response = jsonify(result)
        response.headers['Cache-Control'] = 'no-store'
        return response
