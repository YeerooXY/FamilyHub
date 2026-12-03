"""Routes and helpers moved out of create_app. Dependencies arrive in `ctx`, so every body keeps its original names."""
from types import SimpleNamespace
from flask import g, jsonify, request
from ..library import mobile_audio
from ..library.finished_audio import activity as finished_audio_activity
from ..resources import background_activity
from .app_errors import ApiError


def register(app, ctx):
    acquisition_slots, activity, automatic_activity, automatic_downloads, background_idle, cfg, family_mode, genre_labels, health_stats, listening_stats, lock, metadata_lookup, playlist_preparation, profile_store, resources, server_work_now, song_analysis, song_analysis_idle, source_scan = ctx.acquisition_slots, ctx.activity, ctx.automatic_activity, ctx.automatic_downloads, ctx.background_idle, ctx.cfg, ctx.family_mode, ctx.genre_labels, ctx.health_stats, ctx.listening_stats, ctx.lock, ctx.metadata_lookup, ctx.playlist_preparation, ctx.profile_store, ctx.resources, ctx.server_work_now, ctx.song_analysis, ctx.song_analysis_idle, ctx.source_scan

    @app.get("/api/server/stats")
    def server_stats():
        if g.user not in cfg["ADMIN_USERS"]:
            raise ApiError("Only an admin can view server statistics.", 403)
        if "range" in request.args:
            return server_health(request.args["range"])
        return server_work_now()(leaderboard=request.args.get('leaderboard') == '1')

    @app.get("/api/activity/stats")
    def activity_stats():
        return server_work_now()(leaderboard=True)

    @app.get("/api/activity/online")
    def activity_online():
        """Online family members and what each is doing. Home asks every 30 s while it is visible."""
        profiles = profile_store.list() if family_mode else [dict(id=u, name=u) for u in cfg["ALLOWED_USERS"]]
        preferences = profile_store.read()["preferences"] if family_mode else {}
        paused = {p["id"] for p in profiles if preferences.get(p["id"], {}).get("listening_history_paused")}
        if not background_activity():
            activity.seen(g.user)
        members = activity.members(profiles, listening_stats.presence(), resources.online(), paused)
        public = (cfg.get("JELLYFIN_PUBLIC_URL") or "").rstrip("/")
        for row in members:
            if row.get("poster"):
                row["poster"] = f"{public}/{row['poster']}" if public.startswith("https://") else ""
        return jsonify(members=members)

    @app.get("/api/server/stats/now")
    def server_health_now():
        return server_health()

    def server_health(period=None):
        if g.user not in cfg["ADMIN_USERS"]:
            raise ApiError("Only an admin can view server health.", 403)
        if period is not None and period not in health_stats.RANGES:
            raise ApiError("Choose a supported time range.", 400)
        collector = app.extensions["server_health"]
        snapshot = collector.now if period is None else collector.ranges.get(period)
        if snapshot is None:
            raise ApiError("Server measurements are unavailable. Retry shortly.", 503)
        return app.response_class(snapshot, mimetype="application/json")

    def worker_snapshot(names, tagging, work):
        paused = not background_idle()
        rows = []
        with lock:
            for i, entry in enumerate(acquisition_slots):
                row = dict(id=f'acquisition-{i}', title=f'Acquisition / preparation {i + 1}',
                           state='idle', current_title='', waiting_for='A recording request')
                if entry is not None:
                    job, analyzing = entry
                    total, received = job.get('download_total_bytes'), job.get('download_bytes', 0)
                    row.update(state='working', current_title=job['title'], owner=job['owner'],
                               phase='Beat analysis' if analyzing else job.get('message', job.get('phase', '')),
                               progress=min(100, max(0, 100 * received / total)) if total and not analyzing and job.get('phase') == 'fetch' else None,
                               waiting_for='Playback preparation' if analyzing and paused else '')
                rows.append(row)
        rows += playlist_preparation.activity.snapshot(paused, 'Playback preparation' if paused else 'Playlist work')
        for row in rows:
            if not row.get('playlist_id'):
                continue
            operation = next((job for job in work if job.get('playlist_id') == row['playlist_id'] and job.get('owner') == row['owner']), None)
            if operation:
                file = next((file for file in operation.get('files', []) if file['title'] == row['current_title']), operation)
                row['phase'] = file.get('message', operation.get('phase', ''))
                if row['phase'].startswith('Waiting'):
                    row.update(state='paused', waiting_for=row['phase'].removeprefix('Waiting for '))
                if file.get('file_phase') == 'downloading' and file.get('download_total_bytes'):
                    row['progress'] = min(100, max(0, 100 * file.get('download_bytes', 0) / file['download_total_bytes']))
        rows += finished_audio_activity.snapshot(waiting_for='A recording to prepare')
        rows += mobile_audio.background_activity.snapshot(waiting_for='A recording needing an Opus copy')
        rows += mobile_audio.listening_activity.snapshot(waiting_for='A listening request needing an Opus copy')
        source = app.extensions['music'].source_quality
        if source_scan:
            rows += source.activity.snapshot(paused, 'Playback preparation' if paused else 'Next library scan')
        rows += source.replacement_activity.snapshot(paused and source.replace_lock.locked(),
                    'Playback preparation' if paused and source.replace_lock.locked() else 'A source replacement request')
        if cfg.get('SONG_ANALYSIS_SCAN', cfg['PUBLIC_ORIGIN'] != 'https://music.test'):
            idle = song_analysis_idle()
            rows += song_analysis.activity.snapshot(not idle, 'Acquisition and source-quality decoder' if not idle else 'Next library scan')
        if metadata_lookup:
            row = dict(id='tagging-0', title='Metadata tagging', state='idle', current_title='', waiting_for='Songs needing tags')
            if tagging:
                row.update(state='working' if tagging['current_title'] else 'paused' if paused or tagging['waiting'] == tagging['remaining'] else 'idle',
                           current_title=tagging['current_title'],
                           progress=100 * tagging['processed'] / tagging['total'] if tagging['total'] else None,
                           waiting_for='' if tagging['current_title'] else 'Playback preparation' if paused else 'MusicBrainz retry / next lookup')
            rows.append(row)
        if genre_labels.enabled:
            with genre_labels.lock:
                artist = genre_labels.pending[0] if genre_labels.pending else ''
            rows.append(dict(id='genre-0', title='Artist genres', current_title=artist,
                             state='working' if artist else 'idle', waiting_for='MusicBrainz lookup / rate limit' if artist else 'An artist needing a genre'))
        if automatic_downloads or metadata_lookup:
            rows += automatic_activity.snapshot(waiting_for='Next playlist queue check')
        for row in rows:
            if row.get('owner'):
                row['user'] = names.get(row['owner'], row['owner'])
        return rows

    return SimpleNamespace(worker_snapshot=worker_snapshot)
