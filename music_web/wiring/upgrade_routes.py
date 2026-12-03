"""Routes and helpers moved out of create_app. Dependencies arrive in `ctx`, so every body keeps its original names."""
from flask import abort, g, jsonify, request


def register(app, ctx):
    allow, cfg, finder, upgrades = ctx.allow, ctx.cfg, ctx.finder, ctx.upgrades

    @app.get("/api/server/upgrades")
    def server_upgrades():
        if g.user not in cfg["ADMIN_USERS"]:
            return jsonify(error="Only an admin can view upgrades."), 403
        upgrades.start_scan(force="refresh" in request.args)
        response = jsonify(dict(upgrades.snapshot(), albums=finder.snapshot() if finder else [], automatic=bool(finder)))
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.post("/api/server/upgrades/<old_id>/<action>")
    def server_upgrade_action(old_id, action):
        if g.user not in cfg["ADMIN_USERS"]:
            return jsonify(error="Only an admin can change upgrades."), 403
        if action not in ("approve", "skip") or not app.intake.ID_RE.fullmatch(old_id):
            abort(404)
        if not allow("server-upgrade:" + g.user, 60, 60):
            return jsonify(error="Wait a minute before changing more upgrades."), 429
        if action == "skip":
            return (jsonify(status="skipped"), 200) if upgrades.skip(old_id) else (jsonify(error="No upgrade waiting."), 404)
        problem = upgrades.approve(old_id, g.user)
        return (jsonify(error=problem), 409) if problem else (jsonify(status="working"), 202)
