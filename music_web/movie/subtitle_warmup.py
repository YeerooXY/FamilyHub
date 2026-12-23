"""Read the subtitles out of new films ahead of time.

Jellyfin copies embedded subtitles out of a video on their first request, which reads the whole file: about seven
minutes for a 69 GB film (23 Dec 2026), while the player's request ends after 15 seconds. One request here fills
Jellyfin's cache for every subtitle in the file.
"""
import json
import logging
import re
from threading import Thread
from time import sleep
import urllib.error
import urllib.parse
import urllib.request

from .movie_media import ITEM

log = logging.getLogger(__name__)
NEWEST = 60
PAUSE = 300
READ_SECONDS = 1800
ERRORS = (OSError, ValueError, TypeError, AttributeError)


def embedded_text(source):
    """The stream to ask for, or None when the file holds no text subtitles in English or Hungarian."""
    streams = [s for s in source.get('MediaStreams') or [] if s.get('Type') == 'Subtitle' and not s.get('IsExternal')
               and s.get('IsTextSubtitleStream') and isinstance(s.get('Index'), int)]
    return next((s['Index'] for s in streams if str(s.get('Language')).lower() in ('hu', 'hun', 'en', 'eng')), None)


class SubtitleWarmup:
    def __init__(self, base, key, opener=None):
        self.base, self.done = base, set()
        self.headers = {'Authorization': f'MediaBrowser Token="{key}"'}
        self.opener = opener or urllib.request.build_opener()

    def open(self, path, timeout=15):
        return self.opener.open(urllib.request.Request(self.base + path, headers=self.headers), timeout=timeout)

    def read(self, path):
        with self.open(path) as reply:
            return json.load(reply)

    def watching(self):
        return any(session.get('NowPlayingItem') for session in self.read('/Sessions?activeWithinSeconds=120'))

    def poll(self):
        query = urllib.parse.urlencode(dict(recursive='true', includeItemTypes='Movie,Episode', sortBy='DateCreated',
                                            sortOrder='Descending', limit=NEWEST, fields='MediaSources'))
        for item in self.read('/Items?' + query)['Items']:
            for source in item.get('MediaSources') or []:
                index, ident, source_id = embedded_text(source), str(item.get('Id')), str(source.get('Id'))
                if index is None or not re.fullmatch(ITEM, ident) or not re.fullmatch(ITEM, source_id):
                    continue
                if (source_id, index) in self.done:
                    continue
                if self.watching():
                    return  # Reading a whole film could slow the one that is playing.
                self.done.add((source_id, index))
                try:
                    with self.open(f'/Videos/{ident}/{source_id}/Subtitles/{index}/Stream.vtt', READ_SECONDS) as reply:
                        while reply.read(256 << 10):
                            pass
                except urllib.error.HTTPError as error:
                    error.close()
                    log.warning('Subtitles of a film could not be read ahead: status=%s', error.code)


def start(base, key):
    if not (base and isinstance(key, str) and key and not any(c.isspace() for c in key)):
        return

    def watch():
        warmup = SubtitleWarmup(base, key)
        while True:
            sleep(PAUSE)
            try:
                warmup.poll()
            except ERRORS as error:
                log.info('Reading subtitles ahead will retry: %s', type(error).__name__)

    Thread(target=watch, name='subtitle-warmup', daemon=True).start()
