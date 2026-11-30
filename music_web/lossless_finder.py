"""Find, download and swap in lossless albums for weak songs, without anyone starting it.

One pass (`Finder.step`) moves every album one stage along: search a public tracker for a FLAC release, download it
through qBittorrent, let the upgrade queue swap in the matching tracks, then give the finished torrent a share
limit so qBittorrent removes it after seeding. The network is reached through objects passed in, so the decisions
can be tested without a tracker or a client.
"""
import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import http.cookiejar
from pathlib import Path

from .lossless_upgrade import library_songs, normal

STATE = '.lossless-finder.json'
CATEGORY = 'lossless'
MAX_SEARCHES = 5                # searches in one pass
MAX_ACTIVE = 2                  # albums downloading or being swapped at once
DAILY_LIMIT = 6                 # new albums started per day, so the line and the disk stay calm
RETRY_SECONDS = 7 * 86400       # an album with no release is searched again after a week
FAILED_SECONDS = 2 * 86400
MIN_SEEDERS = 3
MIN_BYTES, MAX_BYTES, LOSSY_MAX_BYTES = 40 << 20, 1500 << 20, 600 << 20
SEED_RATIO, SEED_MINUTES = 1.0, 14 * 24 * 60
STOP_WORDS = {'the', 'a', 'an', 'and', 'of', 'in', 'on', 'to', 'for', 'remastered', 'remaster', 'deluxe', 'edition', 'expanded',
              'version', 'bonus', 'track', 'tracks', 'cd', 'disc', 'original', 'soundtrack', 'ost'}
REJECT = re.compile(r'discograph|collection|complete|anthology|box ?set|greatest|best of|\blive\b|dsd|sacd|vinyl|\blp\b|'
                    r'24[ -]?bit|24[ -]?(?:96|192|88|48)|hi[ -]?res|mqa|\bsingle[s]?\b|\bep\b', re.I)
TRACKERS = ('udp://tracker.opentrackr.org:1337/announce', 'udp://open.demonii.com:1337/announce',
            'udp://exodus.desync.com:6969/announce', 'udp://tracker.torrent.eu.org:451/announce')


def tokens(text):
    return [word for word in normal(text).split() if word not in STOP_WORDS]


def rank(release, artist, album, lossy=False):
    """A score for a search result, or None when it is not this album as a plain CD-quality FLAC.
    With lossy=True it accepts a 320 kbps or V0 release instead, for albums nobody shares as FLAC."""
    title, size, seeders = release.get('title') or '', release.get('size') or 0, release.get('seeders') or 0
    if not release.get('infohash') or release.get('private'):
        return None
    if lossy:
        if 'flac' in title.casefold() or not re.search(r'\b(?:320|v0)\b', title, re.I) or not MIN_BYTES <= size <= LOSSY_MAX_BYTES or seeders < MIN_SEEDERS:
            return None
    elif 'flac' not in title.casefold() or not MIN_BYTES <= size <= MAX_BYTES or seeders < MIN_SEEDERS:
        return None
    words = set(normal(title).split())
    wanted_artist, wanted_album = tokens(artist), tokens(album)
    # The release must start with the artist's name: "house" is not "Beach House".
    if not normal(title).removeprefix('the ').startswith(' '.join(wanted_artist)):
        return None
    if not wanted_artist or not wanted_album or not all(word in words for word in wanted_artist):
        return None
    if sum(word in words for word in wanted_album) < max(1, round(0.8 * len(wanted_album))):
        return None
    rejected = REJECT.search(title) and not REJECT.search(album) and not REJECT.search(artist)
    if rejected:
        return None
    extra = len([word for word in words if word not in set(wanted_artist) | set(wanted_album) | STOP_WORDS and not word.isdigit()])
    return min(seeders, 60) / 60 - 0.02 * min(extra, 15)


def best_release(results, artist, album, lossy=False):
    scored = [(score, release) for release in results if (score := rank(release, artist, album, lossy)) is not None]
    return max(scored, key=lambda pair: pair[0])[1] if scored else None


