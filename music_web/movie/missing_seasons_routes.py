"""Get every missing season: one search per series name, then per season only where no pack turned up (11 Dec 2026)."""
import logging
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from time import monotonic

from flask import g, jsonify

from . import missing_seasons, movie_search
from .movie_aliases import fold
from .movie_releases import search_prowlarr

log = logging.getLogger('music_web.movie.missing_seasons')
SEASON_SEARCHES = 12


def register(app, ctx):
    allow, body, cached_search, cfg, release_access = ctx.allow, ctx.body, ctx.cached_search, ctx.cfg, ctx.release_access

    @app.post('/api/movies/missing-seasons')
    def movie_missing_seasons():
        if not release_access():
            return jsonify(error='Release search is disabled for this profile.'), 404
        data = body()
        series, title, owned = data.get('series'), data.get('title'), data.get('owned')
        if (type(series) is not int or not 0 < series < 10**10 or not isinstance(title, str)
                or not 0 < len(title.strip()) <= 120 or not isinstance(owned, list) or len(owned) > 1000
                or any(type(number) is not int or not 0 <= number <= missing_seasons.LIMIT for number in owned)):
            return jsonify(error='Open the series again and retry.'), 400
        if not allow('movie-missing-seasons:' + g.user, 4, 60):
            return jsonify(error='Wait a minute before searching again.'), 429
        key = cfg.get('TMDB_API_KEY')
        key = key if isinstance(key, str) and key else None
        detail = cached_search(('tmdb-tv-detail', series), 3600, lambda: ctx.tmdb_get(f'tv/{series}', key) or None)
        seasons = missing_seasons.aired(detail)
        if not seasons:
            return jsonify(error='The season list is unavailable. Try again later.'), 503
        missing = sorted(set(seasons) - set(owned))
        if not missing:
            return jsonify(missing=[], plan=[], not_found=[])

        names = [title.strip()]
        try:
            film = ctx.movie_index.film('tv', series)
            if film:
                # Series packs rarely carry the year, so search the plain titles and any name someone taught the index.
                names += [name for name in (film['title'], film['original_title']) if name]
                names += [row['name'] for row in film['names'] if row['kind'] == 'custom']
        except sqlite3.Error:
            log.warning('Could not read the movie index for a season search')
        names = [name for index, name in enumerate(names) if fold(name) not in {fold(other) for other in names[:index]}][:4]
        wanted = [movie_search.words(name) for name in names]
        if isinstance(detail, dict):
            wanted += [movie_search.words(detail[field]) for field in ('name', 'original_name') if isinstance(detail.get(field), str)]
        deadline = monotonic() + 25
        usable = ctx.limits.usable(ctx.configured_indexers, g.user)

        def search(indexer, term):
            return cached_search(('releases', (indexer,), term), 60, lambda: search_prowlarr(
                ctx.prowlarr, ctx.releases['api_key'], (indexer,), term, min(deadline - monotonic(), 10), ctx.limits.ripe))

        def run(terms):
            jobs = [(indexer, term) for term in terms for indexer in usable]
            if not jobs:
                return [], 0
            with ThreadPoolExecutor(max_workers=min(len(jobs), 12)) as pool:
                pages = list(pool.map(lambda job: search(*job), jobs))
            found, seen = [], set()
            for page in pages:
                for row in page or ():
                    guid = row.get('guid')
                    if isinstance(guid, str) and guid in seen:
                        continue
                    seen.add(guid)
                    if missing_seasons.names_match(row['title'], wanted):
                        found.append(row.copy())
            return found, pages.count(None)

        rows, failed = run(names)
        covered = set().union(*(missing_seasons.span(row['title'], seasons) or () for row in rows))
        uncovered = [number for number in missing if number not in covered][:SEASON_SEARCHES]
        if uncovered:
            more, more_failed = run([f'{names[0]} S{number:02d}' for number in uncovered])
            rows += more
            failed += more_failed
        if not rows and failed:
            return jsonify(error='The sources did not respond. Try again.'), 503
        picks, not_found = missing_seasons.plan(rows, missing, seasons)
        log.info('Missing seasons missing=%d picks=%d not_found=%d unavailable_sources=%d',
                 len(missing), len(picks), len(not_found), failed)
        for row in picks:
            row.pop('learning', None)
        ctx.grabs.issue(picks, g.user, usable, clock=monotonic)
        plan = [dict(title=row['title'], seasons=row['seasons'], size=row.get('size'), seeders=row.get('seeders'),
                     source=row.get('source'), guid=row.get('guid'), indexerId=row.get('indexerId'),
                     height=missing_seasons.release_picker.resolution(row['title']))
                for row in picks if 'indexerId' in row]
        return jsonify(missing=missing, plan=plan, not_found=not_found)
