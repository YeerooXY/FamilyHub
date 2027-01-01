"""Routes and helpers moved out of create_app. Dependencies arrive in `ctx`, so every body keeps its original names."""
from types import SimpleNamespace
import gzip, hashlib, hmac, re, secrets, urllib.error, urllib.parse, urllib.request
from collections import deque
from flask import abort, g, redirect, request, session
from .. import access_keys
from ..profiles import ProfileError
from ..resources import background_activity
from ..http_limits import body_limit
from .app_settings import REMEMBER_HOURS
from .app_text import HTTP_TEXT
from .app_errors import ApiError


def register(app, ctx):
    time = ctx.time
    STREAM_SECONDS, cfg, family_mode, hits, host, is_protected_profile, library_index_now, lock, origin, password_hashes, profile_store, require_profile_passwords, resources, session_lock, sessions = ctx.STREAM_SECONDS, ctx.cfg, ctx.family_mode, ctx.hits, ctx.host, ctx.is_protected_profile, ctx.library_index_now, ctx.lock, ctx.origin, ctx.password_hashes, ctx.profile_store, ctx.require_profile_passwords, ctx.resources, ctx.session_lock, ctx.sessions

    keys = access_keys.open_store(cfg)

    def key_may_act_for(user):
        if not family_mode or require_profile_passwords and user not in password_hashes:
            return False
        try:
            return bool(profile_store.get(user))
        except ProfileError:
            return False

    def allow(key, limit, window):
        now = time.monotonic()
        with lock:
            q = hits.setdefault(key, deque())
            while q and q[0] <= now - window:
                q.popleft()
            if len(hits) > 2000:  # drop idle keys so unknown names cannot grow the table without bound
                for k in [k for k, v in hits.items() if not v or v[-1] < now - 3600]:
                    del hits[k]
            if len(q) >= limit:
                return False
            q.append(now)
            return True

    def give_back(*keys):
        with lock:
            for key in keys:
                if hits.get(key):
                    hits[key].pop()

    def current():
        sid = session.get("sid")
        with session_lock:
            s = sessions.get(sid) if isinstance(sid, str) else None
            if s and s["expiry"] > time.time() and (not require_profile_passwords or s["user"] in password_hashes):
                return s["user"]
            sessions.pop(sid, None)
            if family_mode and session.get("family_profile") and not is_protected_profile(session["family_profile"]):
                try:
                    profile = profile_store.get(session["family_profile"])
                except ProfileError:
                    session.pop("family_profile", None)
                else:
                    # Remember only a profile choice. Retain CSRF so a returning tab can
                    # continue its first request after a server restart.
                    sid = secrets.token_urlsafe(32)
                    sessions[sid] = {"user": profile["id"], "expiry": time.time() + REMEMBER_HOURS * 3600}
                    session["sid"] = sid
                    session.permanent = True
                    return profile["id"]
        session.pop("sid", None)

    @app.before_request
    def guard():
        if request.host != host:
            # The jam watchdog probes /api/health on the loopback address every 15 s; its rejection is expected.
            if not (request.path == "/api/health" and request.host.startswith("127.0.0.1:")):
                # Log only the first two path segments: share links and other paths carry secrets.
                app.logger.warning("Rejected request: invalid host %r for %s /%s", request.host[:80], request.method,
                                   "/".join(request.path.split("/")[1:3])[:40])
            abort(400)
        # The public share and puzzle-link pages load their stylesheet and script even with the browser player off.
        if (not cfg["BROWSER_PLAYER"] and not request.path.startswith("/api/") and request.endpoint not in ("admin_page", "admin_asset")
                and request.path not in ("/static/share.css", "/static/play.js")):
            return app.response_class("Open the FamilyHub app.\n", status=410, mimetype="text/plain")
        key = access_keys.sent_key()
        if request.method not in ("GET", "HEAD", "OPTIONS"):
            limit = body_limit(request.method, request.path)
            if limit is not None:
                request.max_content_length = min(app.config["MAX_CONTENT_LENGTH"], limit)
                if (request.content_length or 0) > request.max_content_length:
                    abort(413)
            sent, ref = request.headers.get("Origin"), request.headers.get("Referer", "")
            if key is None and not (sent == origin if sent is not None else ref == origin or ref.startswith(origin + "/")):
                app.logger.warning("Rejected request: invalid origin")
                abort(403)
        if key is not None:
            return access_keys.admit(keys, key, key_may_act_for)
        if request.endpoint in ("admin_page", "admin_asset", "login", "static", "family_connect", "create_family_profile", "select_family_profile", "set_first_family_password", "app_update_manifest", "app_update_package", "profile_image", "share_landing", "share_download", "game_link", "movie_media", "announce_restart"):
            return
        # Audio players cannot send the sign-in cookie, so a stream link carries a signed ticket.
        if request.endpoint in ("playback_audio", "download_library_recording", "job_media") and "ticket" in request.args:
            g.user = stream_ticket_user()
            if not g.user:
                raise ApiError(HTTP_TEXT[401], 401)
            return
        g.user = current()
        if not g.user:
            if request.path.startswith("/api/"):
                raise ApiError(HTTP_TEXT[401], 401)
            return redirect("/login")

    def stream_signature(user, path, expires):
        return hmac.new(cfg["SECRET_KEY"].encode(), f"stream|{user}|{path}|{expires}".encode(), hashlib.sha256).hexdigest()

    def stream_url(url):
        # Bound to this profile and this song's path; the tier in the query only picks a copy of the same song.
        path = url.split("?", 1)[0]
        expires = int(time.time()) + STREAM_SECONDS
        ticket = urllib.parse.urlencode({"user": g.user, "expires": expires, "ticket": stream_signature(g.user, path, expires)})
        return url + ("&" if "?" in url else "?") + ticket

    def stream_ticket_user():
        user, expires, ticket = (request.args.get(k, "") for k in ("user", "expires", "ticket"))
        if (not user or not re.fullmatch(r'[0-9]{1,12}', expires) or not re.fullmatch(r'[a-f0-9]{64}', ticket)
                or int(expires) < time.time() or int(expires) > time.time() + STREAM_SECONDS + 60
                or require_profile_passwords and user not in password_hashes):
            return None
        return user if hmac.compare_digest(stream_signature(user, request.path, expires), ticket) else None

    def listener_identity():
        return (g.user, session.get("sid") if "ticket" not in request.args else None)

    @app.before_request
    def request_presence():
        # A program with an access key is nobody who is online.
        if not getattr(g, "user", None) or hasattr(g, "key_device") or request.method in ("HEAD", "OPTIONS"):
            return
        sid = listener_identity()[1]
        background = background_activity()
        with session_lock:
            signed_in = sessions.get(sid)
            first_background = signed_in is not None and background and not signed_in.get("activity_header")
            if first_background:
                signed_in["activity_header"] = True
            activity_header = signed_in is not None and signed_in.get("activity_header")
        if background:
            if first_background:
                resources.remember_profile(g.user)
            return
        endpoint = request.endpoint
        if endpoint in ("playback_activity", "playback_diagnostic_events", "search", "logout", "job_media", "playback_audio"):
            return
        # Older clients poll these endpoints without an activity header.
        if not activity_header and endpoint in ("get_job", "list_jobs", "library_additions",
                                                "server_stats", "listening_pokes", "watch_together.pending_invites"):
            return
        if endpoint == "index" or request.path.startswith("/api/"):
            interactive = (request.method != "GET" and endpoint != "listening_room"
                           or endpoint in ("library", "list_playlists", "playlist_candidates"))
            resources.presence(listener_identity(), "browsing" if interactive else "online-idle", 10)

    @app.teardown_request
    def finish_search(_error):
        if "search_presence" in g:
            resources.end_search(*g.pop("search_presence"))

    @app.after_request
    def headers(resp):
        if (library_index_now() is not None and resp.status_code == 200
                and request.endpoint in ('edit_metadata', 'undo_metadata')):
            identifier = request.view_args['identifier']
            library_index_now().update({identifier: ()})
        # Keep long cache headers on validated image responses.
        keep_cache = ((request.endpoint == "movie_source_icon" and resp.status_code == 200)
                      or (request.endpoint == "wordle_explanation_picture" and resp.status_code in (200, 206, 304)))
        cache = resp.headers.get("Cache-Control")
        resp.headers.update({
            "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; "
                                       "connect-src 'self'; form-action 'self'; frame-ancestors 'none'; "
            "base-uri 'none'; object-src 'none'; media-src 'self' blob:; worker-src 'none'",
            "X-Content-Type-Options": "nosniff",
            "Permissions-Policy": "camera=(), microphone=(), geolocation=()", "Cache-Control": "no-store",
            "Strict-Transport-Security": "max-age=31536000"})
        if keep_cache and cache:
            resp.headers["Cache-Control"] = cache
        if request.endpoint == "admin_page":
            resp.headers["Content-Security-Policy"] = resp.headers["Content-Security-Policy"].replace(
                "img-src 'self';", "img-src 'self' https://image.tmdb.org;")
        resp.headers.setdefault("Referrer-Policy", "no-referrer" if request.endpoint == "movie_media" else "same-origin")
        # The apps refresh these lists every few minutes. An unchanged list answers 304 with
        # no body, and a changed one is gzip-compressed (about a fifth of the size). The listening
        # summary was the largest download (175 KB a call, 1.4 GB a week on 14 Dec 2026).
        if (request.method == "GET" and request.path in ("/api/library", "/api/playlists", "/api/listening/summary")
                and resp.status_code == 200 and resp.mimetype == "application/json" and not resp.direct_passthrough):
            resp.add_etag()
            resp.make_conditional(request)
            if (resp.status_code == 200 and "gzip" in request.headers.get("Accept-Encoding", "")
                    and "Content-Encoding" not in resp.headers):
                resp.set_data(gzip.compress(resp.get_data(), 6))
                resp.headers["Content-Encoding"] = "gzip"
                resp.headers["Vary"] = "Accept-Encoding"
        return resp

    return SimpleNamespace(access_keys=keys, allow=allow, current=current, give_back=give_back, listener_identity=listener_identity, stream_url=stream_url)
