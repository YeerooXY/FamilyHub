"""Issue a regular Jellyfin session for the active FamilyHub profile."""
import http.client
import html
import ipaddress
import io
import json
import time
import logging
import re
import secrets
import shutil
import socket
import sqlite3
import ssl
import struct
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import Future, ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock
from time import monotonic

from flask import Response, abort, g, jsonify, request, session

from . import audio_tracks, feedback, movie_import, movie_media, movie_search, movie_subtitles, movie_trakt, tmdb, tmdb_stills, torrent_seeding
from .catalog_search import NoRedirect
from .movie_youtube_downloads import DEFAULT_DIR, MAX_PENDING, YouTubeDownloads
from .state import state_path
from types import SimpleNamespace
from . import movie_catalogue, movie_index_routes, movie_releases, movie_torrents
from .movie_sources import fetch_source_icon, service_url
from .movie_titles import season_pack
from .movie_videa import VIDEA_LINK, videa_title

try:
    from PIL import Image
except ImportError:
    Image = None


log = logging.getLogger('music_web.movies')
# Playback diagnostics use fixed labels and a restricted media-error vocabulary.
REPORT_KINDS = {'playback-error', 'open-failed', 'progress-save-failed', 'cannot-resume', 'started', 'stopped',
                'segments-unavailable', 'segment-seek-failed', 'next-episode-unavailable', 'resume-position-unavailable',
                'parental-guide-unavailable', 'film-estimate-unavailable', 'media-usage-unavailable',
                'person-unavailable', 'trailer-unavailable', 'chapters-unavailable', 'seek-preview-unavailable',
                'shuffle-unavailable', 'episode-ratings-unavailable', 'movie-notification-failed', 'layout-sync-failed'}
PROBLEMS = REPORT_KINDS - {'started', 'stopped'}
REPORT_METHODS = {'', 'DirectPlay', 'DirectStream', 'Transcode'}
HLS_ERROR_TYPES = {'networkError', 'mediaError', 'keySystemError', 'muxError', 'otherError'}
HLS_ERROR_DETAILS = set("""
manifestLoadError manifestLoadTimeOut manifestParsingError manifestIncompatibleCodecsError
levelEmptyError levelLoadError levelLoadTimeOut levelParsingError levelSwitchError
audioTrackLoadError audioTrackLoadTimeOut subtitleTrackLoadError subtitleTrackLoadTimeOut
fragLoadError fragLoadTimeOut fragDecryptError fragParsingError fragGapError remuxAllocError
keyLoadError keyLoadTimeOut bufferAddCodecError bufferIncompatibleCodecsError bufferAppendError
bufferAppendingError bufferStalledError bufferFullError bufferSeekOverHole bufferNudgeOnStall
assetListLoadError assetListLoadTimeout assetListParsingError interstitialAssetItemError
internalException internalAborted attachMediaError unknown
""".split())
MEDIA_ERROR_WORDS = set("""
media_err_aborted media_err_network media_err_decode media_err_src_not_supported
pipeline_error_decode pipeline_error_network pipeline_error_initialization_failed
demuxer_error_could_not_open demuxer_error_could_not_parse demuxer_error_no_supported_streams
decode decoder decoding demuxer pipeline media video audio error failed failure format unsupported
supported stream network aborted source invalid could not no to open parse initialize
""".split())


