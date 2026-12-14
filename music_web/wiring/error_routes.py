"""Routes and helpers moved out of create_app. Dependencies arrive in `ctx`, so every body keeps its original names."""
import os
import traceback

from flask import jsonify, render_template, request
from flask_wtf.csrf import CSRFError
from werkzeug.exceptions import HTTPException
from .app_text import HTTP_TEXT
from .app_errors import ApiError

SERVER_CODE = (os.sep + "music_web" + os.sep, os.sep + "music_intake" + os.sep)


def failing_line(error):
    """' at playlist_operation.py:91 in status' for the deepest frame in the server's own code, or ''."""
    try:
        frames = traceback.extract_tb(error.__traceback__)
        own = [frame for frame in frames if any(part in frame.filename for part in SERVER_CODE)]
        frame = (own or frames)[-1]
        return f" at {os.path.basename(frame.filename)}:{frame.lineno} in {frame.name}"
    except Exception:  # noqa: BLE001 - the error log must never fail
        return ""


def register(app, ctx):
    @app.errorhandler(ApiError)
    def api_error(e):
        return jsonify(error=e.message), e.code

    @app.errorhandler(HTTPException)
    def http_error(e):
        # The jam watchdog's loopback probe is rejected on purpose every 15 s (see guard_routes); it is not a client fault.
        if e.code == 400 and not (request.path == "/api/health" and request.host.startswith("127.0.0.1:")):
            # Names the failed check (for example a missing CSRF session token); never logs token values.
            app.logger.warning("Rejected request at %s", request.endpoint)
        text = HTTP_TEXT.get(e.code, "Request failed.")
        return (jsonify(error=text) if request.path.startswith("/api/") else text), e.code

    @app.errorhandler(Exception)
    def unexpected_error(error):
        # The innermost server frame names the failing line; values stay out of the journal.
        app.logger.error("Request failed at %s: %s%s", request.endpoint, type(error).__name__, failing_line(error))
        if request.path.startswith("/api/"):
            return jsonify(error="Request failed."), 500
        return "Request failed.", 500

    @app.errorhandler(CSRFError)
    def csrf_error(error):
        if request.endpoint in ("login", "logout") and request.method == "POST":
            return render_template("account_retry.html"), 400
        if request.path.startswith("/api/"):
            app.logger.warning("Rejected CSRF check at %s", request.endpoint)
            return jsonify(error="Your session changed. Reload FamilyHub and try again.", code="csrf"), 400
        return http_error(error)
