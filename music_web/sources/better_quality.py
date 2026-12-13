"""Profile-owned requests for the existing lossless Finder."""

import json
import os
import secrets
import time
import uuid
from datetime import datetime, timezone
from threading import Event, RLock, Thread

from flask import g, jsonify, request

from ..library import audio_quality
from . import lossless_finder
from . import lossless_upgrade
from . import release_picker
from . import source_search
from ..library.library_index import SOURCE_ID
from .album_requests import AlbumRequests
from .lossless_album import copy_audio
from ..state import state_path
from ..logs import swallowed


DAY = 86400
START_LIMIT = 10
TERMINAL = {'done', 'no_release', 'failed'}


def timestamp(seconds):
    return datetime.fromtimestamp(seconds, timezone.utc).isoformat()


class Requests:
    def __init__(self, path, album, clock):
        self.path, self.album, self.clock = path, album, clock
        self.lock = RLock()
        try:
            self.rows = json.loads(path.read_text(encoding='utf-8'))
        except FileNotFoundError:
            self.rows = {}

    def pending(self):
        with self.lock:
            return {job['album_key']: job for job in self.rows.values()}

    def active(self):
        return any(self.album(key).get('status') not in TERMINAL for key in self.pending())

    def public(self, job):
        row = dict(self.album(job['album_key']))
        status = row.get('status', 'searching')
        result = dict(id=job['id'], source_id=job['song']['id'], title=job['song']['title'], artist=job['song']['artist'],
                      album=job['song']['album'] or None, state=status, created_at=timestamp(job['created_at']))
        if status == 'downloading':
            result['percent'] = row.get('percent', 0)
        if status == 'no_release':
            result['retry_after'] = timestamp(row['tried'] + lossless_finder.RETRY_SECONDS)
        if status == 'failed':
            result['reason'] = row.get('reason') or 'The upgrade could not finish. Try again later.'
        if row.get('new_id'):
            result['new_source_id'] = row['new_id']
        return result

    def list(self, owner):
        with self.lock:
            return [self.public(job) for job in reversed(self.rows.values()) if job['owner'] == owner]

    def start(self, owner, song, api_error):
        now = self.clock()
        with self.lock:
            active_key = None
            starts = 0
            retained = {}
            for ident, job in self.rows.items():
                row = self.public(job)
                same_owner = job['owner'] == owner
                same_song = (job['song']['id'], job['song']['digest']) == (song['id'], song['digest'])
                if same_song and row['state'] not in TERMINAL:
                    if same_owner:
                        return row
                    active_key = job['album_key']
                if same_owner and same_song and row['state'] == 'no_release':
                    if self.album(job['album_key']).get('tried', 0) + lossless_finder.RETRY_SECONDS > now:
                        return row
                if same_owner and now - job['created_at'] < DAY:
                    starts += 1
                if row['state'] not in TERMINAL or now - job['created_at'] < 30 * DAY:
                    retained[ident] = job
            if starts >= START_LIMIT:
                raise api_error('You can start 10 song upgrades every 24 hours. Try again later.', 429)
            ident = uuid.uuid4().hex
            job = dict(id=ident, album_key=active_key or 'manual:' + ident, owner=owner, song=song, created_at=now)
            retained[ident] = job
            temporary = self.path.with_suffix('.tmp')
            temporary.write_text(json.dumps(retained), encoding='utf-8')
            temporary.replace(self.path)
            self.rows = retained
            return self.public(job)


def stage_local(owner, path, *, workspace, intake, meta, new_job, enqueue, changed, lock, fallback=None):
    ext = os.path.splitext(path)[1].lower().lstrip('.')
    tmp = os.path.join(workspace, f'.upload-{secrets.token_hex(16)}.{ext}')
    fields = dict(artist='Unknown artist', album='Unknown album', title='Uploaded song')
    if fallback:
        for key in fields:
            value = lossless_upgrade.clean_field(fallback[key])
            try:
                intake.safe_name(value, key)
            except intake.IntakeError as error:
                swallowed(__name__, "stage_local", error)
                continue
            fields[key] = value
        fields['track'] = fallback['track']
    job = new_job(owner, 'stage', meta(fields), priority=20)
    job.update(playlist_import=True, requested_download=True, read_local_tags=True, local_fields=fields if fallback else {},
               folder_import=True, message='Queued for server preparation')
    try:
        copy_audio(path, tmp)
        with changed:
            enqueue(job, None, tmp)
            changed.notify_all()
    except Exception:
        with lock:
            job.update(state='error', message='The audio could not be queued.')
        if os.path.isfile(tmp):
            os.unlink(tmp)
        raise
    return lossless_upgrade.wait_for_import(job, lock, tmp)


