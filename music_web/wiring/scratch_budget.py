"""Routes and helpers moved out of create_app. Dependencies arrive in `ctx`, so every body keeps its original names."""
from types import SimpleNamespace
import shutil, time
from contextlib import suppress
from ..resources import lower_background_priority
from .app_settings import MAX_CACHE_BYTES, MIN_FREE_BYTES


def register(app, ctx):
    analyzing_job_now, budget_cache, budget_lock, cfg, index_stop_now, lib, scratch_size, ws = ctx.analyzing_job_now, ctx.budget_cache, ctx.budget_lock, ctx.cfg, ctx.index_stop_now, ctx.lib, ctx.scratch_size, ctx.ws

    def job_budget(job):
        app.intake.CONTROL.background = analyzing_job_now()(job)
        budget()

    def refresh_scratch():
        size = scratch_size(ws, lib, app.intake)
        with budget_lock:
            # Bytes downloaded while scanning are counted again on the next progress report.
            budget_cache.update(at=time.monotonic(), size=size)

    def budget():
        # Walking the workspace opens every song folder's manifest (thousands of seeks on the hard disk, 20 s or more
        # when it is busy). Only the first call and a background thread ever do it; a tapped song never waits for it.
        if not budget_cache["at"]:
            refresh_scratch()
        size = budget_cache["size"]
        # Reserve headroom for eight acquisitions between full workspace scans.
        if size > MAX_CACHE_BYTES - (256 << 20) or shutil.disk_usage(ws).free < MIN_FREE_BYTES:
            raise app.intake.IntakeError("scratch capacity exceeded")

    def scratch_scanner():
        lower_background_priority()
        while not index_stop_now().wait(cfg.get("SCRATCH_SCAN_SECONDS", 600)):
            with suppress(OSError):
                refresh_scratch()

    return SimpleNamespace(budget=budget, job_budget=job_budget, scratch_scanner=scratch_scanner)
