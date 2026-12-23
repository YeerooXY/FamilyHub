"""Rules for sources that belong to one person's account, such as a private tracker on trial (23 Dec 2026).

MOVIE_RELEASE_SEARCH.restricted_indexers maps a Prowlarr indexer ID to its rules:
    {"12": {"profiles": ["owner-id"], "daily_limit": 2, "minimum_age_days": 7}}
Only the listed profiles search the source and download from it. An incomplete rule closes the source for everybody.
"""
from contextlib import closing
import sqlite3
import time

from ..state import state_path


DATABASE = '.movie-indexer-grabs.sqlite3'
DAY = 24 * 60 * 60


class IndexerLimits:
    def __init__(self, cfg, releases, clock=time.time):
        self.cfg, self.clock, self.rules = cfg, clock, {}
        rules = releases.get('restricted_indexers') or {}
        for ident, rule in rules.items():
            rule = rule if isinstance(rule, dict) else {}
            profiles, limit, days = rule.get('profiles'), rule.get('daily_limit'), rule.get('minimum_age_days')
            valid = isinstance(profiles, list) and type(limit) is int and limit > 0 and type(days) in (int, float) and days >= 0
            self.rules[int(ident)] = (frozenset(profiles), limit, days * 24) if valid else (frozenset(), 0, 0)

    def usable(self, indexers, user):
        """The sources this person may use, in their order."""
        return tuple(ident for ident in indexers if ident not in self.rules or user in self.rules[ident][0])

    def unrestricted(self, indexers):
        return tuple(ident for ident in indexers if ident not in self.rules)

    def ripe(self, row):
        """False for a release that is too new for its source, or whose age is unknown there."""
        rule = self.rules.get(row.get('indexerId'))
        if rule is None or not rule[2]:
            return True
        hours = row.get('ageHours')
        return type(hours) in (int, float) and hours >= rule[2]

    def reserve(self, indexer, spare=0):
        """Counts a download before it is sent. Returns its ticket, or None when the last 24 hours are full.
        A rolling day never holds more than the limit in any calendar day either. A download that nobody waits for keeps
        `spare` of the day's downloads free."""
        rule = self.rules.get(indexer)
        if rule is None:
            return 0
        now = self.clock()
        with closing(sqlite3.connect(state_path(self.cfg, DATABASE), timeout=5, isolation_level=None)) as conn:
            conn.execute('CREATE TABLE IF NOT EXISTS grabs (id INTEGER PRIMARY KEY, indexer INTEGER NOT NULL, at REAL NOT NULL)')
            conn.execute('BEGIN IMMEDIATE')
            conn.execute('DELETE FROM grabs WHERE at <= ?', (now - DAY,))
            used = conn.execute('SELECT COUNT(*) FROM grabs WHERE indexer=?', (indexer,)).fetchone()[0]
            ticket = None if used + spare >= rule[1] else conn.execute('INSERT INTO grabs (indexer, at) VALUES (?, ?)', (indexer, now)).lastrowid
            conn.execute('COMMIT')
            return ticket

    def release(self, ticket):
        """Gives a download back when the source surely did not hand it out."""
        if ticket:
            with closing(sqlite3.connect(state_path(self.cfg, DATABASE), timeout=5)) as conn, conn:
                conn.execute('DELETE FROM grabs WHERE id=?', (ticket,))
