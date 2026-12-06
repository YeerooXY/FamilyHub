"""Ranked title matches from the local movie index, with a bounded TMDB fallback."""
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPException
import logging
import re
import sqlite3
from threading import BoundedSemaphore
from time import monotonic
import urllib.parse

from flask import after_this_request, g, jsonify

from . import movie_search
from . import tmdb
from .movie_index import MEDIA
from .movie_titles import SEASON_QUERY


log = logging.getLogger(__name__)
LIMIT = 10
TMDB_TIMEOUT = 4
TMDB_WORKERS = 4
tmdb_pool = ThreadPoolExecutor(max_workers=TMDB_WORKERS, thread_name_prefix='movie-matches')
tmdb_slots = BoundedSemaphore(TMDB_WORKERS)


def track_season(ctx, season_id):
    # Keep season activity tracking when title lookup bypasses the legacy enrichment hook.
    @after_this_request
    def track(response):
        if response.status_code == 200:
            ident = response.get_json()['series_id']
        elif response.status_code == 503 and season_id:
            ident = int(season_id[1])
        else:
            return response
        try:
            ctx.movie_index_builder.touch([('tv', ident)])
        except sqlite3.Error:
            log.warning('Could not update movie index activity')
        return response


def indexed_matches(index, term):
    matches = {}
    if index is None:
        return matches
    try:
        rows = index.search(term)
    except (OSError, sqlite3.Error):
        log.info('Movie index unavailable for title matches')
        return matches
    for row in rows:
        kind, ident = row['kind'], row['tmdb_id']
        if kind not in MEDIA or (kind, ident) in matches:
            continue
        try:
            film = index.film(kind, ident) or {}
        except (OSError, sqlite3.Error, ValueError):
            log.info('Movie index details unavailable for title matches')
            film = {}
        match = dict(id=ident, kind=kind, title=row['title'], year=row['year'], poster=row['poster'],
                     backdrop=film.get('backdrop') or tmdb.image_url(tmdb.BACKDROP, film.get('backdrop_path')),
                     overview=film.get('overview') or '')
        if film.get('runtime') is not None:
            match['runtime'] = film['runtime']
        matches[kind, ident] = match
        if len(matches) == LIMIT:
            break
    return matches


def tmdb_matches(tmdb_get, key, term):
    def fetch():
        reply = tmdb_get('search/multi', key, {'query': term, 'include_adult': 'false', 'language': 'en-US'})
        return tmdb.parse(reply, limit=2 * LIMIT) if reply else None

    # A socket timeout alone does not bound DNS or the full response read.
    deadline = monotonic() + TMDB_TIMEOUT
    if not tmdb_slots.acquire(blocking=False):
        log.info('TMDB title match workers are busy')
        return None
    try:
        future = tmdb_pool.submit(fetch)
    except RuntimeError:
        tmdb_slots.release()
        log.info('TMDB title match workers are unavailable')
        return None
    future.add_done_callback(lambda _: tmdb_slots.release())
    try:
        reply = future.result(timeout=max(0, deadline - monotonic()))
    except TimeoutError:
        future.cancel()
        log.info('TMDB title match search unavailable (TimeoutError)')
        return None
    except (OSError, ValueError, HTTPException) as error:
        log.info('TMDB title match search unavailable (%s)', type(error).__name__)
        return None
    if reply is None:
        log.info('TMDB title match search unavailable')
    return reply


def search(ctx, term):
    matches = indexed_matches(ctx.movie_index, term)
    if len(matches) < 3 and (ctx.poster_key or ctx.tmdb_token):
        remote = ctx.cached_search(('tmdb', term.casefold()), 3600,
                                   lambda: tmdb_matches(ctx.tmdb_get, ctx.poster_key, term))
        for match in remote or ():
            matches.setdefault((match['kind'], match['id']), match)
            if len(matches) == LIMIT:
                break
    return list(matches.values())


