"""Routes and helpers moved out of create_app. Dependencies arrive in `ctx`, so every body keeps its original names."""
from types import SimpleNamespace
import re, secrets, urllib.error, urllib.parse, urllib.request
from flask import abort, g, jsonify, request, send_file
from ..playlist.playlists import PlaylistError, library_match_key, reuse_library_match
from .. import feedback
from ..playlist.playlist_artwork import ArtworkError
from ..playlist import playlist_edits
from ..listening import radio
from ..library import library_lite
from .app_errors import ApiError


def register(app, ctx):
    fetch_playlist, fetch_youtube_playlist = ctx.fetch_playlist, ctx.fetch_youtube_playlist
    allow, append_saved_entry, body, catalogue_lock, cfg, editable_playlist_owner, family_mode, genre_labels, jobs, library_tracks, playlist_artwork, playlist_preparation, playlist_store, profile_store, radio_sources, require_family, saved_source = ctx.allow, ctx.append_saved_entry, ctx.body, ctx.catalogue_lock, ctx.cfg, ctx.editable_playlist_owner, ctx.family_mode, ctx.genre_labels, ctx.jobs, ctx.library_tracks, ctx.playlist_artwork, ctx.playlist_preparation, ctx.playlist_store, ctx.profile_store, ctx.radio_sources, ctx.require_family, ctx.saved_source

    @app.errorhandler(ArtworkError)
    def playlist_artwork_error(error):
        return jsonify(error=str(error)), 400

    @app.errorhandler(PlaylistError)
    def playlist_error(error):
        return jsonify(error=str(error)), 400

    def visible_playlist(playlist, owner):
        playlist = dict(playlist)
        playlist["tracks"] = [{key: value for key, value in track.items() if key != "backlog_retry"}
                              for track in playlist["tracks"]]
        if re.fullmatch(r'[0-9a-f]{64}', playlist.get('cover_sha256', '')):
            playlist['cover_url'] = f"/api/playlists/{urllib.parse.quote(owner, safe='')}/{playlist['id']}/artwork/{playlist['cover_sha256']}.jpg"
        if not family_mode:
            return playlist
        profile = profile_store.get(owner)
        return {**playlist, "owner_id": owner, "owner_name": profile["name"],
                "can_edit": owner == g.user or g.user in playlist.get("co_authors", []), "can_manage_authors": owner == g.user, "can_delete": owner == g.user or g.user in cfg["ADMIN_USERS"], "shared": playlist.get("shared", False)}

    @app.get('/api/playlists/<owner>/<pid>/artwork/<digest>.jpg')
    def playlist_cover(owner, pid, digest):
        if not re.fullmatch(r'[0-9a-f]{64}', digest):
            abort(404)
        with catalogue_lock:
            playlist = playlist_store.read(owner, pid)
            if owner != g.user and not (family_mode and (playlist.get('shared') is True or g.user in playlist.get('co_authors', []) or g.user in cfg['ADMIN_USERS'])):
                abort(403)
            if playlist.get('cover_sha256') != digest:
                abort(404)
        return send_file(playlist_artwork.path(owner, pid, digest), mimetype='image/jpeg',
                         conditional=True, etag=digest, max_age=86400)

    @app.get("/api/playlists")
    def list_playlists():
        available = {}
        recordings = {row["id"]: row for row in library_tracks()}
        for recording in recordings.values():
            key = library_match_key(recording["title"], recording["channel"])
            available.setdefault(key, []).append(recording)
        with catalogue_lock:
            playlists = []
            owners = [g.user] + ([p["id"] for p in profile_store.list() if p["id"] != g.user] if family_mode else [])
            for owner in owners:
                for playlist in playlist_store.list(owner):
                    if owner != g.user and not (playlist.get("shared") is True
                            or g.user in playlist.get("co_authors", []) or g.user in cfg["ADMIN_USERS"]):
                        continue
                    changed = False
                    for track in playlist["tracks"]:
                        previous = dict(track)
                        source = track.get("source_id") or (track.get("match") or {}).get("id")
                        ready = recordings.get(source)
                        if ready and ready.get("preparing"):
                            ready = None  # Listed already, but not downloadable until its finished version exists.
                        if not source:
                            key = library_match_key(track["title"], track["artist"])
                            ready = reuse_library_match(track, available.get(key, []))
                        job = jobs.get(track.get("job_id"))
                        if ready:
                            track.update(source_id=ready["id"], match=ready, state="saved")
                            if source and track.get("spotify_uri", "") in ("", "library:" + source, "youtube:" + source):
                                track.update(title=ready["title"], artist=ready["channel"])
                            track.pop("backlog_retry", None)
                        elif job and job["owner"] == owner:
                            track["state"] = ("preparing" if job["state"] == "done"
                                              and (job.get("committed") or job.get("already_saved")) else job["state"])
                        elif source in recordings or source and saved_source(source):  # reading a listed song again takes long
                            track["state"] = "preparing"
                        elif track.get("state") in ("saved", "queued", "running"):
                            track["state"] = "ready" if source else "unmatched"
                        changed |= track != previous
                    if changed:
                        playlist_store.save(owner, playlist)
                    playlists.append(visible_playlist(playlist, owner))
        if request.args.get('lite') == '1':
            return jsonify(lite=True, playlists=[library_lite.lite_playlist(playlist, recordings) for playlist in playlists])
        return jsonify(playlists=playlists)

    @app.post("/api/playlists/spotify")
    @app.post("/api/playlists/youtube")
    def preview_spotify():
        if not allow("playlist-import:" + g.user, 10, 60):
            raise ApiError("Wait a minute before importing another playlist.", 429)
        data = body()
        target = data.get("target_id")
        if target is not None:
            with catalogue_lock:
                existing = playlist_store.read(g.user, target)
                if playlist_preparation.is_active(g.user, target):
                    raise ApiError("Wait for this playlist operation to finish.", 409)
                if existing["tracks"] or data.get("revision") != existing["revision"]:
                    raise ApiError("Import into an empty, unchanged playlist.", 409)
        playlist = (fetch_youtube_playlist(data.get("url"), app.intake) if request.path.endswith("/youtube")
                    else fetch_playlist(data.get("url")))
        with catalogue_lock:
            if target is not None:
                existing = playlist_store.read(g.user, target)
                if playlist_preparation.is_active(g.user, target):
                    raise ApiError("Wait for this playlist operation to finish.", 409)
                if existing["tracks"] or data.get("revision") != existing["revision"]:
                    raise ApiError("This playlist changed while importing. Try again.", 409)
                playlist["id"] = target
            if playlist_preparation.is_active(g.user, playlist["id"]):
                raise ApiError("Wait for this playlist operation to finish.", 409)
            playlist = playlist_store.import_playlist(g.user, playlist)
        return jsonify(playlist=visible_playlist(playlist, g.user))

    def playlist_name(value):
        if not isinstance(value, str) or not 1 <= len(value.strip()) <= 200 or any(ord(c) < 32 for c in value):
            raise ApiError("Enter a playlist name of 1 to 200 characters.")
        return value.strip()

    @app.post("/api/playlists")
    def create_playlist():
        name = playlist_name(body().get("name"))
        feedback.note(playlist_name=name)
        with catalogue_lock:
            if sum(not p.get("album_view") for p in playlist_store.list(g.user)) >= 100:
                raise ApiError("You can save up to 100 playlists.")
            pid = "".join(secrets.choice("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789") for _ in range(22))
            playlist = {"id": pid, "name": name, "revision": 1, "tracks": [], "notice": "", "url": "", "shared": True}
            playlist_store.save(g.user, playlist)
        return jsonify(playlist=visible_playlist(playlist, g.user)), 201

    @app.post("/api/radio")
    def start_radio():
        # "<song> Radio" or "<artist> Radio": a new playlist of similar songs that is matched
        # and downloaded like an imported playlist.
        data = body(4096)
        artist, title = data.get("artist"), data.get("title", "")
        if not isinstance(artist, str) or not isinstance(title, str): raise ApiError("Choose a song or an artist for the radio.")
        if not allow("radio:" + g.user, 10, 60): raise ApiError("Wait a minute before starting another radio.", 429)
        fallback = []
        try: url, name = radio.seed(artist, title)
        except (PlaylistError, OSError, ValueError) as error:
            app.logger.warning("radio seed failed: %s", type(error).__name__)
            fallback = radio.related_library(artist, genre_labels.get(artist), library_tracks())
            fallback = [t for t in fallback if radio._key(radio.clean_title(artist, t['title'])) != radio._key(radio.clean_title(artist, title))]
            if not fallback:
                raise ApiError("Radio could not find songs. Try another artist or choose songs from your library.",
                               404 if isinstance(error, PlaylistError) else 503)
            url, name = '', (radio.clean_title(artist, title) or artist) + ' Radio'
        with catalogue_lock:
            if sum(not p.get("album_view") for p in playlist_store.list(g.user)) >= 100:
                raise ApiError("You can save up to 100 playlists.")
            pid = "".join(secrets.choice("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789") for _ in range(22))
            playlist = {"id": pid, "name": name[:200], "revision": 1, "tracks": [], "notice": "", "url": "", "shared": True,
                        "description": "Songs like " + name.removesuffix(" Radio")[:180], "radio": True}
            if url:
                radio_sources[url] = artist, title
                while len(radio_sources) > 128:
                    radio_sources.popitem(last=False)
            playlist['tracks'] = [dict(title=t['title'], artist=t['channel'], duration=t['duration'],
                                       spotify_uri='library:' + t['id'], candidates=[],
                                       source_id=t['id'], state='saved', match=t) for t in fallback]
            playlist_store.save(g.user, playlist)
        try:
            if not fallback:
                playlist_preparation.begin_import(g.user, pid, 1, "radio", url, True, name[:200])
        except ValueError as error: raise ApiError(str(error), 409)
        return jsonify(playlist=visible_playlist(playlist_store.read(g.user, pid), g.user)), 201

    @app.route("/api/playlists/<pid>", methods=["PATCH", "DELETE"])
    def edit_playlist(pid):
        data = body(751024 if request.method == "PATCH" else 8192)
        owner = data.get("owner_id", g.user)
        prepared_cover = None
        details = data.get('details')
        image = details.get('cover_image') if isinstance(details, dict) else data.get('cover_image')
        if request.method == 'PATCH' and image is not None:
            with catalogue_lock:
                editable_playlist_owner(pid, data)
                if data.get('revision') != playlist_store.read(owner, pid)['revision']:
                    raise ApiError('This playlist changed. Refresh it before editing.', 409)
            # Encode before taking the transaction lock; revision is checked again below.
            prepared_cover = playlist_artwork.save(owner, pid, image)
        if request.method == "DELETE" and family_mode and owner != g.user and g.user not in cfg["ADMIN_USERS"]:
            raise ApiError("Only the owner or an admin can delete a playlist.", 403)
        with catalogue_lock:
            if family_mode: profile_store.get(owner)
            playlist = playlist_store.read(owner, pid)
            operation = set(data) - {"revision", "owner_id"}
            if owner != g.user:
                allowed = (request.method == "DELETE" and g.user in cfg["ADMIN_USERS"]) or (request.method == "PATCH" and g.user in playlist.get("co_authors", []) and operation not in ({"shared"}, {"co_authors"}))
                if not allowed:
                    raise ApiError("Only the owner or a co-author can edit this playlist.", 403)
            sharing_only = request.method == "PATCH" and operation in ({"shared"}, {"co_authors"})
            if request.method == "DELETE" and playlist_preparation.is_active(owner, pid):
                # Stop the preparation first; deleting under a running worker would corrupt its saves.
                playlist_preparation.pause(owner, pid)
                raise ApiError("Playlist preparation is stopping. Delete the playlist again in a moment.", 409)
            if playlist_preparation.is_active(owner, pid) and not sharing_only:
                raise ApiError("Pause playlist preparation before editing this playlist.", 409)
            if type(data.get("revision")) is not int or data["revision"] != playlist["revision"]:
                raise ApiError("This playlist changed. Refresh it before editing.", 409)
            if request.method == "DELETE":
                playlist_store.delete(owner, pid)
                return jsonify(deleted=True)
            operation = set(data) - {"revision", "owner_id"}
            tracks = playlist["tracks"]
            if operation and operation <= {"details", "tracks"}:
                if "details" in operation:
                    details = data["details"]
                    if not isinstance(details, dict) or not details or set(details) - {"name", "description", "shared", "cover_image"}:
                        raise ApiError("Choose valid playlist details.")
                    name = playlist_name(details.get("name", playlist["name"]))
                    description = details.get("description", playlist.get("description", ""))
                    if not isinstance(description, str) or len(description) > 2000 or any(ord(c) < 32 and c not in "\n\r\t" for c in description):
                        raise ApiError("Description can contain up to 2,000 characters.")
                    if "shared" in details:
                        if owner != g.user: raise ApiError("Only the owner can change sharing.", 403)
                        if type(details["shared"]) is not bool: raise ApiError("Shared must be true or false.")
                    if "cover_image" in details and prepared_cover is None:
                        raise ArtworkError('Choose a JPEG or PNG image.')
                    digest = prepared_cover
                    playlist.update(name=name, description=description)
                    if "shared" in details: playlist["shared"] = details["shared"]
                    if digest: playlist["cover_sha256"] = digest
                if "tracks" in operation:
                    try: playlist["tracks"] = playlist_edits.arrange(tracks, data["tracks"], g.user, saved_source, append_saved_entry)
                    except playlist_edits.EditError as error: raise ApiError(str(error))
            elif operation == {"name"}:
                playlist["name"] = playlist_name(data["name"])
            elif operation == {"cover_image"}:
                if prepared_cover is None:
                    raise ArtworkError('Choose a JPEG or PNG image.')
                playlist['cover_sha256'] = prepared_cover
            elif operation == {"co_authors"}:
                require_family()
                authors = data["co_authors"]
                if not isinstance(authors, list) or len(authors) > 100 or any(not isinstance(a, str) for a in authors):
                    raise ApiError("Choose valid co-authors.")
                for author in authors:
                    profile_store.get(author)
                playlist["co_authors"] = list(dict.fromkeys(a for a in authors if a != owner))
            elif operation == {"shared"}:
                require_family()
                if type(data["shared"]) is not bool:
                    raise ApiError("Shared must be true or false.")
                playlist["shared"] = data["shared"]
            elif operation == {"add_source_id"}:
                if len(tracks) >= 10000:
                    raise ApiError("A playlist can contain up to 10,000 entries.")
                source_id = data["add_source_id"]
                if not isinstance(source_id, str) or not re.fullmatch(r"(?:[A-Za-z0-9_-]{11}|local-[0-9a-f]{16})", source_id):
                    raise ApiError("Invalid recording.")
                item = saved_source(source_id)
                if not item:
                    raise ApiError("Save this recording to the server library first.", 404)
                if any((row.get("source_id") or (row.get("match") or {}).get("id")) == source_id for row in tracks):
                    raise ApiError("This song is already in the playlist.", 409)
                append_saved_entry(tracks, g.user, source_id, item)
            elif operation == {"add_source_ids"}:
                source_ids = data["add_source_ids"]
                if (not isinstance(source_ids, list) or not 1 <= len(source_ids) <= 200 or any(
                        not isinstance(i, str) or not re.fullmatch(r"(?:[A-Za-z0-9_-]{11}|local-[0-9a-f]{16})", i)
                        for i in source_ids)):
                    raise ApiError("Invalid recording.")
                present = {row.get("source_id") or (row.get("match") or {}).get("id") for row in tracks}
                for source_id in dict.fromkeys(source_ids):
                    item = saved_source(source_id)
                    if item and source_id not in present and len(tracks) < 10000:
                        append_saved_entry(tracks, g.user, source_id, item)
            elif operation in ({"remove_index"}, {"move_from", "move_to"}):
                if any(type(data[key]) is not int or not 0 <= data[key] < len(tracks) for key in operation):
                    raise ApiError("Invalid playlist entry.")
                if "remove_index" in data:
                    tracks.pop(data["remove_index"])
                else:
                    tracks.insert(data["move_to"], tracks.pop(data["move_from"]))
            else:
                raise ApiError("Choose one playlist change at a time.")
            previous_revision = playlist["revision"]
            playlist["revision"] += 1
            if sharing_only and playlist.get("preparation", {}).get("playlist_revision") == previous_revision:
                playlist["preparation"]["playlist_revision"] = playlist["revision"]
            playlist_store.save(owner, playlist)
            return jsonify(playlist=visible_playlist(playlist, owner))

    return SimpleNamespace(visible_playlist=visible_playlist)
