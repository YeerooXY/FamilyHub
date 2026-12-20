"""Routes and helpers moved out of create_app. Dependencies arrive in `ctx`, so every body keeps its original names."""
from types import SimpleNamespace
import json, os, random, re, sys, time
from contextlib import suppress
from types import SimpleNamespace
from ..sources import lossless_upgrade
from ..sources.lossless_album import track_number
from ..library import text_repair
from ..library.review_confidence import recording_labels
from ..playlist.playlists import unusable_source
from .app_settings import MAX_PREVIEWS
from .scratch import preview_victims
from .app_text import STEP_TEXT, upload_failure, FAIL_TEXT, DONE_TEXT
from ..logs import swallowed


def register(app, ctx):
    AcquisitionDeferred, addition_lock, addition_state, append_library_song, automatic_downloads, background_workers, backlog_wake, budget, budget_cache, budget_lock, catalogue_lock, feedback_event_now, finished_audio, idle_acquisitions, import_lock, job_budget, job_changed, job_playback_stage, jobs, lib, listening_versions, lock, log, meta, prepare_record, profile, refresh_library_item, remove_preview, remove_upload, resource_changed, resources, retire, save_bulk_queue, saved_source, transfers, ws = ctx.AcquisitionDeferred, ctx.addition_lock, ctx.addition_state, ctx.append_library_song, ctx.automatic_downloads, ctx.background_workers, ctx.backlog_wake, ctx.budget, ctx.budget_cache, ctx.budget_lock, ctx.catalogue_lock, ctx.feedback_event_now, ctx.finished_audio, ctx.idle_acquisitions, ctx.import_lock, ctx.job_budget, ctx.job_changed, ctx.job_playback_stage, ctx.jobs, ctx.lib, ctx.listening_versions, ctx.lock, ctx.log, ctx.meta, ctx.prepare_record, ctx.profile, ctx.refresh_library_item, ctx.remove_preview, ctx.remove_upload, ctx.resource_changed, ctx.resources, ctx.retire, ctx.save_bulk_queue, ctx.saved_source, ctx.transfers, ctx.ws

    def download_progress(job, **fields):
        # Account for new spool bytes between scans; a concurrent scan may count
        # these bytes twice temporarily, which conservatively reduces admission.
        with budget_lock, job_changed:
            now = time.monotonic()
            if fields.get("download_bytes", 0) > 0 and not job.get("download_bytes", 0):
                job_playback_stage(job, "source_bytes_received")
            budget_cache["size"] += max(0, fields.get("download_bytes", 0) - job.get("download_bytes", 0))
            job.update(fields)
            if now - job.get("progress_at", 0) >= 1:
                job["progress_at"] = now
                job_changed.notify_all()

    def publish_assets(job, *, fresh=False, completed=False):
        if job.get("preview_failed") and not completed:
            return
        root = os.path.join(ws, ".preview-" + job["id"])
        try:
            app.intake.real_dir(root, "preview")
            playlist = os.path.join(root, "index.m3u8")
            app.intake.regular_file(playlist, "playlist")
            with open(playlist, encoding="utf-8") as fh:
                text = fh.read(1 << 20)
            lines = text.splitlines()
            segments = {line for line in lines if line and not line.startswith("#")}
            if (not segments or any(not re.fullmatch(r"seg\d{5}\.m4s", name) for name in segments)
                    or any("URI=" in line and line != '#EXT-X-MAP:URI="init.mp4"' for line in lines)):
                return
            endlisted = "#EXT-X-ENDLIST" in lines
            if fresh and endlisted and not job.get("preview_complete"):
                return  # A clean encoder exit can still follow a truncated source.
            if fresh and job["preview_state"] != "ready":
                first_byte = job.get("preview_first_byte_at")
                elapsed = time.monotonic() - first_byte if first_byte is not None else 0
                try:
                    durations = [float(line[8:].split(",", 1)[0]) for line in lines if line.startswith("#EXTINF:")]
                except ValueError:
                    return
                if len(durations) != len(segments) or any(not app.intake.isnum(d) or d <= 0 for d in durations):
                    return
                # Segment durations measure the playable output of both download and encode.
                buffered_seconds = sum(durations)
                if not app.intake.progressive_preview_ready(buffered_seconds, elapsed,
                                                            job.get("preview_duration", 0), complete=endlisted):
                    return
            names = {"index.m3u8", "init.mp4"} | segments
            for name in names:
                app.intake.regular_file(os.path.join(root, name), "asset")
            with job_changed:
                job["assets"].update(names)
                job["preview_manifest"] = text
                newly_ready = job["preview_state"] != "ready"
                job["preview_state"] = "ready"
                if newly_ready:
                    job_playback_stage(job, "preview_ready")
                    job_changed.notify_all()
                windows_ready = len(segments) >= 2 or endlisted
                if windows_ready and not job.get("windows_preview_ready"):
                    job_playback_stage(job, "windows_preview_ready")
                job["windows_preview_ready"] = windows_ready
                cached = [j for j in jobs.values() if j["preview_state"] == "ready"]
                victims = preview_victims(cached, job)
                for old in victims[:max(0, len(cached) - MAX_PREVIEWS)]:
                    retire(old, preview_only=True)
                    old["assets"].clear()
                    old["preview_state"] = "expired"
        except (OSError, app.intake.IntakeError) as error:
            swallowed(__name__, "publish_assets", error)

    def settle(job, state, message):
        with job_changed:
            job["state"], job["message"] = state, message
            if state in ("done", "error"):
                job["phase"] = state
            if state in ("done", "error", "cancelled"):
                job_playback_stage(job, "job_" + state)
            job_changed.notify_all()
            if automatic_downloads and state in ("done", "error", "cancelled"):
                backlog_wake.set()
        if job.get("library_addition") and state in ("done", "error", "cancelled"):
            save_bulk_queue()
        if feedback_event_now() and state in ("done", "error", "cancelled"):
            feedback_event_now()("preparation", owner=job.get("owner"), status=state)

    def work(job, url, tmp, m):
        step, intake, outcome = "fetch" if url else "stage", app.intake, ("done", DONE_TEXT)
        intake.CONTROL.cancel = job["cancel"]
        # Background work runs at lower CPU priority so a listener's song is served first.
        intake.CONTROL.background = analyzing_job(job)
        intake.CONTROL.priority = lambda: work_priority(job)
        intake.CONTROL.budget = lambda: job_budget(job)
        # Old collections imported from a server folder often have one bad MP3 frame no listener hears; accept those
        # songs when 98% of the timeline decodes. Uploads and downloads keep the strict check.
        intake.CONTROL.tolerate_glitches = bool(job.get("folder_import"))
        intake.CONTROL.publish = job["publish"]
        intake.CONTROL.committed = lambda: job.update(committed=True)
        def defer():
            raise AcquisitionDeferred()
        def defer_youtube(cooling):
            if cooling:
                defer()
        intake.CONTROL.defer_youtube = defer_youtube
        job_playback_stage(job, "worker_started")
        try:
            job_budget(job)
            if url:
                item = saved_source(job["source_id"]) if job.get("source_id") else None
                if not item and job.get("source_id"):
                    item = saved_source(job["source_id"], imported=False)
                if not item and job.get("item"):
                    path, manifest, _ = intake.load_item(job["item"])
                    item = {"item": path, "manifest": manifest}
                if not item:
                    def lease(size=0):
                        return transfers.lease(size=size, background=lambda: work_priority(job),
                                               cancelled=job["cancel"].is_set, error=intake.IntakeError,
                                               defer=defer)
                    intake.CONTROL.transfer = lease
                    intake.CONTROL.reserve = lease
                    try:
                        item = intake.cmd_fetch(SimpleNamespace(url=url, workspace=ws,
                            preview=os.path.join(ws, ".preview-" + job["id"]), cancel=job["cancel"],
                            notify=lambda: publish_assets(job, fresh=True), budget=lambda: job_budget(job),
                            progress=lambda **fields: download_progress(job, **fields),
                            stage=lambda stage: job_playback_stage(job, stage),
                            cleanup_preview=lambda: remove_preview(job["id"]),
                            preview_failed=lambda: job.update(preview_state="unavailable", preview_failed=True)))
                    finally:
                        intake.CONTROL.transfer = intake.CONTROL.reserve = None
                job["item"] = item["item"]
                if item.get("manifest", {}).get("audio", {}).get("sha256"):
                    with job_changed:
                        job["source_ready"] = True
                        job_playback_stage(job, "source_ready")
                        job_changed.notify_all()
                job["already_saved"] = bool(item.get("manifest", {}).get("import"))
                job["playback"] = profile(intake, item["item"], item.get("manifest", {}))
                source = item.get("manifest", {}).get("source", {})
                with lock:
                    if job.get("automatic_meta") and source.get("title"):
                        title, artist = recording_labels(source)
                        m = meta({"artist": (artist or "YouTube").removesuffix(" - Topic")[:120],
                                  "title": title[:120], "album": (source.get("album") or "Selected recordings")[:120]})
                        job.update(meta=m, artist=m["artist"], title=m["title"])
                    if not job["save"] and (not item.get("existing", False) or any(
                            j.get("temporary_item") and j.get("item") == item["item"] for j in jobs.values())):
                        job["temporary_item"] = True
            else:
                item = intake.cmd_stage(SimpleNamespace(file=tmp, workspace=ws))
                manifest = item.get("manifest", {})
                if manifest.get("source", {}).get("kind") == "local": job["source_id"] = manifest["id"]
                if job.get("read_local_tags") and manifest.get("import"):
                    m = meta(manifest["import"]); job.update(meta=m, artist=m["artist"], title=m["title"], local_existing=True, already_saved=True)
                elif job.get("read_local_tags"):
                    _, _, audio = intake.load_item(item["item"])
                    tags = intake.probe(audio, tags=True).get("tags", {})
                    tags = text_repair.tag_names(tags)
                    fields = job["local_fields"]
                    fallback = job["meta"]
                    values = {}
                    for key in ("artist", "album", "title"):
                        value = fields.get(key) or tags.get(key) or fallback[key]
                        value = lossless_upgrade.clean_field(value)
                        try: intake.safe_name(value, key)
                        except intake.IntakeError: value = fallback[key]
                        values[key] = value
                    m = meta(dict(values, track=fallback["track"] or track_number(tags.get("track") or tags.get("tracknumber"))))
                    job.update(meta=m, artist=m["artist"], title=m["title"])

            if url and job["preview_state"] != "ready":
                root = os.path.join(ws, ".preview-" + job["id"])
                try:
                    with lock:
                        ready_count = sum(j["preview_state"] == "ready" for j in jobs.values())
                        cached = preview_victims(jobs.values(), job)
                        for old in cached[:max(0, ready_count - MAX_PREVIEWS + 1)]:
                            retire(old, preview_only=True)
                            old["assets"].clear()
                            old["preview_state"] = "expired"
                    preview = intake.cmd_preview(SimpleNamespace(item=item["item"], output=root,
                        notify=lambda: publish_assets(job)))
                    publish_assets(job, completed=True)
                    with lock:
                        job["assets"].update(preview["assets"])
                        job["preview_state"] = "ready"
                        job_playback_stage(job, "preview_ready")
                except Exception as e:
                    log.warning("preview for job %s failed: %s", job["id"], type(e).__name__)
                    job["preview_state"] = "unavailable"
            can_analyze = url and os.path.isdir(item["item"])
            with job_changed:
                if job["cancel"].is_set():
                    raise intake.IntakeError("cancelled")
                # A save request either reaches this worker or sees a finished preview to promote.
                if not job["save"]:
                    if can_analyze and not job.get("analysis"):
                        job.update(analysis_state="pending", analysis_queued_at=time.monotonic())
                    settle(job, "done", "Prepared")
                    return
            if url and "gain_db" not in job.get("playback", {}):
                try:
                    job["playback"] = profile(intake, item["item"], item.get("manifest", {}), measure=True)
                except (ValueError, OSError, intake.IntakeError):
                    pass  # Measurement failure must not discard playable audio.
            step = "import"
            job["phase"] = step
            settle(job, "running", STEP_TEXT[step])
            if job["cancel"].is_set():
                raise intake.IntakeError("cancelled")
            record = item.get("manifest", {}).get("import")
            if record:
                with job["publish"], lock:
                    if job["cancel"].is_set():
                        raise intake.IntakeError("cancelled")
                    title, artist = recording_labels(item["manifest"]["source"], record)
                    job.update(artist=artist, title=title, committed=True)
            else:
                with job["publish"], lock:
                    job["metadata_locked"] = True
                    m = job["meta"]
                    job.update(artist=m["artist"], title=m["title"])
                with resources.track("import", "import lock") as running, import_lock:
                    running()
                    job_budget(job)
                    if not job.get("local_existing"):
                        owner = None if job.get('source_replacement') else job['owner']
                        # Every other import waits on this lock, so its few short subprocesses run at normal CPU
                        # and disk priority; at idle priority they starved behind staging copies on the hard disk.
                        background_priority = intake.CONTROL.priority
                        intake.CONTROL.priority = lambda: 0
                        try:
                            intake.cmd_import(SimpleNamespace(item=item["item"], library=lib, added_by=owner,
                                                              automatic_title=bool(url and job.get("automatic_meta")), **m))
                        finally:
                            intake.CONTROL.priority = background_priority
                        with addition_lock:
                            addition_state['checked'] = None
            job["committed"] = True
            job["temporary_item"] = False
            refresh_library_item(item['item'])
            step = "prepare"
            job["phase"] = step
            settle(job, "running", STEP_TEXT[step])
            resource_changed()
            # A bulk folder import leaves playback versions to the idle background preparation; doing them here
            # queues every song behind the single encoder lane (about two minutes a song).
            if not job.get("folder_import"):
                job_playback_stage(job, "purification_started")
                try:
                    prepare_record(finished_audio, listening_versions, lib, item["item"],
                                   background=lambda: analyzing_job(job))
                finally:
                    refresh_library_item(item['item'])
                job_playback_stage(job, "purification_finished")
            if can_analyze and not job.get("analysis"):
                job.update(analysis_state="pending", analysis_queued_at=time.monotonic())
        except AcquisitionDeferred:
            with job_changed:
                if job["cancel"].is_set():
                    settle(job, "cancelled", "Cancelled")
                else:
                    job.update(phase="queued")
                    settle(job, "queued", "Waiting for background slot")
            return
        except Exception as e:  # the browser gets a fixed message; the log keeps only a known reason, never URLs or paths
            if (job.get("library_addition") and not job["cancel"].is_set() and not job.get("committed")
                    and job.get("retries", 0) < 3 and isinstance(e, intake.IntakeError)
                    and re.search(r"timed?\s*out|timeout|connection reset|\b50[0234]\b", str(e), re.I)):
                with job_changed:
                    retries = job.get("retries", 0) + 1
                    job.update(retries=retries, retry_at=time.time() + 30 * 2 ** (retries - 1) + random.uniform(0, 10),
                               phase="queued")
                    settle(job, "queued", "Waiting to retry")
                save_bulk_queue()
                return
            reason = upload_failure(e) if isinstance(e, intake.IntakeError) else None
            # The playlist backlog then tries another upload of the song instead of retrying this one for weeks.
            job["source_unavailable"] = isinstance(e, intake.IntakeError) and unusable_source(e)
            log.warning("job %s failed at %s: %s%s", job["id"], step, type(e).__name__, f" ({reason[0]})" if reason else "")
            outcome = (("cancelled", "Cancelled") if job["cancel"].is_set() and not job.get("committed") else
                       ("error", FAIL_TEXT[step] if isinstance(e, intake.IntakeError) or step == "prepare" else "Import failed unexpectedly."))
            if outcome[0] == "error" and reason and step == "stage":
                outcome = ("error", reason[1])
            if str(e) == "scratch capacity exceeded":
                outcome = ("error", "The server needs more processing space. Ask the server owner to free space.")
        finally:
            intake.CONTROL.cancel = intake.CONTROL.budget = intake.CONTROL.publish = None
            intake.CONTROL.committed = intake.CONTROL.defer_youtube = intake.CONTROL.priority = None
            intake.CONTROL.background = False
        remove_upload(tmp)
        if outcome[0] == "cancelled" or (outcome[0] == "error" and step == "fetch"):
            with suppress(OSError, intake.IntakeError):
                remove_preview(job["id"])
            job["assets"].clear()
            job["preview_state"] = "expired"
        with catalogue_lock:
            if job.get("committed") and job.get("addition_playlists"):
                messages = [append_library_song(job["owner"], target, job["source_id"])
                            for target in job["addition_playlists"]]
                job["playlist_error"] = next((message for message in messages if message), None)
            settle(job, *outcome)

    def analyze_job(job):
        intake = app.intake
        wav = os.path.join(ws, ".preview-" + job["id"], "analysis.wav")
        intake.CONTROL.cancel = job["cancel"]
        # Background work runs at lower CPU priority so a listener's song is served first.
        intake.CONTROL.background = analyzing_job(job)
        intake.CONTROL.priority = lambda: work_priority(job, True)
        intake.CONTROL.budget = budget
        try:
            budget()
            _, manifest, audio = intake.load_item(job["item"])
            if "gain_db" not in job.get("playback", {}):
                try:
                    job["playback"] = profile(intake, job["item"], manifest, measure=True)
                except (ValueError, OSError, intake.IntakeError) as error:
                    swallowed(__name__, "analyze_job", error)
            if manifest["audio"]["duration"] > 600:
                job["analysis"] = {"reliable": False, "reason": "Beat analysis is limited to ten minutes"}
                return
            rc, _, _ = intake.run([intake.tool("ffmpeg"), "-nostdin", "-v", "error", "-y", "-i", audio,
                "-ac", "1", "-ar", "22050", wav], 60, "analysis decode")
            if rc:
                raise intake.IntakeError("analysis decode failed")
            rc, data, _ = intake.run([sys.executable, "-m", "music_web.library.analysis", wav], 120, "beat analysis", True)
            if rc:
                raise intake.IntakeError("analysis failed")
            job["analysis"] = json.loads(data)
        except (intake.IntakeError, ValueError, OSError):
            job["analysis"] = {"reliable": False, "reason": "Beat analysis unavailable"}
        finally:
            with suppress(OSError):
                os.unlink(wav)
            with lock:
                job.update(analysis_state="done", analyzing=False)
            intake.CONTROL.cancel = None
            intake.CONTROL.background = False
            intake.CONTROL.priority = None
            intake.CONTROL.budget = None

    def analyzing_job(job):
        # True for work nobody is waiting on: beat analysis and background playlist songs.
        return bool(job.get("analyzing")) or not (foreground(job) or job.get("shared_foreground"))

    def work_priority(job, analyzing=False):
        if analyzing or job.get('analyzing'):
            return 3
        if foreground(job) or job.get('shared_foreground'):
            return 0
        return 1 if job.get('requested_download') or job.get('library_addition') else 2

    def background_cap():
        # People online reserve a little capacity, but playlist imports and library additions keep
        # their usual slots; only the extra idle capacity waits for everyone to leave.
        _, reserved_cpu, _ = resources.reservations()
        return max(max(1, background_workers - reserved_cpu), resources.background_slots(idle_acquisitions))

    def foreground(job, analyzing=False):
        has_stream = job.get("source_ready") or job.get("preview_state") == "ready"
        return not analyzing and not (job.get("phase") == "prepare" and has_stream) and (
            job.get("current") or not job.get("playlist_import") and job.get("priority", 20) == 0)

    def run_analysis(job):
        resources.yield_to_requests(job["cancel"].is_set)
        with resources.track("analysis"):
            analyze_job(job)

    return SimpleNamespace(analyzing_job=analyzing_job, background_cap=background_cap, foreground=foreground, run_analysis=run_analysis, settle=settle, work=work, work_priority=work_priority)
