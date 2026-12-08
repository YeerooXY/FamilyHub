"""Bounded request timings and client performance aggregates."""
from bisect import bisect_left
from collections import defaultdict
from datetime import datetime, timezone
import json
import math
import re
from sys import float_info
from threading import Lock
import time
from time import perf_counter

from flask import g, jsonify, request

from .error_bursts import ErrorBursts
from .state import state_path, write_json


HOUR = 3600
DAY = 24 * HOUR
SERVER_HOURS = 7 * 24
CLIENT_DAYS = 14
CLIENT_BATCHES = 200
BUCKETS_MS = (1, 2, 4, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512,
              768, 1000, 1500, 2000, 3000, 5000, 10000, 30000, 60000)
SERVER_FIELDS = ('total_ms', 'max_ms', 'bytes_in', 'bytes_out', 'errors')
SCREEN_FIELDS = {'n', 'p50', 'p90', 'max', 'long_tasks', 'blocking_ms', 'slow_frames'}
REQUEST_FIELDS = {'n', 'p50', 'p90', 'bytes_in', 'bytes_out', 'errors'}
START_FIELDS = {'to_home_ms', 'js_kb', 'css_kb', 'js_files', 'css_files', 'native_ms', 'page_ms', 'first_screen_ms'}
MEMORY_FIELDS = {'heap_mb', 'dom_nodes'}
IDENTITY = {'platform', 'version', 'install'}
AGGREGATES = {'screens', 'requests', 'start', 'memory'}
NAME = re.compile(r'[A-Za-z0-9 /{}<>._:-]{1,80}')


def finite_number(value):
    return type(value) in (int, float) and 0 <= value <= float_info.max


def numeric_object(value, fields, partial=False):
    return (isinstance(value, dict) and (value.keys() <= fields if partial else value.keys() == fields)
            and all(finite_number(item) for item in value.values()))


def named_rows(value, fields):
    return (isinstance(value, dict) and len(value) <= 64
            and all(NAME.fullmatch(name) and numeric_object(row, fields) for name, row in value.items()))


def valid_aggregates(batch):
    return (all(isinstance(batch.get(key), str) and 1 <= len(batch[key]) <= 80
                and batch[key].isprintable() and batch[key].strip() for key in IDENTITY)
            and named_rows(batch.get('screens'), SCREEN_FIELDS)
            and named_rows(batch.get('requests'), REQUEST_FIELDS)
            and numeric_object(batch.get('start', {}), START_FIELDS, partial=True)
            and numeric_object(batch.get('memory', {}), MEMORY_FIELDS, partial=True))


def read_json(path):
    try:
        if not path.is_symlink():
            return json.loads(path.read_text(encoding='utf-8'))
    except (OSError, ValueError, RecursionError):
        pass


def timestamp(seconds):
    return datetime.fromtimestamp(seconds, timezone.utc).isoformat(timespec='seconds')


def percentile(histogram, count, fraction, maximum):
    rank = math.ceil(count * fraction)
    for bound, frequency in zip(BUCKETS_MS, histogram):
        rank -= frequency
        if rank <= 0:
            return min(bound, maximum)
    return maximum


