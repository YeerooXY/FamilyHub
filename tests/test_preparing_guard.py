import unittest

from flask import Flask

from music_web.playlist import preparing_guard


class PreparingGuardTests(unittest.TestCase):
    def test_retry_after_then_gone_past_the_cap(self):
        job = {}
        with Flask(__name__).app_context():
            body, status, headers = preparing_guard.preparing(job)
            self.assertEqual((status, headers['Retry-After']), (503, '1'))
            job['preparing_hits'] = preparing_guard.PREPARING_REQUEST_CAP
            self.assertEqual(preparing_guard.preparing(job)[1], 410)


if __name__ == '__main__':
    unittest.main()
