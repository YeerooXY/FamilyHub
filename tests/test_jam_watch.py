import threading
import unittest
from collections import deque

from music_web.listening import jam_watch


class Pool:
    def __init__(self, waiting):
        self.lock = threading.Lock()
        self.queue = deque(range(waiting))


class Dispatcher:
    def __init__(self, waiting):
        self.pools = {"ordinary": Pool(waiting)}


class JamWatchTest(unittest.TestCase):
    def watch(self, waiting, restarts):
        dispatcher = Dispatcher(waiting)
        return dispatcher, jam_watch.JamWatch(dispatcher, limit=12, strikes=3, interval=15, restart=lambda: restarts.append(1),
                                              probe=lambda: True)

    def test_restarts_only_after_the_queue_stays_long(self):
        restarts = []
        dispatcher, watch = self.watch(40, restarts)
        self.assertEqual([watch.check(), watch.check(), restarts], [False, False, []])
        self.assertTrue(watch.check())
        self.assertEqual(restarts, [1])

    def test_a_short_burst_resets_the_count(self):
        restarts = []
        dispatcher, watch = self.watch(40, restarts)
        watch.check(), watch.check()
        dispatcher.pools["ordinary"].queue.clear()
        self.assertFalse(watch.check())
        dispatcher.pools["ordinary"].queue.extend(range(40))
        self.assertEqual([watch.check(), watch.check()], [False, False])
        self.assertEqual(restarts, [])

    def test_no_answer_counts_even_with_a_short_queue(self):
        restarts = []
        dispatcher = Dispatcher(0)
        watch = jam_watch.JamWatch(dispatcher, limit=12, strikes=3, interval=15, restart=lambda: restarts.append(1), probe=lambda: False)
        self.assertEqual([watch.check(), watch.check(), watch.check()], [False, False, True])
        self.assertEqual(restarts, [1])

    def test_dump_names_every_thread(self):
        text = jam_watch.thread_dump()
        self.assertIn("--- thread MainThread", text)


if __name__ == "__main__":
    unittest.main()
