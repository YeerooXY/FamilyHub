"""Routes and helpers moved out of create_app. Dependencies arrive in `ctx`, so every body keeps its original names."""
import hashlib, hmac, re, threading, time
from flask import abort, g, jsonify, request
from ..state import wait_for_write
from .. import feedback
from ..resources import background_activity
from .app_errors import ApiError


def register(app, ctx):
    allow, body, catalogue_lock, cfg, csrf, family_mode, file_version, jobs, listener_identity, listening_history, listening_stats, lock, opus_warmer, playback_devices, profile_store, promote_job, resources = ctx.allow, ctx.body, ctx.catalogue_lock, ctx.cfg, ctx.csrf, ctx.family_mode, ctx.file_version, ctx.jobs, ctx.listener_identity, ctx.listening_history, ctx.listening_stats, ctx.lock, ctx.opus_warmer, ctx.playback_devices, ctx.profile_store, ctx.promote_job, ctx.resources

    history_markers = {}

    restart_lock = threading.Lock()

    restart_at, restart_expires = 0, 0

    restart_nonces = {}

    @app.post("/api/server/restart-notice")
    @csrf.exempt  # The deployment request uses a single-use proof and has no browser session.
    def announce_restart():
        nonlocal restart_at, restart_expires
        if (request.remote_addr not in ("127.0.0.1", "::1")
                or any(name in request.headers for name in ("Forwarded", "X-Forwarded-For"))):
            abort(403)
        if not allow("announce-restart", 10, 60):
            abort(429)
        data = body(256)
        seconds = data.get("seconds")
        if type(seconds) is not int or not 1 <= seconds <= 60:
            raise ApiError("Choose a restart delay from 1 to 60 seconds.")
        proof = request.headers.get("X-FamilyHub-Restart-Proof", "")
        match = re.fullmatch(r"([0-9]{1,12}):([a-f0-9]{32}):([a-f0-9]{64})", proof)
        if not match:
            abort(403)
        stamp, nonce, signature = match.groups()
        expected = hmac.new(cfg["SECRET_KEY"].encode(), f"restart-notice|{stamp}|{nonce}|{seconds}".encode(), hashlib.sha256).hexdigest()
        if abs(time.time() - int(stamp)) > 30 or not hmac.compare_digest(expected, signature):
            abort(403)
        with restart_lock:
            now = time.monotonic()
            for used in [key for key, expiry in restart_nonces.items() if expiry <= now]:
                del restart_nonces[used]
            if nonce in restart_nonces:
                abort(403)
            restart_nonces[nonce] = now + 61
            restart_at, restart_expires = now + seconds, now + 120
        return jsonify(presence=resources.reservations()[0])

    @app.post("/api/playback/activity")
    def playback_activity():
        data = body(65536)
        device = data.get("device_id")
        if not isinstance(device, str) or not re.fullmatch(r"[a-f0-9]{32}", device) or type(data.get("playing")) is not bool:
            raise ApiError("Invalid playback activity.", 400)
        track = data.get("track")
        if track is not None:
            if not isinstance(track, dict) or any(not isinstance(track.get(key), str) or len(track[key]) > limit or any(ord(c) < 32 for c in track[key]) for key, limit in (("id", 128), ("title", 500), ("channel", 300))):
                raise ApiError("Invalid current song.")
            track = {key: track[key] for key in ("id", "title", "channel")}
            feedback.note(song=track["title"], channel=track["channel"], video=track["id"], playing=data["playing"])
        device_info = data.get("device_info")
        playback_fields = {key: data[key] for key in ("status", "duration", "queue", "queue_rev", "epoch", "local_play", "acks") if key in data}
        if playback_fields:
            device_info = {**(device_info if isinstance(device_info, dict) else {}), **playback_fields}
        queue = device_info.get("queue") if isinstance(device_info, dict) else None
        track_ids = queue.get("track_ids") if isinstance(queue, dict) else None
        if isinstance(track_ids, list) and len(track_ids) > 1000:
            raise ApiError("Invalid playback queue.", 400)
        counters = data.get("counters")
        # The same check-in lists this device for "Connect to a device" and collects a transfer sent to it.
        if track and data["playing"] and opus_warmer and re.fullmatch(r"(?:[A-Za-z0-9_-]{11}|local-[0-9a-f]{16})", track["id"]):
            opus_warmer.now_playing(track["id"])
        identity = listener_identity()
        background = background_activity()
        room_heartbeat = app.extensions["listening_rooms"].playback_heartbeat if background else None
        command, controls, epoch = playback_devices.report(g.user, device, device_info, data["playing"],
                                                          track, data.get("position"), identity,
                                                          background=background, room_heartbeat=room_heartbeat)
        owner = g.user
        writes = []
        sequence = device_info.get("sequence", 0) if isinstance(device_info, dict) else 0
        accepted_report = not sequence or playback_devices.devices.get((g.user, device), {}).get("sequence") == sequence
        buffering = isinstance(device_info, dict) and device_info.get("status") == "buffering"
        if accepted_report and (data["playing"] or (buffering and track is not None)) and not (
                (isinstance(command, dict) and command.get("action") == "pause")
                or (isinstance(device_info, dict) and device_info.get("following_host"))):
            if buffering and not data["playing"]:
                resources.presence((g.user, device), "listening", playback_devices.ONLINE_SECONDS)
            if track is not None:
                with lock:
                    waiting_job = next((j for j in jobs.values() if j["owner"] == g.user
                                        and j.get("source_id") == track["id"]
                                        and j["state"] in ("queued", "running")
                                        and not j["cancel"].is_set()), None)
                    if waiting_job is not None and (not waiting_job.get("current") or waiting_job.get("priority", 0) != 0):
                        promote_job(g.user, waiting_job)
        # A computer whose window is behind others stays reachable, but nobody sits there: that alone puts nobody online.
        waiting = isinstance(device_info, dict) and device_info.get("in_background") is True and not data["playing"]
        accepted = False
        if catalogue_lock.acquire(timeout=.05):
            try:
                preferences = profile_store.preferences(owner) if family_mode else {}
                if preferences.get('listening_history_paused', False):
                    accepted = counters is not None  # Acknowledged so the app stops resending; nothing is recorded.
                else:
                    if counters is not None:
                        try:
                            version = file_version(listening_history.path(owner).with_suffix('.cleared'))
                        except FileNotFoundError:
                            version = None
                        cached_version, cleared = history_markers.get(owner, (None, None))
                        if version != cached_version:
                            cleared = listening_history.cleared_at(owner) if version is not None else None
                            history_markers[owner] = version, cleared
                        after_day = max(cleared or '', preferences.get('listening_history_resumed_at', ''))[:10]
                        try:
                            listening_stats.sync(owner, data.get("counter_device_id") or device, counters,
                                                 after_day=after_day, writes=writes)
                        except ValueError as error:
                            raise ApiError(str(error), 400)
                        accepted = True
                    try:
                        listening_stats.heartbeat(owner, device, data["playing"], count_time=counters is None,
                                                  track=track, writes=writes, present=not waiting)
                    except ValueError as error:
                        raise ApiError(str(error), 429)
            finally:
                catalogue_lock.release()
        if writes:
            wait_for_write(writes[-1])
        receipt = dict(ok=True, counters_accepted=accepted, command=command, controls=controls, epoch=epoch, in_background=True)
        with restart_lock:
            now = time.monotonic()
            if now < restart_expires:
                receipt["restart_in_seconds"] = max(0, int(restart_at - now + .999))
        return jsonify(receipt)
