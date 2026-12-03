import threading
import unittest

from music_web.sources.source_search import Cache, GrabRefs, Identity


class SourceSearchCache(unittest.TestCase):
    def test_identical_searches_share_one_request_and_answers_expire(self):
        now, calls, gate = [100.0], [], threading.Event()
        cache = Cache(clock=lambda: now[0])

        def slow():
            calls.append(1)
            gate.wait(2)
            return ['row']

        answers = []
        workers = [threading.Thread(target=lambda: answers.append(cache.get(('a',), 60, slow))) for _ in range(3)]
        for worker in workers:
            worker.start()
        while not calls:
            pass
        gate.set()
        for worker in workers:
            worker.join()
        self.assertEqual(answers, [['row']] * 3)
        self.assertEqual(len(calls), 1)
        self.assertEqual(cache.get(('a',), 60, slow), ['row'])
        self.assertEqual(len(calls), 1)
        now[0] += 61
        cache.get(('a',), 60, slow)
        self.assertEqual(len(calls), 2)

    def test_a_failed_search_is_retried_soon_and_the_oldest_entries_leave(self):
        now = [0.0]
        cache = Cache(limit=2, clock=lambda: now[0])
        self.assertIsNone(cache.get(('x',), 600, lambda: None))
        now[0] += 16
        self.assertEqual(cache.get(('x',), 600, lambda: ['ok']), ['ok'])
        cache.get(('y',), 600, lambda: 1)
        cache.get(('z',), 600, lambda: 2)
        self.assertNotIn(('x',), cache.store)
        cache.drop(lambda key: key == ('y',))
        self.assertEqual(list(cache.store), [('z',)])


class GrabReferences(unittest.TestCase):
    def rows(self):
        return [dict(guid='g1', indexerId=3, torrent_title='T', torrent_hash='h'),
                dict(guid='g2', indexerId=9, torrent_title='U', torrent_hash=''),
                dict(guid=None, indexerId=3, torrent_title='V', torrent_hash='')]

    def test_references_belong_to_one_profile_and_indexer_and_expire(self):
        now = [10.0]
        refs = GrabRefs(seconds=100)
        rows = self.rows()
        refs.issue(rows, 'ann', {3}, clock=lambda: now[0])
        self.assertEqual(len(rows[0]['guid']), 24)
        self.assertNotIn('indexerId', rows[1])
        self.assertNotIn('guid', rows[1])
        ref = rows[0]['guid']
        self.assertEqual(refs.find(ref, 'ann', 3, clock=lambda: now[0])[2], 'g1')
        self.assertIsNone(refs.find(ref, 'bob', 3, clock=lambda: now[0]))
        self.assertIsNone(refs.find(ref, 'ann', 4, clock=lambda: now[0]))
        self.assertIsNone(refs.find(ref, 'ann', 3, clock=lambda: now[0] + 100))


class Identities(unittest.TestCase):
    def test_identity_is_a_plain_value(self):
        film = Identity('movie', '6', ('Return of the Jedi',), 1983, external={'imdb_id': 'tt0086190'})
        self.assertEqual(film, Identity('movie', '6', ('Return of the Jedi',), 1983, external={'imdb_id': 'tt0086190'}))


if __name__ == '__main__':
    unittest.main()
