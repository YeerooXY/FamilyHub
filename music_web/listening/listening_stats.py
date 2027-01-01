"""Connected listening time, offline listening counters, royalties and subscription savings for the family server."""
from copy import deepcopy
import json
import logging
import math
import re
import threading
import time
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from ..state import StateWriter, read_version, state_path, wait_for_write, write_json

# Reported industry average of $3.41 per 1000 qualified plays (Duetti 2024, https://report.duetti.co/).
ROYALTY_RATE_USD = 0.00341
ROYALTY_SOURCE = 'https://report.duetti.co/'
SPOTIFY_PRICE_HUF = 2190


def _boundary(year, month):
    """Midnight on the 1st of a month in Budapest."""
    try:
        zone = ZoneInfo('Europe/Budapest')
    except ZoneInfoNotFoundError:
        # shortcut: fixed offsets (summer time covers 1 Apr to 1 Oct), when tzdata is missing; install tzdata.
        zone = timezone(timedelta(hours=2 if 4 <= month <= 10 else 1))
    return datetime(year, month, 1, tzinfo=zone)


def longest_streak(daily):
    """Longest run of positive listening days; equal runs keep the earliest."""
    best, start, previous, length = None, None, None, 0
    for day, seconds in sorted(daily.items()):
        if seconds <= 0:
            continue
        current = date.fromisoformat(day)
        length = length + 1 if previous and current == previous + timedelta(days=1) else 1
        if length == 1:
            start = day
        if best is None or length > best['days']:
            best = dict(day=start, end_day=day, days=length)
        previous = current
    return best


def listening_records(daily, profiles, today, *, week_only=True):
    """Records from recorded daily totals only, restricted to existing profiles."""
    people = {p['id']: p['name'] for p in profiles}
    totals, personal = {}, []
    for user in sorted(people):
        for day, seconds in sorted(daily.get(user, {}).items()):
            if seconds > 0 and day <= today.isoformat():
                totals[day] = totals.get(day, 0) + seconds
                personal.append(dict(owner=user, user=people[user], day=day, seconds=seconds))
    if not personal:
        return []
    busiest = min(totals, key=lambda day: (-totals[day], day))
    solo = min(personal, key=lambda row: (-row['seconds'], row['day'], row['owner']))
    records = [dict(id='family-day', title='Busiest family day', day=busiest, seconds=totals[busiest]),
               dict(id='personal-day', title='Biggest solo day', **solo),
               dict(id='family-streak', title='Longest family streak', **longest_streak(totals))]
    for user in sorted(people):
        streak = longest_streak({row['day']: row['seconds'] for row in personal if row['owner'] == user})
        if streak:
            records.append(dict(id='streak-' + user, title='Longest listening streak', owner=user, user=people[user], **streak))
    first = min(totals)
    records.append(dict(id='first-day', title='First recorded listening day', day=first, seconds=totals[first]))
    week_start = (today - timedelta(days=today.weekday())).isoformat()
    amounts = dict.fromkeys(people, 0)
    last_days = {}
    for row in personal:
        if not week_only or row['day'] >= week_start:
            amounts[row['owner']] += row['seconds']
            last_days[row['owner']] = row['day']
    winner = min(amounts, key=lambda user: (-amounts[user], user))
    if amounts[winner] > 0:
        records.append(dict(id='week-listener', title='Top listener this week', owner=winner, user=people[winner],
                            day=week_start if week_only else last_days[winner],
                            end_day=today.isoformat(), seconds=amounts[winner]))
    return records


