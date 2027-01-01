"""What one device may change on another, and the bell that calls a device to collect it."""
import threading

# Volume, shuffle and repeat carry the wished value and not "switch over", so a press that arrives twice does no harm.
VALUES = {
    'volume': lambda value: type(value) in (int, float) and 0 <= value <= 1,
    'shuffle': lambda value: type(value) is bool,
    'repeat': lambda value: value in ('off', 'all', 'one'),
}
SETTINGS = (*VALUES, 'stop')


def accepted(value):
    """The changes a device takes from others. Older apps name none, and an iPhone leaves volume out: only its buttons change it."""
    return tuple(action for action in SETTINGS if action in value) if isinstance(value, list) else ()


def outdated(waiting, action):
    """True for a waiting press that a new one replaces: only the latest wish counts, and a stop ends the presses before it."""
    return waiting == action or action == 'stop' and waiting not in ('queue', 'volume')


class Bell:
    """A device waits here for a press on another device. The press is then answered at once; without the bell the next check-in
    brings it, up to five seconds later. The bell only calls: the check-in alone hands out what waits, each press once."""

    SECONDS = 20
    # Fewer than the threads of the bell's lane (http_dispatch.py), so that lane always has some left to answer.
    MOST = 20

    def __init__(self):
        self.changed = threading.Condition()
        self.waiting = {}
        self.called = set()
        self.closed = False

    def ring(self, key):
        with self.changed:
            self.called.add(key)
            self.changed.notify_all()

    def collected(self, key):
        """The device has checked in: nothing older may call it again."""
        with self.changed:
            self.called.discard(key)

    def close(self):
        """Lets every device go, so a stopping server does not wait for them."""
        with self.changed:
            self.closed = True
            self.changed.notify_all()

    def wait(self, key, seconds=SECONDS):
        """True as soon as something waits for this device, False when the time is up, None when too many devices wait already."""
        with self.changed:
            if key not in self.waiting and len(self.waiting) >= self.MOST: return None
            # A phone that changed networks asks again while its lost request still waits here: the new one replaces it.
            mine = self.waiting[key] = object()
            self.changed.notify_all()
            self.changed.wait_for(lambda: self.closed or key in self.called or self.waiting.get(key) is not mine, seconds)
            if self.waiting.get(key) is not mine: return False
            del self.waiting[key]
            if key not in self.called: return False
            self.called.discard(key)
            return True
