"""Routes and helpers moved out of create_app. Dependencies arrive in `ctx`, so every body keeps its original names."""
from types import SimpleNamespace
from flask import g, jsonify, request
from .app_text import STEP_TEXT
from .app_errors import ApiError


def register(app, ctx):
    append_saved_entry, body, catalogue_lock, family_mode, fetch_metadata, job_changed, jobs, library_record, lock, new_job, playlist_preparation, playlist_store, public, save_bulk_queue, saved_source, wake_dispatch, watch_job_status = ctx.append_saved_entry, ctx.body, ctx.catalogue_lock, ctx.family_mode, ctx.fetch_metadata, ctx.job_changed, ctx.jobs, ctx.library_record, ctx.lock, ctx.new_job, ctx.playlist_preparation, ctx.playlist_store, ctx.public, ctx.save_bulk_queue, ctx.saved_source, ctx.wake_dispatch, ctx.watch_job_status

    def addition_playlist(user, target):
        if target is None:
            return None
        if not isinstance(target, dict) or set(target) != {"owner_id", "id"} or any(
                not isinstance(value, str) for value in target.values()):
            raise ApiError("Choose a playlist to add songs to.")
        owner, pid = target["owner_id"], target["id"]
        if not owner:
            owner = user
        playlist = playlist_store.read(owner, pid)
        if owner != user and (not family_mode or user not in playlist.get("co_authors", [])):
            raise ApiError("Only the owner or a co-author can add songs to this playlist.", 403)
        return owner, pid, playlist

    def append_library_song(user, target, source):
        # Workers recheck current access. Retrying an addition after a restart can reuse the saved entry.
        try:
            owner, pid, playlist = addition_playlist(user, target)
            if any((row.get("source_id") or (row.get("match") or {}).get("id")) == source
                   for row in playlist["tracks"]):
                return None
            if playlist_preparation.is_active(owner, pid):
                return "Pause playlist preparation, then add the saved song from your library."
            item = saved_source(source)
            if not item or len(playlist["tracks"]) >= 10000:
                return "Could not add the saved song to the playlist. Check the playlist and try again."
            append_saved_entry(playlist["tracks"], user, source, item)
            playlist["revision"] += 1
            playlist_store.save(owner, playlist)
        except (ApiError, ValueError, OSError, app.intake.IntakeError):
            return "Could not add the saved song to the playlist. Check the playlist and try again."
        return None

    @app.get("/api/library/additions")
    def library_additions():
        user = g.user
        watching = request.args.get("watch") == "1"

        def snapshot():
            rows = {}
            for job in jobs.values():
                if job["owner"] == user and (job.get("library_addition") or job.get("show_in_additions")):
                    key = job.get("source_id") if job.get("library_addition") else job["id"]
                    rows[key] = public(job, include_media=not watching)
            return dict(jobs=list(rows.values())), any(row["state"] in ("queued", "running") for row in rows.values())

        if watching:
            return watch_job_status(snapshot)
        with lock:
            return jsonify(snapshot()[0])

    @app.post("/api/library/additions")
    def library_add():
        data = body(64 * 1024)
        links = data.get("urls")
        if not isinstance(links, list) or not 1 <= len(links) <= 200:
            raise ApiError("Paste 1 to 200 YouTube video links.")
        sources = []
        for url in links:
            try:
                if not isinstance(url, str) or len(url) > 200: raise app.intake.IntakeError("Invalid link")
                source = app.intake.video_id(url)
            except app.intake.IntakeError:
                raise ApiError("Enter YouTube video links separated by spaces or new lines.")
            if source not in sources: sources.append(source)
        result = []
        with catalogue_lock:
            target = data.get("playlist")
            addition_playlist(g.user, target)
            modified = []
            saved = []
            with lock:
                pending = sum(1 for j in jobs.values() if j["owner"] == g.user
                              and j.get("library_addition") and j["state"] in ("queued", "running"))
                active_sources = {j.get("source_id") for j in jobs.values() if j["owner"] == g.user
                                  and j["state"] in ("queued", "running") and not j["cancel"].is_set()}
            additions = sum(source not in active_sources and not saved_source(source) for source in sources)
            if pending + additions > 200:
                raise ApiError("Your library queue is full. Wait for songs to finish before adding more.", 429)
            for source in sources:
                if item := saved_source(source):
                    track, _ = library_record(item)
                    row = dict(source_id=source, state="done", saved=True, title=track["title"], message="Saved")
                    result.append(row)
                    saved.append(row)
                    continue
                with lock:
                    job = next((j for j in list(jobs.values()) if j["owner"] == g.user and j.get("source_id") == source
                                and j["state"] in ("queued", "running") and not j["cancel"].is_set()), None)
                    if job is None:
                        try:
                            m = fetch_metadata({}, source)
                            job = new_job(g.user, "fetch", m, source, 20, True, library_addition=True)
                        except ApiError as error:
                            result.append(dict(source_id=source, state="error", saved=False, title=source, message=error.message))
                            continue
                        job.update(library_addition=True, playlist_import=True, automatic_meta=True, pending_persistence=True)
                        if job["state"] == "done" and not job.get("committed"):
                            job.update(state="queued", message=STEP_TEXT["import"])
                        if "url" not in job:
                            job.update(url=app.intake.WATCH + source, tmp=None, state="queued")
                        modified.append((job, None))
                    else:
                        modified.append((job, {key: job[key] for key in ("save", "library_addition", "addition_playlists") if key in job}))
                        job["save"] = True
                        job["library_addition"] = True
                    if target is not None and target not in job.get("addition_playlists", []):
                        job["addition_playlists"] = [*job.get("addition_playlists", []), target]
                    result.append(public(job))
            if modified:
                if not save_bulk_queue():
                    with lock:
                        for job, previous in modified:
                            if previous is None:
                                jobs.pop(job["id"], None)
                            else:
                                for key in ("save", "library_addition", "addition_playlists"):
                                    job.pop(key, None)
                                job.update(previous)
                    raise ApiError("Could not save the library queue. Try again.", 503)
                with lock:
                    for job, _ in modified:
                        job.pop('pending_persistence', None)
                wake_dispatch()
            if target is not None:
                for row in saved:
                    error = append_library_song(g.user, target, row["source_id"])
                    if error:
                        row["playlist_error"] = error
            with job_changed:
                job_changed.notify_all()
        return jsonify(jobs=result), 202

    return SimpleNamespace(addition_playlist=addition_playlist, append_library_song=append_library_song)
