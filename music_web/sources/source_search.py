"""What movie and song source searches share: a cache that joins identical searches, download references, and identity matching.

A search starts from a catalogue identity (a film or a song with its known names), asks Prowlarr for every name, keeps only
releases that belong to that identity and hands out short-lived references the download route accepts. Movies and the
lossless music finder both build on these pieces, so a fix here reaches both (3 Dec 2026).
"""
import secrets
from concurrent.futures import Future
from dataclasses import dataclass, field
from threading import Lock
from time import monotonic

GRAB_SECONDS = 1800
GRAB_LIMIT = 10000
FAILED_SECONDS = 15
CACHE_LIMIT = 256


class Cache:
    """Keeps search answers for a while and lets identical searches that run at the same time share one request."""

    def __init__(self, limit=CACHE_LIMIT, clock=monotonic):
        self.store, self.pending, self.lock, self.limit, self.clock = {}, {}, Lock(), limit, clock

    def get(self, key, ttl, fetch, *, empty_ttl=None):
        with self.lock:
            stored = self.store.get(key)
            if stored and stored[0] > self.clock():
                return stored[1]
            waiting = self.pending.get(key)
            owner = waiting is None
            if owner:
                waiting = self.pending[key] = Future()
        if not owner:
            return waiting.result()
        try:
            value = fetch()
            if empty_ttl is not None and value == []:
                ttl = empty_ttl
            with self.lock:
                self.store[key] = (self.clock() + (ttl if value is not None else FAILED_SECONDS), value)
                while len(self.store) > self.limit:
                    del self.store[next(iter(self.store))]
            waiting.set_result(value)
            return value
        except Exception as error:
            waiting.set_exception(error)
            raise
        finally:
            with self.lock:
                del self.pending[key]

    def drop(self, matches):
        with self.lock:
            for key in [key for key in self.store if matches(key)]:
                del self.store[key]


class GrabRefs:
    """Short references that stand for one release found by one profile, so the client never handles a raw guid."""

    def __init__(self, seconds=GRAB_SECONDS, limit=GRAB_LIMIT):
        self.refs, self.lock, self.seconds, self.limit = {}, Lock(), seconds, limit

    def issue(self, rows, user, allowed_indexers, clock=monotonic):
        """Replaces each row's guid with a reference. A row that cannot be downloaded loses its indexer id."""
        with self.lock:
            now = clock()
            for ref in [ref for ref, entry in self.refs.items() if entry[3] <= now]:
                del self.refs[ref]
            for row in rows:
                guid, indexer = row.pop('guid'), row.pop('indexerId')
                title, torrent_hash = row.pop('torrent_title'), row.pop('torrent_hash')
                learning, film = row.pop('learning', None), row.pop('film', None)
                if type(indexer) is int and indexer in allowed_indexers:
                    row['indexerId'] = indexer
                if isinstance(guid, str) and 0 < len(guid) <= 8192 and 'indexerId' in row:
                    ref = secrets.token_urlsafe(18)
                    self.refs[ref] = (user, indexer, guid, now + self.seconds, title, torrent_hash, learning, film)
                    row.update(guid=ref, indexerId=indexer)
            while len(self.refs) > self.limit:
                del self.refs[next(iter(self.refs))]

    def find(self, ref, user, indexer, clock=monotonic):
        with self.lock:
            entry = self.refs.get(ref)
        if not entry or entry[:2] != (user, indexer) or entry[3] <= clock():
            return None
        return entry


@dataclass(frozen=True)
class Identity:
    """What a search is for. `names` are every known way to write it: alternate titles, learned search phrases."""
    kind: str                      # movie, tv, song or album
    ident: str
    names: tuple = ()
    year: int | None = None
    artist: str = ''
    external: dict = field(default_factory=dict)   # for example {'imdb_id': 'tt0086190'}