class ListeningStats:
    LEASE = 20
    CHECKPOINT_SECONDS = 300
    DEVICE = re.compile(r'[0-9a-f]{32}')
    DAY = re.compile(r'[0-9]{4}-[0-9]{2}-[0-9]{2}')
    MAX_ENTRIES = 400
    MAX_DEVICES = 32  # Durable counter devices per profile; never evict counters that could be replayed.

    def __init__(self, workspace, clock=time.monotonic, utc=lambda: datetime.now(timezone.utc), *, writer=None):
        self.path = state_path(workspace, '.listening-statistics.json')
        self.journal = state_path(workspace, '.listening-statistics.jsonl')
        self.clock, self.utc = clock, utc
        self.lock = threading.RLock()
        self.devices, self.counted = {}, {}
        self.writer = writer or StateWriter()
        self.defer_snapshot_write = writer is not None
        self.last_write = None
        self.legacy_dirty = False
        self.pending = None
        self.versions = self._versions()
        self.data, self.revision, self.journal_end = self._load()
        if writer is not None:
            writer.watch(self._refresh)

    def _versions(self):
        return read_version(self.path), read_version(self.journal)

    def _load(self):
        try:
            data = json.loads(self.path.read_text(encoding='utf-8'))
        except FileNotFoundError:
            data = {'since': self.utc().isoformat(), 'profiles': {}}
        for key in ('daily', 'plays', 'savings', 'counters', 'watch'):
            data.setdefault(key, {})
        revision = data.pop('journal_revision', 0)
        journal_end = 0
        try:
            with self.journal.open('rb') as journal:
                for line in journal:
                    if not line.endswith(b'\n'):
                        break  # An interrupted append leaves an incomplete final record.
                    entry, since, user, device_id, at, days = json.loads(line)
                    journal_end += len(line)
                    if entry > revision:
                        data['since'] = since
                        self._credit(data, user, device_id, at, days)
                        revision = entry
        except FileNotFoundError:
            pass
        return data, revision, journal_end

    def _refresh(self):
        with self.lock:
            pending = self.pending
            if self.legacy_dirty or (pending is not None and not pending.done()):
                return
        versions = self._versions()
        if versions == self.versions:
            return
        loaded = self._load()
        with self.lock:
            if self.pending is pending and not self.legacy_dirty:
                self.data, self.revision, self.journal_end = loaded
                self.versions = versions

    def _write(self, now):
        snapshot = deepcopy(dict(self.data, journal_revision=self.revision))
        self.last_write = now
        self.legacy_dirty = False

        def checkpoint():
            version = write_json(self.path, snapshot)
            if self.journal_end:
                try:
                    self.journal.unlink(missing_ok=True)
                except OSError:
                    # The checkpoint revision also handles replay if cleanup is interrupted.
                    logging.getLogger(__name__).exception('Could not remove compacted listening statistics journal')
                else:
                    self.journal_end = 0
            self.versions = version, read_version(self.journal)

        self.pending = self.writer.submit(self.path.name, checkpoint)
        return self.pending

    def _append(self, user, device_id, at, days):
        self.revision += 1
        record = json.dumps((self.revision, self.data['since'], user, device_id, at, days),
                            separators=(',', ':')).encode() + b'\n'

        def append():
            with self.journal.open('ab', buffering=0) as journal:
                if journal.tell() != self.journal_end:
                    journal.truncate(self.journal_end)
                try:
                    if journal.write(record) != len(record):
                        raise OSError('Incomplete listening statistics journal write')
                except OSError:
                    journal.truncate(self.journal_end)
                    raise
                version = read_version(self.journal)
            self.journal_end += len(record)
            self.versions = self.versions[0], version

        self.pending = self.writer.submit(self.journal.name, append)
        return self.pending

    @staticmethod
    def _credit(data, user, device_id, at, days):
        device = data['counters'].setdefault(user, {}).setdefault(device_id, {'at': 0, 'days': {}})
        gained_seconds, gained_plays = 0, 0
        for day, new in days.items():
            old = device['days'].get(day, [0, 0])
            device['days'][day] = new
            seconds, plays = new[0] - old[0], new[1] - old[1]
            if seconds:
                ListeningStats._add_seconds(data, user, day, seconds)
                gained_seconds += seconds
            if plays:
                data['plays'][user] = data['plays'].get(user, 0) + plays
                gained_plays += plays
        device['at'] = at
        return dict(seconds=gained_seconds, plays=gained_plays)

    def _expire(self, now):
        for key, device in list(self.devices.items()):
            if now - device['at'] >= self.LEASE:
                self.devices.pop(key)

    @staticmethod
    def _add_seconds(data, user, day, seconds):
        months = data['profiles'].setdefault(user, {})
        months[day[:7]] = months.get(day[:7], 0) + seconds
        daily = data['daily'].setdefault(user, {})
        daily[day] = daily.get(day, 0) + seconds

    def heartbeat(self, user, device_id, playing, count_time=True, track=None, *, writes=None, present=True):
        """count_time=False keeps presence only, for clients that report their time through sync(). present=False is a device nobody is at."""
        done = None
        with self.lock:
            now = self.clock()
            self._expire(now)
            key = (user, device_id)
            previous = self.devices.get(key)
            was_counting = count_time and previous is not None and previous['playing']
            if was_counting:
                # Count elapsed playback, merging overlapping devices of one profile.
                elapsed = max(0, now - max(previous['at'], self.counted.get(user, previous['at'])))
                if elapsed:
                    self._add_seconds(self.data, user, self.utc().strftime('%Y-%m-%d'), elapsed)
                    self.counted[user] = now
                    self.legacy_dirty = True
            if key not in self.devices and len(self.devices) >= 512:
                raise ValueError('Too many active players.')
            if present:
                self.devices[key] = {'at': now, 'playing': playing, 'track': track if playing else None}
            else:
                self.devices.pop(key, None)
            if self.legacy_dirty and was_counting and (self.last_write is None or now - self.last_write >= 30 or not playing):
                done = self._write(now)
        if writes is None:
            wait_for_write(done)
        elif done is not None:
            writes.append(done)

    def add_watch(self, user, seconds):
        """Credit seconds of film or episode playback to today, saved with the next checkpoint (at most 30 s later)."""
        if not isinstance(user, str) or not user or not math.isfinite(seconds) or seconds <= 0:
            return
        done = None
        with self.lock:
            days = self.data['watch'].setdefault(user, {})
            day = self.utc().strftime('%Y-%m-%d')
            days[day] = days.get(day, 0) + seconds
            now = self.clock()
            if self.last_write is None or now - self.last_write >= 30:
                done = self._write(now)
            else:
                self.legacy_dirty = True
        wait_for_write(done)

    def sync(self, user, device_id, entries, *, after_day='', writes=None):
        """Credit the growth of a device's cumulative daily counters; returns the credited seconds and plays."""
        if not isinstance(user, str) or not user:
            raise ValueError('Choose a family profile.')
        if not isinstance(device_id, str) or not self.DEVICE.fullmatch(device_id):
            raise ValueError('Invalid device id.')
        if not isinstance(entries, list) or len(entries) > self.MAX_ENTRIES:
            raise ValueError(f'Send a list of up to {self.MAX_ENTRIES} daily counters.')
        if not entries: return dict(seconds=0, plays=0)
        newest = self.utc().date() + timedelta(days=1)
        parsed = []
        for entry in entries:
            if not isinstance(entry, dict):
                raise ValueError('Each daily counter must be an object.')
            day, seconds, plays = entry.get('day'), entry.get('seconds'), entry.get('plays')
            try:
                if not isinstance(day, str) or not self.DAY.fullmatch(day):
                    raise ValueError
                when = date.fromisoformat(day)
            except ValueError:
                raise ValueError('Counter day must be a date like 2026-11-15.') from None
            if not date(2020, 1, 1) <= when <= newest:
                raise ValueError('Counter day is out of range.')
            if type(seconds) not in (int, float) or not math.isfinite(seconds) or not 0 <= seconds <= 86400:
                raise ValueError('Counter seconds must be between 0 and 86400.')
            if type(plays) is not int or not 0 <= plays <= 10000:
                raise ValueError('Counter plays must be a whole number between 0 and 10000.')
            parsed.append((day, float(seconds), plays))
        with self.lock:
            known = self.data['counters'].get(user, {})
            if device_id not in known and len(known) >= self.MAX_DEVICES:
                raise ValueError('Too many listening devices for this profile.')
            previous = known.get(device_id, {}).get('days', {})
            changed = {}
            for day, seconds, plays in parsed:
                if day <= after_day:
                    continue
                old = changed.get(day, previous.get(day, [0, 0]))
                new = [max(seconds, old[0]), max(plays, old[1])]
                if new != old:
                    changed[day] = new
            if not changed:
                self.data['counters'].setdefault(user, {}).setdefault(device_id, {'at': 0, 'days': {}})
                return dict(seconds=0, plays=0)
            at = int(self.utc().timestamp())
            done = self._append(user, device_id, at, changed)
            result = self._credit(self.data, user, device_id, at, changed)
            now = self.clock()
            if self.last_write is None or now - self.last_write >= self.CHECKPOINT_SECONDS:
                done = self._write(now)
        if writes is None:
            wait_for_write(done)
        else:
            writes.append(done)
        return result

    def playing(self):
        with self.lock:
            self._expire(self.clock())
            return any(d['playing'] for d in self.devices.values())

    def presence(self):
        """Profiles with a live player, each with the song it is playing (None when idle or paused)."""
        with self.lock:
            self._expire(self.clock())
            result = {}
            for (user, _), device in sorted(self.devices.items(), key=lambda row: row[1]['at']):
                if device['playing'] and device.get('track'):
                    result[user] = device['track']
                else:
                    result.setdefault(user, None)
            return result

    def reset_presence(self, user):
        with self.lock:
            self.counted.pop(user, None)
            self.devices = {key: device for key, device in self.devices.items() if key[0] != user}

    def clear(self, user):
        with self.lock:
            self.reset_presence(user)
            for key in ('profiles', 'daily', 'plays', 'counters', 'watch'):
                self.data[key].pop(user, None)
            done = self._write(self.clock())
        wait_for_write(done)

    def flush(self):
        with self.lock:
            if self.legacy_dirty:
                self._write(self.clock())
        self.writer.flush()

    def _reconcile(self, user, history, now):
        """Credit the first no-subscription month and subsequent eligible month boundaries once."""
        events = sorted(((e['at'], e['subscribed']) for e in history or []
                         if isinstance(e, dict) and type(e.get('at')) is int and type(e.get('subscribed')) is bool
                         and 0 <= e['at'] <= 4102444800000), key=lambda event: event[0])
        if not events:
            return None, False
        credits = self.data['savings'].setdefault(user, {})
        changed = False
        first = datetime.fromtimestamp(events[0][0] / 1000, timezone.utc)
        year, month = first.year, first.month
        while True:
            boundary = _boundary(year, month)
            if boundary > now:
                break
            key = f'{year:04d}-{month:02d}'
            if key not in credits:
                known = [subscribed for at, subscribed in events if at <= boundary.timestamp() * 1000]
                next_boundary = _boundary(year + 1, 1) if month == 12 else _boundary(year, month + 1)
                declared_without = any(not subscribed and boundary.timestamp() * 1000 <= at < next_boundary.timestamp() * 1000 and at <= now.timestamp() * 1000 for at, subscribed in events)
                if (known and known[-1] is False) or declared_without:
                    credits[key] = SPOTIFY_PRICE_HUF  # the month price stays as credited
                    changed = True
            year, month = (year + 1, 1) if month == 12 else (year, month + 1)
        return events[-1][1], changed

    def yearly_daily(self, user, year):
        with self.lock:
            today = self.utc().date().isoformat()
            prefix = f'{year:04d}-'
            return {day: seconds for day, seconds in self.data['daily'].get(user, {}).items()
                    if day.startswith(prefix) and day <= today and seconds > 0}

    def daily_totals(self, profiles, *, watched=False):
        with self.lock:
            daily = self.data['watch' if watched else 'daily']
            return {p['id']: daily.get(p['id'], {}).copy() for p in profiles}

    def snapshot(self, profiles, subscription_history=None, *, hidden=()):
        done = None
        with self.lock:
            self._expire(self.clock())
            now = self.utc()
            month = now.strftime('%Y-%m')
            rows, changed = [], False
            for profile in profiles:
                user = profile['id']
                months = self.data['profiles'].get(user, {}) if user not in hidden else {}
                devices = [d for (owner, _), d in self.devices.items() if owner == user and user not in hidden]
                current = max((d for d in devices if d["playing"] and d.get("track")), key=lambda d: d["at"], default=None)
                status = None
                if subscription_history is not None:
                    status, added = self._reconcile(user, subscription_history.get(user), now)
                    changed = changed or added
                plays = self.data['plays'].get(user, 0) if user not in hidden else 0
                watched = self.data['watch'].get(user, {}) if user not in hidden else {}
                week_start = (now.date() - timedelta(days=6)).isoformat()
                rows.append(dict(id=user, name=profile['name'], current_track=current['track'] if current else None, online=bool(devices),
                                 watch_seconds=sum(watched.values()),
                                 month_watch_seconds=sum(s for day, s in watched.items() if day[:7] == month),
                                 week_watch_seconds=sum(s for day, s in watched.items() if day >= week_start),
                                 listening=any(d['playing'] for d in devices), seconds=sum(months.values()),
                                 month_seconds=months.get(month, 0), active_months=sum(value > 0 for value in months.values()),
                                 qualified_plays=plays, royalty_usd=round(plays * ROYALTY_RATE_USD, 5),
                                 spotify_subscribed=status,
                                 daily=[dict(day=day, seconds=seconds) for day, seconds in sorted(self.data['daily'].get(user, {}).items())] if user not in hidden else [],
                                 saved_huf=sum(self.data['savings'].get(user, {}).values()),
                                 monthly_saved_huf=SPOTIFY_PRICE_HUF if status is False else 0))
            if changed:
                done = self._write(self.clock())
            today = now.date()
            daily = []
            visible = [p for p in profiles if p['id'] not in hidden]
            earliest = min([today.replace(day=1), today - timedelta(days=6),
                            *[date.fromisoformat(day) for p in visible for day in self.data['daily'].get(p['id'], {})]])
            earliest = max(date(2020, 1, 1), earliest)
            for back in range((today - earliest).days, -1, -1):
                day = (today - timedelta(days=back)).isoformat()
                daily.append(dict(day=day, seconds=sum(self.data['daily'].get(p['id'], {}).get(day, 0) for p in visible)))
            plays = sum(row['qualified_plays'] for row in rows)
            result = dict(since=self.data['since'], profiles=rows,
                        total_seconds=sum(row['seconds'] for row in rows), total_qualified_plays=plays,
                        royalty_usd=round(plays * ROYALTY_RATE_USD, 5), royalty_rate_usd=ROYALTY_RATE_USD,
                        royalty_source=ROYALTY_SOURCE, saved_huf=sum(row['saved_huf'] for row in rows),
                        monthly_saved_huf=sum(row['monthly_saved_huf'] for row in rows), daily=daily,
                        records=listening_records(self.data['daily'], visible, today))
        if done is not None and not self.defer_snapshot_write:
            wait_for_write(done)
        return result
