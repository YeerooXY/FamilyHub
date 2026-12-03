"""Routes and helpers moved out of create_app. Dependencies arrive in `ctx`, so every body keeps its original names."""
from flask import g, jsonify
from ..library.mixing import transition
from ..resources import background_activity
from .app_text import HTTP_TEXT
from .app_errors import ApiError


def register(app, ctx):
    body, cancel_acquisition, enqueue_acquisition, fetch_metadata, generation, jobs, listener_identity, lock, new_job, public, resources, saved_source = ctx.body, ctx.cancel_acquisition, ctx.enqueue_acquisition, ctx.fetch_metadata, ctx.generation, ctx.jobs, ctx.listener_identity, ctx.lock, ctx.new_job, ctx.public, ctx.resources, ctx.saved_source

    @app.post("/api/queue")
    def prepare_queue():
        d = body()
        generation(d, "queue")
        rows = d.get("tracks")
        if not isinstance(rows, list) or len(rows) > 6 or type(d.get("allow_new")) is not bool:
            raise ApiError("Choose up to six upcoming recordings.")
        previews = d.get("previews", [])
        if not isinstance(previews, list) or len(previews) > 16:
            raise ApiError("Choose up to sixteen visible search previews.")
        preload_search = d.get("preload_search", d["allow_new"])
        if type(preload_search) is not bool:
            raise ApiError("Invalid search preload setting.")
        requested, candidates = set(), []
        for i, row in enumerate(rows + (previews if preload_search else [])):
            if not isinstance(row, dict):
                raise ApiError("Invalid recording.")
            explicit = row.get("requested", False)
            if type(explicit) is not bool:
                raise ApiError("Invalid queue selection.")
            is_preview = i >= len(rows)
            if is_preview and (type(row.get("duration")) not in (int, float) or not 0 < row["duration"] <= 600):
                continue
            if row.get("url") in (None, ""):
                continue
            try:
                vid = app.intake.video_id(row.get("url", ""))
            except (app.intake.IntakeError, TypeError):
                raise ApiError("Invalid recording.")
            if vid in requested:
                continue
            if not (d["allow_new"] or explicit or is_preview and preload_search) and not saved_source(vid):
                continue
            requested.add(vid)
            m = fetch_metadata(row, vid)
            position = len(candidates)
            priority = (1 if position == 0 else 18 + position) if not is_preview else 2 + i - len(rows)
            if not is_preview and position > 0 and preload_search:
                visible = next((n for n, p in enumerate(previews) if isinstance(p, dict) and p.get("url") == row.get("url")), None)
                if visible is not None:
                    priority = 2 + visible
            automatic = not any(k in row for k in ("artist", "album", "track"))
            candidates.append((vid, m, priority, is_preview, explicit, automatic))
        prepared = []
        with lock:
            generation(d, "queue")
            for vid, m, priority, is_preview, explicit, automatic in candidates:
                if explicit and not is_preview and not background_activity():
                    resources.presence(listener_identity(), "listening")
                job = new_job(g.user, "fetch", m, vid, priority, False)
                job.update(search_preview=is_preview, explicit_preview=explicit)
                job.setdefault("automatic_meta", automatic)
                enqueue_acquisition(job, app.intake.WATCH + vid, None)
                prepared.append(public(job))
            for job in jobs.values():
                if not job.get("playlist_import") and not job.get("library_addition") and job["owner"] == g.user and job.get("priority", 0) > 0 and job.get("source_id") not in requested:
                    if not job.get("committed") and job["state"] in ("queued", "running"):
                        cancel_acquisition(job)
                    if job["state"] == "queued":
                        job.update(state="cancelled", message="Cancelled")
        return jsonify(jobs=prepared)

    @app.post("/api/transition")
    def transition_plan():
        d = body()
        with lock:
            pair = [jobs.get(d.get(k)) for k in ("current", "next")]
            if any(not j or j["owner"] != g.user for j in pair):
                raise ApiError(HTTP_TEXT[404], 404)
        fade = d.get("fade", 0)
        rate = d.get("current_rate", 1)
        if type(fade) not in (int, float) or not 0 <= fade <= 12 or type(d.get("dj")) is not bool:
            raise ApiError("Choose a fade from 0 to 12 seconds.")
        if type(rate) not in (int, float) or not .94 <= rate <= 1.06:
            raise ApiError("Invalid playback rate.")
        try:
            _, manifest, _ = app.intake.load_item(pair[0]["item"])
        except (KeyError, app.intake.IntakeError, OSError):
            raise ApiError("Track is still preparing.", 409)
        return jsonify(plan=transition(pair[0].get("analysis", {}), pair[1].get("analysis", {}),
                                       manifest["audio"]["duration"], fade, d["dj"], rate,
                                       pair[0].get("playback"), pair[1].get("playback")))
