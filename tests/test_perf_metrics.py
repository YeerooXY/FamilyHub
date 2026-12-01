import json
import logging
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

import test_family_profiles as family
from test_music_web import Base
from flask import Flask, Response, request

from music_web.perf_metrics import (
    BUCKETS_MS, CLIENT_BATCHES, CLIENT_DAYS, DAY, HOUR, SERVER_HOURS,
    ClientMetrics, RequestMetrics, register_hooks,
)


POST = '/api/client-metrics'
GET = '/api/server/perf'
BATCH = {
    'platform': 'android', 'version': '2.2.0', 'install': 'device-a', 'period_s': 600,
    'screens': {'search': {'n': 12, 'p50': 80, 'p90': 140, 'max': 300, 'long_tasks': 1,
                           'blocking_ms': 70, 'slow_frames': 3}},
    'requests': {'GET /api/playlists/<pid>': {'n': 4, 'p50': 220, 'p90': 400,
                                              'bytes_in': 123456, 'bytes_out': 300, 'errors': 0}},
    'start': {'to_home_ms': 2100, 'js_kb': 691, 'css_kb': 495, 'js_files': 26, 'css_files': 32},
    'memory': {'heap_mb': 9.5, 'dom_nodes': 1211},
}


class RecorderTests(TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.path = self.root / 'perf.json'
        self.now = 20000 * DAY
        self.log = logging.getLogger('music_web')
        self.metrics = self.recorder()

    def recorder(self):
        return RequestMetrics(self.path, self.log, lambda: self.now)

    def test_histograms_merge_across_hours_and_order_by_total_time(self):
        for _ in range(19):
            self.metrics.record('GET /library', 12, 200, 1, 100)
        self.now += HOUR
        self.metrics.record('GET /library', 1500, 500, 7, 0)
        self.metrics.record('GET /other', 1600, 200, 0, 99)
        _, hours = self.metrics.snapshot()
        self.assertEqual(len(hours), 2)
        histogram = hours[int(self.now // HOUR) - 1]['GET /library']['histogram']
        self.assertEqual(histogram[BUCKETS_MS.index(12)], 19)
        self.assertEqual(len(histogram), len(BUCKETS_MS) + 1)
        _, routes = self.metrics.report()
        self.assertEqual(routes[0], {'route': 'GET /library', 'n': 20, 'p50_ms': 12, 'p95_ms': 12,
                                     'bytes_out': 1900, 'bytes_in': 26, 'errors': 1})
        self.assertEqual(routes[1]['p95_ms'], 1600)
        self.metrics.record('GET /library', 80000, 200, 0, 0)
        self.assertEqual(self.metrics.report()[1][0]['p95_ms'], 1500)
        self.metrics.record('GET /library', 80000, 200, 0, 0)
        self.assertEqual(self.metrics.report()[1][0]['p95_ms'], 80000)

    def test_persistence_round_trip_and_hourly_expiry(self):
        self.metrics.record('GET /old', 15, 200, 0, 100)
        self.now += (SERVER_HOURS - 1) * HOUR
        self.metrics.record('GET /recent', 5, 200, 0, 12)
        self.metrics.flush()
        loaded = self.recorder()
        self.assertEqual(loaded.report(), self.metrics.report())
        self.now += HOUR
        self.assertEqual([row['route'] for row in loaded.report()[1]], ['GET /recent'])
        loaded.flush()
        self.assertEqual(len(json.loads(self.path.read_text(encoding='utf-8'))), 1)

    def test_corrupt_file_is_ignored(self):
        for data in ('{broken', '[]', json.dumps({str(int(self.now // HOUR)): {'GET /broken': {'histogram': []}}})):
            with self.subTest(data=data):
                self.path.write_text(data, encoding='utf-8')
                self.assertEqual(self.recorder().report()[1], [])

    def test_flask_hooks_use_templates_and_log_only_one_line_for_a_slow_request(self):
        app = Flask('music_web')
        metrics = register_hooks(app, {'WORKSPACE': self.root})

        @app.route('/api/playlists/<pid>', methods=['GET', 'POST'])
        def playlist(pid):
            if request.method == 'POST':
                return 'done', 500
            return Response(iter(['streamed']), headers={'Content-Length': '8'})

        client = app.test_client()
        with patch('music_web.perf_metrics.perf_counter', side_effect=[0, 1.25]), self.assertLogs(app.logger, logging.WARNING) as logs:
            self.assertEqual(client.post('/api/playlists/private-id?search=secret', data=b'input').status_code, 500)
        self.assertEqual([(entry.levelno, entry.getMessage()) for entry in logs.records],
                         [(logging.WARNING, 'Slow request POST /api/playlists/<pid> 1250.0 ms 500')])
        self.assertEqual(client.get('/api/playlists/another-id').status_code, 200)
        self.assertEqual(client.get('/unknown-path?private=query').status_code, 404)
        routes = {route['route']: route for route in metrics.report()[1]}
        self.assertEqual(set(routes), {'GET /api/playlists/<pid>', 'POST /api/playlists/<pid>', 'unmatched'})
        self.assertEqual(routes['GET /api/playlists/<pid>']['bytes_out'], 0)
        post = routes['POST /api/playlists/<pid>']
        self.assertEqual((post['bytes_in'], post['bytes_out'], post['errors']), (5, 4, 1))
        with patch.object(metrics, 'record', side_effect=RuntimeError):
            self.assertEqual(client.get('/api/playlists/still-works').status_code, 200)
        with patch('music_web.perf_metrics.perf_counter', side_effect=RuntimeError):
            self.assertEqual(client.get('/api/playlists/clock-failed').status_code, 200)

    def test_client_retains_only_recent_days_and_latest_batches(self):
        day = int(self.now // DAY)
        batch = {key: value for key, value in BATCH.items() if key != 'period_s'}
        old = dict(batch, install='expired', received_at=self.now - CLIENT_DAYS * DAY)
        earliest = dict(batch, install='evicted', received_at=self.now)
        current = dict(batch, received_at=self.now)
        self.path.write_text(json.dumps({day - CLIENT_DAYS: [old],
                                        day: [earliest] + [current] * (CLIENT_BATCHES - 1)}), encoding='utf-8')
        metrics = ClientMetrics(self.path, lambda: self.now)
        self.assertEqual(metrics.report()[0]['installs'], 2)
        metrics.add(dict(BATCH, install='newest'))
        days = json.loads(self.path.read_text(encoding='utf-8'))
        self.assertEqual(list(days), [str(day)])
        self.assertEqual(len(days[str(day)]), CLIENT_BATCHES)
        self.assertEqual({row['install'] for row in days[str(day)]}, {'device-a', 'newest'})
        self.assertEqual(ClientMetrics(self.path, lambda: self.now).report(), metrics.report())
        self.now += CLIENT_DAYS * DAY
        metrics.expire()
        self.assertEqual(metrics.report(), [])
        self.assertEqual(json.loads(self.path.read_text(encoding='utf-8')), {})


class PerformanceRoutes(Base):
    extra = {'FAMILY_PROFILES': True, 'ADMIN_USERS': ['sample-a']}
    bootstrap = family.FamilyProfiles.bootstrap
    select = family.FamilyProfiles.select

    def test_contract_grouping_and_profile_privacy(self):
        member, csrf = self.select('sample-b')
        self.assertEqual(self.post(member, csrf, POST, json=BATCH).status_code, 204)
        second = deepcopy(BATCH)
        second['install'] = 'device-b'
        second['screens']['search'].update(n=4, p50=100, p90=180, max=350, long_tasks=2)
        second['start']['to_home_ms'] = 2500
        self.assertEqual(self.post(member, csrf, POST, json=second).status_code, 204)
        self.assertEqual(self.post(member, csrf, POST, json=dict(BATCH, platform='windows')).status_code, 204)
        admin, _ = self.select()
        result = self.go(admin, 'GET', GET)
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json.keys(), {'since', 'server', 'clients'})
        self.assertEqual(len(result.json['clients']), 2)
        group = result.json['clients'][0]
        self.assertEqual((group['platform'], group['version'], group['installs']), ('android', '2.2.0', 2))
        self.assertEqual(group['screens']['search'], {'n': 16, 'p50': 85, 'p90': 150, 'max': 350,
                                                      'long_tasks': 3, 'blocking_ms': 140, 'slow_frames': 6})
        self.assertEqual(group['requests']['GET /api/playlists/<pid>']['bytes_in'], 246912)
        self.assertEqual(group['start']['to_home_ms'], 2300)
        path = Path(self.ws) / '.client-perf.json'
        stored = path.read_text(encoding='utf-8')
        self.assertNotIn('sample-b', stored)
        self.assertNotIn('device-a', result.get_data(as_text=True))
        self.assertEqual(set(next(iter(json.loads(stored).values()))[0]),
                         {'platform', 'version', 'install', 'received_at', 'screens', 'requests', 'start', 'memory'})

    def test_refuses_unknown_fields_and_invalid_measurements(self):
        member, csrf = self.select('sample-b')
        for item in (dict(BATCH, extra='unknown'), dict(BATCH, period_s=True),
                     dict(BATCH, screens={'bad?name': BATCH['screens']['search']}),
                     dict(BATCH, screens={'search': dict(BATCH['screens']['search'], n=-1)}),
                     dict(BATCH, memory={'heap_mb': float('nan')}),
                     dict(BATCH, start={'unrecognized': 1})):
            with self.subTest(item=item):
                self.assertEqual(self.post(member, csrf, POST, json=item).status_code, 400)

    def test_bounds_payload_and_row_count(self):
        member, csrf = self.select('sample-b')
        self.assertEqual(self.post(member, csrf, POST, json=dict(BATCH, install='x' * 17000)).status_code, 413)
        self.assertEqual(self.post(member, csrf, POST, data=json.dumps(dict(BATCH, install='x' * 17000)),
                                   content_type='application/json',
                                   environ_overrides={'CONTENT_LENGTH': '', 'wsgi.input_terminated': True}).status_code, 413)
        request_rows = {f'GET /route/{i}': BATCH['requests']['GET /api/playlists/<pid>'] for i in range(65)}
        self.assertEqual(self.post(member, csrf, POST, json=dict(BATCH, requests=request_rows)).status_code, 400)
        self.assertEqual(self.post(member, csrf, POST, json=dict(BATCH, version='x' * 81)).status_code, 400)

    def test_sign_in_csrf_and_admin_access(self):
        anonymous = self.app.test_client()
        self.assertEqual(self.go(anonymous, 'POST', POST, json=BATCH).status_code, 401)
        self.assertEqual(self.go(anonymous, 'GET', GET).status_code, 401)
        member, _ = self.select('sample-b')
        self.assertEqual(self.go(member, 'POST', POST, json=BATCH).status_code, 400)
        self.assertEqual(self.go(member, 'GET', GET).status_code, 403)

    def test_limits_each_profile_to_six_batches(self):
        member, csrf = self.select('sample-b')
        for _ in range(6):
            self.assertEqual(self.post(member, csrf, POST, json=BATCH).status_code, 204)
        self.assertEqual(self.post(member, csrf, POST, json=BATCH).status_code, 429)
        admin, token = self.select()
        self.assertEqual(self.post(admin, token, POST, json=BATCH).status_code, 204)

    def test_shutdown_flushes_to_existing_state_directory(self):
        admin, _ = self.select()
        self.assertEqual(self.go(admin, 'GET', GET).status_code, 200)
        self.state.close_state()
        path = Path(self.ws) / '.server-perf.json'
        self.assertTrue(any(f'GET {GET}' in rows for rows in json.loads(path.read_text(encoding='utf-8')).values()))
