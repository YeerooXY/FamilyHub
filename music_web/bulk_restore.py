"""Restores the saved library-addition queue at start, moved out of create_app."""
import json, re
from .app_errors import ApiError


def start(app, ctx):
    bulk_path, jobs, lock, log, meta, new_job, wake_dispatch = ctx.bulk_path, ctx.jobs, ctx.lock, ctx.log, ctx.meta, ctx.new_job, ctx.wake_dispatch
    try:
        with open(bulk_path, encoding="utf-8") as stream:
            bulk_rows = json.load(stream)
        with lock:
            for row in bulk_rows:
                source = row["source_id"]
                if not re.fullmatch(r"[A-Za-z0-9_-]{11}", source):
                    continue
                job = new_job(row["owner"], "fetch", meta(row["meta"]), source, 20, True, library_addition=True)
                jobs.pop(job["id"])
                job.update(id=row["id"], created=row["created"], retry_at=row.get("retry_at", 0),
                           retries=row.get("retries", 0), state="queued", phase="queued", message="Waiting for background slot",
                           url=app.intake.WATCH + source, tmp=None, library_addition=True, playlist_import=True,
                           automatic_meta=True, addition_playlists=row.get("addition_playlists", []))
                jobs[job["id"]] = job
            if jobs:
                wake_dispatch()
    except FileNotFoundError:
        pass
    except (OSError, ValueError, TypeError, KeyError, ApiError):
        log.warning("Could not restore the library addition queue")
