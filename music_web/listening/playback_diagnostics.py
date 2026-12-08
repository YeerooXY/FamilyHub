"""Short-lived playback timings keyed by random client action IDs."""
from datetime import datetime, timedelta, timezone
import logging
import re
import threading
import time
from collections import OrderedDict

log = logging.getLogger("music_web.playback")
UNIX_EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)

CLIENT_STAGES = frozenset({
    "kept_download", "cache_hit", "cache_miss",
    "play", "ready", "playing", "position_advanced", "stream_failed", "fallback", "failed", "cancelled",
    "fallback_ready", "fallback_playing", "fallback_position_advanced", "next_stream_failed",
})

NATIVE_STAGES = frozenset({
    "background", "foreground", "early_end", "native_ended", "buffering", "native_buffering",
    "buffer_recovered", "native_ready", "unexpected_pause", "native_paused", "native_suppressed",
    "player_error", "native_error", "interrupted", "resume_seek", "resume_applied", "resume_failed",
    "screen_off", "screen_on", "next_warmup_start", "next_warmup_finish", "next_warmup_failed",
    "stream_retry", "stream_skipped",
})

EXIT_STAGES = frozenset({"client_exit"})
EXIT_REASONS = frozenset({
    "freezer", "low_memory", "excessive_resource_usage", "signaled", "crash", "crash_native",
    "anr", "user_requested", "user_stopped", "dependency_died", "permission_change",
    "initialization_failure", "other",
})
EXIT_IMPORTANCE = frozenset({
    "foreground", "foreground_service", "visible", "perceptible", "service", "top_sleeping",
    "cant_save_state", "cached", "gone", "unknown",
})
EXCEPTION_TYPE = re.compile(r"[A-Za-z_][A-Za-z0-9_`]{0,95}")
FRAME_METHOD = re.compile(r"[A-Za-z_.<>][A-Za-z0-9_.<>`|]{0,95}")
APP_METHOD = re.compile(r"[A-Za-z_][A-Za-z0-9_.`]{0,95}")
JS_IDENTIFIER = re.compile(r"(?:familyhub|FamilyHub[A-Za-z]{1,24})\.[A-Za-z_][A-Za-z0-9_.]{0,55}")
JS_MESSAGES = frozenset({
    "JavaScript function was unavailable.", "JavaScript type error.",
    "JavaScript reference error.", "JavaScript invocation failed.",
})


def record_client_exit(data):
    if data.keys() - {"stage", "reason", "importance", "age_s", "screen_off_s", "exception", "frames",
                      "app_frame", "js_identifier", "js_message"}:
        return False
    reason, importance = data.get("reason"), data.get("importance")
    age, screen_off = data.get("age_s"), data.get("screen_off_s")
    kind, frames = data.get("exception"), data.get("frames", [])
    app_frame, js_identifier, js_message = (data.get(key) for key in ("app_frame", "js_identifier", "js_message"))
    if (not isinstance(reason, str) or reason not in EXIT_REASONS
            or not isinstance(importance, str) or importance not in EXIT_IMPORTANCE
            or any(value is not None and (type(value) is not int or not 0 <= value <= 2147483647)
                   for value in (age, screen_off))
            or (age is not None and screen_off is not None and screen_off > age)
            or (kind is not None and (not isinstance(kind, str) or not EXCEPTION_TYPE.fullmatch(kind)))
            or not isinstance(frames, list) or len(frames) > 3 or (kind is None and frames)
            or any(not isinstance(frame, str) or not FRAME_METHOD.fullmatch(frame) for frame in frames)
            or (app_frame is not None and (kind is None or not isinstance(app_frame, str) or not APP_METHOD.fullmatch(app_frame)))
            or (js_identifier is not None and (kind != "JSException" or not isinstance(js_identifier, str)
                                               or not JS_IDENTIFIER.fullmatch(js_identifier)))
            or (js_message is not None and (kind != "JSException" or not isinstance(js_message, str)
                                            or len(js_message) > 160 or js_message not in JS_MESSAGES))):
        return False
    details = " frames=" + ",".join(frames) if frames else ""
    if app_frame is not None:
        details += " app_frame=" + app_frame
    if js_identifier is not None:
        details += " js_identifier=" + js_identifier
    if js_message is not None:
        details += ' js_message="' + js_message + '"'
    log.info("client_exit reason=%s importance=%s age_s=%s screen_off_s=%s exception=%s%s",
             reason, importance, age if age is not None else "unknown",
             screen_off if screen_off is not None else "unknown", kind or "none",
             details)
    return True