def register(app, cfg, workspace, upgrades, saved_source, allow, require_family, api_error, idle, log):
    finder = None
    cache, cached_search = source_search.Cache(), None
    downloads = (cfg.get('MOVIE_DOWNLOADS') or {}).get('qbittorrent') or {}
    search = cfg.get('MOVIE_RELEASE_SEARCH') or {}
    automatic = cfg.get('LOSSLESS_UPGRADE_AUTO', False)
    if (automatic or cfg.get('FAMILY_PROFILES') is True) and search.get('api_key') and downloads.get('url'):
        prowlarr = lossless_finder.Prowlarr(search)

        def cached_search(query):
            # The finder and the prewarm route share answers for 15 minutes, and identical searches share one request.
            return cache.get(('audio', query.casefold()), 900, lambda: prowlarr.search(query))

        finder = lossless_finder.Finder(
            workspace, cfg.get('STATE_DIR') or workspace, cached_search,
            lossless_finder.Qbittorrent(downloads), upgrades, next(iter(sorted(cfg['ADMIN_USERS'])), None),
            log.info, canary=cfg.get('LOSSLESS_UPGRADE_CANARY', True), automatic=automatic,
            add_rest=cfg.get('lossless_add_rest_of_album', True) is True, saved_source=saved_source)
        finder.requests = Requests(state_path(cfg, '.better-quality.json'), finder.album, finder.clock)
        def forget(key):   # never waits for the finder's lock: a pass can search for minutes
            finder.forget_keys.add(key)
            wake.set()
        finder.album_requests = AlbumRequests(state_path(cfg, '.album-requests.json'), finder.album, finder.clock, forget)
        finder.album_fallback = None   # set by home_albums: starts the album playlist's song-by-song download
        wake = Event()
        # Playlists reach the shared search and the request queue through these (playlist_lossless).
        finder.audio_picks = cached_search
        finder.start_request = lambda owner, song: finder.requests.start(owner, song, api_error)
        finder.wake = wake.set
        finder.playlist_marks = None

        def run():
            next_automatic = time.monotonic() + 180
            while True:
                active = finder.requests.active() or bool(finder.album_requests.pending())
                delay = max(0, next_automatic - time.monotonic())
                if active:
                    delay = min(15, delay)
                wake.wait(delay)
                wake.clear()
                automatic_due = time.monotonic() >= next_automatic
                if automatic_due:
                    next_automatic = time.monotonic() + 300
                try:
                    if finder.playlist_marks is not None and finder.playlist_marks():
                        wake.set()
                except Exception as error:
                    log.warning('playlist lossless pass failed: %s', type(error).__name__)
                try:
                    if idle() and (automatic_due or active):
                        finder.step(run_automatic=automatic_due)
                    if finder.album_fallback is not None:
                        finder.album_requests.settle(finder.album_fallback)
                except Exception as error:
                    log.warning('lossless finder pass failed: %s', type(error).__name__)

        Thread(target=run, name='lossless-finder', daemon=True).start()

    @app.post('/api/songs/sources/prewarm')
    def song_sources_prewarm():
        """Quietly looks up lossless sources for an album when its page opens, so a later request answers from the cache."""
        require_family()
        if not allow('song-sources-prewarm:' + g.user, 20, 60):
            raise api_error('Too many requests. Wait a minute.', 429)
        data = request.get_json(silent=True)
        names = [data.get(key) if isinstance(data, dict) else None for key in ('artist', 'album')]
        if cached_search is None or not all(isinstance(name, str) and 1 <= len(name.strip()) <= 200 for name in names):
            return jsonify(prewarmed=False)
        artist, album = (name.strip() for name in names)
        try:
            picks = release_picker.audio_picks(cached_search, artist, album)
        except Exception as error:
            log.info('song source prewarm failed: %s', type(error).__name__)
            return jsonify(prewarmed=False)
        return jsonify(prewarmed=True, picks=[dict(slot=slot, size=row.get('size'), seeders=row.get('seeders'),
                                                   title=(row.get('title') or '')[:200]) for slot, row in picks])

    @app.get('/api/library/better-quality')
    def better_quality_jobs():
        require_family()
        if not allow('better-quality-list:' + g.user, 120, 60):
            raise api_error('Too many requests. Wait a minute.', 429)
        response = jsonify(jobs=finder.requests.list(g.user) if finder else [])
        response.headers['Cache-Control'] = 'no-store'
        return response

    @app.post('/api/library/<source_id>/better-quality')
    def better_quality_start(source_id):
        require_family()
        if not allow('better-quality-start:' + g.user, 20, 60):
            raise api_error('Too many requests. Wait a minute.', 429)
        if not SOURCE_ID.fullmatch(source_id) or not (saved := saved_source(source_id)):
            raise api_error('Recording unavailable.', 404)
        manifest = saved['manifest']
        if audio_quality.quality(manifest)['lossless']:
            raise api_error('This recording is already lossless.', 409)
        if finder is None:
            raise api_error('Song upgrades are unavailable on this server.', 503)
        song = lossless_upgrade.song_record(source_id, manifest)
        if not song or not lossless_upgrade.normal(song['artist']) or not lossless_upgrade.normal(song['title']):
            raise api_error('Add the song title and artist before requesting an upgrade.', 422)
        if song['owner'] is None:
            song['owner'] = g.user
        try:
            job = finder.requests.start(g.user, song, api_error)
        except OSError:
            raise api_error('Could not save the upgrade request. Try again.', 503)
        wake.set()
        return jsonify(job=job), 202

    return finder
