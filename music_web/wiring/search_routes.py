"""Routes and helpers moved out of create_app. Dependencies arrive in `ctx`, so every body keeps its original names."""
from types import SimpleNamespace
import re, threading, time
from types import SimpleNamespace
from flask import g, jsonify, session
from ..playlist import online_playlists
from ..playlist.playlists import PlaylistError
from ..library import audio_quality
from .. import feedback
from ..library.review_confidence import recording_labels
from ..resources import background_activity, lower_background_priority
from ..listening import similar_songs
from ..listening import radio
from .app_text import STEP_TEXT, HTTP_TEXT
from .app_errors import ApiError


def register(app, ctx):
    allow, artist_song_cache, body, cancel_acquisition, genre_labels, job_playback_stage, jobs, library_index_now, library_tracks_now, listener_identity, lock, log, match_playlist_recording, meta, new_job, playback_diagnostics, promote_job, resources, saved_source, search_cache, searches, selections, session_lock, sessions, start, ws = ctx.allow, ctx.artist_song_cache, ctx.body, ctx.cancel_acquisition, ctx.genre_labels, ctx.job_playback_stage, ctx.jobs, ctx.library_index_now, ctx.library_tracks_now, ctx.listener_identity, ctx.lock, ctx.log, ctx.match_playlist_recording, ctx.meta, ctx.new_job, ctx.playback_diagnostics, ctx.promote_job, ctx.resources, ctx.saved_source, ctx.search_cache, ctx.searches, ctx.selections, ctx.session_lock, ctx.sessions, ctx.start, ctx.ws

    @app.post("/api/artist-songs")
    def artist_songs():
        # An artist mix: the artist's own songs, including releases that are not in the library yet.
        data = body()
        artist = data.get("artist")
        if not isinstance(artist, str) or not 1 <= len(artist.strip()) <= 120 or any(ord(c) < 32 or ord(c) == 127 for c in artist):
            raise ApiError("Choose an artist.")
        artist = artist.strip()
        key = (g.user, artist.casefold())
        with lock:
            cached = artist_song_cache.get(key)
            if cached and time.time() - cached[0] < 3600:
                return jsonify(cached[1])
            if not allow("search:" + g.user, 40, 60):
                raise ApiError("Too many searches. Wait a minute.", 429)
        try:
            found = similar_songs.artist_page(artist, library_tracks_now()(), photo=True)
        except PlaylistError:
            return jsonify(results=[], photo="")
        except (OSError, ValueError) as error:
            log.warning("artist songs: Deezer failed (%s)", type(error).__name__)
            raise ApiError("Songs by this artist are unavailable right now.", 503)
        with lock:
            artist_song_cache[key] = (time.time(), found)
            while len(artist_song_cache) > 64:
                artist_song_cache.popitem(last=False)
        return jsonify(found)

    @app.post("/api/recommendations")
    def recommendations():
        data = body()
        artist = data.get("seed_artist", data.get("query", ""))
        title = data.get("seed_title", "")
        offset = data.get("offset", 0)
        if not isinstance(artist, str) or not 1 <= len(artist.strip()) <= 120 or any(ord(c) < 32 or ord(c) == 127 for c in artist):
            raise ApiError("Invalid recommendation artist.")
        if not isinstance(title, str) or len(title) > 300 or any(ord(c) < 32 or ord(c) == 127 for c in title):
            raise ApiError("Invalid recommendation song.")
        if type(offset) is not int or not 0 <= offset <= 48 or offset % 8:
            raise ApiError("Invalid recommendation page.")
        artist = radio.full_credit(artist)
        genre = genre_labels.get(radio.first_artist(artist))
        key = (g.user, True, artist.casefold(), title.casefold())
        with lock:
            cached = search_cache.get(key) if offset else None
        if cached and time.time() - cached[0] < 300:
            _, found, from_deezer = cached
        else:
            with lock:
                if not allow("search:" + g.user, 40, 60):
                    raise ApiError("Too many searches. Wait a minute.", 429)
            library = library_tracks_now()()
            try:
                found = similar_songs.suggestions(artist, title, library)
                from_deezer = bool(found)
            except PlaylistError:
                log.info("similar songs: Deezer has no radio for this seed; using the library")
                found = []
                from_deezer = False
            except (OSError, ValueError) as error:
                log.warning("similar songs: Deezer failed (%s); using the library", type(error).__name__)
                from_deezer = False
                found = radio.related_library(artist, genre, library)
                if not found:
                    raise ApiError("Similar songs are unavailable right now. Try again later or add songs from your library.", 503)
            if not found:
                found = radio.related_library(artist, genre, library)
            found = list({row["id"]: row for row in found}.values())
            if found:
                with lock:
                    search_cache[key] = (time.time(), found, from_deezer)
                    while len(search_cache) > 32:
                        search_cache.popitem(last=False)
        results = found[offset:offset + 8]
        return jsonify(results=results, next_offset=offset + 8 if offset + 8 < len(found) else None,
                       seed_genre=genre, from_deezer=from_deezer, state="ready" if results else "empty",
                       message="" if results else "No similar songs found. Try another song.")

    @app.post("/api/recommendations/match")
    def match_recommendation():
        identifier = body().get("id")
        if not isinstance(identifier, str) or not re.fullmatch(r"deezer:[0-9]{1,15}|spotify:[A-Za-z0-9]{22}", identifier):
            raise ApiError("Invalid online song.")
        with lock:
            if not allow("match-recommendation:" + g.user, 40, 60):
                raise ApiError("Too many recordings requested. Wait a minute.", 429)
        try:
            track = online_playlists.spotify_song(identifier) if identifier.startswith("spotify:") else similar_songs.recording(identifier)
            row = match_playlist_recording(g.user, track, lambda _: None)
        except PlaylistError:
            raise ApiError("This song is unavailable. Choose another song.", 404)
        except (OSError, ValueError, app.intake.IntakeError):
            raise ApiError("The recording could not be checked. Try again later.", 503)
        if row is None:
            raise ApiError("No reliable recording was found. Choose another song.", 404)
        return jsonify(row)

    @app.post("/api/search")
    def search():
        data = body()
        q = data.get("query")
        offset = data.get("offset", 0)
        if type(offset) is not int or offset < 0 or offset >= 3000 or offset % 30 not in (0, 8, 16, 24):
            raise ApiError("Invalid search page.")
        include_long = data.get("include_long", False)
        if type(include_long) is not bool:
            raise ApiError("Invalid long-mix filter.")
        search_key = (g.user, False)
        q = q.strip() if isinstance(q, str) else ""
        if not 1 <= len(q) <= 200 or any(ord(c) < 32 or ord(c) == 127 for c in q):
            raise ApiError("Enter 1 to 200 characters to search.")
        block = offset // 30 * 30
        page_offset = offset - block
        def page(found, complete=True):
            full = len(found) >= 30
            found = [r for r in found if include_long or not isinstance(r.get("duration"), (int, float)) or r["duration"] < 1800]
            next_page = offset + 8 if page_offset + 8 < len(found) else block + 30 if full and block + 30 < 3000 else None
            results = [{k: r.get(k) for k in ("id", "url", "title", "channel", "duration", "kind")} for r in found[page_offset:page_offset + 8]]
            for track in results:
                track["title"], track["channel"] = recording_labels({**track, "kind": "youtube"})
            audio_quality.search_quality(results, library_index_now(), ws, app.intake)
            if offset == 0 and results:
                ids = [row["id"] for row in results]
                warm_metadata = app.intake.warm_metadata

                def warm():
                    lower_background_priority()
                    app.intake.CONTROL.background = True
                    remaining = 2
                    for vid in ids:
                        if not isinstance(vid, str) or not app.intake.VID_RE.fullmatch(vid):
                            continue
                        try:
                            if saved_source(vid):
                                continue
                        except Exception as e:
                            log.info("Search warm-up library check failed: %s", type(e).__name__)
                            continue
                        warm_metadata(vid)
                        remaining -= 1
                        if not remaining:
                            break

                try:
                    threading.Thread(target=warm, daemon=True, name="search-metadata-warm").start()
                except RuntimeError as e:
                    log.info("Search warm-up could not start: %s", type(e).__name__)
            return jsonify(results=results, next_offset=next_page, complete=complete)
        cache_key = (g.user, False, q.casefold(), block)
        with lock:
            previous = searches.get(search_key)
            cached = search_cache.get(cache_key)
            cached = cached and time.time() - cached[0] < 300
            same = previous and previous[0] == cache_key and not previous[1].is_set()
            if previous and not (cached and same):
                previous[1].set()
            if background_activity():
                cancel = threading.Event()
            else:
                cancel = resources.begin_search(search_key)
                g.search_presence = (search_key, cancel)
            cached_page = search_cache[cache_key] if cached and (same or search_cache[cache_key][2]) else None
            if cached_page is None:
                searches[search_key] = (cache_key, cancel)
                if not allow("search:" + g.user, 40, 60):
                    raise ApiError("Too many searches. Wait a minute.", 429)
                for job in jobs.values():
                    if not job.get("playlist_import") and not job.get("library_addition") and not block and job["owner"] == g.user and job.get("search_preview") and not job.get("current") and job["state"] in ("queued", "running"):
                        cancel_acquisition(job)
                        if job["state"] == "queued":
                            job.update(state="cancelled", message="Cancelled")
        if cached_page is not None:
            _, found, complete = cached_page
            return page(found, complete)
        app.intake.CONTROL.cancel = cancel
        try:
            for attempt in range(3):
                if cancel.is_set():
                    raise ApiError("A newer search replaced this request.", 409)
                try:
                    result = app.intake.cmd_search(SimpleNamespace(query=q, limit=30, offset=block, main_only=True))
                    found = result["results"]
                    complete = result.get("complete", True)
                    break
                except app.intake.IntakeError as e:
                    if cancel.is_set():
                        raise ApiError("A newer search replaced this request.", 409)
                    transient = re.search(r"http(?:\s+error)?\s*[:=]?\s*(?:403|429|5\d\d)\b|timed?\s*out|timeout|unable to download api page", str(e), re.I)
                    if not transient:
                        raise
                    if attempt == 2:
                        raise ApiError("YouTube is limiting searches right now. Try again in a moment.", 503)
                    if cancel.wait((1.5, 4)[attempt]):
                        raise ApiError("A newer search replaced this request.", 409)
        except ApiError:
            raise
        except Exception as e:
            log.warning("search failed: %s", type(e).__name__)
            raise ApiError("Search failed. Try again later.", 502)
        finally:
            app.intake.CONTROL.cancel = None
        with lock:
            if cancel.is_set():
                raise ApiError("A newer search replaced this request.", 409)
            selected = selections.setdefault(g.user, {})
            selected.update({r["id"]: r for r in found})
            selections[g.user] = dict(list(selected.items())[-100:])
            search_cache[cache_key] = (time.time(), found, complete)
            while len(search_cache) > 32:
                search_cache.popitem(last=False)
        if not complete:
            owner = g.user
            def enrich():
                if cancel.is_set():
                    return
                app.intake.CONTROL.cancel = cancel
                deadline = time.monotonic() + 120
                def budget():
                    if time.monotonic() >= deadline:
                        raise app.intake.IntakeError("search enrichment timed out")
                app.intake.CONTROL.budget = budget
                try:
                    final = app.intake.cmd_search(SimpleNamespace(query=q, limit=30, offset=block,
                        main_only=False, youtube_caller="search", youtube_background=True))["results"]
                except Exception as e:
                    log.warning("search enrichment failed: %s", type(e).__name__)
                    final = found
                finally:
                    app.intake.CONTROL.cancel = None
                    app.intake.CONTROL.budget = None
                with lock:
                    current = search_cache.get(cache_key)
                    if current and current[1] is found and not cancel.is_set():
                        search_cache[cache_key] = (current[0], final, True)
                        selected = selections.setdefault(owner, {})
                        selected.update({r["id"]: r for r in final})
                        selections[owner] = dict(list(selected.items())[-100:])
            threading.Thread(target=enrich, daemon=True, name="search-enrichment").start()
        return page(found, complete)

    def fetch_metadata(d, vid):
        if any(k in d for k in ("artist", "album", "track")):
            return meta(d)
        result = selections.get(g.user, {}).get(vid, d)
        artist, title = result.get("channel") or "YouTube", result.get("title") or vid
        if not isinstance(artist, str) or not isinstance(title, str):
            raise ApiError("Invalid track details.")
        return meta({"artist": artist.removesuffix(" - Topic")[:120],
                     "album": "Selected recordings", "title": title[:120]})

    def generation(d, kind):
        value = d.get("generation")
        if value is None:
            return
        if type(value) is not int or not 0 <= value <= 2**53 - 1:
            raise ApiError("Invalid request sequence.")
        # Register newer requests through the same lock that guards job mutation.
        with lock, session_lock:
            record = sessions.get(session.get("sid"))
            if not record or record["expiry"] <= time.time():
                raise ApiError(HTTP_TEXT[401], 401)
            generations = record.setdefault("generations", {})
            if value < generations.get(kind, 0):
                raise ApiError("A newer selection replaced this request.", 409)
            generations[kind] = value

    @app.post("/api/jobs")
    def create_fetch():
        d = body()
        prefetch = d.get("prefetch", False)
        if type(prefetch) is not bool:
            raise ApiError("Invalid prefetch request.")
        if not prefetch:
            generation(d, "listen")
        action = d.get("play_action")
        if action is not None and not playback_diagnostics.valid(action):
            raise ApiError("Invalid playback action.")
        try:
            vid = app.intake.video_id(d.get("url") if isinstance(d.get("url"), str) and len(d["url"]) <= 200 else "")
        except app.intake.IntakeError:
            raise ApiError("Enter one YouTube video link.")
        m = fetch_metadata(d, vid)
        feedback.note(song=m.get("title"), artist=m.get("artist"), video=vid, prefetch=prefetch)
        allowed = d.get("allow_new") is not False or saved_source(vid)
        explicit = any(k in d for k in ("artist", "album", "track"))
        with lock:
            if not prefetch:
                generation(d, "listen")
            if not allowed:
                raise ApiError("Enable Allow new music downloads and discovery to listen to this recording.", 403)
            if not prefetch and (action is not None or not background_activity()):
                resources.presence(listener_identity(), "listening")
            job = new_job(g.user, "fetch", m, vid, priority=10 if prefetch else 0, preserve_priority=prefetch)
            if action and not prefetch:
                job["play_action"] = action
                playback_diagnostics.record(g.user, action, "job_accepted", begin=True)
                if job["preview_state"] == "ready":
                    job_playback_stage(job, "preview_ready")
                    if job.get("windows_preview_ready"):
                        job_playback_stage(job, "windows_preview_ready")
                if job.get("source_ready"):
                    job_playback_stage(job, "source_ready")
            if explicit and job["meta"] != m:
                if job.get("committed") or job.get("metadata_locked"):
                    raise ApiError("Import has started. Track details can no longer be changed.", 409)
                job.update(meta=m, artist=m["artist"], title=m["title"])
            if explicit or "automatic_meta" not in job:
                job["automatic_meta"] = not explicit
            if job["state"] == "done" and job.get("item") and job["message"] == "Prepared":
                # Promotion reuses the validated complete original, never fetches it again.
                job.update(state="queued", message=STEP_TEXT["import"])
            if prefetch:
                job['background_requested'] = True
                return start(job, app.intake.WATCH + vid, None, m)
            promote_job(g.user, job)
            return start(job, app.intake.WATCH + vid, None, m)

    return SimpleNamespace(fetch_metadata=fetch_metadata, generation=generation)
