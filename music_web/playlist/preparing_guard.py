"""Answer for a job's media while playback is still being prepared.

A player that ignores Retry-After asked thousands of times a minute on 1 Dec 2026. Past the cap the
answer becomes "gone", which players treat as final, so the loop ends."""
from flask import jsonify

PREPARING_REQUEST_CAP = 400


def preparing(job):
    job["preparing_hits"] = job.get("preparing_hits", 0) + 1
    if job["preparing_hits"] > PREPARING_REQUEST_CAP:
        return jsonify(error="Playback could not be prepared. Start it again."), 410
    return jsonify(error="Preparing playback."), 503, {"Retry-After": "1"}
