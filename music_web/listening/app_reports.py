"""App-wide failure and network reports: one path for every feature (8 Dec 2026).

Clients send an area, an event and a cause category (an exception type name or a short code), never messages, URLs or
user text. Each report becomes one journal line, so a failure can be read from the server log without screenshots.
"""
from collections import deque
import logging
import re
import threading
import time

log = logging.getLogger("music_web.reports")

AREAS = frozenset({"app", "network", "music", "playback", "movies", "fitness", "treadmill", "wordle", "files", "sudoku", "games",
                   "food", "groceries", "phone-notices", "access-keys"})
# Network changes are expected; everything else is a failure and is logged as a warning.
INFO_AREAS = frozenset({"network"})
EVENT = re.compile(r"[a-z][a-z0-9_]{0,47}\Z")
REASON = re.compile(r"[A-Za-z][A-Za-z0-9_.:`]{0,95}\Z")
PLATFORMS = frozenset({"android", "ios", "windows", "web", "other"})
KEYS = frozenset({"area", "event", "reason", "occurred_at_ms", "platform", "version"})
VERSION = re.compile(r"\d{1,3}(\.\d{1,3}){1,3}\Z")
PER_MINUTE = 120
KEPT = 200


def parse(data):
    """The validated report, or None when any field is outside the allow-lists."""
    if not isinstance(data, dict) or data.keys() - KEYS:
        return None
    area, event, reason = data.get("area"), data.get("event"), data.get("reason")
    if area not in AREAS or not isinstance(event, str) or not EVENT.match(event):
        return None
    if reason is not None and (not isinstance(reason, str) or not REASON.match(reason)):
        return None
    occurred = data.get("occurred_at_ms")
    if occurred is not None and (type(occurred) is not int or not 0 <= occurred <= 253402300799999):
        return None
    platform, version = data.get("platform"), data.get("version")
    if platform is not None and platform not in PLATFORMS:
        return None
    if version is not None and (not isinstance(version, str) or not VERSION.match(version)):
        return None
    return {"area": area, "event": event, "reason": reason, "occurred_at_ms": occurred,
            "platform": platform, "version": version}


class AppReports:
    """Recent reports per user, kept in memory, with a per-user rate limit so a looping client cannot flood the log."""

    def __init__(self, clock=time.time):
        self.clock = clock
        self.lock = threading.Lock()
        self.recent_by_user = {}
        self.window = {}

    def record(self, user, report):
        now = self.clock()
        with self.lock:
            start, count = self.window.get(user, (now, 0))
            if now - start >= 60:
                start, count = now, 0
            if count >= PER_MINUTE:
                return False
            self.window[user] = (start, count + 1)
            entry = dict(report, received_at_ms=int(now * 1000))
            self.recent_by_user.setdefault(user, deque(maxlen=KEPT)).append(entry)
        at = report["occurred_at_ms"]
        late = f" late_s={max(0, int(now - at / 1000))}" if at and now - at / 1000 >= 5 else ""
        level = logging.INFO if report["area"] in INFO_AREAS else logging.WARNING
        log.log(level, "report area=%s event=%s%s%s%s%s", report["area"], report["event"],
                f" reason={report['reason']}" if report["reason"] else "",
                f" platform={report['platform']}" if report["platform"] else "",
                f" version={report['version']}" if report["version"] else "", late)
        return True

    def recent(self, user):
        with self.lock:
            return list(reversed(self.recent_by_user.get(user, ())))
