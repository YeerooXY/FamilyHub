"""Routes and helpers moved out of create_app. Dependencies arrive in `ctx`, so every body keeps its original names."""
from types import SimpleNamespace
import json, os, re, secrets, shutil, time
from contextlib import suppress
from flask import g, jsonify, request
from .app_errors import ApiError
from ..logs import swallowed


def register(app, ctx):
    addition_playlist, allow, catalogue_lock, enqueue_acquisition, family_mode, folder_import_progress, folder_import_request, folder_import_roots, job_changed, jobs, log, max_upload, meta, new_job, profile_store, public, remove_upload, settle, start, ws = ctx.addition_playlist, ctx.allow, ctx.catalogue_lock, ctx.enqueue_acquisition, ctx.family_mode, ctx.folder_import_progress, ctx.folder_import_request, ctx.folder_import_roots, ctx.job_changed, ctx.jobs, ctx.log, ctx.max_upload, ctx.meta, ctx.new_job, ctx.profile_store, ctx.public, ctx.remove_upload, ctx.settle, ctx.start, ctx.ws

    @app.post("/api/uploads")
    def create_upload():
        if not allow("audio-upload:" + g.user, 30, 3600):
            raise ApiError("Too many uploads. Try again later.", 429)
        f = request.files.get("file")
        if not f or not f.filename or f.filename.lstrip().startswith("-"):
            raise ApiError("Choose an audio file.")
        try:
            ext = app.intake.extension(f.filename)
        except app.intake.IntakeError:
            raise ApiError("Unsupported file type. Use " + ", ".join(sorted(app.intake.EXTENSIONS)) + ".")
        automatic = request.form.get("read_tags") == "true"
        fields = {key: request.form.get(key, "").strip() for key in ("artist", "album", "title")}
        fallback = dict(artist="Unknown artist", album="Unknown album", title="Uploaded song")
        if automatic:
            filename = re.sub(r'[<>:"/\\|?*\x00-\x1f\x7f]', ' ', os.path.splitext(os.path.basename(f.filename))[0]).strip()[:120]
            try: app.intake.safe_name(filename, "title"); fallback["title"] = filename
            except app.intake.IntakeError as error:
                swallowed(__name__, "create_upload", error)
            m = meta({key: value or fallback[key] for key, value in fields.items()})
        else: m = meta(request.form)
        target_id = request.form.get("playlist_id")
        if target_id is not None:
            target = dict(id=target_id, owner_id=request.form.get("playlist_owner", g.user))
            with catalogue_lock:
                addition_playlist(g.user, target)
        job = new_job(g.user, "stage", m, priority=20)
        job.update(playlist_import=True, requested_download=True)
        if request.form.get("show_in_additions") == "true":
            job["show_in_additions"] = True
        if target_id is not None:
            job["addition_playlists"] = [target]
        if automatic: job.update(read_local_tags=True, local_fields=fields, playlist_import=True, message="Queued for server preparation")
        tmp = os.path.join(ws, f".upload-{secrets.token_hex(16)}.{ext}")
        try:
            with open(tmp, "xb") as out:
                f.save(out)
            size = os.path.getsize(tmp)
            if not 0 < size <= max_upload:
                raise ApiError("The file is empty." if not size else "The upload is too large.", 400 if not size else 413)
        except BaseException as e:
            remove_upload(tmp)
            settle(job, "error", "Upload failed.")
            raise e if isinstance(e, ApiError) else ApiError("Upload failed.", 500)
        with job_changed:
            if job["cancel"].is_set():
                remove_upload(tmp)
                settle(job, "cancelled", "Cancelled")
                return jsonify(job=public(job)), 202
            response = start(job, None, tmp, m)
            job_changed.notify_all()
            return response

    def folder_import_fallback(relative):
        parts = relative.split("/")
        def clean(value, fallback):
            value = re.sub(r'[<>:"/\\|?*\x00-\x1f\x7f]', " ", value).strip()[:120]
            try:
                app.intake.safe_name(value, "title")
                return value
            except app.intake.IntakeError:
                return fallback
        title = clean(os.path.splitext(parts[-1])[0], "Imported song")
        return meta(dict(artist=clean(parts[0], "Unknown artist") if len(parts) > 1 else "Unknown artist",
                         album=clean(parts[-2], "Unknown album") if len(parts) > 1 else "Unknown album", title=title))

    def folder_import_worker():
        while True:
            time.sleep(20)
            try:
                with open(folder_import_request, encoding="utf-8") as file:
                    order = json.load(file)
                root, owner = os.path.realpath(order["root"]), order["owner"]
                limit = max(1, min(8, int(order.get("max_active", 3))))
            except FileNotFoundError:
                continue
            except (OSError, ValueError, KeyError, TypeError):
                log.warning("folder import request is unreadable")
                continue
            if not any(root == allowed or root.startswith(allowed + os.sep) for allowed in folder_import_roots) or not os.path.isdir(root):
                log.warning("folder import root is outside the allowed folders")
                continue
            if family_mode and not profile_store.get(owner):
                log.warning("folder import owner is not a profile")
                continue
            try:
                with open(folder_import_progress, encoding="utf-8") as file:
                    progress = json.load(file)
                if progress.get("root") != root:
                    raise ValueError
            except (OSError, ValueError):
                progress = {"root": root, "done": [], "failed": {}, "skipped": 0}
            finished = set(progress["done"]) | set(progress["failed"])
            files = []
            for folder, dirs, names in os.walk(root):
                dirs.sort()
                for name in sorted(names):
                    relative = os.path.relpath(os.path.join(folder, name), root).replace(os.sep, "/")
                    if relative in finished:
                        continue
                    if os.path.splitext(name)[1].lower().lstrip(".") in app.intake.EXTENSIONS:
                        files.append(relative)
            log.info("folder import: %d files left, %d done, %d failed", len(files), len(progress["done"]), len(progress["failed"]))
            active = {}

            def collect():
                for job_id, relative in list(active.items()):
                    job = jobs.get(job_id)
                    state = job["state"] if job else "error"
                    if state in ("queued", "running"):
                        continue
                    del active[job_id]
                    if state == "done":
                        progress["done"].append(relative)
                    else:
                        progress["failed"][relative] = (job or {}).get("message", "lost")[:200]
                tmp_path = folder_import_progress + ".tmp"
                with open(tmp_path, "w", encoding="utf-8") as file:
                    json.dump(progress, file)
                os.replace(tmp_path, folder_import_progress)

            for index, relative in enumerate(files):
                while True:
                    collect()
                    if len(active) < limit:
                        break
                    time.sleep(5)
                if not os.path.exists(folder_import_request):
                    break  # Removing the request file stops the import after the current songs.
                source = os.path.join(root, *relative.split("/"))
                ext = os.path.splitext(source)[1].lower().lstrip(".")
                tmp = os.path.join(ws, f".upload-{secrets.token_hex(16)}.{ext}")
                try:
                    if not 0 < os.path.getsize(source) <= (2 << 30):
                        raise OSError("size")
                    m = folder_import_fallback(relative)
                    job = new_job(owner, "stage", m, priority=20)
                    job.update(playlist_import=True, requested_download=True, read_local_tags=True,
                               local_fields={}, folder_import=True, message="Queued for server preparation")
                    shutil.copyfile(source, tmp)
                    with job_changed:
                        enqueue_acquisition(job, None, tmp)
                        job_changed.notify_all()
                    active[job["id"]] = relative
                except ApiError:
                    with suppress(OSError):
                        os.unlink(tmp)
                    time.sleep(30)  # The preparation queue is full; this file is tried again on the next pass.
                except OSError as error:
                    with suppress(OSError):
                        os.unlink(tmp)
                    progress["failed"][relative] = type(error).__name__
                if index % 100 == 99:
                    log.info("folder import: %d of %d queued", index + 1, len(files))
            while active:
                collect()
                time.sleep(5)
            collect()
            log.info("folder import pass finished: %d done, %d failed", len(progress["done"]), len(progress["failed"]))
            if not files:
                with suppress(OSError):
                    os.replace(folder_import_request, folder_import_request + ".finished")

    return SimpleNamespace(folder_import_worker=folder_import_worker)
