"""Read the torrent sampler's current observations and durable milestones."""
from contextlib import closing
from datetime import datetime, timezone
import math
import sqlite3

from ..state import state_path


GOAL = 2.0
PUBLIC_EXTRA_BYTES = 10 * 1024 ** 3     # public torrents: stop at GOAL or one copy plus this, whichever comes first
PAST_LIMIT = 200
SEEDING_SECONDS = 14 * 24 * 60 * 60
DATABASE = '.torrent-ratio.sqlite3'
STATES = {
    'uploading': 'Seeding', 'forcedUP': 'Seeding', 'stalledUP': 'Stalled seeding', 'queuedUP': 'Queued to seed',
    'pausedUP': 'Paused', 'stoppedUP': 'Stopped', 'checkingUP': 'Checking', 'checkingDL': 'Checking',
    'checkingResumeData': 'Checking', 'moving': 'Moving', 'allocating': 'Preparing',
    'downloading': 'Downloading', 'forcedDL': 'Downloading', 'metaDL': 'Fetching metadata',
    'stalledDL': 'Stalled download', 'queuedDL': 'Queued to download', 'pausedDL': 'Paused', 'stoppedDL': 'Stopped',
    'error': 'Problem', 'missingFiles': 'Missing files', 'unknown': 'Unknown',
}


def goal_for(size, private):
    """Same rule as scripts/torrent-ratio-audit.py: private torrents seed to GOAL, public ones to GOAL or 1x plus 10 GB."""
    if private or not isinstance(size, int) or size <= 0:
        return GOAL
    return round(min(GOAL, 1 + PUBLIC_EXTRA_BYTES / size), 4)


def with_goal(item):
    """Adds this torrent's own goal and the bytes still to upload to reach it."""
    size = item.get('size')
    basis = size if isinstance(size, int) and size > 0 else item.get('downloaded') or 0
    item['goal'] = goal_for(size, item.get('private'))
    item['remaining_upload'] = max(0, int(item['goal'] * basis) - int(item.get('uploaded') or 0))
    return item


def ratio(value):
    return max(0.0, float(value)) if type(value) in (int, float) and math.isfinite(value) else 0.0


def seeding_state(state, share_ratio, seeding_time, complete):
    if complete:
        if state in {'pausedUP', 'stoppedUP', 'stoppedDL'}:
            return 'Stopped, no demand' if share_ratio < GOAL and (seeding_time or 0) >= SEEDING_SECONDS else 'Stopped'
        if state == 'queuedUP':
            return 'Waiting'
        if state in {'uploading', 'forcedUP', 'stalledUP'}:
            return 'Seeding'
    return STATES.get(state, 'Unknown')


def snapshot(config):
    path = state_path(config, DATABASE).absolute()
    unavailable = dict(available=False, reason='Seeding records are unavailable.')
    if path.is_symlink() or not path.is_file():
        return unavailable
    try:
        with closing(sqlite3.connect(path.as_uri() + '?mode=ro', uri=True, timeout=1)) as db:
            db.row_factory = sqlite3.Row
            db.execute('BEGIN')
            latest = db.execute('SELECT observed_at FROM last_sample WHERE id=1').fetchone()
            if latest is None:
                return unavailable
            tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            totals = db.execute('SELECT uploaded, downloaded FROM global_ratio WHERE id=1').fetchone() if 'global_ratio' in tables else None
            finished = {'goal': 0, 'no_demand': 0}
            past = []
            if 'finished_torrents' in tables:
                finished.update(db.execute('SELECT outcome, COUNT(*) FROM finished_torrents WHERE removed=1 GROUP BY outcome'))
                have = {row[1] for row in db.execute('PRAGMA table_info(finished_torrents)')}
                extra = ', '.join(column if column in have else f'NULL AS {column}' for column in ('private', 'tracker'))
                past = [dict(row) for row in db.execute(f'''
                    SELECT hash, name, finished_at, outcome, ratio, uploaded, downloaded, size, {extra}
                    FROM finished_torrents WHERE removed=1 ORDER BY finished_at DESC, name LIMIT {PAST_LIMIT}''')]
            columns = {row[1] for row in db.execute('PRAGMA table_info(last_seen)')}
            rows = db.execute(f'''
                SELECT s.hash, s.name, s.state, s.ratio, s.uploaded, s.downloaded, s.complete,
                       {', '.join(column if column in columns else f'NULL AS {column}'
                                  for column in ('progress', 'size', 'dl_speed', 'up_speed', 'seeding_time', 'private', 'tracker'))},
                       r.observed_at AS reached_goal_at
                FROM last_seen s LEFT JOIN reached_goal r ON s.hash = r.hash
                WHERE s.present = 1 ORDER BY s.name COLLATE NOCASE, s.hash
            ''').fetchall()
        sampled_at = datetime.fromisoformat(latest['observed_at'])
        stale = (datetime.now(timezone.utc) - sampled_at).total_seconds() > 120
    except (sqlite3.Error, ValueError, TypeError):
        return unavailable
    items = []
    for entry in past:
        entry['ratio'] = ratio(entry['ratio'])
        with_goal(entry)
        entry['private'] = None if entry['private'] is None else bool(entry['private'])
    for row in rows:
        item = dict(row)
        item['private'] = None if item['private'] is None else bool(item['private'])
        item['ratio'] = ratio(item['ratio'])
        item['state'] = seeding_state(item['state'], item['ratio'], item.pop('seeding_time'), item['complete'])
        items.append(with_goal(item))
    uploaded, downloaded = totals if totals else (0, 0)
    to_upload = sum(item['remaining_upload'] for item in items if item['complete'] and item['state'] in ('Seeding', 'Stalled seeding', 'Waiting', 'Queued to seed'))
    return dict(available=True, goal=GOAL, public_extra_bytes=PUBLIC_EXTRA_BYTES, remaining_upload=to_upload, last_sample_at=sampled_at.isoformat(), stale=stale, items=items, past=past,
                finished=finished,
                total_uploaded=uploaded, total_downloaded=downloaded,
                global_ratio=round(uploaded / downloaded, 4) if downloaded else 0.0)
