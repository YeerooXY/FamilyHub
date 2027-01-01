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

    def test_a_failed_preview_ends_after_a_few_requests(self):
        job = {}
        with Flask(__name__).app_context():
            answers = [preparing_guard.unavailable(job)[1] for _ in range(8)]
        self.assertEqual(answers, [503] * 5 + [410] * 3)


if __name__ == '__main__':
    unittest.main()
