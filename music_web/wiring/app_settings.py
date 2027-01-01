"""Limits and default settings of the music web server."""

from ..library.review_confidence import DEFAULT_AUTO_RESOLUTIONS_PER_HOUR

MAX_UPLOAD = 512 << 20
SESSION_HOURS = 12
REMEMBER_HOURS = 30 * 24
MAX_JOBS = 50
MAX_VERIFIED_SOURCES = 4096  # Keep a full family library warm while bounding manifest memory.
PREVIEW_TTL = 2 * 60 * 60
MAX_PREVIEWS = 24
PLAYBACK_PROBLEMS = frozenset({"interrupted", "early_end", "unexpected_pause", "native_paused", "native_suppressed",
                               "native_error", "player_error", "stream_failed", "failed", "resume_failed",
                               "next_warmup_failed"})
MAX_CACHE_BYTES = 16 << 30
MIN_FREE_BYTES = 256 << 20


DEFAULTS = {
    "CLI_PATH": "/usr/local/lib/familyhub/music-intake.py",
    "WORKSPACE": "/srv/familyhub/data/quarantine/music/intake",
    "STATE_DIR": None,
    "STATE_BACKUP_DIR": None,
    "SONG_COPY": None,
    "WAITRESS_THREADS": 4,
    "LIBRARY": "/srv/familyhub/data/media/music",
    "NAVIDROME_URL": "http://127.0.0.1:4533",
    "PLAYER_URL": "https://familyhub.example.ts.net:8443/",
    "PUBLIC_ORIGIN": "https://familyhub.example.ts.net:8444",
    "ALLOWED_USERS": [],
    "FAMILY_PROFILES": False,
    "BROWSER_PLAYER": True,
    "ADMIN_USERS": [],
    "PROFILE_PASSWORD_HASHES": {},
    "REQUIRE_PROFILE_PASSWORDS": False,
    "AUTO_RESOLUTIONS_PER_HOUR": DEFAULT_AUTO_RESOLUTIONS_PER_HOUR,
    "SECRET_FILE": "/etc/familyhub/music-web.secret",
    "MAX_UPLOAD": MAX_UPLOAD,
    "REQUIRE_FINISHED_AUDIO": True,
}
