"""How a qBittorrent row becomes a download item the apps list."""
import http.client
import re
import urllib.error
import urllib.parse
import urllib.request
from . import movie_import
from ..sources import torrent_seeding
from .movie_sources import service_url
from ..logs import swallowed


TORRENT_HASH = re.compile(r'[0-9a-f]{40}')


def download_item(row):
    progress = max(0, min(1, float(row['progress'])))
    state, name = row['state'], row['name']
    if not isinstance(name, str) or not isinstance(state, str):
        raise ValueError()
    if state in {'error', 'missingFiles', 'unknown'}:
        label = 'Problem'
    elif state == 'moving':
        label = 'Almost done'
    elif progress == 1:
        label = 'Finished'
    elif state in {'pausedDL', 'stoppedDL'}:
        label = 'Paused'
    elif state == 'stalledDL':
        label = 'Stalled'
    elif state in {'downloading', 'forcedDL'}:
        label = 'Almost done' if progress >= 0.95 else 'Downloading'
    else:
        label = 'Waiting'
    eta = row.get('eta')
    uploaded = row.get('uploaded')
    return dict(name=name, progress=progress, size=max(0, int(row['size'])),
                state=label, eta=eta if type(eta) is int and 0 <= eta < 8640000 else None,
                speed=max(0, int(row.get('dlspeed', 0))),
                ratio=torrent_seeding.ratio(row.get('ratio')),
                uploaded=max(0, uploaded) if type(uploaded) is int else 0, goal=torrent_seeding.GOAL,
                seeding_state=torrent_seeding.STATES.get(state, 'Unknown'))


def read_downloads(qb, cfg=None):
    url = service_url(qb.get('url'))
    if not all((url, qb.get('user'), qb.get('password'))):
        return dict(available=False, reason='Server downloads are not set up.')
    try:
        opener = movie_import.torrent_login(url, qb, timeout=2)
        rows = movie_import.torrent_rows(opener, url + '/api/v2/torrents/info?category=' + movie_import.CATEGORY, 2)
        items = [download_item(row) for row in rows]
        tracks = movie_import.pending_tracks(cfg or {}, [row for row, item in zip(rows, items) if item['progress'] == 1])
        for item in items:
            if tracks.get(item['name']):
                item['fetching'] = tracks[item['name']]
        return dict(available=True, items=items)
    except urllib.error.HTTPError as error:
        error.close()
    except (OSError, http.client.HTTPException, ValueError, TypeError, KeyError, OverflowError) as error:
        swallowed(__name__, "read_downloads", error)
    return dict(available=False, reason='The download server is unavailable.')
