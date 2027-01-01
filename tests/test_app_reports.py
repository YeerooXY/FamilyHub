import logging
from pathlib import Path
import re
import unittest

from music_web.listening import app_reports

APP = Path(__file__).resolve().parents[1] / "clients/FamilyHub.App"
SENT = re.compile(r'\bReport(?:Code)?\("([^"]+)", "([^"]+)"')


class AppReportTests(unittest.TestCase):
    def test_takes_every_report_the_app_sends(self):
        """The app drops a report the server refuses, so an area missing here hides its failures for good."""
        sent = {pair for folder in ("Components", "Pages", "Platforms", "Services") for path in (APP / folder).rglob("*")
                if path.suffix in (".cs", ".razor") for pair in SENT.findall(path.read_text(encoding="utf-8"))}
        self.assertGreater(len(sent), 100)
        self.assertEqual([pair for pair in sorted(sent) if app_reports.parse({"area": pair[0], "event": pair[1]}) is None], [])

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
