"""Routes and helpers moved out of create_app. Dependencies arrive in `ctx`, so every body keeps its original names."""
from types import SimpleNamespace
from flask import g, jsonify, request
from ..listening.playback_diagnostics import (
    CLIENT_STAGES, NATIVE_STAGES, EXIT_STAGES, record_client_exit, valid_playback_reason,
)
from ..listening import app_reports
from .app_settings import PLAYBACK_PROBLEMS
from .app_errors import ApiError


def register(app, ctx):
    body_now, log, playback_diagnostics = ctx.body_now, ctx.log, ctx.playback_diagnostics

    def job_playback_stage(job, stage, *, once=False):
        playback_diagnostics.record(job["owner"], job.get("play_action"), stage, once=once)

    @app.route("/api/playback/diagnostics", methods=["GET", "POST"])
    def playback_diagnostic_events():
        if request.method == "GET":
            return jsonify(actions=playback_diagnostics.recent(g.user))
        data = body_now()(limit=1024)
        action, stage, elapsed = (data.get(key) for key in ("action", "stage", "elapsed_ms"))
        if isinstance(stage, str) and stage in EXIT_STAGES:
            if not record_client_exit(data):
                raise ApiError("Invalid client exit report.")
            return jsonify(ok=True)
        if (not playback_diagnostics.valid(action) or not isinstance(stage, str)
                or (stage not in CLIENT_STAGES and stage not in NATIVE_STAGES)
                or type(elapsed) is not int or not 0 <= elapsed <= 3600000):
            raise ApiError("Invalid playback timing.")
        observation = {}
        if stage in NATIVE_STAGES:
            position = data.get("position_ms")
            if type(position) is not int or not 0 <= position <= 86400000:
                raise ApiError("Invalid playback position.")
            observation["position_ms"] = position
        reason = data.get("reason")
        if valid_playback_reason(stage, reason):
            observation["reason"] = reason
        occurred_at = data.get("occurred_at_ms")
        if type(occurred_at) is not int or not 0 <= occurred_at <= 253402300799999:
            occurred_at = None
        playback_diagnostics.record(g.user, action, "client_" + stage, client_ms=elapsed, begin=True,
                                    observation=observation or None, occurred_at_ms=occurred_at)
        # Interruptions reach the server journal with their position and reason, so a stop can be explained after the
        # in-memory timings expire (they last 30 minutes).
        if stage in PLAYBACK_PROBLEMS and observation.get("reason") not in ("user_request", "end_of_item", "remote_control"):
            seconds = observation.get("position_ms", 0) // 1000
            log.warning("playback %s at %d:%02d%s action=%s", stage, seconds // 60, seconds % 60,
                        " reason=" + observation["reason"] if "reason" in observation else "", action[:8])
        return jsonify(ok=True)

    reports = app_reports.AppReports()

    @app.route("/api/app/reports", methods=["GET", "POST"])
    def app_report_events():
        if request.method == "GET":
            return jsonify(reports=reports.recent(g.user))
        report = app_reports.parse(body_now()(limit=1024))
        if report is None:
            raise ApiError("Invalid app report.")
        reports.record(g.user, report)
        return jsonify(ok=True)

    return SimpleNamespace(job_playback_stage=job_playback_stage)