def register(app, ctx, seerr_call):
    cached_search, cfg, tmdb_get = ctx.cached_search, ctx.cfg, ctx.tmdb_get
    tmdb_token = ctx.tmdb_token

    @app.post('/api/movies/matches', endpoint='movie_title_matches')
    def movie_matches():
        key = cfg.get('TMDB_API_KEY')
        query = movie_search.clean_query(ctx.body().get('query'))
        season_id = re.fullmatch(r'tmdb:tv:([1-9][0-9]{0,9})', query or '')
        season_title = re.fullmatch(r'tmdb:tv:title:([0-9]{4})?:(.+)', query or '')
        if season_id or season_title:
            if g.user not in cfg.get('JELLYFIN_PROFILES', {}):
                return jsonify(error='Movies are unavailable for this profile.'), 403
            if not ctx.allow('movie-seasons:' + g.user, 30, 60):
                return jsonify(error='Wait a minute before opening the season list again.'), 429
            track_season(ctx, season_id)
            if not isinstance(key, str):
                key = None
            if not key and not tmdb_token:
                return jsonify(error='The full season list is unavailable.'), 503
            ident = int(season_id[1]) if season_id else cached_search(
                ('tmdb-tv-title', season_title[1], season_title[2].casefold()), 3600,
                lambda: catalogue_series_id(key, season_title[1], season_title[2]))
            if ident is None:
                return jsonify(error='Could not match the series in TMDB.'), 503
            seasons = cached_search(('tmdb-tv', ident), 3600, lambda: catalogue_seasons(ident, key))
            if seasons is None:
                return jsonify(error='The full season list is unavailable.'), 503
            return jsonify(seasons=seasons, series_id=ident)
        if not ctx.release_access() or not ctx.posters_enabled:
            return jsonify(matches=[])
        if query is None:
            return jsonify(error='Enter a title of 2 to 120 characters.'), 400
        if not ctx.allow('movie-matches:' + g.user, 20, 60):
            return jsonify(error='Wait a minute before searching again.'), 429
        season_query = SEASON_QUERY.fullmatch(query)
        term = season_query[1] if season_query else query
        return jsonify(matches=search(ctx, term))

    def lookup_titles(query, user):
        season_query = SEASON_QUERY.fullmatch(query)
        title_query = season_query[1] if season_query else query
        try:
            _, reply = seerr_call('search?' + urllib.parse.urlencode({'query': title_query, 'page': 1}), user)
            results = []
            for item in reply['results']:
                kind, ident = item.get('mediaType'), item.get('id')
                if kind not in ('movie', 'tv') or type(ident) is not int or not 0 < ident <= 2**31 - 1:
                    continue
                if season_query and kind != 'tv':
                    continue
                title, date = (item.get('title'), item.get('releaseDate')) if kind == 'movie' else (item.get('name'), item.get('firstAirDate'))
                if not isinstance(title, str) or not title:
                    continue
                status = (item.get('mediaInfo') or {}).get('status')
                original = item.get('originalTitle') if kind == 'movie' else item.get('originalName')
                results.append(dict(kind=kind, id=ident, title=title[:250], year=date[:4] if isinstance(date, str) else '',
                                    status=status, original=original))
            return results
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            log.warning('Seerr title search failed')
            return None

    def seerr_details(path, user):
        try:
            _, result = seerr_call(path, user)
            return result if isinstance(result, dict) else {}
        except (OSError, ValueError):
            return {}

    def catalogue_seasons(ident, key):
        rows = tmdb_get(f'tv/{ident}', key).get('seasons')
        if not isinstance(rows, list):
            return None
        return [{'number': row['season_number'], 'episode_count': row.get('episode_count')}
                for row in rows if isinstance(row, dict) and type(row.get('season_number')) is int
                and 0 < row['season_number'] <= 999 and type(row.get('episode_count')) is int
                and row['episode_count'] >= 0]

    def catalogue_series_id(key, year, title):
        rows = (tmdb.parse(tmdb_get('search/multi', params={
            'query': title, 'include_adult': 'false', 'language': 'en-US'})) if tmdb_token else tmdb.search(key, title))
        exact = [match['id'] for match in rows or []
                 if match['kind'] == 'tv' and movie_search.plain(match['title']) == movie_search.plain(title)
                 and (not year or match['year'] == int(year))]
        return exact[0] if len(exact) == 1 else None

    def title_details(item, season, user):
        path = f"{item['kind']}/{item['id']}"
        localized = seerr_details(path + '?language=hu', user)
        if not localized:
            return None
        kind = item['kind']
        hungarian = movie_search.clean_query(localized.get('title' if kind == 'movie' else 'name'))
        details = dict(runtime_minutes=None, episode_count=None, hungarian_title=hungarian)
        for field, base in (('poster', tmdb.IMAGE), ('backdrop', tmdb.BACKDROP)):
            if art := tmdb.image_url(base, localized.get(field + 'Path')):
                details[field] = art
        positive = lambda value: value if type(value) is int and value > 0 else None
        certifications = localized.get('releases' if kind == 'movie' else 'contentRatings')
        regions = certifications.get('results') if isinstance(certifications, dict) else None
        if isinstance(regions, list):
            for country in ('HU', 'US', 'GB'):
                region = next((entry for entry in regions
                               if isinstance(entry, dict) and entry.get('iso_3166_1') == country), {})
                dates = region.get('release_dates') if kind == 'movie' else [region]
                if not isinstance(dates, list):
                    continue
                field = 'certification' if kind == 'movie' else 'rating'
                rating = next((entry[field].strip() for entry in dates if isinstance(entry, dict)
                               and isinstance(entry.get(field), str) and 0 < len(entry[field].strip()) <= 12), None)
                if rating:
                    details['official_rating'] = rating
                    break
        if kind == 'movie':
            details['runtime_minutes'] = positive(localized.get('runtime'))
            return details

        seasons = {entry['seasonNumber']: positive(entry.get('episodeCount')) for entry in localized.get('seasons') or []
                   if isinstance(entry, dict) and type(entry.get('seasonNumber')) is int}
        count = sum(n for number, n in seasons.items() if number > 0 and n)
        count = count or positive(localized.get('numberOfEpisodes'))
        typical = next((n for n in localized.get('episodeRunTime') or [] if positive(n)), None)
        details.update(series_minutes=count * typical if count and typical else None, series_episode_count=count,
                       series_estimated=bool(count and typical))
        numbered = [n for n in seasons if n > 0]

        def season_runtime(number):
            season_path = path + f'/season/{number}'
            episodes = (tmdb_get(season_path).get('episodes') or seerr_details(season_path, user).get('episodes') or [])
            times = [positive(episode.get('runtime')) for episode in episodes if isinstance(episode, dict)]
            count = max(len(times), seasons.get(number) or 0) or None
            return (sum(times) if times and len(times) == count and all(times) else None), count

        if season is None and len(numbered) == 1:
            season = numbered[0]
        if season is None:
            if tmdb_token and 1 < len(numbered) <= 12:
                with ThreadPoolExecutor(max_workers=4) as pool:
                    totals = list(pool.map(season_runtime, numbered))
                if all(minutes for minutes, _ in totals):
                    count = sum(count for _, count in totals)
                    details.update(series_minutes=sum(minutes for minutes, _ in totals),
                                   series_episode_count=count, series_estimated=False)
            details.update(runtime_minutes=details['series_minutes'], episode_count=count,
                           runtime_estimated=details['series_estimated'])
            return details

        minutes, count = season_runtime(season)
        details.update(runtime_minutes=minutes or (count * typical if count and typical else None),
                       episode_count=count, runtime_estimated=not minutes and bool(count and typical))
        if minutes and details['series_episode_count'] == count:
            details.update(series_minutes=minutes, series_estimated=False)
        return details

    def search_details(query, user, ttl=45):
        results = cached_search(('titles', user, query), ttl, lambda: lookup_titles(query, user))
        if not results:
            return results, {}
        parsed = SEASON_QUERY.fullmatch(query)
        title = parsed[1] if parsed else query
        season = int(parsed[2]) if parsed else None
        term = re.sub(r'[\W_]+', ' ', movie_search.plain(title)).strip()

        def matches(name, year):
            if not name:
                return False
            name = re.sub(r'[\W_]+', ' ', movie_search.plain(name)).strip()
            return term == name or bool(year and term == f'{name} {year}')

        item = next((item for item in results if matches(item['title'], item['year']) or matches(item['original'], item['year'])), results[0])
        catalog = cached_search(('details', item['kind'], item['id'], season), 6 * 3600,
                                lambda: title_details(item, season, user)) or {}
        alias = catalog.get('hungarian_title')
        if not any(matches(name, item['year']) for name in (item['title'], item['original'], alias)):
            return results, {}
        metadata = {**catalog, 'title': item['title'], 'year': item['year'], 'kind': item['kind'], 'season': season,
                    'tmdb_id': item['id']}
        if alias and (matches(alias, item['year']) or alias.casefold() == item['title'].casefold()):
            metadata.pop('hungarian_title')
        return results, metadata

    return search_details
