"""Release search routes: the Prowlarr search and the source icons."""
import logging
import http.client
import json
import time
import secrets
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import NamedTemporaryFile
from time import monotonic
from flask import Response, g, jsonify, request
from . import movie_import, movie_search
from .catalog_search import NoRedirect
from .state import state_path
from .movie_sources import ICON_AGE, ICON_BYTES, fetch_source_icon, icon_type
from .movie_titles import SEASON_QUERY, season_pack


log = logging.getLogger('music_web.movies')


def register(app, ctx):
    allow, app, body, cached_search, cfg, configured_indexers, grab_lock, grab_refs, indexers, prowlarr, release_access, releases, request_user, search_lock, slow_followups, slow_indexers, source_details = ctx.allow, ctx.app, ctx.body, ctx.cached_search, ctx.cfg, ctx.configured_indexers, ctx.grab_lock, ctx.grab_refs, ctx.indexers, ctx.prowlarr, ctx.release_access, ctx.releases, ctx.request_user, ctx.search_lock, ctx.slow_followups, ctx.slow_indexers, ctx.source_details

    @app.get('/api/movies/source-icon/<int:indexer_id>')
    def movie_source_icon(indexer_id):
        if not release_access() or indexer_id not in configured_indexers:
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
        query = movie_search.clean_query(body().get('query'))
        if query is None:
            return jsonify(error='Enter a title of 2 to 120 characters.'), 400
        slow = request.args.get('slow') == '1'
        phase_key = g.user, query.casefold()
        if slow:
            with search_lock:
                permitted = slow_followups.pop(phase_key, 0) > monotonic()
            if not permitted or not slow_indexers:
                return jsonify(error='Search for the title before checking more sources.'), 404
        elif not allow('movie-release-search:' + g.user, 6, 60):
            return jsonify(error='Wait a minute before searching again.'), 429
        phase_indexers = slow_indexers if slow else indexers
        deadline = monotonic() + 30

        season_query = SEASON_QUERY.fullmatch(query)
        title = season_query[1] if season_query else query
        season = int(season_query[2]) if season_query else None
        wanted_words = movie_search.words(title)

        def search_indexer(ids, term):
            timeout = deadline - monotonic() if slow else 4 if season is not None else 8
            if timeout <= 0:
                return None
            params = urllib.parse.urlencode({'query': term, 'type': 'search', 'indexerIds': ids, 'limit': 50}, doseq=True)
            req = urllib.request.Request(prowlarr + '/api/v1/search?' + params,
                headers={'X-Api-Key': releases['api_key'], 'Accept': 'application/json'})
            try:
                with urllib.request.build_opener(NoRedirect).open(req, timeout=timeout) as reply:
                    rows = json.loads(reply.read(1024 * 1024))
                return [dict(title=cleaned[:250], source=row.get('indexer', '')[:80], size=row.get('size'),
                             seeders=row.get('seeders'), leechers=row.get('leechers'),
                             torrent_hash=movie_import.release_hash(row.get('infoHash'), row.get('magnetUrl')),
                             torrent_title=cleaned[:4096],
                             guid=row.get('guid'), indexerId=row.get('indexerId', ids[0] if len(ids) == 1 else None)) for row in rows
                        if isinstance(row.get('title'), str) and (cleaned := movie_search.plain_title(row['title']))]
            except (OSError, ValueError, KeyError, TypeError, AttributeError):
                return None

        def lookup(indexer):
            if season is None:
                return search_indexer((indexer,), query)
            rows = search_indexer((indexer,), f'{title} S{season:02d}')
            if rows is None:
                return None
            matches = [row for row in rows if season_pack(row['title'], wanted_words, season)]
            if matches:
                return matches
            rows = search_indexer((indexer,), title)
            if rows is None:
                return None
            return [row for row in rows if season_pack(row['title'], wanted_words, season)]

        def lookup_hungarian(user):
            metadata = source_details(query, user)
            alias = metadata.get('hungarian_title')
            if not alias or not phase_indexers:
                return metadata, []
            term = alias if season is None else f'{alias} S{season:02d}'
            page = cached_search(('releases', phase_indexers, term), 60, lambda: search_indexer(phase_indexers, term))
            if page is not None and season is not None:
                words = movie_search.words(alias)
                page = [row for row in page if season_pack(row['title'], words, season)]
            return metadata, page

        with ThreadPoolExecutor(max_workers=len(phase_indexers) + 1) as pool:
            alternate = pool.submit(lookup_hungarian, user) if (user := request_user()) is not None else None
            pages = list(pool.map(lookup, phase_indexers))
            metadata, extra = alternate.result() if alternate else ({}, [])
        unavailable = pages.count(None)
        all_failed = bool(phase_indexers) and unavailable == len(phase_indexers) and not extra
        unavailable += extra is None
        rows, seen = [], set()
        for page in [*pages, extra]:
            for stored in page or ():
                guid = stored['guid']
                if isinstance(guid, str) and guid:
                    if guid in seen:
                        continue
                    seen.add(guid)
                rows.append(stored.copy())
        log.info('Release search results=%d unavailable_sources=%d', len(rows), unavailable)
        if all_failed and (slow or not slow_indexers):
            return jsonify(error='The sources did not respond. Try again.'), 503
        with grab_lock:
            now = monotonic()
            for ref in list(grab_refs):
                if grab_refs[ref][3] <= now:
                    del grab_refs[ref]
            for row in rows:
                guid, indexer = row.pop('guid'), row.pop('indexerId')
                torrent_title, torrent_hash = row.pop('torrent_title'), row.pop('torrent_hash')
                if type(indexer) is int and indexer in phase_indexers:
                    row['indexerId'] = indexer
                if isinstance(guid, str) and 0 < len(guid) <= 8192 and 'indexerId' in row:
                    ref = secrets.token_urlsafe(18)
                    grab_refs[ref] = (g.user, indexer, guid, now + 1800, torrent_title, torrent_hash)
                    row.update(guid=ref, indexerId=indexer)
            while len(grab_refs) > 10000:
                del grab_refs[next(iter(grab_refs))]
        reply = dict(results=rows, unavailable=unavailable)
        if metadata:
            reply['title_details'] = metadata
        if not slow and slow_indexers:
            with search_lock:
                slow_followups[phase_key] = monotonic() + 120
                while len(slow_followups) > 256:
                    del slow_followups[next(iter(slow_followups))]
            reply['slow_sources'] = len(slow_indexers)
        return jsonify(reply)
