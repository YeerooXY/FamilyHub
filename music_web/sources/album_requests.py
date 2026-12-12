"""Whole albums asked for from the album page (owner, 12 Dec 2026).

A torrent of the whole album comes first: one download, one quality, usually lossless. The lossless finder searches,
downloads and imports every song of the release (Finder rows with whole=True). When no release is found, or the
download fails, the album's playlist downloads song by song instead.
"""
import json
import threading
import time
from pathlib import Path

from .lossless_upgrade import normal

TERMINAL = {'done', 'no_release', 'failed'}
KEEP_SECONDS = 86400


class AlbumRequests:
    def __init__(self, path, album=lambda key: {}, clock=time.time, forget=lambda key: None):
        # forget(key) drops the finder's row for an earlier, finished request, so asking again searches again.
        self.path, self.album, self.clock, self.forget = Path(path), album, clock, forget
        self.lock = threading.RLock()
        try:
            self.rows = json.loads(self.path.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            self.rows = {}
        if not isinstance(self.rows, dict):
            self.rows = {}

    @staticmethod
    def key(artist, album):
        return f'album:{normal(artist)}|{normal(album)}'

    def _save(self):
        temporary = self.path.with_suffix('.tmp')
        temporary.write_text(json.dumps(self.rows), encoding='utf-8')
        temporary.replace(self.path)

    def start(self, owner, pid, artist, album):
        key = self.key(artist, album)
        with self.lock:
            row = self.rows.get(key)
            if row is None or row.get('fallback') or self.status(key) in TERMINAL:
                self.forget(key)
                self.rows[key] = dict(owner=owner, pid=pid, artist=artist[:200], album=album[:200],
                                      created=self.clock(), fallback=False)
                self._save()
            return key

    def _found(self, key, row):
        """The finder's row for this request; an answer from before the request was made counts as not searched yet."""
        found = self.album(key)
        ended = found.get('finished', found.get('tried', 0))
        if found.get('status') in TERMINAL and row and ended < row['created']:
            return {}
        return found

    def pending(self):
        with self.lock:
            return {key: row for key, row in self.rows.items()
                    if not row.get('fallback') and self._found(key, row).get('status') not in TERMINAL}

    def status(self, key):
        row = self.rows.get(key)
        return self._found(key, row).get('status', 'searching') if row else None

    def public(self, artist, album):
        """{state, percent} for the album page, or None. State: searching, downloading, importing, done or songs."""
        key = self.key(artist, album)
        with self.lock:
            row = self.rows.get(key)
            if row is None:
                return None
            if row.get('fallback'):
                return dict(state='songs')
            found = self._found(key, row)
        status = found.get('status', 'searching')
        state = {'found': 'searching', 'swapping': 'importing'}.get(status, status)
        if state in ('no_release', 'failed'):
            state = 'songs'   # settle() starts the song downloads on its next pass
        result = dict(state=state)
        if state == 'downloading':
            result['percent'] = found.get('percent', 0)
        return result

    def settle(self, fallback):
        """Starts song-by-song downloads where no release was found; forgets finished requests after a day."""
        now = self.clock()
        with self.lock:
            changed = False
            for key, row in list(self.rows.items()):
                status = self._found(key, row).get('status')
                if not row.get('fallback') and status in ('no_release', 'failed'):
                    try:
                        fallback(row['owner'], row['pid'])
                    except Exception:
                        pass   # the playlist may be gone; the request still ends
                    row['fallback'], row['ended'] = True, now
                    changed = True
                elif status == 'done' and 'ended' not in row:
                    row['ended'] = now
                    changed = True
                if now - row.get('ended', now) > KEEP_SECONDS:
                    del self.rows[key]
                    changed = True
            if changed:
                self._save()
