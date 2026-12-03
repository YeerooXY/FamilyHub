"""Routes and helpers moved out of create_app. Dependencies arrive in `ctx`, so every body keeps its original names."""
from types import SimpleNamespace
import os, secrets, shutil, threading, time
from collections import deque
from contextlib import suppress
from .app_settings import MAX_JOBS, PREVIEW_TTL
from .app_text import STEP_TEXT
from .app_errors import ApiError


def register(app, ctx):
    cancel_acquisition, job_playback_stage, jobs, lock, stream_url, transfers, wake_dispatch_now, ws = ctx.cancel_acquisition, ctx.job_playback_stage, ctx.jobs, ctx.lock, ctx.stream_url, ctx.transfers, ctx.wake_dispatch_now, ctx.ws

    def meta(d):
        out = {}
        for key, label in (("artist", "Artist"), ("album", "Album"), ("title", "Title")):
            v = d.get(key)
            v = v.strip() if isinstance(v, str) else ""
            if not v or any(ord(c) < 32 or ord(c) == 127 for c in v):
                raise ApiError(f"{label} is required and cannot contain control characters.")
            try:
                app.intake.safe_name(v, key)
            except app.intake.IntakeError:
                raise ApiError(f"{label} cannot be used as a file name.")
            out[key] = v
        t = d.get("track")
        t = int(t) if isinstance(t, str) and t.strip().isdecimal() and len(t.strip()) <= 4 else t
        if t in (None, ""):
            t = None
        elif isinstance(t, bool) or not isinstance(t, int) or not 1 <= t <= 999:
            raise ApiError("Track number must be between 1 and 999.")
        out["track"] = t
        return out

    def remove_preview(job_id):
        root = os.path.join(ws, ".preview-" + job_id)
        if not os.path.lexists(root):
            return
        # Missing directories are normal; links and non-directories remain refusals.
        app.intake.real_dir(root, "preview directory")
        shutil.rmtree(root)

    def discard(job):
        remove_preview(job["id"])
        path = job.get("item")
        if job.get("temporary_item") and job.get("source_id") and path and not any(
                other is not job and (other.get("item") == path or
                    other.get("source_id") == job.get("source_id") and other["state"] in ("queued", "running"))
                for other in list(jobs.values())):
            if os.path.dirname(os.path.abspath(path)) != ws or not app.intake.inside(path, ws):
                raise app.intake.IntakeError("temporary cache escaped workspace")
            directory, manifest, _ = app.intake.load_item(path)
            if (manifest["import"] is None and manifest["source"].get("kind") == "youtube"
                    and manifest["source"].get("id") == job["source_id"]
                    and os.path.basename(directory).startswith("yt-" + job["source_id"] + "-")):
                targets = [os.path.join(directory, name) for name in os.listdir(directory)]
                for target in targets:
                    app.intake.regular_file(target, "temporary cache file")
                with lock:
                    if any(other.get('item') == path or other.get('source_id') == job['source_id']
                           and other['state'] in ('queued', 'running') for other in jobs.values()):
                        return
                    retired = os.path.join(ws, '.retired-' + secrets.token_hex(8))
                    os.replace(directory, retired)
                for target in os.listdir(retired):
                    os.chmod(os.path.join(retired, target), 0o600)
                shutil.rmtree(retired)

    cleanup_pending = deque()

    cleanup_thread = None

    def retire(job, preview_only=False):
        nonlocal cleanup_thread
        # Called with the jobs lock. Only the cleanup worker touches retired files.
        cleanup_pending.append((dict(job), preview_only))
        if cleanup_thread is not None:
            return
        def clean():
            nonlocal cleanup_thread
            while True:
                with lock:
                    if not cleanup_pending:
                        cleanup_thread = None
                        return
                    old, preview = cleanup_pending.popleft()
                with suppress(OSError, app.intake.IntakeError):
                    remove_preview(old['id']) if preview else discard(old)
        cleanup_thread = threading.Thread(target=clean, name='retired-audio', daemon=True)
        cleanup_thread.start()

    def new_job(user, step, m, source_id=None, priority=0, save=True, library_addition=False, *, preserve_priority=False):
        with lock:
            now = time.time()
            for old in list(jobs.values()):
                if old["state"] not in ("queued", "running") and not old.get("analyzing") and now - old.get("accessed", old["created"]) > PREVIEW_TTL:
                    retire(old)
                    jobs.pop(old["id"], None)
            if source_id:
                found = next((j for j in jobs.values() if j["owner"] == user and j.get("source_id") == source_id
                              and j["state"] not in ("error", "cancelled") and not j["cancel"].is_set()
                              and (j["state"] in ("queued", "running") or j["preview_state"] != "expired"
                                   or j.get("source_ready"))), None)
                if found:
                    found["accessed"] = now
                    if found.get("current"):
                        found["priority"] = 0
                    else:
                        found["priority"] = min(priority, found["priority"]) if preserve_priority else priority
                    found["save"] |= save
                    transfers.wake()
                    return found
            if not library_addition and len([j for j in jobs.values() if j["state"] in ("queued", "running") and not j.get("library_addition")]) >= (32 if priority == 0 else 24):
                raise ApiError("The preparation queue is full. Try again shortly.", 429)
            job = {"id": secrets.token_urlsafe(12), "owner": user, "state": "running", "message": STEP_TEXT[step],
                   "artist": m["artist"], "title": m["title"], "phase": step,
                   "preview_state": "unavailable", "assets": set(), "created": time.time(),
                   "source_id": source_id, "priority": priority, "save": save, "meta": m, "queued_at": time.monotonic(),
                   "cancel": threading.Event(), "publish": threading.Lock(), "current": False}
            jobs[job["id"]] = job
            for k in [k for k, v in jobs.items() if v["state"] not in ("queued", "running") and not v.get("current") and not v.get("analyzing")][:max(0, len(jobs) - MAX_JOBS)]:
                retire(jobs[k])
                del jobs[k]
            return job

    def promote_job(user, job):
        with lock:
            job["priority"] = 0
            for other in jobs.values():
                if other["owner"] == user:
                    other["current"] = other is job
                    if other is not job and (other.get('background_requested') or other.get('library_addition')):
                        other['priority'] = max(10, other['priority'])
                obsolete_current = other.get("priority", 0) == 0
                needs_slot = job["preview_state"] != "ready" and not job.get("source_ready") and other["state"] == "running"
                if (not other.get("playlist_import") and not other.get("analyzing") and other is not job
                        and not other.get("library_addition")
                        and not other.get("background_requested")
                        and not other.get("committed")
                        and other["owner"] == user and other.get("source_id") and (obsolete_current or needs_slot)):
                    cancel_acquisition(other)
                    if other["state"] == "queued":
                        other.update(state="cancelled", message="Cancelled")
            transfers.wake()
            with app.intake.YOUTUBE.condition:
                app.intake.YOUTUBE.condition.notify_all()
            wake_dispatch_now()()

    def public(job, *, include_media=True):
        out = {k: job[k] for k in ("id", "state", "message", "artist", "title", "phase", "preview_state")}
        out.update(source_id=job.get("source_id"), priority=job.get("priority", 0), saved=bool(job.get("committed") or job.get("already_saved")))
        if job.get("playlist_error"):
            out["playlist_error"] = job["playlist_error"]
        if job.get("playback"):
            out["playback"] = job["playback"]
        if job.get("analysis"):
            out["analysis"] = {k: job["analysis"][k] for k in ("bpm", "reliable", "confidence", "reason")
                               if k in job["analysis"]}
        if include_media and job["preview_state"] == "ready":
            out["media_url"] = f"/api/jobs/{job['id']}/media/index.m3u8"
            out["stream_url"] = stream_url(out["media_url"])
            out["windows_preview_ready"] = job.get("windows_preview_ready", False)
        if include_media and job.get("source_ready") and job["state"] != "cancelled":
            out["fallback_url"] = f"/api/jobs/{job['id']}/media/source"
            out["fallback_stream_url"] = stream_url(out["fallback_url"])
            job_playback_stage(job, "source_stream_offered", once=True)
        return out

    return SimpleNamespace(meta=meta, new_job=new_job, promote_job=promote_job, public=public, remove_preview=remove_preview, retire=retire)
