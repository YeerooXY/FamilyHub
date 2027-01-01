"""Release search routes: the Prowlarr search and the source icons."""
import logging
import http.client
import json
import time
import secrets
import sqlite3
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import NamedTemporaryFile
from time import monotonic
from flask import Response, g, jsonify, request
from . import movie_import
from . import movie_search
from . import release_safety
from ..sources import release_picker
from ..library.catalog_search import NoRedirect
from .movie_aliases import fold
from .movie_index_routes import film_key
from ..state import state_path
from .movie_sources import ICON_AGE, ICON_BYTES, fetch_source_icon, icon_type
from .movie_titles import SEASON_QUERY, film_name_patterns, release_matches, season_pack


log = logging.getLogger('music_web.movie.movies')


def merge_indexed(pages, film, season):
    patterns = film_name_patterns(film)
    groups, keys = {}, {}
    next_group = 0

    def seeders(row):
        value = row.get('seeders')
        return value if type(value) is int else -1

    for page in pages:
        for row in page or ():
            if not release_matches(film, patterns, row['torrent_title']):
                continue
            if season is not None and not season_pack(row['title'], set(), season):
                continue
            identifiers = {(field, row[field]) for field in ('torrent_hash', 'guid')
                           if isinstance(row[field], str) and row[field]}
            group_ids = sorted({keys[key] for key in identifiers if key in keys})
            if group_ids:
                group_id = group_ids[0]
                for existing in group_ids:
                    stored, known = groups.pop(existing)
                    identifiers.update(known)
                    if seeders(stored) >= seeders(row):
                        row = stored
            else:
                group_id = next_group
                next_group += 1
            groups[group_id] = row, identifiers
            keys.update(dict.fromkeys(identifiers, group_id))
    return [row.copy() for row, _ in groups.values()]


def search_prowlarr(prowlarr, api_key, ids, term, timeout, ripe):
    """One Prowlarr search as release rows, or None when the source did not answer in time. `ripe` leaves out releases
    their source does not hand out yet."""
    if timeout <= 0:
        return None
    params = urllib.parse.urlencode({'query': term, 'type': 'search', 'indexerIds': ids, 'limit': 50}, doseq=True)
    req = urllib.request.Request(prowlarr + '/api/v1/search?' + params,
        headers={'X-Api-Key': api_key, 'Accept': 'application/json'})
    try:
        with urllib.request.build_opener(NoRedirect).open(req, timeout=timeout) as reply:
            rows = json.loads(reply.read(1024 * 1024))
        return [dict(title=cleaned[:250], source=row.get('indexer', '')[:80], size=row.get('size'),
                     seeders=row.get('seeders'), leechers=row.get('leechers'),
                     torrent_hash=movie_import.release_hash(row.get('infoHash'), row.get('magnetUrl')),
                     torrent_title=cleaned[:4096],
                     guid=row.get('guid'), indexerId=row.get('indexerId', ids[0] if len(ids) == 1 else None)) for row in rows
                if isinstance(row.get('title'), str) and ripe(row if 'indexerId' in row or len(ids) != 1 else dict(row, indexerId=ids[0]))
                and (cleaned := movie_search.plain_title(row['title']))]
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return None


