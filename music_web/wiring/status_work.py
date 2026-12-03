"""Routes and helpers moved out of create_app. Dependencies arrive in `ctx`, so every body keeps its original names."""
import shutil, time
from contextlib import nullcontext
from flask import jsonify
from ..wordgame import wordle
from ..worker_activity import stage_summary

from types import SimpleNamespace


def register(app, ctx):
    automatic_downloads, background_idle, catalogue_lock, catalogue_review, cfg, deezer_chart, family_mode, foreground, jobs, lib, listening_history, listening_stats, lock, metadata_lookup, playlist_preparation, profile_store, resources, songs_added, source_scan, word_puzzles_now, worker_snapshot = ctx.automatic_downloads, ctx.background_idle, ctx.catalogue_lock, ctx.catalogue_review, ctx.cfg, ctx.deezer_chart, ctx.family_mode, ctx.foreground, ctx.jobs, ctx.lib, ctx.listening_history, ctx.listening_stats, ctx.lock, ctx.metadata_lookup, ctx.playlist_preparation, ctx.profile_store, ctx.resources, ctx.songs_added, ctx.source_scan, ctx.word_puzzles_now, ctx.worker_snapshot

    def build_server_work(leaderboard=False):
        profiles = profile_store.list() if family_mode else [dict(id=u, name=u) for u in cfg["ALLOWED_USERS"]]
        names = {p["id"]: p["name"] for p in profiles}
        chart = deezer_chart.snapshot() if leaderboard and family_mode else {}
        wrapped_year = listening_history.utc().year if leaderboard and family_mode else None
        additions = songs_added(wrapped_year) if wrapped_year is not None else {}
        with catalogue_lock if leaderboard else nullcontext():
            preferences = profile_store.read()['preferences'] if family_mode else {}
            enabled = [p for p in profiles if not preferences.get(p['id'], {}).get('listening_history_paused')]
            result = listening_stats.snapshot(enabled if leaderboard else profiles,
                                              profile_store.subscription_history() if family_mode else None,
                                              hidden={p['id'] for p in profiles if p not in enabled})
            if wrapped_year is not None:
                result['wrapped_year'] = wrapped_year
                for row in result['profiles']:
                    wrapped = listening_history.wrapped(row['id'], wrapped_year, chart)
                    row['wrapped'] = dict(wrapped, songs_added=additions.get(row['id'], 0))
        if leaderboard:
            if word_puzzles_now() is not None:
                result['wordle'] = word_puzzles_now().standings(wordle.current_day(), profiles)
            return jsonify(result)
        disk = shutil.disk_usage(lib)
        with lock:
            now = time.time()
            deferred_fetches = 0
            if app.intake.YOUTUBE.until <= time.monotonic():
                deferred_fetches = sum(1 for j in jobs.values() if j['state'] == 'queued' and j.get('url')
                    and not foreground(j) and j.get('retry_at', 0) > now and not j['cancel'].is_set())
            result.update(catalogue_paused=not background_idle(), storage_total_bytes=disk.total, storage_free_bytes=disk.free,
                jobs=[dict(title=j["title"], owner=j["owner"], user=names.get(j["owner"], j["owner"]),
                           kind="listening" if j.get("current") else "upload" if j.get("read_local_tags") else "recording",
                           phase="Waiting for background slot" if j["state"] == "queued" and j.get("playlist_import") and not background_idle() else ("Preparing finished audio" if j.get("phase") == "prepare" else j.get("message", j.get("phase", ""))),
                           state=j["state"], download_bytes=j.get("download_bytes", 0), download_total_bytes=j.get("download_total_bytes"))
                      for j in jobs.values() if j["state"] in ("queued", "running") and (not j.get("playlist_id") or j.get("current"))])
        result["jobs"] += [{**row, "user": names.get(row["owner"],row["owner"])} for row in playlist_preparation.work()]
        tagging = catalogue_review.progress() if metadata_lookup else None
        if tagging:
            paused = not background_idle()
            result["jobs"].append(dict(title="Song tagging", owner="", user="", kind="tagging", state="queued" if paused else "running",
                phase="Paused while a song is prepared" if paused else "Looking up tags on MusicBrainz",
                processed=tagging["processed"], total=tagging["total"], remaining=tagging["remaining"],
                current_title=tagging["current_title"], download_bytes=0, download_total_bytes=None))
        result['workers'] = worker_snapshot(names, tagging, result['jobs'])
        result['worker_stages'] = stage_summary(resources, deferred_fetches)
        result['catalogue_workers'] = dict(metadata=metadata_lookup,
            source_scan=source_scan, source_auto_replace=catalogue_review.source_automation,
            automatic_attempts_per_hour=catalogue_review.automatic_limit, playlist_matching=automatic_downloads)
        with lock:
            result['playlist_backlog'] = dict(playlist_preparation.backlog_counts)
        return jsonify(result)

    return SimpleNamespace(build_server_work=build_server_work)
