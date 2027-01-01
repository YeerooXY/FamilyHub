"""Routes and helpers moved out of create_app. Dependencies arrive in `ctx`, so every body keeps its original names."""
from types import SimpleNamespace
import io, os, re, urllib.error, urllib.parse, urllib.request
from flask import abort, g, request, send_file
from ..library.catalog_search import NoRedirect
from ..library.genres import artist_name
from ..library import audio_quality, text_repair
from ..library import mobile_audio
from ..library.review_confidence import recording_labels
from ..resources import PROVIDERS, background_activity
from ..library import library_loudness
from .app_errors import ApiError


def register(app, ctx):
    artwork_cache, artwork_lock, catalogue_review, cfg, finished_audio, genre_labels, lib, listener_identity, listening_versions, loudness_directory, opus_warmer, phone_encodes, playback_diagnostics, profile, resources, saved_source, song_analysis = ctx.artwork_cache, ctx.artwork_lock, ctx.catalogue_review, ctx.cfg, ctx.finished_audio, ctx.genre_labels, ctx.lib, ctx.listener_identity, ctx.listening_versions, ctx.loudness_directory, ctx.opus_warmer, ctx.phone_encodes, ctx.playback_diagnostics, ctx.profile, ctx.resources, ctx.saved_source, ctx.song_analysis

    @app.get("/api/artwork/<source_id>")
    def artwork(source_id):
        # Only a fixed image host and a validated source ID; never proxy a supplied URL.
        if not re.fullmatch(r"[A-Za-z0-9_-]{11}", source_id):
            abort(404)
        with artwork_lock:
            data = artwork_cache.get(source_id)
        if data is None:
            try:
                url = f"https://i.ytimg.com/vi/{source_id}/hqdefault.jpg"
                with PROVIDERS["youtube-images"].request(max_wait=2), urllib.request.build_opener(NoRedirect).open(url, timeout=5) as response:
                    if response.geturl() != url or response.headers.get_content_type() != "image/jpeg":
                        abort(404)
                    data = response.read(262145)
                if len(data) > 262144 or not data.startswith(b"\xff\xd8\xff"):
                    abort(404)
            except (OSError, ValueError):
                abort(404)
            with artwork_lock:
                artwork_cache[source_id] = data
                while len(artwork_cache) > 64:
                    artwork_cache.popitem(last=False)
        return send_file(io.BytesIO(data), mimetype="image/jpeg", max_age=86400)

    def library_measurement(digest):
        return library_loudness.read_measurement(app.intake, library_loudness.measurement_path(loudness_directory, digest))

    def library_record(result, *, allow_unfinished=False, source_only=False, measure_missing=True):
        manifest = result["manifest"]
        record, source = manifest["import"], manifest["source"]
        recording_id = manifest["id"] if source["kind"] == "local" else source["id"]
        target = os.path.join(lib, *record["path"].split("/"))
        stat = app.intake.regular_file(target, "library audio")
        if not app.intake.inside(target, lib):
            raise ApiError("Recording unavailable.", 404)
        metadata = catalogue_review.overrides(recording_id,record["library_sha256"])
        title, artist = recording_labels(source, record)
        title, artist, album = text_repair.repair([title, artist, record["album"]])
        track = {"id": recording_id, "url": source.get("url", ""), "title": metadata.get("title",title),
                 "channel": metadata.get("artist",artist), "library_album": metadata.get("album",album),
                 "genre": metadata.get("genre") or genre_labels.get(metadata.get("artist") or artist_name(source, record)), "duration": manifest["audio"]["duration"],
                 "saved": True, "added_at": record.get("added_at"), "download_url": "/api/library/" + recording_id + "/download",
                 "download_size": stat.st_size, "download_sha256": record["library_sha256"],
                 "download_extension": os.path.splitext(target)[1].lower(),
                 "quality": audio_quality.quality(manifest)}
        track["playback_info_url"] = "/api/library/" + recording_id + "/playback-info"
        track["playback_version"] = mobile_audio.TIERS["normal"][1]
        edition = listening_versions.select(recording_id, record["library_sha256"])
        if edition:
            version, target = edition
            track.update(duration=version["duration"], download_size=version["size"],
                         download_sha256=version["sha256"], download_extension=os.path.splitext(target)[1],
                         listening_version="trimmed", original_duration=version["original_duration"],
                         source_start=version["start"], source_end=version["end"])
        finished = None if source_only else finished_audio.select(track["download_sha256"])
        if not finished and cfg["REQUIRE_FINISHED_AUDIO"]:
            if not allow_unfinished:
                raise ApiError("This recording is still being prepared. Try playing it again.", 503)
            track["download_url"] = f"/api/library/{recording_id}/playback-source/{track['download_sha256']}"
            track["preparing"] = True  # Listed and streamable; a download waits for the finished version.
        if finished:
            version, target = finished
            offset = track.get("source_start", 0)
            track.update(duration=version["duration"], download_size=version["size"],
                         download_sha256=version["sha256"], download_extension=".flac",
                         listening_version="finished", original_duration=manifest["audio"]["duration"],
                         source_start=offset + version["start"], source_end=offset + version["end"],
                         loudness_lufs=version["lufs"], true_peak_db=version["true_peak"])
        original = library_measurement(record["library_sha256"])
        if finished:
            measured = version
        else:
            digest = track["download_sha256"]
            measured = (original if digest == record["library_sha256"] else library_measurement(digest))
            if measured is None:
                # Listing a song must not analyse its audio; playback computes the measurement when it is needed.
                measured = profile(app.intake, result["item"], {
                    "audio": {"sha256": digest, "duration": track["duration"], "file": target}}) if measure_missing or not track.get("preparing") else {}
        lufs, peak = measured.get("lufs"), measured.get("true_peak")
        track.update(lufs=lufs, true_peak=peak,
                     over_peak=(peak or 0) > 0 or ((original or {}).get("true_peak") or 0) > 0)
        # Preserve the legacy gain for installed clients.
        track["playback_gain_db"] = 0
        if not finished and lufs is not None and peak is not None:
            track["playback_gain_db"] = measured.get("gain_db", min(12, -16 - lufs, -1.5 - peak))
        track.update(song_analysis.metadata(recording_id, record['library_sha256']))
        catalogue_review.observe(track,source,record["library_sha256"],automatic_title=record.get('automatic_title'))
        metadata=catalogue_review.overrides(recording_id,record["library_sha256"])
        track.update(title=metadata.get('title',track['title']),channel=metadata.get('artist',track['channel']),
                     library_album=metadata.get('album',track['library_album']),genre=metadata.get('genre',track['genre']))
        return track, target

    def mobile_record(source_id, digest=None, quality="normal", lead=0, streaming=False):
        if quality not in mobile_audio.TIERS:
            raise ApiError("Invalid audio quality.", 400)
        if not re.fullmatch(r"(?:[A-Za-z0-9_-]{11}|local-[0-9a-f]{16})", source_id):
            raise ApiError("Recording unavailable.", 404)
        item = saved_source(source_id)
        if not item:
            raise ApiError("Recording unavailable.", 404)
        track, original = library_record(item, allow_unfinished=streaming)
        source_hash = track["download_sha256"]
        if digest is not None and digest != source_hash:
            raise ApiError("Recording changed. Refresh the library.", 409)
        if streaming and "/playback-source/" in track["download_url"]:
            return track, original
        path = mobile_audio.copy_path(item["item"], source_hash, quality)
        needs_encode = not os.path.lexists(path)
        original_track = dict(track, playback_source_sha256=source_hash)
        # A listener pressing play never waits for (or is refused by) a missing phone copy: the
        # verified original streams while the copy warms. Background downloads still get the copy.
        urgent = (streaming or not background_activity()) and lead <= 0
        if needs_encode and urgent:
            if opus_warmer:
                opus_warmer.now_playing(source_id, quality)
            return original_track, original
        # The next song in a listener's queue (lead > 0) never fails on a busy or failing encoder either: the
        # original plays instead (a phone gave up on its next song with the screen off, 27 Nov 2026).
        # Offline downloads (no lead) still wait for the smaller copy.
        fallback = urgent or lead > 0
        if needs_encode and not phone_encodes.acquire(blocking=False):
            if fallback:
                return original_track, original
            raise ApiError("Mobile audio preparation is busy. Try again.", 503)
        previous_background = getattr(app.intake.CONTROL, 'background', False)
        previous_priority = getattr(app.intake.CONTROL, 'priority', None)
        app.intake.CONTROL.background = not urgent
        app.intake.CONTROL.priority = lambda: 0 if urgent else 1
        try:
            if needs_encode or lead > 0:
                path = mobile_audio.prepare(app.intake, item["item"], original, source_hash, urgent=urgent,
                                            requested=True, quality=quality, title=track['title'], lead=lead)
            else:
                app.intake.regular_file(path, "mobile audio")
            track["playback_version"] = mobile_audio.TIERS[quality][1]
            if os.path.getsize(path) >= track["download_size"]:
                return original_track, original
            # Installed clients validate this legacy route name. The metadata and MIME
            # type identify the actual Opus file; keeping the URL preserves compatibility.
            download_url = f"/api/library/{source_id}/playback/{source_hash}/audio.m4a"
            if quality != "normal":
                download_url += f"?quality={quality}"
            track.update(download_url=download_url,
                         download_size=os.path.getsize(path), download_sha256=app.intake.sha256_file(path),
                         download_extension=".opus", playback_source_sha256=source_hash,
                         playback_version=mobile_audio.TIERS[quality][1])
            try:
                measured = profile(app.intake, item["item"], {"audio": {
                    "sha256": track["download_sha256"], "duration": track["duration"], "file": path}}, measure=True)
            except (OSError, ValueError, app.intake.IntakeError):
                if fallback:
                    return original_track, original
                raise ApiError("Could not measure mobile audio. Try again.", 503)
            track.update(lufs=measured["lufs"], true_peak=measured["true_peak"],
                         over_peak=track["over_peak"] or measured["true_peak"] > 0,
                         playback_gain_db=min(12, -16 - measured["lufs"], -1.5 - measured["true_peak"]))
            return track, path
        except mobile_audio.Unsuitable:  # Trying again would end the same way (24 Dec 2026: 23 songs never reached a phone).
            return original_track, original
        except (OSError, ValueError, app.intake.IntakeError):
            if fallback:
                return original_track, original
            raise ApiError("Could not prepare mobile audio. Try again.", 503)
        finally:
            if needs_encode:
                phone_encodes.release()
            app.intake.CONTROL.background = previous_background
            app.intake.CONTROL.priority = previous_priority

    @app.route("/api/library/<source_id>/playback/<digest>/audio.opus", methods=["GET", "HEAD"])
    @app.route("/api/library/<source_id>/playback/<digest>/audio.m4a", methods=["GET", "HEAD"])
    def playback_audio(source_id, digest):
        if not background_activity():
            resources.presence(listener_identity(), "listening")
        quality = request.args.get("quality", "normal")
        action = request.args.get("play_action") if request.method == "GET" else None
        playback_diagnostics.record(g.user, action, "stream_requested")
        track, path = mobile_record(source_id, digest, quality=quality)
        playback_diagnostics.record(g.user, action, "stream_response_ready")
        return send_file(path, conditional=True,
                         etag=track["download_sha256"], max_age=0)

    @app.route("/api/library/<source_id>/download", methods=["GET", "HEAD"])
    @app.route("/api/library/<source_id>/playback-source/<digest>", methods=["GET", "HEAD"])
    def download_library_recording(source_id, digest=None):
        if not re.fullmatch(r"(?:[A-Za-z0-9_-]{11}|local-[0-9a-f]{16})", source_id):
            raise ApiError("Recording unavailable.", 404)
        if digest is not None and ("ticket" not in request.args or not re.fullmatch(r"[0-9a-f]{64}", digest)):
            raise ApiError("Recording unavailable.", 404)
        if digest and ctx.fallback and ctx.fallback.needed() and (held := ctx.fallback.file(source_id, digest)):
            return send_file(held[1], conditional=True, etag=digest, max_age=0, as_attachment=True, download_name=source_id + held[1].suffix.lower())
        item = saved_source(source_id)
        if not item:
            raise ApiError("Recording unavailable.", 404)
        track, path = library_record(item, allow_unfinished=digest is not None, source_only=digest is not None)
        if digest is not None and digest != track["download_sha256"]:
            raise ApiError("Recording changed. Refresh the library.", 409)
        action = request.args.get("play_action") if request.method == "GET" else None
        playback_diagnostics.record(g.user, action, "stream_requested")
        playback_diagnostics.record(g.user, action, "stream_response_ready")
        return send_file(path, conditional=True, etag=track["download_sha256"], max_age=0,
                         as_attachment=True, download_name=source_id + track["download_extension"])

    return SimpleNamespace(library_measurement=library_measurement, library_record=library_record, mobile_record=mobile_record)
