"""The one place the server talks to qBittorrent and Prowlarr.

Movies, the lossless music finder and the seeding pages all use these, so a login, a retry or a size limit is fixed once.
"""
import http.cookiejar
import json
import time
import urllib.error
import urllib.parse
import urllib.request

from ..library.catalog_search import NoRedirect

LIST_LIMIT = 8 * 1024 * 1024


def login(base, config, timeout):
    """A cookie-keeping opener that is signed in to qBittorrent."""
    opener = urllib.request.build_opener(NoRedirect, urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    request = urllib.request.Request(base + '/api/v2/auth/login', headers={'Referer': base + '/'},
        data=urllib.parse.urlencode({'username': config['user'], 'password': config['password']}).encode())
    with opener.open(request, timeout=timeout) as reply:
        answer = reply.read(64).strip()
        if answer != b'Ok.' and (getattr(reply, 'status', None) != 204 or answer):
            raise ValueError('qBittorrent rejected the login.')
    return opener


def rows(opener, url, timeout):
    """A list that qBittorrent returned for `url`, at most 8 MB."""
    with opener.open(url, timeout=timeout) as reply:
        raw = reply.read(LIST_LIMIT + 1)
    if len(raw) > LIST_LIMIT:
        raise ValueError('The qBittorrent reply is too large.')
    found = json.loads(raw)
    if not isinstance(found, list):
        raise ValueError('qBittorrent returned an invalid list.')
    return found


class Qbittorrent:
    """A signed-in qBittorrent session that signs in again once when the session has ended."""

    def __init__(self, config, base=None):
        self.base = (base or config['url']).rstrip('/')
        self.config = config
        self.opener = None

    def call(self, path, data=None, timeout=15, limit=4 << 20, retry=False):
        if self.opener is None:
            self.opener = login(self.base, self.config, 8)
        request = urllib.request.Request(self.base + path, headers={'Referer': self.base + '/'},
                                         data=None if data is None else urllib.parse.urlencode(data).encode())
        try:
            with self.opener.open(request, timeout=timeout) as response:
                raw = response.read(limit + 1)
                if len(raw) > limit:
                    raise ValueError('The qBittorrent reply is too large.')
                return raw
        except urllib.error.HTTPError as error:
            error.close()
            if error.code == 403 and not retry:
                self.opener = None      # the session ended: sign in again and repeat the request once
                return self.call(path, data, timeout, limit, retry=True)
            raise

    def torrents(self, **filters):
        return json.loads(self.call('/api/v2/torrents/info' + ('?' + urllib.parse.urlencode(filters) if filters else '')))

    def add(self, link, category):
        self.call('/api/v2/torrents/add', dict(urls=link, category=category))

    def set_share_limits(self, ident, ratio, minutes):
        """Seed to a ratio or a time, whichever comes first, then remove the torrent with its files."""
        self.call('/api/v2/torrents/setShareLimits', dict(hashes=ident, ratioLimit=ratio, seedingTimeLimit=minutes,
                                                          inactiveSeedingTimeLimit=-2, shareLimitAction='RemoveWithContent',
                                                          shareLimitsMode='MatchAny'))

    def set_paused(self, ident, paused, timeout=4):
        """Pause or resume one torrent. qBittorrent 5 names these stop and start; version 4 used pause and resume.
        Returns False when neither name is known."""
        for name in (('stop', 'pause') if paused else ('start', 'resume')):
            try:
                self.call('/api/v2/torrents/' + name, dict(hashes=ident), timeout=timeout, limit=64)
                return True
            except urllib.error.HTTPError as error:
                if error.code != 404:
                    raise
        return False


class Prowlarr:
    def __init__(self, config):
        self.base, self.key = config.get('url', 'http://127.0.0.1:9696').rstrip('/'), config['api_key']
        self.private, self.checked = set(), 0

    def _get(self, path):
        request = urllib.request.Request(self.base + path, headers={'X-Api-Key': self.key})
        with urllib.request.urlopen(request, timeout=90) as response:
            return json.loads(response.read(8 << 20))

    def search(self, query):
        if time.time() - self.checked > 3600:
            self.private = {row['name'] for row in self._get('/api/v1/indexer') if row.get('privacy') != 'public'}
            self.checked = time.time()
        found = self._get('/api/v1/search?' + urllib.parse.urlencode({'query': query, 'type': 'search'}))
        return [dict(title=row.get('title'), size=row.get('size'), seeders=row.get('seeders'), infohash=row.get('infoHash'),
                     indexer=row.get('indexer'), private=row.get('indexer') in self.private) for row in found]
