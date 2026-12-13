"""Routes and helpers moved out of create_app. Dependencies arrive in `ctx`, so every body keeps its original names."""
from types import SimpleNamespace
import time
from types import SimpleNamespace
from flask import g
from ..playlist.playlists import PlaylistError, rank_matches, reuse_library_match
from ..library.review_confidence import pick_artist_exact, pick_equivalent
from ..resources import waiting
from ..playlist import link_playlists
from ..listening import radio
from .app_text import STEP_TEXT
from .app_errors import ApiError


def register(app, ctx):
    enqueue_acquisition, family_mode, fetch_metadata_now, fetch_playlist, fetch_youtube_playlist, foreground_now, genre_labels, job_changed, library_record_now, library_tracks_now, lock, new_job, playlist_store, preferred_match, profile_store, radio_sources, saved_source, visible_playlist_now = ctx.enqueue_acquisition, ctx.family_mode, ctx.fetch_metadata_now, ctx.fetch_playlist, ctx.fetch_youtube_playlist, ctx.foreground_now, ctx.genre_labels, ctx.job_changed, ctx.library_record_now, ctx.library_tracks_now, ctx.lock, ctx.new_job, ctx.playlist_store, ctx.preferred_match, ctx.profile_store, ctx.radio_sources, ctx.saved_source, ctx.visible_playlist_now

    def matching_search(args, background=True):
        args.youtube_caller = "matching"
        args.youtube_background = background
        return app.intake.cmd_search(args)

    def match_playlist_recording(user, track, progress):
        source = track.get("source_id") or (track.get("match") or {}).get("id")
        if source:
            existing = saved_source(source)
            if existing:
                try: return library_record_now()(existing)[0]
                except ApiError as error:
                    if error.code != 503: raise
            if track.get("match") and track["match"].get("url"):
                return {**track["match"], "saved": False}
        ready = reuse_library_match(track, library_tracks_now()())
        if ready is not None:
            return ready
        # Uploads YouTube refused (age-restricted, removed) never come back as choices for this entry.
        failed = set(track.get("failed_sources") or ())
        usable = lambda rows: [row for row in rows if row.get("id") not in failed]
        # Re-evaluate persisted choices before making another network request.
        if track.get("candidates"):
            track["candidates"] = rank_matches(track, usable(track["candidates"]))
            cached = (pick_equivalent(track, track["candidates"]) or preferred_match(track["candidates"])
                      or pick_artist_exact(track, track["candidates"]))
            if cached is not None:
                return cached
        progress("Searching YouTube")
        query = (track["artist"].split(",")[0] + " " + track["title"])[:200]
        def search(args):
            answer = matching_search(args)
            return {**answer, "results": usable(answer["results"])}
        found = search(SimpleNamespace(query=query, limit=30, offset=0))["results"]
        track["candidates"] = rank_matches(track, found, search=search)
        return (pick_equivalent(track, track["candidates"]) or preferred_match(track["candidates"])
                or pick_artist_exact(track, track["candidates"]))

    def queue_playlist_recording(user, pid, row, source_replacement=False, requested=False):
        with app.app_context():
            g.user = user
            source = app.intake.video_id(row["url"])
            metadata = fetch_metadata_now()(row, source)
            with lock:
                job = new_job(user, "fetch", metadata, source, 20, True, preserve_priority=True)
                if not foreground_now()(job):
                    job["playlist_import"] = True
                    job["playlist_id"] = pid
                if source_replacement:
                    job["source_replacement"] = True
                if requested:
                    job['requested_download'] = True
                job.setdefault("automatic_meta", True)
                if job["state"] == "done":
                    job.update(state="queued", message=STEP_TEXT["import"])
                enqueue_acquisition(job, app.intake.WATCH + source, None)
                return job

    def prepare_playlist_recording(user, track, progress):
        with app.app_context():
            g.user = user
            row = match_playlist_recording(user, track, progress)
            if row is None: return None
            if row.get("saved"): return row
            track.update(source_id=row["id"], match=row)
            job = queue_playlist_recording(user, getattr(progress, "playlist_id", None), row,
                                           getattr(progress, "source_replacement", False),
                                           requested=not getattr(progress, 'source_replacement', False))
            release = getattr(progress, "release_slot", None)
            if release:
                release()
            last_progress = None
            with waiting("acquisition"):
                while job["state"] in ("queued", "running"):
                    if job["state"] == "queued" and getattr(progress, "stopped", lambda: False)():
                        raise InterruptedError()
                    message = "Preparing finished audio" if job.get("phase") == "prepare" else job.get("message", "Preparing recording")
                    fields = {"file_phase": "queued" if job["state"] == "queued" else ("downloading" if job.get("phase") == "fetch" else "purifying"),
                              "download_bytes": job.get("download_bytes", 0),
                              "download_total_bytes": job.get("download_total_bytes")}
                    snapshot = (message, fields)
                    if snapshot != last_progress:
                        progress(message, **fields)
                        last_progress = snapshot
                    with job_changed:
                        if job['state'] in ('queued', 'running'):
                            job_changed.wait(timeout=1)
            if job["state"] != "done": raise ValueError("Recording preparation failed.")
            ready = library_record_now()(saved_source(row["id"]))[0]
            progress("Ready on server", file_phase="saved", download_bytes=job.get("download_bytes", 0),
                     download_total_bytes=job.get("download_total_bytes"), file_size_bytes=ready.get("download_size"))
            return ready

    def read_imported_playlist(provider, url, progress):
        if provider == "spotify":
            # Spotify's web player sometimes loads too slowly under load; one more try usually works.
            try: return fetch_playlist(url, progress=progress)
            except PlaylistError:
                time.sleep(5)
                return fetch_playlist(url, progress=progress)
        if provider == "soundcloud": return link_playlists.fetch_soundcloud_playlist(url, app.intake, progress)
        if provider == "deezer": return link_playlists.fetch_deezer_playlist(url, progress)
        if provider == "radio":
            try:
                return radio.read_radio(url, "Radio", progress)
            except (OSError, ValueError, PlaylistError):
                artist, title = radio_sources.get(url, ('', ''))
                found = radio.related_library(artist, genre_labels.get(artist), library_tracks_now()())
                found = [t for t in found if radio._key(radio.clean_title(artist, t['title'])) != radio._key(radio.clean_title(artist, title))]
                if not found:
                    raise
                return dict(name='Radio', url=url, tracks=[dict(title=t['title'], artist=t['channel'],
                            duration=t['duration'], spotify_uri='library:' + t['id'], candidates=[],
                            source_id=t['id'], state='saved', match=t) for t in found])
        data = fetch_youtube_playlist(url, app.intake)
        progress(len(data["tracks"]), len(data["tracks"]))
        return data

    def playlist_review_gaps():
        owners = [profile['id'] for profile in profile_store.list()] if family_mode else [g.user]
        gaps = []
        for owner in owners:
            for playlist in playlist_store.list(owner, snapshot=True):
                view = visible_playlist_now()(playlist, owner)
                editable = owner == g.user or g.user in playlist.get('co_authors', [])
                for index, track in enumerate(playlist['tracks']):
                    state = track.get('state', 'unmatched')
                    if (track.get('source_id') or track.get('match')) and state not in ('error', 'review'):
                        continue
                    retry = track.get('backlog_retry') or {}
                    retry_at = retry.get('at', 0) if not playlist.get('auto_download_paused') else 0
                    retry_reason = ('Recording search failed' if state == 'error' else 'No verified recording match') if retry_at else ''
                    gaps.append(dict(playlist_id=playlist['id'], owner_id=owner, playlist_name=playlist['name'],
                                     index=index, title=track['title'], artist=track['artist'],
                                     artwork_url=view.get('cover_url', ''), state=state, can_edit=editable,
                                     retry_at=retry_at, retry_reason=retry_reason))
        return gaps

    return SimpleNamespace(match_playlist_recording=match_playlist_recording, matching_search=matching_search, playlist_review_gaps=playlist_review_gaps, prepare_playlist_recording=prepare_playlist_recording, queue_playlist_recording=queue_playlist_recording, read_imported_playlist=read_imported_playlist)