def magnet(release):
    name = urllib.parse.quote_plus(release.get('title') or 'album')
    return f"magnet:?xt=urn:btih:{release['infohash'].lower()}&dn={name}&" + '&'.join('tr=' + urllib.parse.quote(t, safe='') for t in TRACKERS)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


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
        rows = self._get('/api/v1/search?' + urllib.parse.urlencode({'query': query, 'type': 'search'}))
        return [dict(title=row.get('title'), size=row.get('size'), seeders=row.get('seeders'), infohash=row.get('infoHash'),
                     indexer=row.get('indexer'), private=row.get('indexer') in self.private) for row in rows]


class Qbittorrent:
    def __init__(self, config):
        self.base = config['url'].rstrip('/')
        self.config = config
        self.opener = urllib.request.build_opener(NoRedirect(), urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        self.signed = False

    def _call(self, path, data=None, retry=False):
        if not self.signed:
            login = urllib.request.Request(self.base + '/api/v2/auth/login', headers={'Referer': self.base + '/'},
                data=urllib.parse.urlencode({'username': self.config['user'], 'password': self.config['password']}).encode())
            with self.opener.open(login, timeout=8) as response:
                answer = response.read(64).strip()
                if answer != b'Ok.' and (response.status != 204 or answer):
                    raise ValueError('qBittorrent rejected the login.')
            self.signed = True
        request = urllib.request.Request(self.base + path, headers={'Referer': self.base + '/'},
                                         data=None if data is None else urllib.parse.urlencode(data).encode())
        try:
            with self.opener.open(request, timeout=15) as response:
                return response.read(4 << 20)
        except urllib.error.HTTPError as error:
            error.close()
            if error.code == 403 and self.signed and not retry:
                self.signed = False      # the session ended: sign in again and repeat the request once
                return self._call(path, data, retry=True)
            raise

    def add(self, link):
        self._call('/api/v2/torrents/add', dict(urls=link, category=CATEGORY))

    def info(self, ident):
        rows = json.loads(self._call('/api/v2/torrents/info?' + urllib.parse.urlencode({'hashes': ident})))
        return rows[0] if rows else None

    def limit(self, ident):
        """Seed to a ratio of 1.0 or 14 days, then remove the torrent with its files: the songs are already copied."""
        self._call('/api/v2/torrents/setShareLimits', dict(hashes=ident, ratioLimit=SEED_RATIO, seedingTimeLimit=SEED_MINUTES,
                                                           inactiveSeedingTimeLimit=-2, shareLimitAction='RemoveWithContent',
                                                           shareLimitsMode='MatchAny'))


class Finder:
    def __init__(self, workspace, state_dir, search, torrents, upgrades, user, log, clock=time.time, songs=library_songs, canary=True):
        self.workspace, self.search, self.torrents, self.upgrades, self.user, self.log = workspace, search, torrents, upgrades, user, log
        self.path, self.clock, self.songs, self.canary = Path(state_dir) / STATE, clock, songs, canary
        self.lock = threading.RLock()
        try:
            self.state = json.loads(self.path.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            self.state = {}
        self.state.setdefault('albums', {})
        self.state.setdefault('started', [])

    def _save(self):
        temporary = self.path.with_suffix('.tmp')
        temporary.write_text(json.dumps(self.state), encoding='utf-8')
        os.replace(temporary, self.path)

    def snapshot(self):
        # No lock: a pass can spend minutes on searches, and the admin page must not wait for it.
        rows = list(self.state['albums'].values())
        return [dict(name=f"{row['artist']}, {row['album']}", status=row['status'], songs=len(row['songs']),
                     release=row.get('release'), error=row.get('error'))
                for row in rows if row['status'] != 'done'][-12:]

    def _groups(self):
        groups = {}
        for entries in self.songs(self.workspace).values():
            for song in entries:
                artist, album = normal(song['artist']), normal(song['album'])
                if not artist or not album or album.startswith('unknown') or artist == album:
                    continue   # a folder name used as both artist and album tells nothing to search for
                group = groups.setdefault(f'{artist}|{album}', dict(artist=song['artist'], album=song['album'], songs=[], kbps=999))
                group['songs'].append(song['id'])
                group['kbps'] = min(group['kbps'], song['kbps'] or 999)
        return sorted(groups.items(), key=lambda pair: (pair[1]['kbps'], -len(pair[1]['songs'])))

    def step(self):
        """One pass. Safe to call often; it does a few small things and returns."""
        with self.lock:
            now = self.clock()
            self.state['started'] = [stamp for stamp in self.state['started'] if now - stamp < 86400]
            for key, row in list(self.state['albums'].items()):
                try:
                    self._advance(key, row, now)
                except OSError as error:   # the client or the network hiccuped: leave the album as it is for the next pass
                    self.log(f'lossless finder: {row["artist"]} / {row["album"]} waits, {type(error).__name__}')
                except Exception as error:  # one album's trouble never stops the others
                    row.update(status='failed', error=type(error).__name__, tried=now)
                    self.log(f'lossless finder: {row["artist"]} / {row["album"]} failed: {type(error).__name__}')
            active = sum(row['status'] in ('downloading', 'swapping') for row in self.state['albums'].values())
            decisions = self.upgrades.decisions.values()
            proven = any(item.get('status') == 'done' for item in decisions)
            # Until one swap has worked, take one album and one song at a time, and stop at the first failure.
            held = self.canary and not proven and (active >= 1 or any(item.get('status') == 'failed' for item in decisions))
            if not held and active < MAX_ACTIVE and len(self.state['started']) < DAILY_LIMIT:
                self._start_next(now)
            self._save()

    def _start_next(self, now):
        searches = 0
        for key, group in self._groups():
            if searches >= MAX_SEARCHES:
                return          # the next pass carries on, so one pass stays short
            old = self.state['albums'].get(key)
            if old and (old['status'] in ('downloading', 'swapping', 'done')
                        or old['status'] == 'no_release' and old.get('lossy') and now - old.get('tried', 0) < RETRY_SECONDS
                        or old['status'] == 'failed' and now - old.get('tried', 0) < FAILED_SECONDS):
                continue
            row = dict(artist=group['artist'], album=group['album'], songs=group['songs'], tried=now, status='no_release', lossy=True)
            self.state['albums'][key] = row
            searches += 1
            try:
                release = best_release(self.search(f"{group['artist']} {group['album']} FLAC"), group['artist'], group['album'])
                if release is None:   # nobody shares it as FLAC: a 320 kbps or V0 copy is still better than a weak one
                    searches += 1
                    release = best_release(self.search(f"{group['artist']} {group['album']} 320"), group['artist'], group['album'], lossy=True)
            except Exception as error:
                row.update(status='failed', error=type(error).__name__)
                self.log(f'lossless finder: search failed: {type(error).__name__}')
                return
            if release is None:
                self.log(f'lossless finder: no public FLAC or 320 kbps release for {group["artist"]} / {group["album"]}')
                continue  # look at the next album in the same pass
            self.torrents.add(magnet(release))
            row.update(status='downloading', hash=release['infohash'].lower(), release=release['title'][:120], started=now)
            self.state['started'].append(now)
            self.log(f'lossless finder: downloading {release["title"][:80]}')
            return

    def _advance(self, key, row, now):
        if row['status'] == 'downloading':
            torrent = self.torrents.info(row['hash'])
            if torrent is None:
                if now - row.get('started', now) > 3600:
                    row.update(status='failed', error='torrent missing', tried=now)
                return
            if torrent.get('progress', 0) < 1:
                if now - row.get('started', now) > 3 * 86400:
                    row.update(status='failed', error='too slow', tried=now)
                return
            row.update(status='swapping', folder=torrent.get('content_path'))
            self.upgrades.scan(force=True)
            self._approve(row)
        elif row['status'] == 'swapping':
            decisions = self.upgrades.decisions
            if any(decisions.get(old, {}).get('status') in ('queued', 'working') for old in row['songs']):
                return
            self._approve(row)  # songs that appeared after the first scan
            if any(decisions.get(old, {}).get('status') in ('queued', 'working') for old in row['songs']):
                return
            self.torrents.limit(row['hash'])
            row.update(status='done', finished=now)
            self.log(f'lossless finder: finished {row["artist"]} / {row["album"]}')

    def _approve(self, row):
        proven = any(item.get('status') == 'done' for item in self.upgrades.decisions.values())
        for item in self.upgrades.snapshot()['proposals']:
            if item['id'] in row['songs'] and item['eligible'] and item['status'] == 'proposed':
                self.upgrades.approve(item['id'], self.user)
                if self.canary and not proven:
                    break
