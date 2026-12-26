"""Download routes: the download queue, seeding, YouTube and Videa downloads, and grabbing a release."""
import logging
import http.client
import json
import re
import shutil
import sqlite3
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from time import monotonic
from flask import abort, g, jsonify, request
from . import movie_import
from . import movie_search
from . import release_safety
from . import tmdb
from ..sources import torrent_seeding
from ..library.catalog_search import NoRedirect
from .movie_youtube_downloads import MAX_PENDING
from .movie_download_items import TORRENT_HASH, read_downloads
from .movie_sources import service_url
from .movie_titles import SEASON_QUERY
from .movie_videa import VIDEA_EPISODE_CODE, VIDEA_HUNGARIAN_SEASON, videa_download_item, videa_matches, videa_player_url, videa_search_url, videa_season, videa_title
from ..logs import swallowed


log = logging.getLogger('music_web.movie.movies')


def register(app, ctx):
    allow, app, audio_items, body, cached_search, cfg, download_access, grab_lock, grab_refs, poster_key, posters_enabled, prowlarr, qb, queue_lock, releases, tmdb_get, tmdb_token, videa_seeds, youtube = ctx.allow, ctx.app, ctx.audio_items, ctx.body, ctx.cached_search, ctx.cfg, ctx.download_access, ctx.grab_lock, ctx.grab_refs, ctx.poster_key, ctx.posters_enabled, ctx.prowlarr, ctx.qb, ctx.queue_lock, ctx.releases, ctx.tmdb_get, ctx.tmdb_token, ctx.videa_seeds, ctx.youtube
    PAUSED_STATES = {'pausedDL', 'stoppedDL', 'pausedUP', 'stoppedUP'}
    queue_cache, queue_expires, queue_refreshing = None, 0, False

    @app.get('/api/movies/downloads')
    def movie_downloads():
        nonlocal queue_cache, queue_expires, queue_refreshing
        if not download_access():
            return jsonify(error='Downloading is not switched on for your profile.'), 403
        # One request reads qBittorrent (up to 4 s when it is slow) without holding the lock; the others answer
        # from the last snapshot instead of queueing behind it.
        with queue_lock:
            refresh = monotonic() >= queue_expires and not (queue_refreshing and queue_cache is not None)
            if refresh:
                queue_refreshing = True
        if refresh:
            try:
                fresh = read_downloads(qb)
            except BaseException:
                with queue_lock:
                    queue_refreshing = False
                raise
            with queue_lock:
                queue_cache, queue_expires, queue_refreshing = fresh, monotonic() + 3, False
        with queue_lock:
            snapshot = queue_cache
        if snapshot is None:
            snapshot = dict(available=False, reason='The download server is unavailable.')
        jobs = [*audio_items(g.user), *youtube.items(),
                *release_safety.download_items(release_safety.refusals(cfg, movie_import.DATABASE), g.user)]
        if jobs:
            snapshot = dict(available=True, items=[*jobs, *snapshot.get('items', [])])
        response = jsonify(snapshot)
        response.headers['Cache-Control'] = 'no-store'
        return response

    def torrent_session():
        url = service_url(qb.get('url'))
        if not all((url, qb.get('user'), qb.get('password'))):
            return None, None
        return url, movie_import.torrent_login(url, qb, timeout=2)

    def add_live_torrent_details(result):
        """When each torrent was added and whether it is paused, read live from qBittorrent (best effort)."""
        hashes = [item['hash'] for item in result.get('items', ()) if TORRENT_HASH.fullmatch(item.get('hash') or '')]
        if not hashes:
            return
        try:
            url, opener = torrent_session()
            if not opener:
                return
            rows = movie_import.torrent_rows(opener, url + '/api/v2/torrents/info?hashes=' + '|'.join(hashes[:200]), 2)
        except (OSError, http.client.HTTPException, ValueError, TypeError, KeyError) as error:
            swallowed(__name__, "add_live_torrent_details", error)
            return
        live = {row.get('hash'): row for row in rows if isinstance(row, dict)}
        for item in result['items']:
            row = live.get(item['hash'])
            if not row:
                continue
            added = row.get('added_on')
            if type(added) is int and 0 < added < 2**33:
                item['added_on'] = datetime.fromtimestamp(added, timezone.utc).isoformat()
            item['paused'] = row.get('state') in PAUSED_STATES

    @app.post('/api/server/seeding/<ident>/<action>')
    def server_seeding_control(ident, action):
        """Pause or resume one torrent from the admin page. Only torrents the sampler lists can be changed."""
        if g.user not in cfg['ADMIN_USERS']:
            return jsonify(error='Only an admin can change downloads.'), 403
        if action not in ('pause', 'resume') or not TORRENT_HASH.fullmatch(ident):
            abort(404)
        if not allow('server-seeding-control:' + g.user, 20, 60):
            return jsonify(error='Wait a minute before changing more downloads.'), 429
        listed = torrent_seeding.snapshot(cfg)
        if not any(item.get('hash') == ident for item in listed.get('items', ())):
            return jsonify(error='That torrent is no longer listed.'), 404
        try:
            url, opener = torrent_session()
            if not opener:
                return jsonify(error='Server downloads are not set up.'), 503
            # qBittorrent 5 names these stop and start; version 4 used pause and resume.
            for name in (('stop', 'pause') if action == 'pause' else ('start', 'resume')):
                request_ = urllib.request.Request(url + '/api/v2/torrents/' + name, headers={'Referer': url + '/'},
                                                  data=urllib.parse.urlencode({'hashes': ident}).encode())
                try:
                    with opener.open(request_, timeout=4) as reply:
                        reply.read(64)
                    break
                except urllib.error.HTTPError as error:
                    error.close()
                    if error.code != 404:
                        raise
            else:
                return jsonify(error='The download server did not accept the change.'), 502
        except (OSError, http.client.HTTPException, ValueError) as error:
            log.warning('seeding %s failed cause=%s', action, type(error).__name__)
            return jsonify(error='The download server is unavailable. Try again.'), 502
        log.info('seeding %s by %s', action, g.user)
        return jsonify(paused=action == 'pause')

    @app.get('/api/server/seeding')
    def server_seeding():
        if g.user not in cfg['ADMIN_USERS']:
            return jsonify(error='Only an admin can view seeding.'), 403
        result = torrent_seeding.snapshot(cfg)
        if result.get('available') and 'poster' not in request.args:
            add_live_torrent_details(result)
        if 'poster' in request.args:
            ident = request.args['poster']
            item = next((item for item in (*result.get('items', ()), *result.get('past', ())) if item['hash'] == ident), None)
            if not item or not posters_enabled:
                return jsonify(poster=None)
            title, year = movie_import.release_title(item['name'])
            title = movie_search.clean_query(title)
            if title is None:
                return jsonify(poster=None)
            series = bool(movie_import.SEASON.search(item['name']) or movie_import.EPISODE.search(item['name']))
            matches = cached_search(('torrent-poster', title.casefold()), 3600, lambda: (
                tmdb.parse(tmdb_get('search/multi', params={'query': title, 'include_adult': 'false'}))
                if tmdb_token else tmdb.search(poster_key, title)))
            def words(value):
                return re.findall(r'[^\W_]+', movie_search.plain(value))

            exact = [match for match in matches or () if words(match['title']) == words(title)
                     and (not year or match['year'] == int(year)) and (not series or match['kind'] == 'tv')]
            return jsonify(poster=exact[0]['poster'] if len(exact) == 1 else None)
        if result.get('available'):
            result['posters_enabled'] = posters_enabled
            for item in (*result['items'], *result['past']):
                title, year = movie_import.release_title(item['name'])
                season = movie_import.SEASON.search(item['name'])
                item['title'] = title or item['name']
                if season:
                    item['subtitle'] = 'Season ' + str(int(re.search(r'\d+', season[0])[0]))
                elif year:
                    item['subtitle'] = year
        response = jsonify(result)
        response.status_code = 200 if result['available'] else 503
        response.headers['Cache-Control'] = 'no-store'
        return response

    @app.post('/api/movies/youtube-download')
    def movie_youtube_download():
        if not download_access():
            return jsonify(error='Downloading is not switched on for your profile.'), 403
        data = body()
        ident = movie_search.video_id(data.get('url'))
        title = data.get('title')
        if not ident or not isinstance(title, str) or not 0 < len(title.strip()) <= 250 or title.lstrip().startswith('-'):
            return jsonify(error='Select a YouTube video with a title.'), 400
        if not allow('movie-download:' + g.user, 8, 60):
            return jsonify(error='Wait a minute before starting another download.'), 429
        tool = shutil.which('yt-dlp')
        if not tool:
            return jsonify(error='YouTube downloads are not set up on this server.'), 503
        height = (movie_search.cached_metadata(ident) or {}).get('height')
        if not youtube.enqueue(tool, ident, ' '.join(title.split()), height):
            return jsonify(error='The download queue is full. Try again later.'), 503
        return jsonify(state='sent'), 202

    @app.post('/api/movies/videa-download')
    def movie_videa_download():
        if not download_access():
            return jsonify(error='Downloading is not switched on for your profile.'), 403
        data = body(limit=32 * 1024)
        season = 'episodes' in data
        title = data.get('title')
        episodes = data.get('episodes') if season else [data]
        if (not isinstance(episodes, list) or not 0 < len(episodes) <= MAX_PENDING
                or not isinstance(title, str) or not 0 < len(title.strip()) <= 250):
            return jsonify(error='Search again and select a Videa release.'), 400
        items = [videa_download_item(episode) for episode in episodes]
        if not all(items) or len({item[0] for item in items}) != len(items):
            return jsonify(error='Search again and select a Videa release.'), 400
        if not allow('movie-download:' + g.user, 8, 60):
            return jsonify(error='Wait a minute before starting another download.'), 429
        tool = shutil.which('yt-dlp')
        if not tool:
            return jsonify(error='Videa downloads are unavailable. Ask the server admin to check yt-dlp.'), 503
        if season:
            queued = youtube.enqueue_many(tool, items, ' '.join(title.split()))
        else:
            ident, name, height, url = items[0]
            queued = youtube.enqueue(tool, ident, name, height, url=url)
        if not queued:
            return jsonify(error='The download queue is full. Try again later.'), 503
        return jsonify(state='sent'), 202

    @app.post('/api/movies/videa-search')
    def movie_videa_search():
        if not download_access():
            return jsonify(error='Downloading is not switched on for your profile.'), 403
        query = movie_search.clean_query(body().get('query'))
        normalized = videa_title(query) if query else ''
        season_query = (SEASON_QUERY.fullmatch(query) or VIDEA_HUNGARIAN_SEASON.fullmatch(query)) if query else None
        season = int(season_query[2]) if season_query else None
        wanted = movie_search.words(season_query[1] if season_query else normalized)
        if not wanted:
            return jsonify(results=[])
        if not allow('movie-videa-search:' + g.user, 12, 60):
            return jsonify(error='Wait a minute before searching Videa again.'), 429
        opener = urllib.request.build_opener(NoRedirect())

        def lookup(url, *, seed=None):
            with opener.open(url, timeout=4) as reply:
                page = reply.read(768 * 1024).decode('utf-8', errors='replace')
            return videa_matches(page, wanted, seed, season)

        try:
            results = lookup(videa_search_url(query))
            episode = VIDEA_EPISODE_CODE.search(normalized)
            if not results and (season_query or episode):
                series = videa_title(season_query[1]) if season_query else normalized[:episode.start()].strip()
                seed = videa_seeds.get(series)
                if seed:
                    results = lookup(seed, seed=seed)
                else:
                    if season_query:
                        alternate = (f'{series} S{season:02d}' if VIDEA_HUNGARIAN_SEASON.fullmatch(query)
                                     else f'{series} {season}. évad')
                    else:
                        alternate = normalized if episode[0] not in query.lower() else (
                            f'{series} {int(episode[1])}. évad {int(episode[2])}. rész {normalized[episode.end():]}').strip()
                    results = lookup(videa_search_url(alternate))
        except (OSError, http.client.HTTPException):
            return jsonify(error='Videa did not respond. Try again.'), 503
        if results:
            details = movie_search.enrich(results, make_url=videa_player_url)
            for ident, row in results.items():
                row['height'] = details.get(ident, {}).get('height')
        reply = dict(results=list(results.values()))
        if season_query and results:
            reply['season'] = videa_season(season_query[1].strip(), season, results)
        return jsonify(reply)

    @app.post('/api/movies/download')
    def movie_download():
        if not download_access():
            return jsonify(error='Downloading is not switched on for your profile.'), 403
        data = body()
        ref, indexer, title = data.get('guid'), data.get('indexer_id'), data.get('title')
        if (not isinstance(ref, str) or not re.fullmatch(r'[A-Za-z0-9_-]{24}', ref)
                or type(indexer) is not int or not isinstance(title, str) or not 0 < len(title) <= 250):
            return jsonify(error='Search again and select a release.'), 400
        if not allow('movie-download:' + g.user, 8, 60):
            return jsonify(error='Wait a minute before starting another download.'), 429
        entry = ctx.grabs.find(ref, g.user, indexer, clock=monotonic)
        if not entry or not ctx.limits.usable((indexer,), g.user):
            return jsonify(error='This release is no longer available. Search again.'), 404
        if movie_import.job_key(entry[4], entry[5]) in release_safety.refusals(cfg, movie_import.DATABASE):
            return jsonify(error='This copy was a fake. Choose another one.'), 409
        details = cached_search(('film-release', entry[7]), 3600, lambda: tmdb_get(
            f'movie/{entry[7]}', poster_key, {'append_to_response': 'release_dates'}) or None) if entry[7] else None
        if home := release_safety.cinema_only(details):
            return jsonify(error=release_safety.cinema_message(home)), 409
        minutes = (details or {}).get('runtime')
        release = {'guid': entry[2], 'indexerId': indexer}

        def grab(payload):
            req = urllib.request.Request(prowlarr + '/api/v1/search', data=json.dumps(payload).encode(),
                headers={'X-Api-Key': releases['api_key'], 'Content-Type': 'application/json'})
            try:
                with urllib.request.build_opener(NoRedirect).open(req, timeout=6):
                    return None, b''
            except urllib.error.HTTPError as error:
                with error:
                    return error.code, error.read(8192).lower()

        try:
            forget_request = movie_import.record_request(cfg, entry[4], entry[5], g.user,
                                                         minutes=minutes if type(minutes) is int and minutes > 0 else None)
        except (OSError, ValueError, sqlite3.Error):
            return jsonify(error='The server could not save this download. Try again.'), 503
        try:
            ticket = ctx.limits.reserve(indexer)
        except (OSError, sqlite3.Error):
            ticket = None
        if ticket is None:
            if forget_request:
                forget_request()
            return jsonify(error='The daily download limit of this source is reached. Try again tomorrow.'), 429
        try:
            code, detail = grab([release])
            # Prowlarr's single-grab route on current versions binds a JSON object.
            if code == 400 and any(problem in detail for problem in (b'convert', b'"release"', b"body can't be empty")):
                code, detail = grab(release)
        except (OSError, http.client.HTTPException, ValueError):
            return jsonify(error='Could not confirm the download. Check On the server before trying again.'), 503
        if code and code < 500 and forget_request:
            forget_request()
        if code and code < 500 or b'getting release from indexer failed' in detail:
            ctx.limits.release(ticket)
        if b'download client' in detail and any(word in detail for word in (b'configur', b'no download client')):
            return jsonify(error='Prowlarr has no download client set up for this release.'), 503
        if code == 404 or b'getting release from indexer failed' in detail:
            return jsonify(error='This release is no longer available. Search again.'), 404
        if code:
            return jsonify(error='Prowlarr could not send this release. Try again.'), 503
        return jsonify(state='sent')
