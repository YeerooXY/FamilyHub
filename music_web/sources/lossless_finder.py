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
import urllib.parse
from pathlib import Path

from . import torrent_clients
from ..library.audio_quality import quality
from .lossless_upgrade import library_songs, normal

STATE = '.lossless-finder.json'
CATEGORY = 'lossless'
MAX_SEARCHES = 5                # searches in one pass
MAX_ACTIVE = 2                  # albums downloading or being swapped at once
DAILY_LIMIT = 15                # automatic album starts per 24 hours
RETRY_SECONDS = 7 * 86400       # an album with no release is searched again after a week
FAILED_SECONDS = 2 * 86400
MIN_SEEDERS = 3
MAX_SONG_TRIES = 3             # a song whose import failed is approved again until it has failed this often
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
    if not re.fullmatch(r'[0-9a-fA-F]{40}', release.get('infohash') or '') or release.get('private'):
        return None
    if lossy:
        if 'flac' in title.casefold() or not re.search(r'\b(?:320|v0)\b', title, re.I) or not MIN_BYTES <= size <= LOSSY_MAX_BYTES or seeders < MIN_SEEDERS:
            return None
    elif 'flac' not in title.casefold() or not MIN_BYTES <= size <= MAX_BYTES or seeders < MIN_SEEDERS:
        return None
    words = set(normal(title).split())
    wanted_artist, wanted_album = tokens(artist), tokens(album)
    # The release must start with the artist's name: "house" is not "Beach House".
    if not wanted_artist or tokens(title)[:len(wanted_artist)] != wanted_artist:
        return None
    if album and sum(word in words for word in wanted_album) < max(1, round(0.8 * len(wanted_album))):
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


class Qbittorrent:
    """What the finder needs from qBittorrent: add a release, read one torrent, give it a share limit."""

    def __init__(self, config):
        self.client = torrent_clients.Qbittorrent(config)

    def add(self, link):
        self.client.add(link, CATEGORY)

    def info(self, ident):
        found = self.client.torrents(hashes=ident)
        return next((row for row in found if row.get('category') == CATEGORY), None)

    def limit(self, ident):
        """Seed to a ratio of 1.0 or 14 days, then remove the torrent with its files: the songs are already copied."""
        self.client.set_share_limits(ident, SEED_RATIO, SEED_MINUTES)


class Prowlarr(torrent_clients.Prowlarr):
    def search(self, query):
        if not self.checked or time.time() - self.checked > 3600:
            self.public = {row['id'] for row in self._get('/api/v1/indexer') if row.get('privacy') == 'public'}
            self.checked = time.time()
        if not self.public:
            return []
        params = urllib.parse.urlencode(dict(query=query, type='search', indexerIds=sorted(self.public)), doseq=True)
        return [dict(title=row.get('title'), size=row.get('size'), seeders=row.get('seeders'), infohash=row.get('infoHash'))
                for row in self._get('/api/v1/search?' + params) if row.get('indexerId') in self.public]


