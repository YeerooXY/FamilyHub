"""Library index worker, moved out of create_app."""
import json, os, threading, time
from contextlib import suppress
from ..state import state_path
from ..library.catalogue_review import lookup as lookup_catalogue_metadata
from ..resources import background_request, lower_background_priority


def start(app, ctx):
    library_index_now = ctx.library_index_now
    acquisition_slots, allowed, automatic_activity, automatic_downloads, background_cap, background_idle, backlog_wake, catalogue_review, cfg, family_mode, idle_acquisitions, jobs, library_record, library_tracks, lock, log, metadata_lookup, playlist_preparation, profile_store, queue_playlist_recording, resources, saved_source = ctx.acquisition_slots, ctx.allowed, ctx.automatic_activity, ctx.automatic_downloads, ctx.background_cap, ctx.background_idle, ctx.backlog_wake, ctx.catalogue_review, ctx.cfg, ctx.family_mode, ctx.idle_acquisitions, ctx.jobs, ctx.library_record, ctx.library_tracks, ctx.lock, ctx.log, ctx.metadata_lookup, ctx.playlist_preparation, ctx.profile_store, ctx.queue_playlist_recording, ctx.resources, ctx.saved_source
    if automatic_downloads or metadata_lookup:
        auto_stop = threading.Event()
        def backlog_can_start():
            active = sum(slot is not None for slot in acquisition_slots)
            queued = sum(j["state"] == "queued" and not j["cancel"].is_set() for j in jobs.values())
            return active + queued < background_cap() and app.intake.YOUTUBE.until <= time.monotonic()

        def backlog_delay():
            with lock:
                if not playlist_preparation.backlog_counts["backlog_pending"]:
                    return None
                active = sum(slot is not None for slot in acquisition_slots)
                needed = max(1, active + 1 if active >= background_cap() and active < idle_acquisitions else 1,
                             min(playlist_preparation.capacity, len(playlist_preparation.backlog_running) + 1))
                delay = resources.background_delay(needed)
                if delay is not None:
                    delay = max(delay, app.intake.YOUTUBE.until - time.monotonic())
                return delay if delay else None

        def resolve_backlog_recording(_owner, source):
            saved = saved_source(source)
            return library_record(saved)[0] if saved else None

        def automatic_playlists():
            lower_background_priority()
            next_scan = 0
            next_metadata = time.monotonic() + 30
            handback = float("inf")
            woke = True
            while not auto_stop.is_set():
                if woke:
                    backlog_wake.clear()
                now = time.monotonic()
                refresh = now >= next_scan
                started = False
                try:
                    if automatic_downloads and (woke or refresh or now >= handback):
                        owners = []
                        if refresh:
                            next_scan = now + 300
                            owners = [p["id"] for p in profile_store.list()] if family_mode else sorted(allowed)
                        with automatic_activity.track("Family library"):
                            started = playlist_preparation.sweep(owners, backlog_can_start, queue_playlist_recording,
                                                                 resolve_backlog_recording, refresh=refresh)
                        if any(playlist_preparation.backlog_counts.values()):
                            resources.wake()
                        delay = backlog_delay()
                        handback = time.monotonic() + delay if delay else float("inf")
                    if metadata_lookup and now >= next_metadata:
                        next_metadata = now + 30
                        if background_idle():
                            with automatic_activity.track("Family library"):
                                library_tracks(keep_going=background_idle)
                                catalogue_review.flush()
                except Exception as error:
                    log.warning("playlist backlog or metadata check failed: %s", type(error).__name__)
                    started = False
                    handback = float("inf")
                if started:
                    woke = True
                    continue
                deadline = min(next_scan if automatic_downloads else float("inf"), handback,
                               next_metadata if metadata_lookup else float("inf"))
                woke = backlog_wake.wait(max(0, deadline - time.monotonic()))
        def apply_metadata_votes():
            # scripts/metadata-ai-vote.py drops model votes here; they are applied once and removed.
            inbox = state_path(cfg, ".metadata-votes.json")
            if not os.path.exists(inbox): return
            try:
                with open(inbox, encoding="utf-8") as handle: data = json.loads(handle.read(4 << 20))
                catalogue_review.apply_votes(data.get("votes", []), str(data.get("label", "AI vote"))[:80], suggest_only=True)
            except (OSError, ValueError, AttributeError) as error:
                log.warning("metadata votes: %s", type(error).__name__)
            with suppress(OSError): os.remove(inbox)
        def tag_songs():
            background_request.set(True)
            # One tagger works continuously while nobody needs a song prepared. MusicBrainz allows
            # about one request a second per server, so more taggers would only get it blocked.
            while not auto_stop.is_set():
                try:
                    if not background_idle(): auto_stop.wait(30); continue
                    apply_metadata_votes()
                    updated = {}

                    def resolve(row):
                        updated[row['id']] = ()
                        return lookup_catalogue_metadata(row)

                    processed = catalogue_review.process_one(background_idle, resolver=resolve)
                    if library_index_now() is not None and updated:
                        library_index_now().update(updated)
                    if not processed: auto_stop.wait(30)
                except Exception as error:
                    log.warning("song tagging: %s", type(error).__name__); auto_stop.wait(30)
        if metadata_lookup:
            threading.Thread(target=tag_songs,name="song-tagging",daemon=True).start()
        auto_thread = threading.Thread(target=automatic_playlists,name="playlist-idle-queue",daemon=True)
        app.extensions["music"].auto_playlist_stop = auto_stop
        app.extensions["music"].auto_playlist_thread = auto_thread
        auto_thread.start()
