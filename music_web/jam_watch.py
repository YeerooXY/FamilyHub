"""Notice when every HTTP worker is stuck, record where each thread is waiting, and let systemd restart the service.

Seen on 29 Nov 2026: all workers stopped answering, 200+ connections piled up and the app could not reach the server.
The thread dump written here shows what they were waiting for, so the cause can be fixed instead of guessed.
"""
import logging
import os
import signal
import sys
import threading
import time
import traceback

log = logging.getLogger("music_web.jam_watch")


def queued(dispatcher):
    """Requests waiting for a worker in the lane that serves ordinary requests (and the health check)."""
    pool = dispatcher.pools["ordinary"]
    with pool.lock:
        return len(pool.queue)


def thread_dump():
    names = {thread.ident: thread.name for thread in threading.enumerate()}
    lines = []
    for ident, frame in sys._current_frames().items():
        lines.append(f"--- thread {names.get(ident, ident)}")
        lines.extend(line.rstrip() for line in traceback.format_stack(frame)[-14:])
    return "\n".join(lines)


class JamWatch:
    def __init__(self, dispatcher, *, limit=12, strikes=4, interval=15, restart=None, clock=time.monotonic):
        self.dispatcher, self.limit, self.strikes, self.interval = dispatcher, limit, strikes, interval
        self.restart = restart or self.stop_service
        self.count = 0
        self.clock = clock

    def check(self):
        """One sample. Returns True when the jam has lasted `strikes` samples in a row and a restart was started."""
        self.count = self.count + 1 if queued(self.dispatcher) >= self.limit else 0
        if self.count < self.strikes:
            return False
        log.error("HTTP workers are stuck (%d requests waiting for %d s). Thread dump:\n%s",
                  queued(self.dispatcher), self.count * self.interval, thread_dump())
        self.restart()
        return True

    @staticmethod
    def stop_service():
        # A clean stop first so state is saved; systemd restarts the service (Restart=on-failure) after the non-zero exit.
        threading.Timer(15, os._exit, args=(70,)).start()
        os.kill(os.getpid(), signal.SIGTERM)

    def run(self):
        while True:
            time.sleep(self.interval)
            try:
                if self.check():
                    return
            except Exception:  # The watcher itself must never take the service down.
                log.exception("Jam watch failed")


def start(dispatcher):
    threading.Thread(target=JamWatch(dispatcher).run, name="jam-watch", daemon=True).start()