class RequestMetrics:
    def __init__(self, path, logger, clock=time.time):
        self.path, self.logger, self.clock = path, logger, clock
        self.lock = Lock()
        self.save_lock = Lock()
        self.hours = {}
        stored = read_json(path)
        if isinstance(stored, dict):
            current = int(clock() // HOUR)
            for hour in range(current - SERVER_HOURS + 1, current + 1):
                rows = stored.get(str(hour))
                if isinstance(rows, dict) and all(self.valid_row(row) for row in rows.values()):
                    self.hours[hour] = rows

    @staticmethod
    def valid_row(row):
        if not isinstance(row, dict) or row.keys() != {*SERVER_FIELDS, 'histogram'}:
            return False
        histogram = row['histogram']
        return (all(finite_number(row[key]) for key in SERVER_FIELDS)
                and isinstance(histogram, list) and len(histogram) == len(BUCKETS_MS) + 1
                and all(type(count) is int and 0 <= count < 2**63 for count in histogram) and any(histogram))

    def record(self, route, elapsed_ms, status, bytes_in, bytes_out):
        hour = int(self.clock() // HOUR)
        bucket = bisect_left(BUCKETS_MS, elapsed_ms)
        with self.lock:
            rows = self.hours.get(hour)
            if rows is None:
                self.expire(hour)
                rows = self.hours[hour] = {}
            row = rows.get(route)
            if row is None:
                row = rows[route] = dict.fromkeys(SERVER_FIELDS, 0)
                row['histogram'] = [0] * (len(BUCKETS_MS) + 1)
            row['histogram'][bucket] += 1
            row['total_ms'] += elapsed_ms
            row['max_ms'] = max(row['max_ms'], elapsed_ms)
            row['bytes_in'] += bytes_in
            row['bytes_out'] += bytes_out
            row['errors'] += status >= 500

    def expire(self, hour):
        for old in tuple(self.hours):
            if old <= hour - SERVER_HOURS:
                del self.hours[old]

    def snapshot(self):
        hour = int(self.clock() // HOUR)
        with self.lock:
            self.expire(hour)
            keys = tuple(self.hours)
        hours = {}
        for key in keys:
            with self.lock:
                rows = self.hours.get(key, {})
                hours[key] = {route: dict(row, histogram=row['histogram'].copy()) for route, row in rows.items()}
        return hour, hours

    def flush(self):
        with self.save_lock:
            _, hours = self.snapshot()
            try:
                if hours or self.path.exists():
                    write_json(self.path, hours)
            except OSError:
                self.logger.warning('Could not save server performance metrics')

    def report(self):
        hour, hours = self.snapshot()
        totals = {}
        for rows in hours.values():
            for route, row in rows.items():
                if route not in totals:
                    totals[route] = row
                    continue
                total = totals[route]
                for key in ('total_ms', 'bytes_in', 'bytes_out', 'errors'):
                    total[key] += row[key]
                total['max_ms'] = max(total['max_ms'], row['max_ms'])
                total['histogram'] = [a + b for a, b in zip(total['histogram'], row['histogram'])]
        routes = []
        for route, row in sorted(totals.items(), key=lambda item: (-item[1]['total_ms'], item[0])):
            histogram = row['histogram']
            count = sum(histogram)
            routes.append({'route': route, 'n': count, 'bytes_in': row['bytes_in'], 'bytes_out': row['bytes_out'],
                           'errors': row['errors'], 'p50_ms': percentile(histogram, count, .5, row['max_ms']),
                           'p95_ms': percentile(histogram, count, .95, row['max_ms'])})
        return timestamp((hour - SERVER_HOURS + 1) * HOUR), routes


class ClientMetrics:
    def __init__(self, path, clock=time.time):
        self.path, self.clock = path, clock
        self.lock = Lock()
        self.days = {}
        stored = read_json(path)
        if isinstance(stored, dict):
            today = self.today()
            for day in range(today - CLIENT_DAYS + 1, today + 1):
                rows = stored.get(str(day))
                if isinstance(rows, list):
                    self.days[day] = [row for row in rows[-CLIENT_BATCHES:]
                                      if isinstance(row, dict) and row.keys() <= IDENTITY | AGGREGATES | {'received_at'}
                                      and finite_number(row.get('received_at'))
                                      and day * DAY <= row['received_at'] < (day + 1) * DAY
                                      and valid_aggregates(row)]
        self.needs_expiry = isinstance(stored, dict) and len(stored) != len(self.days)

    def today(self):
        return int(self.clock() // DAY)

    def retained(self, day):
        return {key: rows for key, rows in self.days.items() if key > day - CLIENT_DAYS}

    def expire(self):
        with self.lock:
            days = self.retained(self.today())
            if self.needs_expiry or len(days) != len(self.days):
                write_json(self.path, days)
                self.days = days
                self.needs_expiry = False

    def add(self, batch):
        with self.lock:
            now = self.clock()
            day = int(now // DAY)
            days = self.retained(day)
            row = {key: batch[key] for key in IDENTITY | AGGREGATES if key in batch}
            row['received_at'] = now
            days[day] = [*days.get(day, ())[-(CLIENT_BATCHES - 1):], row]
            write_json(self.path, days)
            self.days = days
            self.needs_expiry = False

    def report(self):
        with self.lock:
            days = self.retained(self.today())
        groups = defaultdict(list)
        for rows in days.values():
            for row in rows:
                groups[row['platform'], row['version']].append(row)
        return [merge_batches(platform, version, rows) for (platform, version), rows in sorted(groups.items())]


def merge_measurements(rows):
    # Normalize the weights before multiplying so finite inputs stay representable.
    scale = max(row['n'] for row in rows) or 1
    weights = [row['n'] / scale for row in rows]
    weight = sum(weights)
    result = {}
    for key in rows[0]:
        if key in ('p50', 'p90'):
            result[key] = min(sum(row[key] * (part / weight) for row, part in zip(rows, weights)),
                              float_info.max) if weight else 0
        elif key == 'max':
            result[key] = max(row[key] for row in rows)
        else:
            total = 0
            for row in rows:
                total = min(total + row[key], float_info.max)
            result[key] = total
    return result


def merge_batches(platform, version, rows):
    result = {'platform': platform, 'version': version, 'received_at': timestamp(max(row['received_at'] for row in rows)),
              'installs': len({row['install'] for row in rows})}
    for kind in ('screens', 'requests'):
        by_name = defaultdict(list)
        for row in rows:
            for name, measurement in row[kind].items():
                by_name[name].append(measurement)
        result[kind] = {name: merge_measurements(samples) for name, samples in by_name.items()}
    startup = defaultdict(list)
    for row in rows:
        for key, value in row.get('start', {}).items():
            startup[key].append(value)
    result['start'] = {key: min(sum(value / len(values) for value in values), float_info.max)
                       for key, values in startup.items()}
    return result


def register_hooks(app, cfg):
    metrics = RequestMetrics(state_path(cfg, '.server-perf.json'), app.logger)
    bursts = ErrorBursts(app.logger)

    @app.before_request
    def start_timing():
        try:
            request.environ['familyhub.perf_start'] = perf_counter()
        except Exception:
            pass

    @app.after_request
    def record_timing(response):
        try:
            elapsed = (perf_counter() - request.environ['familyhub.perf_start']) * 1000
            rule = request.url_rule
            route = f'{request.method} {rule.rule}' if rule is not None else 'unmatched'
            status = response.status_code
            has_body = status >= 200 and status not in (204, 304) and request.method != 'HEAD'
            bytes_out = response.content_length if has_body and not response.is_streamed else 0
            if elapsed > 1000:
                app.logger.warning('Slow request %s %.1f ms %d', route, elapsed, status)
            metrics.record(route, elapsed, status, request.content_length or 0, bytes_out or 0)
            if status >= 400:
                bursts.note(route, status, request.headers.get('User-Agent'))
        except Exception:
            # Observability must never change the request result.
            pass
        return response

    return metrics


def register_routes(app, cfg, body, allow, api_error, metrics, writer):
    clients = ClientMetrics(state_path(cfg, '.client-perf.json'))
    next_flush = time.monotonic() + 300

    def checkpoint():
        nonlocal next_flush
        now = time.monotonic()
        if now >= next_flush:
            next_flush = now + 300
            metrics.flush()
            clients.expire()

    writer.watch(checkpoint)

    @app.post('/api/client-metrics')
    def client_metrics():
        if not allow('client-metrics:' + g.user, 6, HOUR):
            raise api_error('Too many requests.', 429)
        batch = body(16 << 10)
        if (batch.keys() - (IDENTITY | AGGREGATES | {'period_s'}) or not finite_number(batch.get('period_s'))
                or not valid_aggregates(batch)):
            raise api_error('Invalid performance metrics.', 400)
        try:
            clients.add(batch)
        except OSError:
            app.logger.warning('Could not save client performance metrics')
            raise api_error('Could not save performance metrics. Try again.', 503) from None
        return '', 204

    @app.get('/api/server/perf')
    def server_perf():
        if g.user not in cfg['ADMIN_USERS']:
            raise api_error('Administrator access is required.', 403)
        since, routes = metrics.report()
        return jsonify(since=since, server={'routes': routes}, clients=clients.report())
