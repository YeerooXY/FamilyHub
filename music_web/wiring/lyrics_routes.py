"""Routes and helpers moved out of create_app. Dependencies arrive in `ctx`, so every body keeps its original names."""
import re, urllib.error, urllib.parse, urllib.request
from flask import g, jsonify, request
from ..resources import background_activity
from .app_errors import ApiError


def register(app, ctx):
    catalogue_review, library_record, listener_identity, lyrics_cache, lyrics_enabled, mobile_record, playback_diagnostics, resources, saved_source, stream_url = ctx.catalogue_review, ctx.library_record, ctx.listener_identity, ctx.lyrics_cache, ctx.lyrics_enabled, ctx.mobile_record, ctx.playback_diagnostics, ctx.resources, ctx.saved_source, ctx.stream_url

    fallback = ctx.fallback

    @app.get("/api/library/<source_id>/playback-info")
    def playback_info(source_id):
        quality = request.args.get("quality", "normal")
        action = request.args.get("play_action")
        streaming = request.args.get("stream") == "1"
        playback_diagnostics.record(g.user, action, "playback_info_started", begin=True)
        # Seconds until the listener needs this song: 0 when they are waiting, the time left in the current song for the next one.
        try: lead = min(3600.0, max(0.0, float(request.args.get("lead", 0))))
        except ValueError: raise ApiError("Invalid lead time.", 400)
        if not background_activity() or (streaming and lead <= 0 and playback_diagnostics.valid(action)):
            resources.presence(listener_identity(), "listening")
        if fallback and fallback.needed():
            # A download waits for the finished version; a listener hears the original from the copy.
            track = fallback.track(source_id, catalogue_review.overrides) if streaming else None
            if not track:
                raise ApiError("This song cannot be reached right now. Try again in a few minutes.", 503)
        elif quality == "max":
            item = saved_source(source_id) if re.fullmatch(r"(?:[A-Za-z0-9_-]{11}|local-[0-9a-f]{16})", source_id) else None
            if not item:
                raise ApiError("Recording unavailable.", 404)
            track, _ = library_record(item, allow_unfinished=streaming)
        else:
            track, _ = mobile_record(source_id, quality=quality, lead=lead, streaming=streaming)
        url = track["download_url"]
        if playback_diagnostics.valid(action):
            url += ("&" if "?" in url else "?") + "play_action=" + action
        track["stream_url"] = stream_url(url)
        playback_diagnostics.record(g.user, action, "playback_info_ready")
        return jsonify(track)

    @app.get("/api/library/<source_id>/lyrics")
    def song_lyrics(source_id):
        if not re.fullmatch(r"(?:[A-Za-z0-9_-]{11}|local-[0-9a-f]{16})", source_id):
            raise ApiError("Recording unavailable.", 404)
        item = saved_source(source_id)
        if not item:
            raise ApiError("Recording unavailable.", 404)
        if not lyrics_enabled: return jsonify(state="none")
        track, _ = library_record(item)
        record = item["manifest"]["import"]
        reviewed = catalogue_review.overrides(source_id, record["library_sha256"]).get("artist", "")
        try:
            result = lyrics_cache.get(source_id, track["title"], track["channel"],
                                      float(track.get("original_duration") or track["duration"]), reviewed)
        except (OSError, ValueError, urllib.error.URLError, TimeoutError):
            raise ApiError("Lyrics are unavailable right now. Try again later.", 503)
        result = dict(result); result.pop("checked", None)
        # Timings follow the original release; playback may start later after trimming silence.
        offset = float(track.get("source_start") or 0)
        if result.get("lines") and offset:
            result["lines"] = [dict(line, t=round(line["t"] - offset, 2)) for line in result["lines"]]
        response = jsonify(result)
        response.headers["Cache-Control"] = "private, max-age=86400"
        return response