def register_movies(app, cfg, body, allow, session_is_live, movie_dismissals, watching, movie_index):
    base = service_url(cfg.get('JELLYFIN_INTERNAL_URL', 'http://127.0.0.1:8096'))
    public = service_url(cfg.get('JELLYFIN_PUBLIC_URL'), ('https',))
    releases = cfg.get('MOVIE_RELEASE_SEARCH') or {}
    prowlarr = service_url(releases.get('url', 'http://127.0.0.1:9696'))
    normal_ids = tuple(dict.fromkeys(i for i in releases.get('indexer_ids', []) if type(i) is int and i > 0))
    indexers = normal_ids[:8]
    slow_ids = releases.get('slow_indexer_ids') or []
    slow_indexers = tuple(dict.fromkeys(i for i in slow_ids if type(i) is int and i > 0 and i not in normal_ids))[:4] if isinstance(slow_ids, list) else ()
    configured_indexers = indexers + slow_indexers
    slow_followups = {}
    requests = cfg.get('MOVIE_REQUESTS') or {}
    downloads = cfg.get('MOVIE_DOWNLOADS') or {}
    qb = downloads.get('qbittorrent') or {}
    youtube = YouTubeDownloads(downloads.get('youtube_dir') or DEFAULT_DIR, app.intake.spawn, app.intake.stop_process)
    seeds = downloads.get('videa_seeds')
    videa_seeds = {videa_title(title): link for title, link in (seeds.items() if isinstance(seeds, dict) else ())
                   if isinstance(link, str) and len(link) <= 512 and VIDEA_LINK.fullmatch(link)}
    grab_refs = {}
    grab_lock, queue_lock = Lock(), Lock()
    seerr = service_url(requests.get('url'))
    seerr_key = requests.get('api_key', '')
    tmdb_token = requests.get('tmdb_read_token')
    poster_key = cfg.get('TMDB_API_KEY')
    poster_key = poster_key if isinstance(poster_key, str) else None
    posters_enabled = bool(tmdb_token or isinstance(poster_key, str) and poster_key)
    search_cache, search_pending = {}, {}
    search_lock = Lock()
    def request_user():
        if (requests.get('enabled') is not True or not seerr_key or not seerr
                or g.user not in cfg.get('JELLYFIN_PROFILES', {})):
            return None
        profiles = requests.get('profiles', {})
        user = profiles.get(g.user)
        return user if type(user) is int and user > 1 and list(profiles.values()).count(user) == 1 else None

    def release_access():
        return bool(prowlarr and releases.get('api_key') and configured_indexers and g.user in releases.get('profiles', [])
                    and g.user in cfg.get('JELLYFIN_PROFILES', {}))

    def download_access():
        return (g.user in cfg['ADMIN_USERS'] and g.user in downloads.get('profiles', [])
                and g.user in cfg.get('JELLYFIN_PROFILES', {}))

    def cached_search(key, ttl, fetch):
        with search_lock:
            stored = search_cache.get(key)
            if stored and stored[0] > monotonic():
                return stored[1]
            pending = search_pending.get(key)
            if pending is None:
                pending = search_pending[key] = Future()
                owner = True
            else:
                owner = False
        if not owner:
            return pending.result()
        try:
            value = fetch()
            with search_lock:
                search_cache[key] = (monotonic() + (ttl if value is not None else 15), value)
                while len(search_cache) > 256:
                    del search_cache[next(iter(search_cache))]
            pending.set_result(value)
            return value
        except Exception as error:
            pending.set_exception(error)
            raise
        finally:
            with search_lock:
                del search_pending[key]

    subtitle_imported = None
    issue_media, audio_library = movie_media.register(app, base, body, allow, session_is_live, movie_dismissals,
        cfg.get('JELLYFIN_API_KEY'), lambda path: subtitle_imported(path) if subtitle_imported else False, cached_search,
        watching)
    movie_trakt.register(app, cfg, body, allow, base)
    audio_items = audio_tracks.register(app, cfg, body, allow, download_access, audio_library)
    subtitle_provider = movie_subtitles.register(app, cfg, body, allow, audio_library)
    subtitle_imported = movie_import.start(cfg, service_url(qb.get('url')), base, subtitle_provider)

    @app.get('/api/movies/estimate')
    def movie_estimate():
        """Hourly data for an Original-quality film: the library's median bitrate, read once a day with the server key."""
        if not base or not public or g.user not in cfg.get('JELLYFIN_PROFILES', {}):
            return jsonify(error='Movies are not set up for this profile.'), 404
        key = cfg.get('JELLYFIN_API_KEY')
        if not key:
            return jsonify(originalEstimate=None)

        def films():
            opener = urllib.request.build_opener(NoRedirect)
            start, deadline = 0, monotonic() + 6
            while start < 10000:
                remaining = deadline - monotonic()
                if remaining <= 0:
                    raise TimeoutError()
                query = urllib.parse.urlencode(dict(recursive='true', includeItemTypes='Movie', fields='MediaSources',
                                                    sortBy='SortName', startIndex=start, limit=200,
                                                    enableImages='false', enableUserData='false'))
                lookup = urllib.request.Request(base + '/Items?' + query, headers={'Authorization': f'MediaBrowser Token="{key}"'})
                with opener.open(lookup, timeout=remaining) as reply:
                    raw = reply.read((8 << 20) + 1)
                if len(raw) > 8 << 20:
                    raise ValueError('Film bitrate response too large')
                page = json.loads(raw)
                rows = page['Items']
                yield from rows
                start += len(rows)
                if start >= page['TotalRecordCount'] or not rows:
                    return

        def estimate():
            try:
                return movie_media.film_bitrate_estimate(films())
            except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
                log.warning('film bitrate unavailable cause=%s', type(error).__name__)
            return None

        return jsonify(originalEstimate=cached_search(('film-bitrate',), 86400, estimate))


    stills = tmdb_stills.StillCache(cfg)


    def tmdb_get(path, api_key=None, params=None):
        if not tmdb_token and not api_key:
            return {}
        try:
            target = 'https://api.themoviedb.org/3/' + path
            headers = {'Accept': 'application/json'}
            if tmdb_token:
                headers['Authorization'] = 'Bearer ' + tmdb_token
            else:
                params = {**(params or {}), 'api_key': api_key}
            if params:
                target += '?' + urllib.parse.urlencode(params)
            req = urllib.request.Request(target, headers=headers)
            with urllib.request.build_opener(NoRedirect).open(req, timeout=4) as reply:
                result = json.loads(reply.read(1024 * 1024))
            return result if isinstance(result, dict) else {}
        except (OSError, ValueError):
            return {}


    @app.get('/api/movies/health')
    def movie_health():
        if not base or not public or g.user not in cfg.get('JELLYFIN_PROFILES', {}):
            return jsonify(error='Movies are not set up for this profile.'), 404
        try:
            with urllib.request.build_opener(NoRedirect).open(base + '/health', timeout=2) as reply:
                healthy = reply.read(64).strip() == b'Healthy'
        except (OSError, ValueError):
            healthy = False
        if not healthy:
            log.warning('Jellyfin health check failed for profile=%s', g.user)
        return jsonify(healthy=healthy)

    @app.post('/api/movies/report')
    def movie_report():
        if g.user not in cfg.get('JELLYFIN_PROFILES', {}):
            return jsonify(error='Movies are not set up for this profile.'), 404
        if not allow('movie-report:' + g.user, 30, 60):
            return jsonify(error='Too many reports.'), 429
        data = body()
        kind, method = data.get('kind'), data.get('method', '')
        if not isinstance(kind, str) or kind not in REPORT_KINDS or not isinstance(method, str) or method not in REPORT_METHODS:
            return jsonify(error='Unknown report.'), 400
        title, minutes = data.get('title', ''), data.get('minutes')
        if not isinstance(title, str) or len(title) > 200 or (minutes is not None and (type(minutes) is not int or not 0 <= minutes <= 1000)):
            return jsonify(error='Unknown report.'), 400
        feedback.note(movie_event=kind, method=method, title=title, minutes=minutes if minutes is not None else '')
        report_log = log.warning if kind in PROBLEMS else log.info
        diagnostics = data.get('diagnostics')
        if kind in {'playback-error', 'open-failed'} and isinstance(diagnostics, dict):
            def number(key, low, high):
                value = diagnostics.get(key)
                return value if type(value) is int and low <= value <= high else None

            def flag(key):
                value = diagnostics.get(key)
                return value if type(value) is bool else None

            def label(key, allowed):
                value = diagnostics.get(key)
                return value if isinstance(value, str) and value in allowed else '-'

            message = diagnostics.get('mediaMessage')
            words = message[:160].split() if isinstance(message, str) else []
            message = ' '.join(word for word in words if word.lower() in MEDIA_ERROR_WORDS)
            report_log('movie client %s profile=%s method=%s media_code=%s media_message=%r '
                       'hls_type=%s hls_details=%s hls_fatal=%s audio_index=%s hls_loaded=%s http_status=%s forced=%s',
                       kind, g.user, method or '-', number('mediaCode', 1, 4), message,
                       label('hlsType', HLS_ERROR_TYPES), label('hlsDetails', HLS_ERROR_DETAILS), flag('hlsFatal'),
                       number('audioIndex', -1, 65535), flag('hlsLoaded'), number('httpStatus', 100, 599), flag('forced'))
        else:
            reason = diagnostics.get('reason') if isinstance(diagnostics, dict) else None
            if reason in ('timeout', 'invalid_response', 'request_failed', 'image_failed', 'seek_failed', 'platform_failed', 'conflict') and kind in PROBLEMS:
                report_log('movie client %s profile=%s method=%s reason=%s', kind, g.user, method or '-', reason)
            else:
                report_log('movie client %s profile=%s method=%s', kind, g.user, method or '-')
        return '', 204

    @app.post('/api/movies/find')
    def movie_find():
        """Where a film that is not in the library can be watched. The search text is never logged."""
        if g.user not in cfg.get('JELLYFIN_PROFILES', {}):
            return jsonify(error='Movies are not set up for this profile.'), 404
        query = movie_search.clean_query(body().get('query'))
        if query is None:
            return jsonify(error='Type a film title of 2 to %d characters.' % movie_search.MAX_QUERY), 400
        if not allow('movie-find:' + g.user, 6, 60) or not allow('movie-find-hour:' + g.user, 40, 3600):
            return jsonify(error='Wait a minute before searching the web again.'), 429
        try:
            metadata, extra = {}, []
            user = request_user()
            if user is None:
                found = movie_search.find(query, cfg)
            else:
                with ThreadPoolExecutor(max_workers=1) as pool:
                    primary = pool.submit(movie_search.find, query, cfg)
                    metadata = source_details(query, user)
                    alias = metadata.get('hungarian_title')
                    if alias:
                        season = metadata['season']
                        term = alias if season is None else f'{alias} S{season:02d}'
                        extra = cached_search(('youtube', term), 300,
                                              lambda: movie_search.youtube_candidates(term, single=True))
                    found = primary.result()
            seen = {item['id'] for item in found['results']}
            found['results'].extend(dict(item, label=movie_search.basic_label(item), reason='')
                                    for item in extra if item['id'] not in seen)
            if metadata:
                found['title_details'] = metadata
        except LookupError:
            return jsonify(error='Searching the web is not set up on this server.'), 503
        feedback.note(movie_event='web-search', results=len(found['results']), ranking=found['ranking'])
        log.info('movie web search profile=%s results=%d ranking=%s', g.user, len(found['results']), found['ranking'])
        return jsonify(found)

    @app.post('/api/movies/youtube-metadata')
    def movie_youtube_metadata():
        if g.user not in cfg.get('JELLYFIN_PROFILES', {}):
            return jsonify(error='Movies are not set up for this profile.'), 404
        ids = body().get('ids')
        if (not isinstance(ids, list) or not 0 < len(ids) <= movie_search.MAX_SEARCH_VIDEOS
                or any(not isinstance(ident, str) or not movie_search.VIDEO_ID.fullmatch(ident) for ident in ids)):
            return jsonify(error='Search again to refresh video details.'), 400
        if not allow('movie-youtube-metadata:' + g.user, 8, 60):
            return jsonify(error='Wait a minute before refreshing video details.'), 429
        return jsonify(results=movie_search.enrich(dict.fromkeys(ids)))

    @app.post('/api/movies/session')
    def movie_session():
        accounts = cfg.get('JELLYFIN_PROFILES', {})
        account = accounts.get(g.user)
        if not account:
            log.warning('movie session refused: profile=%s has no Jellyfin account', g.user)
        if not account or not base or not public:
            return jsonify(error='Movies are not set up for this profile.'), 503
        device = body().get('device', '')
        if not isinstance(device, str) or not re.fullmatch('[a-f0-9]{32}', device):
            return jsonify(error='Invalid movie device.'), 400
        if not allow('movie-session:' + g.user, 20, 60):
            return jsonify(error='Wait a minute before opening movies again.'), 429
        username = account['username']
        if sum(a['username'].casefold() == username.casefold() for a in accounts.values()) != 1:
            log.warning('movie session refused: profile=%s shares a Jellyfin user', g.user)
            return jsonify(error='Each profile needs a separate Jellyfin user.'), 503
        auth = f'MediaBrowser Client="FamilyHub", Device="FamilyHub Movies", DeviceId="{device}", Version="1"'
        opener = urllib.request.build_opener(NoRedirect)
        req = urllib.request.Request(base + '/Users/AuthenticateByName',
            data=json.dumps({'Username': username, 'Pw': account['password']}).encode(),
            headers={'Authorization': auth, 'Content-Type': 'application/json'})
        try:
            with opener.open(req, timeout=6) as reply:
                raw = reply.read((1 << 20) + 1)
                if len(raw) > 1 << 20:
                    raise ValueError('Invalid movie session response')
                data = json.loads(raw)
            user = data['User']
            token = data['AccessToken']
            if not isinstance(token, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,256}', token):
                return jsonify(error='Could not connect this profile to Jellyfin.'), 503
            if user['Policy']['IsAdministrator'] is not False or user['Name'].casefold() != username.casefold():
                logout = urllib.request.Request(base + '/Sessions/Logout', data=b'',
                    headers={'Authorization': auth + ', Token="' + token + '"'})
                with opener.open(logout, timeout=6):
                    pass
                log.warning('movie session refused: profile=%s is linked to an administrator or mismatched account', g.user)
                return jsonify(error='Link a regular Jellyfin account to this profile.'), 403
            authorization = auth + ', Token="' + token + '"'
            log.info('movie session opened: profile=%s device=%s', g.user, device[:8])
            connection = dict(url=public, user=user['Id'])
            ticket = issue_media(g.user, session['sid'], device, user['Id'], authorization)
            connection['media_url'] = cfg['PUBLIC_ORIGIN'].rstrip('/') + '/api/movies/media/' + ticket + '/'
            connection['media_ticket'] = ticket
            if request_user() is not None:
                connection['requests_enabled'] = True
            if release_access():
                connection['release_search_enabled'] = True
            connection['downloads_enabled'] = download_access()
            response = jsonify(connection)
            response.headers['Cache-Control'] = 'no-store'
            return response
        except (OSError, ValueError, KeyError, TypeError) as error:
            log.warning('movie session failed: profile=%s cause=%s', g.user, type(error).__name__)
            return jsonify(error='Could not connect this profile to Jellyfin.'), 503

    # The route groups live in their own modules; each reads the shared settings and helpers from ctx.
    ctx = SimpleNamespace(allow=allow, app=app, audio_items=audio_items, audio_library=audio_library, body=body, cached_search=cached_search, cfg=cfg, configured_indexers=configured_indexers, download_access=download_access, grab_lock=grab_lock, grab_refs=grab_refs, indexers=indexers, movie_dismissals=movie_dismissals, poster_key=poster_key, posters_enabled=posters_enabled, prowlarr=prowlarr, qb=qb, queue_lock=queue_lock, release_access=release_access, releases=releases, request_user=request_user, search_cache=search_cache, search_lock=search_lock, seerr=seerr, seerr_key=seerr_key, slow_followups=slow_followups, slow_indexers=slow_indexers, stills=stills, tmdb_get=tmdb_get, tmdb_token=tmdb_token, videa_seeds=videa_seeds, youtube=youtube)
    source_details = movie_catalogue.register(app, ctx)
    ctx.source_details = source_details
    ctx.movie_index, ctx.movie_index_builder = movie_index
    movie_torrents.register(app, ctx)
    movie_releases.register(app, ctx)
    movie_index_routes.register(app, ctx)
