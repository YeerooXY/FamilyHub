"""Routes and helpers moved out of create_app. Dependencies arrive in `ctx`, so every body keeps its original names."""
from types import SimpleNamespace
import time
from datetime import datetime, timezone
from flask import g, render_template, request
from .app_errors import ApiError


def register(app, ctx):
    catalogue_lock, cfg, family_mode, library_record_now, password_hashes, playlist_store_now, profile_store, require_profile_passwords, session_lock, sessions = ctx.catalogue_lock, ctx.cfg, ctx.family_mode, ctx.library_record_now, ctx.password_hashes, ctx.playlist_store_now, ctx.profile_store, ctx.require_profile_passwords, ctx.session_lock, ctx.sessions

    @app.get("/")
    def index():
        profile_name = profile_store.get(g.user)["name"] if family_mode else g.user
        return render_template("index.html", player_url=cfg["PLAYER_URL"], user=g.user,
                               family_mode=family_mode, profile_name=profile_name)

    def body(limit=8192):
        request.max_content_length = min(request.max_content_length or limit + 1, limit + 1)
        if (request.content_length or 0) > limit:
            raise ApiError("Request is too large.", 413)
        d = None
        if request.is_json:
            raw = request.get_data()
            if len(raw) > limit:
                raise ApiError("Request is too large.", 413)
            try:
                d = app.json.loads(raw)
            except (ValueError, RecursionError):
                pass
        if not isinstance(d, dict):
            raise ApiError("Request body must be a JSON object.")
        return d

    def editable_playlist_owner(pid, data):
        owner = data.get("owner_id", request.args.get("owner_id", g.user))
        if not isinstance(owner, str): raise ApiError("Choose a valid playlist owner.")
        if owner != g.user:
            playlist = playlist_store_now().read(owner, pid)
            if not family_mode or g.user not in playlist.get("co_authors", []):
                raise ApiError("Only the owner or a co-author can edit this playlist.", 403)
        return owner

    def append_saved_entry(tracks, user, source_id, item):
        # A song still being finished joins the playlist as preparing; the playlist list turns it into saved once its
        # finished version exists. Refusing it made every add fail for new library songs (19 Dec 2026).
        track, _ = library_record_now()(item, allow_unfinished=True, measure_missing=False)
        tracks.append({"added_at": datetime.now(timezone.utc).isoformat(), "added_by": user,
                       "album": track.get("library_album", ""), "title": track["title"], "artist": track["channel"],
                       "duration": track["duration"], "source_id": source_id, "spotify_uri": "",
                       "match": track, "candidates": [track], "state": "preparing" if track.get("preparing") else "saved"})

    def session_is_live(sid, user):
        with session_lock:
            active = sessions.get(sid)
            return bool(active and active['user'] == user and active['expiry'] > time.time()
                        and (not require_profile_passwords or user in password_hashes))

    def movie_dismissals(profile, kind=None, item=None, marker=None):
        if profile_store is None:
            return {}
        if kind is None:
            return profile_store.movie_dismissals(profile)
        with catalogue_lock:
            return profile_store.movie_dismissals(profile, kind, item, marker)

    def movie_hearts(title, profile=None, hearts=None):
        if profile_store is None:
            return []
        with catalogue_lock:
            return profile_store.movie_hearts(title, profile, hearts)

    return SimpleNamespace(append_saved_entry=append_saved_entry, body=body, editable_playlist_owner=editable_playlist_owner, movie_dismissals=movie_dismissals, movie_hearts=movie_hearts, session_is_live=session_is_live)
