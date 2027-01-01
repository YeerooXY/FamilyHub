"""Routes and helpers moved out of create_app. Dependencies arrive in `ctx`, so every body keeps its original names."""
import secrets, time
from contextlib import nullcontext
from flask import g, jsonify, redirect, render_template, request, session
from flask_wtf.csrf import generate_csrf
from werkzeug.security import check_password_hash, generate_password_hash
from ..profiles import ProfileConflict, ProfileError
from ..state import write_json as write_state_json
from ..resources import background_activity
from .app_settings import SESSION_HOURS, REMEMBER_HOURS
from .app_errors import ApiError, AuthUnavailable


def register(app, ctx):
    allow, allowed, body, catalogue_lock, cfg, current, family_mode, is_protected_profile, listener_identity, listening_stats, password_file, password_hashes, password_lock, ping, playback_state_lock, profile_store, require_family, resources, session_lock, sessions = ctx.allow, ctx.allowed, ctx.body, ctx.catalogue_lock, ctx.cfg, ctx.current, ctx.family_mode, ctx.is_protected_profile, ctx.listener_identity, ctx.listening_stats, ctx.password_file, ctx.password_hashes, ctx.password_lock, ctx.ping, ctx.playback_state_lock, ctx.profile_store, ctx.require_family, ctx.resources, ctx.session_lock, ctx.sessions

    @app.errorhandler(ProfileError)
    def profile_error(error):
        return jsonify(error=str(error)), 400

    @app.errorhandler(ProfileConflict)
    def profile_conflict(error):
        return jsonify(error=str(error)), 409

    def establish_session(user, remember, activity_header=False):
        old = session.get("sid")
        session.clear()
        sid = secrets.token_urlsafe(32)
        with session_lock:
            sessions.pop(old, None)
            now = time.time()
            for key in [key for key, value in sessions.items() if value["expiry"] <= now]:
                del sessions[key]
            hours = REMEMBER_HOURS if remember else SESSION_HOURS
            sessions[sid] = {"user": user, "expiry": now + hours * 3600, "activity_header": activity_header}
        session.permanent = remember
        session["sid"] = sid
        if family_mode and not is_protected_profile(user):
            session["family_profile"] = user

    def profile_entry(profile):
        if is_protected_profile(profile["id"]):
            profile = dict(profile, requires_password=True)
            if profile["id"] not in password_hashes:
                profile["needs_password_setup"] = True
        return profile

    def family_profile_list():
        return [profile_entry(profile) for profile in profile_store.list()]

    def verify_profile_password(user, password):
        if not is_protected_profile(user):
            return
        if not (allow("profile-login", 30, 300) and allow("profile-login:" + user, 8, 300)):
            raise ApiError("Too many attempts. Wait a few minutes.", 429)
        digest = password_hashes.get(user)
        if not digest:
            raise ApiError("Ask the server owner to set a password for this profile.", 403)
        if not isinstance(password, str) or not 1 <= len(password) <= 256:
            raise ApiError("Enter the password for this profile.", 403)
        if not check_password_hash(digest, password):
            raise ApiError("Incorrect password. Try again.", 403)
        # Only wrong passwords count: the app signs in again after every lost connection, and a weak one locked an administrator out.
        ctx.give_back("profile-login", "profile-login:" + user)

    @app.get("/api/connect")
    def family_connect():
        require_family()
        profiles = family_profile_list()
        return jsonify(family_profiles=True, server_name="FamilyHub", profiles=profiles, csrf_token=generate_csrf())

    @app.post("/api/profiles")
    def create_family_profile():
        require_family()
        if not allow("profile-create", 30, 3600):
            raise ApiError("Too many profiles created. Try again later.", 429)
        with catalogue_lock:
            profile = profile_store.create(body().get("name"))
        return jsonify(profile=profile_entry(profile)), 201

    @app.patch("/api/profile/name")
    def rename_family_profile():
        require_family()
        data = body()
        if set(data) != {"name"}:
            raise ApiError("Enter a display name for the selected profile.", 400)
        with catalogue_lock:
            profile = profile_store.set_name(g.user, data["name"])
        return jsonify(profile=profile)

    @app.post("/api/profile/password-setup")
    def set_first_family_password():
        require_family()
        data = body()
        profile = profile_store.get(data.get("profile_id"))
        password = data.get("password")
        if not is_protected_profile(profile["id"]):
            raise ApiError("This profile does not use a password.", 400)
        if not isinstance(password, str) or not 8 <= len(password) <= 256:
            raise ApiError("Use a password of 8 to 256 characters.", 400)
        if not allow("profile-password-setup", 10, 300):
            raise ApiError("Too many attempts. Wait a few minutes.", 429)
        with password_lock:
            if profile["id"] in password_hashes:
                raise ApiError("This profile already has a password. Sign in with it.", 409)
            digest = generate_password_hash(password)
            write_state_json(password_file, {**{key: value for key, value in password_hashes.items() if key not in cfg["PROFILE_PASSWORD_HASHES"]},
                                              profile["id"]: digest})
            password_hashes[profile["id"]] = digest
        return sign_in_family_profile(profile, background_activity())

    @app.post("/api/profile/select")
    def select_family_profile():
        require_family()
        background = background_activity()
        data = body()
        profile = profile_store.get(data.get("profile_id"))
        verify_profile_password(profile["id"], data.get("password"))
        return sign_in_family_profile(profile, background)

    def sign_in_family_profile(profile, background):
        preferences = profile_store.preferences(profile["id"])
        establish_session(profile["id"], True, activity_header=background)
        g.pop("csrf_token", None)
        if background:
            resources.remember_profile(profile["id"])
        else:
            resources.presence((profile["id"], session["sid"]))
        return jsonify(profile=profile, preferences=preferences, csrf_token=generate_csrf(),
                       server_health_admin=profile["id"] in cfg["ADMIN_USERS"],
                       movies_enabled=bool(cfg.get("JELLYFIN_PUBLIC_URL") and profile["id"] in cfg.get("JELLYFIN_PROFILES", {})))

    @app.route("/api/profile/playback", methods=["GET", "PUT", "PATCH"])
    def family_playback():
        require_family()
        if request.method in ("PUT", "PATCH"):
            with playback_state_lock:
                data = body(65536)
                if data.get("profile_id") != g.user:
                    raise ApiError("The selected profile changed.", 409)
                playback = data.get("playback", {})
                if request.method == "PATCH":
                    previous = profile_store.playback(g.user)
                    index = playback.get("index", previous["index"] if previous else None) if isinstance(playback, dict) else None
                    if (not previous or type(index) is not int or not 0 <= index < len(previous["track_ids"])
                            or playback.get("track_id") != previous["track_ids"][index]):
                        raise ApiError("The playback queue changed.", 409)
                    playback = dict(previous, index=index, position=playback.get("position"))
                value = profile_store.playback(g.user, playback)
        else:
            value = profile_store.playback(g.user)
        return jsonify(profile_id=g.user, playback=value)

    @app.route("/api/profile/preferences", methods=["GET", "PATCH"])
    def family_preferences():
        require_family()
        changes = body() if request.method == "PATCH" else None
        with catalogue_lock if changes is not None else nullcontext():
            preferences = profile_store.preferences(g.user, changes)
            if changes and changes.get('listening_history_paused') is True:
                listening_stats.reset_presence(g.user)
        return jsonify(preferences={key: value for key, value in preferences.items() if key != 'listening_history_resumed_at'})

    @app.route("/login", methods=["GET", "POST"])
    def login():
        def page(error=None, code=200):
            return render_template("login.html", error=error,
                                   family_profiles=family_profile_list() if family_mode else None,
                                   username=request.form.get("username", "")[:64]), code
        if request.method == "GET":
            return redirect("/") if current() else page()
        if family_mode:
            try:
                creating = request.form.get("action") == "create"
                if creating and not allow("profile-create", 30, 3600):
                    raise ApiError("Too many profiles created. Try again later.", 429)
                with catalogue_lock:
                    profile = profile_store.create(request.form.get("name")) if creating else profile_store.get(request.form.get("profile_id"))
                verify_profile_password(profile["id"], request.form.get("password"))
                establish_session(profile["id"], True)
            except ProfileError as error:
                return page(str(error), 400)
            except ApiError as error:
                return page(error.message, error.code)
            return redirect("/")
        user, pw = request.form.get("username", "").strip()[:64], request.form.get("password", "")
        if not (allow("login", 30, 300) and allow("login:" + user.lower(), 8, 300)):
            return page("Too many attempts. Wait a few minutes.", 429)
        try:
            ok = bool(user and pw and len(pw) <= 256 and user in allowed and ping(cfg["NAVIDROME_URL"], user, pw))
        except AuthUnavailable:
            return page("Sign-in is unavailable. Try again later.", 503)
        if not ok:
            return page("Username or password is wrong.", 401)
        establish_session(user, request.form.get("remember") == "1")
        return redirect("/")

    @app.post("/logout")
    def logout():
        resources.close(listener_identity())
        with session_lock:
            sessions.pop(session.get("sid"), None)
        session.clear()
        return redirect("/login")
