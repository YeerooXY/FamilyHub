"""Routes and helpers moved out of create_app. Dependencies arrive in `ctx`, so every body keeps its original names."""
from flask import jsonify, render_template, request
from flask_wtf.csrf import CSRFError
from werkzeug.exceptions import HTTPException
from .app_text import HTTP_TEXT
from .app_errors import ApiError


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
        app.logger.error("Request failed at %s: %s", request.endpoint, type(error).__name__)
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