class Finder:
    def __init__(self, workspace, state_dir, search, torrents, upgrades, user, log, clock=time.time,
                 songs=library_songs, canary=True, automatic=True, add_rest=True, saved_source=None):
        self.workspace, self.search, self.torrents, self.upgrades, self.user, self.log = workspace, search, torrents, upgrades, user, log
        self.path, self.clock, self.songs, self.canary = Path(state_dir) / STATE, clock, songs, canary
        self.lock = threading.RLock()
        self.automatic, self.add_rest, self.saved_source = automatic, add_rest, saved_source
        self.requests = None
        self.album_requests = None
        self.forget_keys = set()
        try:
            self.state = json.loads(self.path.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            self.state = {}
        self.state.setdefault('albums', {})
        self.state.setdefault('started', [])

    def album(self, key):
        return self.state['albums'].get(key, {})

    def _save(self):
        temporary = self.path.with_suffix('.tmp')
        temporary.write_text(json.dumps(self.state), encoding='utf-8')
        os.replace(temporary, self.path)

    def snapshot(self):
        # No lock: a pass can spend minutes on searches, and the admin page must not wait for it.
        rows = list(self.state['albums'].values())
        return [dict(name=f"{row['artist']}, {row['album']}", status=row['status'], songs=len(row['songs']),
                     release=row.get('release'), error=row.get('error'))
                for row in rows if row['status'] != 'done' and not row.get('manual')][-12:]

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

    def step(self, run_automatic=True):
        """One pass. Safe to call often; it does a few small things and returns."""
        with self.lock:
            now = self.clock()
            self.state['started'] = [stamp for stamp in self.state['started'] if now - stamp < 86400]
            albums = self.state['albums']
            pending = self.requests.pending() if self.requests else {}
            for key, job in pending.items():
                target = job['song']
                albums.setdefault(key, dict(artist=target['artist'], album=target['album'], songs=[target['id']],
                                            target=target, manual=True, user=job['owner'], status='searching'))
            # Whole albums from the album page: no library song to upgrade, every song of the release is imported.
            while self.forget_keys:
                albums.pop(self.forget_keys.pop(), None)
            wanted = self.album_requests.pending() if self.album_requests else {}
            for key, job in wanted.items():
                albums.setdefault(key, dict(artist=job['artist'], album=job['album'], songs=[], target=None, whole=True,
                                            manual=True, user=job['owner'], status='searching'))
            for key in list(albums):
                if key.startswith('manual:') and key not in pending or key.startswith('album:') and key not in wanted \
                        and albums[key]['status'] not in ('done', 'no_release', 'failed'):
                    del albums[key]
            manual_searches = 0
            for key, row in list(albums.items()):
                if not run_automatic and not row.get('manual'):
                    continue
                try:
                    if row['status'] == 'searching':
                        if manual_searches < MAX_SEARCHES and self._active(include_found=True) < MAX_ACTIVE:
                            manual_searches += 1
                            self._search_manual(row, now)
                    else:
                        self._advance(row, now)
                except OSError as error:   # the client or the network hiccuped: leave the album as it is for the next pass
                    self.log(f'lossless finder: {row["artist"]} / {row["album"]} waits, {type(error).__name__}')
                    if row.get('manual') and (
                            row['status'] == 'found' and now - row['tried'] > 3600 or
                            row['status'] == 'downloading' and now - row['started'] > 3 * 86400):
                        row.update(status='failed', reason='The download service is unavailable. Try again later.', tried=now)
                except Exception as error:  # one album's trouble never stops the others
                    row.update(status='failed', error=type(error).__name__, tried=now,
                               reason='The server could not process this release. Try again later.')
                    self.log(f'lossless finder: {row["artist"]} / {row["album"]} failed: {type(error).__name__}')
            active = self._active(include_found=True)
            decisions = list(self.upgrades.decisions.values())
            proven = any(item.get('status') == 'done' for item in decisions)
            # Until one swap has worked, take one album and one song at a time, and stop at the first failure.
            held = self.canary and not proven and (active >= 1 or any(item.get('status') == 'failed' for item in decisions))
            if run_automatic and self.automatic and not held and active < MAX_ACTIVE and len(self.state['started']) < DAILY_LIMIT:
                self._start_next(now)
            self._save()

    def _active(self, include_found=False):
        return sum(row['status'] in ('downloading', 'swapping') or (include_found and row['status'] == 'found')
                   for row in self.state['albums'].values())

    def _same_download(self, row, ident):
        return any(other is not row and other.get('hash') == ident and other['status'] in ('downloading', 'swapping')
                   for other in self.state['albums'].values())

    def _search_manual(self, row, now):
        target = row['target']
        if target and not self._check_target(row, now):
            return
        query = f"{row['artist']} {row['album'] or target['title']} FLAC"
        try:
            results = self.search(query)
        except Exception as error:
            self.log(f'lossless finder: search failed: {type(error).__name__}')
            row.update(status='failed', tried=now, reason='Release search is unavailable. Try again later.')
            return
        release = best_release([item for item in results if (item.get('infohash') or '').lower() not in row.get('checked', ())],
                               row['artist'], row['album'])
        if release is None and row.get('whole'):   # a whole album in 320 kbps beats song-by-song downloads
            try:
                release = best_release(self.search(f"{row['artist']} {row['album']} 320"), row['artist'], row['album'], lossy=True)
            except Exception as error:
                self.log(f'lossless finder: search failed: {type(error).__name__}')
        if release is None:
            row.update(status='no_release', tried=now)
        else:
            row.update(status='found', hash=release['infohash'].lower(), release=release['title'][:120],
                       link=magnet(release), tried=now)

    def _unchanged(self, target):
        saved = self.saved_source(target['id'])
        return saved and saved['manifest']['audio'].get('sha256') == target['digest']

    def _check_target(self, row, now):
        target = row['target']
        if self.saved_source is None or self._unchanged(target):
            return True
        decision = self.upgrades.decisions.get(target['id'], {})
        if self._completed(target, decision):
            row.update(status='done', new_id=decision['new_id'], finished=now)
        else:
            row.update(status='failed', tried=now, reason='The recording changed. Refresh the library and try again.')
        return False

    def _completed(self, target, decision):
        if decision.get('status') != 'done' or decision.get('digest') != target['digest']:
            return False
        if self.saved_source is None:
            return True
        replacement = self.saved_source(decision['new_id']) if decision.get('new_id') else None
        return bool(replacement and quality(replacement['manifest'])['lossless'])

    def _start_next(self, now):
        searches = 0
        for key, group in self._groups():
            if searches >= MAX_SEARCHES:
                return          # the next pass carries on, so one pass stays short
            old = self.state['albums'].get(key)
            if any(row.get('manual') and row['status'] in ('searching', 'found', 'downloading', 'swapping')
                   and key == f"{normal(row['artist'])}|{normal(row['album'])}" for row in self.state['albums'].values()):
                continue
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
            ident = release['infohash'].lower()
            if self._same_download(row, ident):
                del self.state['albums'][key]
                continue
            self.torrents.add(magnet(release))
            row.update(status='downloading', hash=ident, release=release['title'][:120], started=now)
            self.state['started'].append(now)
            self.log(f'lossless finder: downloading {release["title"][:80]}')
            return

    def _advance(self, row, now):
        if row['status'] == 'found':
            if self._active() < MAX_ACTIVE and not self._same_download(row, row['hash']):
                if row.get('target') and not self._check_target(row, now):
                    return
                if self.torrents.info(row['hash']) is None:
                    self.torrents.add(row['link'])
                row.update(status='downloading', started=now, percent=0)
        elif row['status'] == 'downloading':
            torrent = self.torrents.info(row['hash'])
            if torrent is None:
                if now - row.get('started', now) > 3600:
                    row.update(status='failed', error='torrent missing', tried=now,
                               reason='The download disappeared. Start the upgrade again.')
                return
            progress = torrent.get('progress', 0)
            row['percent'] = max(0, min(100, int(progress * 100)))
            if progress < 1:
                if now - row.get('started', now) > 3 * 86400:
                    row.update(status='failed', error='too slow', tried=now,
                               reason='The download did not finish in three days. Try again later.')
                return
            row.update(status='swapping', folder=torrent.get('content_path'))
            self._swap(row, now, first=True)
        elif row['status'] == 'swapping':
            self._swap(row, now)

    def _swap(self, row, now, first=False):
        decisions = self.upgrades.decisions
        if any(decisions.get(old, {}).get('status') in ('queued', 'working') for old in row['songs']):
            return
        folder = self.upgrades.release(row.get('folder'))
        if folder is None:
            row.update(status='failed', tried=now, error='release folder unavailable',
                       reason='The downloaded album is unavailable on the server.')
            return
        if row.get('whole'):
            try:
                self.upgrades.add_album(folder, row['artist'], row['album'], row.get('user', self.user))
            except Exception as error:
                self.log(f'lossless finder: album import failed: {type(error).__name__}')
                row.update(status='failed', tried=now, reason='Some album tracks could not be imported.')
            else:
                row.update(status='done', finished=now)
            self.torrents.limit(row['hash'])
            return
        target = row.get('target')
        status = decisions.get(target['id'], {}) if target else {}
        completed = target and self._completed(target, status)
        if not completed:
            if target and self.saved_source and not self._unchanged(target):
                self.torrents.limit(row['hash'])
                row.update(status='failed', tried=now, reason='The recording changed before it could be upgraded.')
                return
            proposals = self.upgrades.release_proposals(folder, target)
            proven = any(item.get('status') == 'done' for item in list(decisions.values()))
            approved = False
            for item in proposals:
                decision = decisions.get(item['id'], {})
                attempts = decision.get('attempts', 0)
                previous = row.setdefault('attempts_before', attempts) if target else 0
                if item['id'] not in row['songs'] or not item['eligible'] or (
                        decision.get('digest') == item.get('digest') and
                        (decision.get('status') in ('skipped', 'done') or attempts - previous >= MAX_SONG_TRIES)):
                    continue
                if self.upgrades.approve(item['id'], row.get('user', self.user), proposal=item) is None:
                    row['release_album'] = item.get('release_album')
                    approved = True
                if self.canary and not proven:
                    break
            if first or approved or any(decisions.get(old, {}).get('status') in ('queued', 'working') for old in row['songs']):
                return
        if target and not completed:
            self.torrents.limit(row['hash'])
            if status.get('status') in ('failed', 'skipped'):
                row.update(status='failed', tried=now, reason='The matched recording could not be swapped into the library.')
            else:
                checked = [*row.get('checked', ()), row['hash']]
                row.update(status='searching' if len(checked) < 3 else 'no_release', checked=checked, tried=now)
            return
        if self.add_rest and not row.get('rest_added') and any(decisions.get(old, {}).get('status') == 'done' for old in row['songs']):
            try:
                self.upgrades.add_album(folder, row['artist'], row.get('release_album') or row['album'] or folder.name,
                                        row.get('user', self.user), lossless_only=bool(target))
            except Exception as error:
                row['rest_attempts'] = row.get('rest_attempts', 0) + 1
                self.log(f'lossless finder: album import failed: {type(error).__name__}')
                if row['rest_attempts'] < MAX_SONG_TRIES:
                    return
                row['rest_failed'] = True
            else:
                row['rest_added'] = True
        self.torrents.limit(row['hash'])
        if row.get('rest_failed'):
            row.update(status='failed', tried=now, new_id=status.get('new_id'), error='album import failed',
                       reason='The song was replaced, but some album tracks could not be imported.')
        else:
            row.update(status='done', finished=now, new_id=status.get('new_id'))
        self.log(f'lossless finder: finished {row["artist"]} / {row["album"]}')
