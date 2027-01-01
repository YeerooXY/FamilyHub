"""Answer for a job's media while playback is still being prepared.

A player that ignores Retry-After asked thousands of times a minute on 1 Dec 2026. Past the cap the
answer becomes "gone", which players treat as final, so the loop ends."""
from flask import jsonify

PREPARING_REQUEST_CAP = 400
UNAVAILABLE_REQUEST_CAP = 5


def preparing(job):
    job["preparing_hits"] = job.get("preparing_hits", 0) + 1
    if job["preparing_hits"] > PREPARING_REQUEST_CAP:
        return jsonify(error="Playback could not be prepared. Start it again."), 410
    return jsonify(error="Preparing playback."), 503, {"Retry-After": "1"}


def unavailable(job):
    """A preview that failed while a player read it: Windows asked for its playlist 41 times a second (31 Dec 2026)."""
    job["unavailable_hits"] = job.get("unavailable_hits", 0) + 1
    if job["unavailable_hits"] > UNAVAILABLE_REQUEST_CAP:
        return jsonify(error="Preview unavailable. Start it again."), 410
    return jsonify(error="Preview unavailable."), 503, {"Retry-After": "1"}
