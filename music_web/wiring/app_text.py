"""Messages the music web server shows for job steps, upload failures and HTTP errors."""
from flask import request

STEP_TEXT = {"fetch": "Downloading audio", "stage": "Checking the audio file", "import": "Importing to the library",
             "prepare": "Preparing listening audio"}
# Known upload failures: (log label, message for the person who uploaded). Matched on the intake's
# own wording, so no path or URL from the error text reaches the log or the app.
UPLOAD_FAILURES = (
    ("not-audio", "cannot read this file as audio", "This file isn't an audio file the server can read."),
    ("video", "contains a video stream", "This is a video file. Upload the audio only."),
    ("several-tracks", "expected exactly one audio stream", "This file has more than one audio track."),
    ("damaged", "does not decode cleanly", "This file is damaged or cut off partway, so it can't be played reliably."),
    ("no-length", "no usable duration", "The server couldn't tell how long this song is. The file may be damaged."),
    ("timeout", "cancelled or timed out", "The server took too long with this file. Try it again when the server is less busy."),
)

def upload_failure(error):
    text = str(error)
    return next(((label, message) for label, needle, message in UPLOAD_FAILURES if needle in text), None)

FAIL_TEXT = {"fetch": "Download failed. Check the link and try again.",
             "stage": "This file could not be read as audio.",
             "import": "Import failed. Try a different album or title, or ask the administrator.",
             "prepare": "The server could not finish preparing audio. Try again."}
DONE_TEXT = "Saved to your library."
HTTP_TEXT = {400: "Request rejected. Reload the page and try again.", 401: "Sign in required.", 403: "Request rejected.",
             404: "Not found.", 405: "Method not allowed.", 413: "The upload is too large.", 429: "Too many requests."}


def in_hungarian():
    """Whether a program wants its answers in Hungarian. The app sends no language and translates the English ones itself."""
    return request.accept_languages.best_match(('en', 'hu')) == 'hu'
