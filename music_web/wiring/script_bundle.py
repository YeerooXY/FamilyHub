"""Serves static/app.js as one script built from the ordered parts in static/app/.

The page runs the parts as a single classic script, so top-level functions and state stay shared and hoisting
works across parts exactly as it did in the single file. The endpoint stays `static`, so guards and metrics
treat the bundle like any other static file.
"""
import hashlib
from pathlib import Path
from flask import Response, request


def bundle_source(parts_dir):
    return b"".join(path.read_bytes() for path in sorted(Path(parts_dir).glob("*.js")))


def register(app):
    parts_dir = Path(app.static_folder) / "app"
    plain_static = app.view_functions["static"]
    cached = {"key": None, "body": b"", "etag": ""}

    def static(filename):
        if filename != "app.js":
            return plain_static(filename=filename)
        files = sorted(parts_dir.glob("*.js"))
        key = tuple((path.name, path.stat().st_mtime_ns, path.stat().st_size) for path in files)
        if cached["key"] != key:
            body = bundle_source(parts_dir)
            cached.update(key=key, body=body, etag=hashlib.sha256(body).hexdigest()[:32])
        response = Response(cached["body"], mimetype="text/javascript")
        response.set_etag(cached["etag"])
        response.cache_control.no_cache = True
        return response.make_conditional(request)

    app.view_functions["static"] = static
