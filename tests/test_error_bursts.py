import logging
import unittest
from unittest.mock import Mock

from music_web.error_bursts import ErrorBursts, client_kind


class Clock:
    now = 0.0

    def __call__(self):
        return self.now


class ErrorBurstTests(unittest.TestCase):
    def test_kind_has_no_versions_or_identifiers(self):
        self.assertEqual(client_kind('Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36'), 'mozilla/android')
        self.assertEqual(client_kind('okhttp/4.12.0'), 'okhttp/other')
        self.assertEqual(client_kind(None), 'none/other')

    def test_a_burst_is_named_once_and_quiet_traffic_is_not(self):
        clock, log = Clock(), Mock(spec=logging.Logger)
        bursts = ErrorBursts(log, clock)
        for _ in range(150):
            bursts.note('GET /api/jobs/<job_id>/media/<asset>', 503, 'Mozilla/5.0 (Linux; Android 14)')
        for _ in range(5):
            bursts.note('GET /api/x', 404, 'curl/8')
        log.warning.assert_not_called()
        clock.now = 61
        bursts.note('GET /api/x', 404, 'curl/8')
        log.warning.assert_called_once()
        self.assertIn('150 in a minute', log.warning.call_args.args[0] % log.warning.call_args.args[1:])
        self.assertIn('mozilla/android', log.warning.call_args.args[-1])
