"""Playlist link, import, preparation and recording-choice routes."""
from types import SimpleNamespace

from flask import g, jsonify, request

from .. import feedback
from . import link_playlists, playlist_lossless
from .playlists import PlaylistError, rank_matches


def register(app, cfg, ApiError, STEP_TEXT, allow, body, catalogue_lock, family_mode, job_changed, playlist_preparation,
             playlist_store, editable_playlist_owner, saved_source, library_record, visible_playlist,
             matching_search, fetch_metadata, new_job, start):
    @app.get("/api/playlists/link-name")
    def playlist_link_name():
        url = request.args.get("url", "")
        if not 1 <= len(url) <= 2048: raise ApiError("Paste a playlist link.")
        if not allow("link-name:" + g.user, 30, 60): raise ApiError("Wait a moment before checking another link.", 429)
        try: provider, name = link_playlists.link_name(url, intake=app.intake)
        except PlaylistError as error: raise ApiError(str(error))
        return jsonify(provider=provider, name=name)

    @app.post("/api/playlists/<pid>/import")
    def import_playlist_background(pid):
        data = body()
        if "append" in data and type(data["append"]) is not bool:
            raise ApiError("Append must be true or false.")
        provider, url = data.get("provider"), data.get("url")
        # The app may send the site it detected; the server checks the link itself.
        if isinstance(url, str) and provider in (None, "auto"): provider = link_playlists.detect(url)
        if provider not in link_playlists.SOURCES or not isinstance(url, str) or not 1 <= len(url) <= 2048:
            raise ApiError("Paste a public Spotify, YouTube, SoundCloud or Deezer playlist link.")
        if link_playlists.detect(url) != provider:
            raise ApiError("This link does not match the chosen site.")
        feedback.note(provider=provider, playlist=pid, append=bool(data.get("append")))
        if data.get("download") not in (None, True, False):
            raise ApiError("Download must be true or false.")
        name = data.get("name")
        if name is not None and (not isinstance(name, str) or not 1 <= len(name.strip()) <= 200 or any(ord(c) < 32 for c in name)):
            raise ApiError("Enter a playlist name up to 200 characters.")
        if provider == "spotify":
            from .playlists import spotify_source
            spotify_source(url)
        if provider == "soundcloud": link_playlists.soundcloud_link(url)
        if provider == "deezer": link_playlists.deezer_link(url)
        if not allow("playlist-import:" + g.user, 10, 60):
            raise ApiError("Wait a minute before importing another playlist.", 429)
        try:
            with catalogue_lock:
                owner = editable_playlist_owner(pid, data)
                status = playlist_preparation.begin_import(owner, pid, data.get("revision"), provider, url, data.get("download", True) is not False, name.strip() if name else None, append=data.get("append", False), actor=g.user)
        except ValueError as error: raise ApiError(str(error), 409)
        return jsonify(status), 202

    @app.route("/api/playlists/<pid>/prepare", methods=["GET", "POST", "DELETE"])
    def prepare_playlist(pid):
        try:
            data = body() if request.method != "GET" else {}
            with catalogue_lock:
                if request.method == "GET" and request.args.get("follow") == "1":
                    owner = request.args.get("owner_id", g.user)
                    playlist = playlist_store.read(owner, pid)
                    if owner != g.user and not (family_mode and (playlist.get("shared") is True
                            or g.user in playlist.get("co_authors", []) or g.user in cfg["ADMIN_USERS"])):
                        raise ApiError("This playlist is unavailable.", 403)
                    status = playlist_preparation.status(owner, pid)
                    return jsonify(state=status["state"], download_after_matching=status.get("download_after_matching", False))
                if request.method in ("GET", "DELETE") and family_mode and g.user in cfg["ADMIN_USERS"]:
                    # An admin can watch and stop any playlist's preparation, not only their own.
                    owner = data.get("owner_id", request.args.get("owner_id", g.user))
                    if not isinstance(owner, str): raise ApiError("Choose a valid playlist owner.")
                else: owner = editable_playlist_owner(pid, data)
                if request.method == "POST": status = playlist_preparation.start(owner, pid, data.get("mode", "download"), actor=g.user)
                elif request.method == "DELETE":
                    status = playlist_preparation.pause(owner, pid)
                    with job_changed:
                        job_changed.notify_all()
                else: status = playlist_preparation.status(owner, pid)
        except ValueError as error: raise ApiError(str(error), 409)
        return jsonify(status)

    @app.get("/api/playlists/<pid>/match")
    def playlist_candidates(pid):
        index = request.args.get("index", type=int)
        with catalogue_lock:
            owner = editable_playlist_owner(pid, {})
            playlist = playlist_store.read(owner, pid)
            if "revision" in request.args and request.args.get("revision", type=int) != playlist["revision"]:
                raise ApiError("This playlist changed. Reopen its recording choices.", 409)
            if type(index) is not int or not 0 <= index < len(playlist["tracks"]):
                raise ApiError("Invalid playlist entry.")
            track = dict(playlist["tracks"][index])
            candidates = []
            for candidate in track.get("candidates", []):
                candidate = dict(candidate)
                existing = saved_source(candidate.get("id"))
                candidate["saved"] = False
                if existing:
                    try:
                        library_record(existing)
                        candidate["saved"] = True
                    except ApiError as error:
                        if error.code != 503: raise
                candidates.append(candidate)
            track["candidates"] = candidates
        return jsonify(track=track, revision=playlist["revision"])

    @app.post("/api/playlists/<pid>/recording")
    def choose_playlist_recording(pid):
        data = body()
        with catalogue_lock:
            owner = editable_playlist_owner(pid, data)
            playlist = playlist_store.read(owner, pid)
            if playlist_preparation.is_active(owner, pid):
                raise ApiError("Pause playlist preparation before choosing a recording.", 409)
            if type(data.get("revision")) is not int or data["revision"] != playlist["revision"]:
                raise ApiError("This playlist changed. Reopen its recording choices.", 409)
            index, choice = data.get("index"), data.get("choice")
            if type(index) is not int or not 0 <= index < len(playlist["tracks"]):
                raise ApiError("Invalid playlist entry.")
            track = playlist["tracks"][index]
            candidates = track.get("candidates", [])
            if type(choice) is not int or not 0 <= choice < len(candidates):
                raise ApiError("Choose one of the listed recordings.")
            selected = dict(candidates[choice])
            source = app.intake.video_id(selected["url"])
            if selected.get("id") != source or data.get("source_id") != source:
                raise ApiError("The recording choices changed. Reopen them and choose again.", 409)
            state = "ready"
            existing = saved_source(source)
            if existing:
                try:
                    selected = library_record(existing)[0]
                    state = "saved"
                except ApiError as error:
                    if error.code != 503: raise
            track.update(source_id=source, match=selected, state=state)
            # A torrent row was chosen: this recording plays now, and its lossless album is requested once it is saved.
            finder = app.extensions["music"].lossless_finder
            if data.get("lossless") is True and finder is not None and str(track.get("album") or "").strip():
                track["lossless_wanted"] = {"by": g.user}
            else:
                track.pop("lossless_wanted", None)
            track.pop("job_id", None)
            track.pop("backlog_retry", None)
            track.pop("replacement_origins", None)
            playlist["revision"] += 1
            playlist_store.save(owner, playlist)
        if track.get("lossless_wanted") and getattr(finder, "wake", None): finder.wake()
        return jsonify(playlist=visible_playlist(playlist, owner))

    @app.get("/api/playlists/<pid>/torrents")
    def playlist_torrents(pid):
        """Album releases for one entry from the torrent search, shown under the YouTube recordings."""
        index = request.args.get("index", type=int)
        with catalogue_lock:
            owner = editable_playlist_owner(pid, {})
            playlist = playlist_store.read(owner, pid)
            if type(index) is not int or not 0 <= index < len(playlist["tracks"]):
                raise ApiError("Invalid playlist entry.")
            track = dict(playlist["tracks"][index])
        finder = app.extensions["music"].lossless_finder
        if finder is None or not str(track.get("album") or "").strip():
            return jsonify(releases=[])
        if not allow("playlist-torrents:" + g.user, 20, 60): raise ApiError("Too many searches. Wait a minute.", 429)
        try: releases = playlist_lossless.picks(finder.audio_picks, track.get("artist"), track.get("album"))
        except Exception: raise ApiError("Could not search for albums. Try again.", 502)
        return jsonify(releases=releases, album=track.get("album"))

    @app.post("/api/playlists/<pid>/match")
    def match_playlist_track(pid):
        data = body()
        index = data.get("index")
        with catalogue_lock:
            owner = editable_playlist_owner(pid, data)
            playlist = playlist_store.read(owner, pid)
            if playlist_preparation.is_active(owner, pid):
                raise ApiError("Pause playlist matching before choosing a recording.", 409)
            if "revision" in data and (type(data["revision"]) is not int or data["revision"] != playlist["revision"]):
                raise ApiError("This playlist changed. Reopen its recording choices.", 409)
            if type(index) is not int or not 0 <= index < len(playlist["tracks"]):
                raise ApiError("Invalid playlist entry.")
            if playlist["tracks"][index].pop("backlog_retry", None):
                playlist_store.save(owner, playlist)
        revision = playlist["revision"]
        track = playlist["tracks"][index]
        if not allow("search:" + g.user, 40, 60): raise ApiError("Search limit reached. Resume matching in a minute.", 429)
        # The replace page can send its own search text; otherwise the entry's artist and title are used.
        typed = data.get("query")
        if typed is not None and (type(typed) is not str or not 1 <= len(typed.strip()) <= 200):
            raise ApiError("Enter a search of up to 200 characters.")
        query = typed.strip() if typed else (track["artist"].split(",")[0] + " " + track["title"])[:200]
        def manual_search(args):
            return matching_search(args, background=False)
        try: found = manual_search(SimpleNamespace(query=query, limit=30, offset=0))["results"]
        except Exception: raise ApiError("Could not find recordings. Try again.", 502)
        candidates = rank_matches(track, found, search=manual_search)
        with catalogue_lock:
            owner = editable_playlist_owner(pid, data)
            playlist = playlist_store.read(owner, pid)
            if playlist["revision"] != revision:
                raise ApiError("This playlist changed. Refresh it before matching.", 409)
            playlist["tracks"][index]["candidates"] = candidates
            playlist["tracks"][index].pop("backlog_retry", None)
            if playlist["tracks"][index]["state"] == "unmatched": playlist["tracks"][index]["state"] = "ready"
            playlist_store.save(owner, playlist)
        return jsonify(track=playlist["tracks"][index])

    @app.post("/api/playlists/<pid>/download")
    def download_playlist_track(pid):
        data = body(); index, choice = data.get("index"), data.get("choice")
        with catalogue_lock:
            playlist = playlist_store.read(g.user, pid)
            if type(index) is not int or not 0 <= index < len(playlist["tracks"]): raise ApiError("Invalid playlist entry.")
            if playlist_preparation.is_active(g.user, pid):
                raise ApiError("Pause playlist preparation before choosing a recording.", 409)
            track = playlist["tracks"][index]
            if type(choice) is not int or not 0 <= choice < len(track["candidates"]): raise ApiError("Choose a recording first.")
            row = track["candidates"][choice]
            vid = app.intake.video_id(row["url"])
            m = fetch_metadata(row, vid)
            job = new_job(g.user, "fetch", m, vid, 20, True)
            job["playlist_import"] = True
            job['requested_download'] = True
            job.setdefault("automatic_meta", True)
            if job["state"] == "done" and job.get("item") and job["message"] == "Prepared": job.update(state="queued", message=STEP_TEXT["import"])
            track.update(source_id=vid, match=row, job_id=job["id"], state="queued")
            track.pop("backlog_retry", None)
            track.pop("replacement_origins", None)
            playlist_store.save(g.user, playlist)
        return start(job, app.intake.WATCH + vid, None, m)