def register(app, ctx):
    limits = ctx.limits
    allow, app, body, cached_search, cfg, configured_indexers, grab_lock, grab_refs, indexers, prowlarr, release_access, releases, request_user, search_lock, slow_followups, slow_indexers, source_details = ctx.allow, ctx.app, ctx.body, ctx.cached_search, ctx.cfg, ctx.configured_indexers, ctx.grab_lock, ctx.grab_refs, ctx.indexers, ctx.prowlarr, ctx.release_access, ctx.releases, ctx.request_user, ctx.search_lock, ctx.slow_followups, ctx.slow_indexers, ctx.source_details

    @app.get('/api/movies/source-icon/<int:indexer_id>')
    def movie_source_icon(indexer_id):
        if not release_access() or indexer_id not in limits.usable(configured_indexers, g.user):
            return '', 404

        def fetch():
            stored = state_path(cfg, '.movie-source-icons') / f'{indexer_id}.icon'
            try:
                if stored.is_file() and time.time() - stored.stat().st_mtime < ICON_AGE:
                    with stored.open('rb') as stream:
                        data = stream.read(ICON_BYTES + 1)
                    if mime := icon_type(data):
                        return data, mime
                req = urllib.request.Request(f'{prowlarr}/api/v1/indexer/{indexer_id}',
                    headers={'X-Api-Key': releases['api_key'], 'Accept': 'application/json'})
                with urllib.request.build_opener(NoRedirect).open(req, timeout=4) as reply:
                    settings = json.loads(reply.read(65537))
                bases = settings.get('indexerUrls') if isinstance(settings, dict) else None
                base_url = bases[0] if isinstance(bases, list) and bases and isinstance(bases[0], str) else ''
                if not base_url or len(base_url) > 2048:
                    return None
                data = fetch_source_icon(base_url)
                mime = icon_type(data) if data else None
                if not mime:
                    return None
                stored.parent.mkdir(parents=True, exist_ok=True)
                with NamedTemporaryFile(dir=stored.parent, delete=False) as stream:
                    partial = Path(stream.name)
                    try:
                        stream.write(data)
                        stream.close()
                        partial.replace(stored)
                    finally:
                        stream.close()
                        partial.unlink(missing_ok=True)
                return data, mime
            except (OSError, ValueError, http.client.HTTPException):
                return None

        icon = cached_search(('source-icon', indexer_id), 15, fetch)
        if not icon:
            return '', 404
        data, mime = icon
        return Response(data, content_type=mime, headers={'Cache-Control': f'private, max-age={ICON_AGE}',
                        'X-Content-Type-Options': 'nosniff'})

    @app.post('/api/movies/releases')
    def movie_releases():
        if not release_access():
            return jsonify(error='Release search is disabled for this profile.'), 404
        data = body()
        query = movie_search.clean_query(data.get('query'))
        if query is None:
            return jsonify(error='Enter a title of 2 to 120 characters.'), 400
        slow = request.args.get('slow') == '1'
        later_indexers = limits.usable(slow_indexers, g.user)
        # A title page opened in the app warms the search quietly, so the real search answers from the cache (3 Dec 2026).
        prefetch = data.get('prefetch') is True and not slow
        if prefetch:
            if not allow('movie-release-prefetch:' + g.user, 12, 60):
                return jsonify(prefetched=False), 429
        elif not slow and not allow('movie-release-search:' + g.user, 6, 60):
            return jsonify(error='Wait a minute before searching again.'), 429
        key = film_key(data.get('kind'), data.get('tmdb_id'))
        if prefetch and not key:
            return jsonify(prefetched=False)
        film, queries, minutes = None, [], None
        matched_key, matched_film = None, None
        if key:
            try:
                film = ctx.movie_index.film(*key)
                if film:
                    queries = ctx.movie_index.names_for_search(*key, film=film)
            except sqlite3.Error:
                log.warning('Could not read the movie index for a release search')
        phase_key = (g.user, query.casefold(), key) if queries else (g.user, query.casefold())
        if slow:
            with search_lock:
                permitted = slow_followups.pop(phase_key, 0) > monotonic()
            if not permitted or not later_indexers:
                return jsonify(error='Search for the title before checking more sources.'), 404
        # A page that merely opens never spends requests on somebody's private account.
        phase_indexers = later_indexers if slow else limits.unrestricted(indexers) if prefetch else limits.usable(indexers, g.user)
        # The first search answers within 12 s whatever the sources do; the slow sources get the longer 30 s follow-up (3 Dec 2026).
        deadline = monotonic() + (30 if slow else 12)

        season_query = SEASON_QUERY.fullmatch(query)
        title = season_query[1] if season_query else query
        season = int(season_query[2]) if season_query else None
        wanted_words = movie_search.words(title)

        def search_indexer(ids, term):
            timeout = deadline - monotonic()
            if not slow:
                timeout = min(timeout, 4 if season is not None else 8)
            return search_prowlarr(prowlarr, releases['api_key'], ids, term, timeout, limits.ripe)

        profile = g.user

        def release_page(ids, term):
            def fetch():
                return search_indexer(ids, term)

            if any(indexer in limits.rules for indexer in ids):
                # Prowlarr also returns [] when the private query allowance runs out.
                cache_key = ('releases', ids, term.casefold(), profile)
                return cached_search(cache_key, 24 * 3600, fetch, empty_ttl=60)
            return cached_search(('releases', ids, term), 300 if prefetch else 60, fetch)

        def lookup(indexer):
            # Only a source with an allowance answers from the cache here: a repeated search asks the open ones again.
            find = release_page if indexer in limits.rules else search_indexer
            if season is None:
                return find((indexer,), query)
            rows = find((indexer,), f'{title} S{season:02d}')
            if rows is None:
                return None
            matches = [row for row in rows if season_pack(row['title'], wanted_words, season)]
            if matches:
                return matches
            rows = find((indexer,), title)
            if rows is None:
                return None
            return [row for row in rows if season_pack(row['title'], wanted_words, season)]

        def lookup_hungarian(user):
            metadata = source_details(query, user)
            alias = metadata.get('hungarian_title')
            if not alias or not phase_indexers:
                return metadata, []
            term = alias if season is None else f'{alias} S{season:02d}'
            page = release_page(phase_indexers, term)
            if page is not None and season is not None:
                words = movie_search.words(alias)
                page = [row for row in page if season_pack(row['title'], words, season)]
            return metadata, page

        user = request_user()
        with ThreadPoolExecutor(max_workers=min(len(phase_indexers) * max(1, len(queries)) + 1, 12)) as pool:
            if queries:
                known = {name['folded'] for name in film['names']}

                def indexed_lookup(indexer, name):
                    term = name if season is None else f'{name} S{season:02d}'
                    page = release_page((indexer,), term)
                    learning = (*key, name) if fold(name) not in known else None
                    return [dict(row, learning=learning) for row in page] if page is not None else None

                # A warm-up keeps the title lookup as long as the indexer pages, so Find a minute later does not repeat it.
                alternate = pool.submit(source_details, query, user, 300 if prefetch else 45) if user is not None else None
                jobs = [[pool.submit(indexed_lookup, indexer, name) for name in queries] for indexer in phase_indexers]
                groups = [[job.result() for job in group] for group in jobs]
                metadata = alternate.result() if alternate else {}
                if (metadata.get('kind'), metadata.get('tmdb_id')) != key:
                    metadata = {}
                unavailable = sum(all(page is None for page in group) for group in groups)
                all_failed = bool(groups) and unavailable == len(groups)
                rows = merge_indexed((page for group in groups for page in group), film, season)
                minutes = film['runtime']
            else:
                alternate = pool.submit(lookup_hungarian, user) if user is not None else None
                pages = list(pool.map(lookup, phase_indexers))
                metadata, extra = alternate.result() if alternate else ({}, [])
                unavailable = pages.count(None)
                all_failed = bool(phase_indexers) and unavailable == len(phase_indexers) and not extra
                unavailable += extra is None
                matched_key = film_key(metadata.get('kind'), metadata.get('tmdb_id'))
                if matched_key:
                    try:
                        matched_film = ctx.movie_index.film(*matched_key)
                    except sqlite3.Error:
                        log.warning('Could not read the movie index for a release search')
                known = {name['folded'] for name in matched_film['names']} if matched_film else set()
                minutes = matched_film['runtime'] if matched_film else None
                patterns = film_name_patterns(matched_film) if matched_film else {}
                rows, seen = [], set()
                name = title if season is not None else query
                for page, term in [*((page, name) for page in pages), (extra, metadata.get('hungarian_title'))]:
                    for stored in page or ():
                        guid = stored['guid']
                        if isinstance(guid, str) and guid:
                            if guid in seen:
                                continue
                            seen.add(guid)
                        row = stored.copy()
                        if matched_film and term and fold(term) not in known and release_matches(matched_film, patterns, row['torrent_title']):
                            row['learning'] = (*matched_key, term)
                        rows.append(row)
        if prefetch:
            log.info('Release search warmed results=%d unavailable_sources=%d', len(rows), unavailable)
            return jsonify(prefetched=not all_failed)
        log.info('Release search results=%d unavailable_sources=%d', len(rows), unavailable)
        if all_failed and (slow or not later_indexers):
            return jsonify(error='The sources did not respond. Try again.'), 503
        refused = release_safety.refusals(cfg, movie_import.DATABASE)
        rows = [row for row in rows if movie_import.job_key(row['torrent_title'], row['torrent_hash']) not in refused]
        # Which film each row is, so the download can check its length and whether it is out yet.
        found, found_key = (film, key) if queries else (matched_film, matched_key)
        if found and found_key[0] == 'movie':
            names = film_name_patterns(found)
            for row in rows:
                if queries or release_matches(found, names, row['torrent_title']):
                    row['film'] = found_key[1]
        # The server ranks: the three recommended releases, as positions in the result list (3 Dec 2026).
        for position, row in enumerate(rows):
            row['rank_index'] = position
        picks = [dict(slot=slot, index=row['rank_index']) for slot, row in
                 release_picker.pick_video(rows, minutes if season is None else None)]
        for row in rows:
            del row['rank_index']
        ctx.grabs.issue(rows, g.user, phase_indexers, clock=monotonic)
        reply = dict(results=rows, unavailable=unavailable)
        if picks:
            reply['picks'] = picks
        if metadata:
            reply['title_details'] = metadata
        if not slow and later_indexers:
            with search_lock:
                slow_followups[phase_key] = monotonic() + 120
                while len(slow_followups) > 256:
                    del slow_followups[next(iter(slow_followups))]
            reply['slow_sources'] = len(later_indexers)
        return jsonify(reply)
