import logging
import unittest

from music_web.listening import app_reports


class AppReportTests(unittest.TestCase):
    def test_accepts_categories_and_rejects_free_text(self):
        good = app_reports.parse({"area": "fitness", "event": "save_failed", "reason": "HttpRequestException",
                                  "occurred_at_ms": 1796745954000, "platform": "android", "version": "3.0.6"})
        self.assertEqual(good["area"], "fitness")
        for bad in ({"area": "fitness", "event": "save failed"}, {"area": "bank", "event": "x"},
                    {"area": "fitness", "event": "x", "reason": "could not reach http://host/path"},
                    {"area": "fitness", "event": "x", "message": "hi"}, {"area": "fitness", "event": "x", "version": "beta"},
                    {"area": "network", "event": "lost", "occurred_at_ms": -1}, []):
            self.assertIsNone(app_reports.parse(bad), bad)

    def test_rate_limit_and_recent_order(self):
        now = [1000.0]
        reports = app_reports.AppReports(clock=lambda: now[0])
        report = app_reports.parse({"area": "network", "event": "network_lost"})
        with self.assertLogs("music_web.reports", logging.INFO):
            results = [reports.record("alex", report) for _ in range(app_reports.PER_MINUTE + 5)]
        self.assertEqual(results.count(True), app_reports.PER_MINUTE)
        now[0] += 61
        with self.assertLogs("music_web.reports", logging.INFO):
            self.assertTrue(reports.record("alex", app_reports.parse({"area": "wordle", "event": "sync_failed"})))
        self.assertEqual(reports.recent("alex")[0]["event"], "sync_failed")
        self.assertEqual(reports.recent("sam"), [])

    def test_failures_are_warnings_and_network_is_info(self):
        reports = app_reports.AppReports(clock=lambda: 2000.0)
        with self.assertLogs("music_web.reports", logging.INFO) as logs:
            reports.record("alex", app_reports.parse({"area": "network", "event": "vpn_lost", "occurred_at_ms": 1_900_000}))
            reports.record("alex", app_reports.parse({"area": "treadmill", "event": "connect_failed", "reason": "TimeoutException"}))
        records = [(record.levelno, record.getMessage()) for record in logs.records]
        self.assertIn((logging.INFO, "report area=network event=vpn_lost late_s=100"), records)
        self.assertIn((logging.WARNING, "report area=treadmill event=connect_failed reason=TimeoutException"), records)


if __name__ == "__main__":
    unittest.main()
