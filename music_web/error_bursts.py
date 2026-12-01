"""Names the route, status and kind of client behind a burst of failed requests, so a retry loop is found at once."""
import re
import time
from threading import Lock

WINDOW = 60
THRESHOLD = 100
SYSTEMS = (('Android', 'android'), ('iPhone', 'iphone'), ('iPad', 'ipad'), ('Windows', 'windows'), ('Macintosh', 'mac'), ('Linux', 'linux'))


def client_kind(agent):
    """A coarse client label (no versions, no identifiers): app stack plus system."""
    agent = agent or ''
    stack = re.match(r'[A-Za-z][A-Za-z0-9_.-]{0,23}', agent)
    system = next((label for needle, label in SYSTEMS if needle in agent), 'other')
    return f"{stack.group(0).lower() if stack else 'none'}/{system}"


class ErrorBursts:
    def __init__(self, log, clock=time.monotonic):
        self.log, self.clock = log, clock
        self.lock = Lock()
        self.counts, self.window_end = {}, clock() + WINDOW

    def note(self, route, status, agent):
        now = self.clock()
        with self.lock:
            if now >= self.window_end:
                bursts = {key: count for key, count in self.counts.items() if count >= THRESHOLD}
                self.counts, self.window_end = {}, now + WINDOW
            else:
                bursts = {}
            key = (route, status, client_kind(agent))
            self.counts[key] = self.counts.get(key, 0) + 1
        for (route_name, code, kind), count in bursts.items():
            self.log.warning('Burst of failed requests: %d in a minute, %s -> %d from %s', count, route_name, code, kind)
