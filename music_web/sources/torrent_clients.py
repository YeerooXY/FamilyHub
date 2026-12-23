"""The one place the server talks to qBittorrent and Prowlarr.

Movies, the lossless music finder and the seeding pages all use these, so a login, a retry or a size limit is fixed once.
"""
import hashlib
import http.cookiejar
import json
import secrets
import time
import urllib.error
import urllib.parse
import urllib.request

from ..library.catalog_search import NoRedirect

LIST_LIMIT = 8 * 1024 * 1024
TORRENT_LIMIT = 4 * 1024 * 1024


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

    def call(self, path, data=None, timeout=15, limit=4 << 20, retry=False, kind=None):
        if self.opener is None:
            self.opener = login(self.base, self.config, 8)
        headers = {'Referer': self.base + '/'} | ({'Content-Type': kind} if kind else {})
        body = data if data is None or kind else urllib.parse.urlencode(data).encode()
        request = urllib.request.Request(self.base + path, headers=headers, data=body)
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
                return self.call(path, data, timeout, limit, retry=True, kind=kind)
            raise

    def torrents(self, **filters):
        return json.loads(self.call('/api/v2/torrents/info' + ('?' + urllib.parse.urlencode(filters) if filters else '')))

    def files(self, ident):
        return json.loads(self.call('/api/v2/torrents/files?' + urllib.parse.urlencode(dict(hash=ident))))

    def add(self, link, category):
        self.call('/api/v2/torrents/add', dict(urls=link, category=category))

    def add_file(self, torrent, **settings):
        """Adds a .torrent file. The settings carry qBittorrent's own names, such as category and ratioLimit."""
        mark = secrets.token_hex(16)
        fields = ''.join(f'--{mark}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n' for name, value in settings.items())
        file = (f'--{mark}\r\nContent-Disposition: form-data; name="torrents"; filename="release.torrent"\r\n'
                'Content-Type: application/x-bittorrent\r\n\r\n')
        self.call('/api/v2/torrents/add', (fields + file).encode() + torrent + f'\r\n--{mark}--\r\n'.encode(),
                  kind='multipart/form-data; boundary=' + mark)

    def delete(self, ident):
        """Removes a torrent with its files."""
        self.call('/api/v2/torrents/delete', dict(hashes=ident, deleteFiles='true'))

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

    def find(self, kind, query, indexer):
        """Everything one indexer has for an exact query, such as '{ImdbId:tt0068154}' with kind 'movie' or 'tvsearch'."""
        return self._get('/api/v1/search?' + urllib.parse.urlencode(dict(type=kind, query=query, indexerIds=indexer, limit=100)))

    def torrent(self, link):
        """The .torrent file of a search result. Its link holds a key, so it goes to Prowlarr alone and never into a log."""
        if urllib.parse.urlsplit(link)[:2] != urllib.parse.urlsplit(self.base)[:2]:
            raise ValueError('The download link leads elsewhere.')
        request = urllib.request.Request(link, headers={'X-Api-Key': self.key})
        with urllib.request.build_opener(NoRedirect).open(request, timeout=60) as response:
            raw = response.read(TORRENT_LIMIT + 1)
        if len(raw) > TORRENT_LIMIT or not raw.startswith(b'd'):
            raise ValueError('Prowlarr did not return a torrent.')
        return raw


def torrent_info(raw):
    """(info hash, files as qBittorrent lists them) of a .torrent file."""
    info = None

    def read(at, depth=0):
        nonlocal info
        kind = raw[at:at + 1]
        if kind == b'i':
            end = raw.index(b'e', at)
            return int(raw[at + 1:end]), end + 1
        if kind in (b'd', b'l'):
            items, at = [], at + 1
            while raw[at:at + 1] != b'e':
                item, end = read(at, depth + 1)
                if kind == b'd' and not depth and len(items) % 2 and items[-1] == b'info':
                    info = raw[at:end]
                items.append(item)
                at = end
            return (dict(zip(items[::2], items[1::2])) if kind == b'd' else items), at + 1
        start = raw.index(b':', at) + 1
        size = int(raw[at:start - 1])
        if not 0 <= size <= len(raw) - start:
            raise ValueError('Invalid torrent.')
        return raw[start:start + size], start + size

    try:
        content = read(0)[0][b'info']
        name = content[b'name'].decode('utf-8', errors='replace')
        files = [dict(name='/'.join([name, *(part.decode('utf-8', errors='replace') for part in file[b'path'])]), size=file[b'length'])
                 for file in content.get(b'files', [])] or [dict(name=name, size=content[b'length'])]
    except (AttributeError, IndexError, KeyError, RecursionError, TypeError) as error:
        raise ValueError('Invalid torrent.') from error
    return hashlib.sha1(info).hexdigest(), files