# AndroidX Media3 1.8 PlaybackException names. Never retain free-form player or network errors.
MEDIA3_ERRORS = frozenset("ERROR_CODE_" + name for name in """
    INVALID_STATE BAD_VALUE PERMISSION_DENIED NOT_SUPPORTED DISCONNECTED AUTHENTICATION_EXPIRED
    PREMIUM_ACCOUNT_REQUIRED CONCURRENT_STREAM_LIMIT PARENTAL_CONTROL_RESTRICTED NOT_AVAILABLE_IN_REGION
    SKIP_LIMIT_REACHED SETUP_REQUIRED END_OF_PLAYLIST CONTENT_ALREADY_PLAYING UNSPECIFIED REMOTE_ERROR
    BEHIND_LIVE_WINDOW TIMEOUT FAILED_RUNTIME_CHECK IO_UNSPECIFIED IO_NETWORK_CONNECTION_FAILED
    IO_NETWORK_CONNECTION_TIMEOUT IO_INVALID_HTTP_CONTENT_TYPE IO_BAD_HTTP_STATUS IO_FILE_NOT_FOUND
    IO_NO_PERMISSION IO_CLEARTEXT_NOT_PERMITTED IO_READ_POSITION_OUT_OF_RANGE PARSING_CONTAINER_MALFORMED
    PARSING_MANIFEST_MALFORMED PARSING_CONTAINER_UNSUPPORTED PARSING_MANIFEST_UNSUPPORTED
    DECODER_INIT_FAILED DECODER_QUERY_FAILED DECODING_FAILED DECODING_FORMAT_EXCEEDS_CAPABILITIES
    DECODING_FORMAT_UNSUPPORTED DECODING_RESOURCES_RECLAIMED AUDIO_TRACK_INIT_FAILED
    AUDIO_TRACK_WRITE_FAILED AUDIO_TRACK_OFFLOAD_INIT_FAILED AUDIO_TRACK_OFFLOAD_WRITE_FAILED
    DRM_UNSPECIFIED DRM_SCHEME_UNSUPPORTED DRM_PROVISIONING_FAILED DRM_CONTENT_ERROR
    DRM_LICENSE_ACQUISITION_FAILED DRM_DISALLOWED_OPERATION DRM_SYSTEM_ERROR DRM_DEVICE_REVOKED
    DRM_LICENSE_EXPIRED
""".split())

LOAD_FAILURE_STAGES = frozenset({"failed", "stream_failed", "next_warmup_failed"})
LOAD_FAILURE_REASONS = frozenset({
    "timeout", "cancelled", "offline", "server_busy", "not_found", "unauthorized", "changed",
    "server_error", "network", "storage_denied", "invalid_data", "io", "player",
})

NATIVE_REASONS = {
    "native_error": MEDIA3_ERRORS,
    "native_paused": frozenset({
        "audio_focus_loss", "audio_output_disconnected", "remote_control", "user_request",
        "end_of_item", "suppressed_too_long", "other",
    }),
    "native_suppressed": frozenset({"transient_audio_focus_loss", "unsuitable_audio_output", "other"}),
}


def valid_playback_reason(stage, reason):
    """True for a known cause, or for an exception type name sent as exception:<Type> (never a message)."""
    if not isinstance(reason, str):
        return False
    if reason in NATIVE_REASONS.get(stage, ()):
        return True
    return stage in LOAD_FAILURE_STAGES and (
        reason in LOAD_FAILURE_REASONS
        or reason.startswith("exception:") and EXCEPTION_TYPE.fullmatch(reason[10:]) is not None
    )


class PlaybackDiagnostics:
    def __init__(self):
        self.actions = OrderedDict()
        self.lock = threading.Lock()

    @staticmethod
    def valid(action):
        return isinstance(action, str) and re.fullmatch(r"[0-9a-f]{32}", action) is not None

    def expire(self, now):
        while self.actions and next(iter(self.actions.values()))[1] <= now - 1800:
            self.actions.popitem(last=False)

    def record(self, owner, action, stage, *, client_ms=None, begin=False, observation=None,
               occurred_at_ms=None, once=False):
        if not self.valid(action):
            return
        with self.lock:
            now = time.monotonic()
            self.expire(now)
            key = owner, action
            if key not in self.actions:
                if not begin:
                    return
                self.actions[key] = (action, now, {})
                owned = [key for key in self.actions if key[0] == owner]
                if len(owned) > 32:
                    del self.actions[owned[0]]
                if len(self.actions) > 256:
                    self.actions.popitem(last=False)
            _, started, events = self.actions[key]
            if once and stage in events:
                return
            event = {"stage": stage}
            if client_ms is None:
                event["server_ms"] = round((now - started) * 1000)
            else:
                event["client_ms"] = client_ms
            # One line per stage in the server log, so slow starts can be read without the phone's screenshots.
            timing = f"server_ms={event['server_ms']}" if "server_ms" in event else f"client_ms={client_ms}"
            details = [timing, *(f"{key}={value}" for key, value in (observation or {}).items())]
            if occurred_at_ms is not None:
                occurred = UNIX_EPOCH + timedelta(milliseconds=occurred_at_ms)
                details.append(f"occurred_at={occurred.isoformat(timespec='milliseconds')}")
            log.info("playback action=%s stage=%s %s", action[:8], stage, " ".join(details))
            if observation is not None:
                recent_observations = [key for key in events if isinstance(key, tuple)]
                event.update(observation)
                observation_key = tuple(event.items())
                if observation_key not in events:
                    if len(recent_observations) >= 32:
                        del events[recent_observations[0]]
                    events[observation_key] = event
            elif len(events) - sum(isinstance(key, tuple) for key in events) < 32:
                events.setdefault(stage, event)

    def recent(self, owner):
        with self.lock:
            self.expire(time.monotonic())
            return [{"action": action, "events": [dict(event) for event in events.values()]}
                    for (profile, _), (action, _, events) in reversed(self.actions.items()) if profile == owner]
