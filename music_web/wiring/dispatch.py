"""Routes and helpers moved out of create_app. Dependencies arrive in `ctx`, so every body keeps its original names."""
from types import SimpleNamespace
import logging, shutil, threading, time
from concurrent.futures import ThreadPoolExecutor
from contextlib import suppress
from flask import jsonify
from ..resources import runtime_capacity, lower_background_priority


def register(app, ctx):
    acquisition_slots, analyzing_job_now, automatic_downloads, background_cap_now, background_workers, backlog_wake, dispatch_wake, foreground_now, idle_acquisitions, job_changed, jobs, lock, log, playback_devices, playlist_preparation_now, public, resources, run_analysis_now, settle_now, transfers, work_now, work_priority_now, workers, ws = ctx.acquisition_slots, ctx.analyzing_job_now, ctx.automatic_downloads, ctx.background_cap_now, ctx.background_workers, ctx.backlog_wake, ctx.dispatch_wake, ctx.foreground_now, ctx.idle_acquisitions, ctx.job_changed, ctx.jobs, ctx.lock, ctx.log, ctx.playback_devices, ctx.playlist_preparation_now, ctx.public, ctx.resources, ctx.run_analysis_now, ctx.settle_now, ctx.transfers, ctx.work_now, ctx.work_priority_now, ctx.workers, ctx.ws

    def resource_queue():
        with lock:
            active = [slot for slot in acquisition_slots if slot]
            sources = {j.get("source_id") for j, analyzing in active if not analyzing and j.get("source_id")}
            background = sum(not foreground_now()(j, analyzing) for j, analyzing in active)
            used = len(active)
            cap = background_cap_now()()
            ordered = sorted(jobs.values(), key=lambda j: (
                work_priority_now()(j, j["state"] == "done"), j["priority"], j["created"]))
            for job in ordered:
                analyzing = job["state"] == "done" and job.get("analysis_state") == "pending" and not job.get("analyzing")
                if job["cancel"].is_set() or (job["state"] != "queued" and not analyzing):
                    continue
                source = job.get("source_id")
                is_foreground = bool(foreground_now()(job, analyzing))
                if job.get('pending_persistence'):
                    reason = 'saving queue'
                elif source in sources:
                    reason = "same source"
                elif not is_foreground and not analyzing and job.get("url") and app.intake.YOUTUBE.until > time.monotonic():
                    reason = "YouTube cooldown"
                elif not is_foreground and background >= cap:
                    reason = "presence or background capacity"
                elif used >= (len(acquisition_slots) if is_foreground else workers):
                    reason = "acquisition capacity"
                else:
                    reason = "dispatch"
                    used += 1
                    background += not is_foreground
                    if source and not analyzing:
                        sources.add(source)
                stage = "analysis" if analyzing else "fetch" if job.get("url") else "import"
                yield stage, reason, job.get("analysis_queued_at" if analyzing else "queued_at", time.monotonic())
                if stage == "fetch":
                    yield "preview", reason, job["queued_at"]

    def resource_metrics():
        with playback_devices.lock:
            now = playback_devices.clock()
            online = sum(now - d["at"] <= playback_devices.ONLINE_SECONDS for d in playback_devices.devices.values())
        with transfers.transfer_condition:
            active = transfers.active
        with transfers.condition:
            reserved = transfers.reserved
        with lock:
            acquisitions = sum(slot is not None for slot in acquisition_slots)
        free = "unknown"
        with suppress(OSError):
            free = shutil.disk_usage(ws).free >> 20
        return dict(online=online, acquisition=f"{acquisitions}/{len(acquisition_slots)}",
                    acquisition_background_cap=background_cap_now()(),
                    transfer=f"{active}/{transfers.idle_capacity}", scratch_reserved_MiB=reserved >> 20,
                    scratch_free_MiB=free, rss_MiB=runtime_capacity(rss_only=True),
                    youtube_cooldown_s=max(0, round(app.intake.YOUTUBE.until - time.monotonic())),
                    **playlist_preparation_now().backlog_counts)

    logging.getLogger("music_web.resources").info("resource capacity %s acquisition=%d background=%d transfer=%d",
                                                runtime_capacity(), workers, background_workers, transfers.capacity)

    def drain():
        with ThreadPoolExecutor(max_workers=len(acquisition_slots), thread_name_prefix="music-acquire") as pool, \
                ThreadPoolExecutor(max_workers=len(acquisition_slots), thread_name_prefix="music-analysis",
                                   initializer=lower_background_priority) as analysis_pool:
            active, last_served = {}, {}
            dispatch_number = 0
            while True:
                dispatch_wake.clear()
                for future in list(active):
                    if not future.done():
                        continue
                    with lock:
                        job, analyzing, slot = active.pop(future)
                        acquisition_slots[slot] = None
                        if automatic_downloads:
                            backlog_wake.set()
                    if future.exception() is not None:
                        log.warning("job %s worker failed: %s", job["id"], type(future.exception()).__name__)
                        if analyzing:
                            with lock:
                                job.update(analysis_state="done", analyzing=False)
                        else:
                            # Terminal queue persistence must not run inside the scheduler lock.
                            settle_now()(job, "error", "Recording preparation failed.")
                with lock, resources.condition:
                    # Optional beat analysis reads a published recording and owns
                    # its own WAV; it must not delay another listener's playback.
                    sources = {job.get("source_id") for job, analyzing, _ in active.values()
                               if job.get("source_id") and not analyzing}
                    requested = {j.get("source_id") for j in jobs.values() if j["state"] == "queued"
                                 and not j["cancel"].is_set() and foreground_now()(j)}
                    for job, analyzing, _ in active.values():
                        if not analyzing:
                            job["shared_foreground"] = bool(job.get("source_id") and job["source_id"] in requested)
                    resources.condition.notify_all()
                    background = sum(analyzing_job_now()(job) for job, _, _ in active.values())
                    extra = any(not foreground_now()(j, a) for j, a, _ in active.values())
                    pending = [(j, False) for j in jobs.values() if j["state"] == "queued"
                               and not j.get('pending_persistence') and not j["cancel"].is_set() and j.get("source_id") not in sources]
                    pending += [(j, True) for j in jobs.values() if j["state"] == "done"
                                and j.get("analysis_state") == "pending" and not j.get("analyzing")
                                and not j["cancel"].is_set() and j.get("source_id") not in sources]
                    now = time.monotonic()
                    cooldown = app.intake.YOUTUBE.until - now
                    wall_now = time.time()
                    cap = background_cap_now()()
                    wait_times = []
                    if len(active) < workers and background < idle_acquisitions:
                        if any(not foreground_now()(j, a) for j, a in pending) and cap <= background:
                            delay = resources.background_delay(background + 1)
                            if delay is not None:
                                wait_times.append(delay)
                        elif cooldown > 0 and any(not foreground_now()(j, a) and not a and j.get("url") for j, a in pending):
                            wait_times.append(cooldown)
                        elif cap > background and cooldown <= 0:
                            wait_times.extend(j["retry_at"] - wall_now for j, a in pending
                                              if not foreground_now()(j, a) and j.get("retry_at", 0) > wall_now)
                    pending = [(j, a) for j, a in pending
                               if (foreground_now()(j, a) and len(active) < len(acquisition_slots)
                                   or (not foreground_now()(j, a) and len(active) < workers and background < cap
                                       and (cooldown <= 0 or a or not j.get("url"))
                                       and (a or j.get("retry_at", 0) <= wall_now)))]
                    if pending:
                        job, analyzing = min(pending, key=lambda pair: (
                            work_priority_now()(*pair),
                            pair[0]["priority"] + (20 if pair[1] else 0),
                            last_served.get((pair[0]["priority"] + (20 if pair[1] else 0), pair[0]["owner"], pair[0].get("playlist_id")), -1),
                            pair[0]["created"]))
                        dispatch_number += 1
                        last_served[(job["priority"] + (20 if analyzing else 0), job["owner"], job.get("playlist_id"))] = dispatch_number
                        if analyzing:
                            job["analyzing"] = True
                            future = analysis_pool.submit(run_analysis_now(), job)
                        else:
                            job["state"] = "running"
                            job_changed.notify_all()
                            future = pool.submit(work_now(), job, job.get("url"), job.get("tmp"), job["meta"])
                        slot = acquisition_slots.index(None)
                        acquisition_slots[slot] = (job, analyzing)
                        active[future] = (job, analyzing, slot)
                        future.add_done_callback(lambda _: dispatch_wake.set())
                        continue
                    if not active and not any(not j["cancel"].is_set() and
                            (j["state"] == "queued" or j.get("analysis_state") == "pending") for j in jobs.values()):
                        app.extensions["music"].worker = None
                        return
                dispatch_wake.wait(min(wait_times, default=None))

    def wake_dispatch():
        with lock:
            resources.wake()
            thread = app.extensions["music"].__dict__.get("worker")
            if not thread or not thread.is_alive():
                thread = threading.Thread(target=drain, daemon=True)
                app.extensions["music"].worker = thread
                thread.start()
            dispatch_wake.set()

    def enqueue_acquisition(job, url, tmp):
        with lock:
            if "url" not in job:
                job.update(url=url, tmp=tmp, state="queued", queued_at=time.monotonic())
            wake_dispatch()

    def start(job, url, tmp, m):
        enqueue_acquisition(job, url, tmp)
        return jsonify(job=public(job)), 202

    return SimpleNamespace(enqueue_acquisition=enqueue_acquisition, resource_metrics=resource_metrics, resource_queue=resource_queue, start=start, wake_dispatch=wake_dispatch)
