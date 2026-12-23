"""The film library as background work sees it: read with the server's own key, for nobody in particular."""
from datetime import datetime, timedelta, timezone
import json
import logging
import re
import urllib.error
import urllib.parse
import urllib.request

from ..library.audio_tracks import target_path
from ..library.catalog_search import NoRedirect
from .movie_media import ITEM


log = logging.getLogger(__name__)
PAGE = 200
REPLY_LIMIT = 16 << 20
SHOW_DAYS = 30


class Title:
    """One film or episode and its file."""

    def __init__(self, item, video):
        self.item, self.video, self.ident = item, video, item['Id']
        self.episode = item.get('Type') == 'Episode'
        self.streams = [stream for stream in item.get('MediaStreams') or [] if isinstance(stream, dict)]
        self.series, self.season, self.number = item.get('SeriesId'), item.get('ParentIndexNumber'), item.get('IndexNumber')
        self.place = self.season or 0, self.number or 0
        self.added, self.minutes = item.get('DateCreated') or '', (item.get('RunTimeTicks') or 0) / 600_000_000

    def __str__(self):
        return self.video.stem

    def beside(self, ending):
        return self.video.with_name(self.video.stem + ending)

    def stamp(self):
        """Changes when the file is replaced. Empty when it is gone."""
        try:
            info = self.video.stat(follow_symlinks=False)
        except OSError:
            return ''
        return f'{info.st_size}:{info.st_mtime_ns}'


def imdb(item):
    """The IMDb number of a film or show, or None."""
    ids = item.get('ProviderIds')
    value = next((str(value) for key, value in ids.items() if key.casefold() == 'imdb'), '') if isinstance(ids, dict) else ''
    return value if re.fullmatch(r'tt[0-9]{6,9}', value) else None


class ServerLibrary:
    def __init__(self, base, key, opener=None):
        self.base = base
        self.headers = {'Authorization': f'MediaBrowser Token="{key}"'}
        self.opener = opener or urllib.request.build_opener(NoRedirect)

    def read(self, path, params=None, post=False):
        query = '?' + urllib.parse.urlencode(params) if params else ''
        request = urllib.request.Request(f'{self.base}/{path}{query}', data=b'' if post else None, headers=self.headers)
        with self.opener.open(request, timeout=20) as reply:
            raw = reply.read(REPLY_LIMIT + 1)
        if len(raw) > REPLY_LIMIT:
            raise ValueError('The library reply is too large.')
        return json.loads(raw) if raw else None

    def item(self, path, params=None):
        """'Items/<id>' the way the app's library reads it. The server's key belongs to nobody, so it asks for a list of one."""
        found = self.read('Items', dict(params or {}, ids=path.removeprefix('Items/')))['Items']
        return found[0] if found else {}

    def titles(self):
        """Every film and episode with a file on this server, newest first."""
        found, start = [], 0
        while True:
            page = self.read('Items', dict(recursive='true', includeItemTypes='Movie,Episode', sortBy='DateCreated',
                                           sortOrder='Descending', fields='Path,ProviderIds,MediaStreams,DateCreated',
                                           startIndex=start, limit=PAGE, enableImages='false', enableUserData='false'))
            for item in page['Items']:
                try:
                    if re.fullmatch(ITEM, str(item.get('Id')), re.I):
                        found.append(Title(item, target_path(item)))
                except ValueError:
                    continue  # no file, or one outside the film and TV folders
            start += len(page['Items'])
            if not page['Items'] or start >= page['TotalRecordCount']:
                return found

    def upcoming(self):
        """(person, next episode) for every show somebody opened in the last 30 days."""
        since = (datetime.now(timezone.utc) - timedelta(days=SHOW_DAYS)).strftime('%Y-%m-%dT%H:%M:%SZ')
        return [(str(person.get('Name')), episode) for person in self.read('Users')
                for episode in self.read('Shows/NextUp', dict(userId=person['Id'], limit=24, nextUpDateCutoff=since,
                                                              enableResumable='true'))['Items']]

    def watching(self):
        return any(session.get('NowPlayingItem') for session in self.read('Sessions', dict(activeWithinSeconds=120)))

    def refresh(self, title):
        """Shows a new file beside the film. The library's daily scan finds it as well, so a failure only delays it."""
        try:
            self.read(f'Items/{title.ident}/Refresh', dict(metadataRefreshMode='FullRefresh'), post=True)
        except (OSError, ValueError) as error:
            if isinstance(error, urllib.error.HTTPError):
                error.close()
            log.info('The library will show new files of %s after its next scan: %s', title, type(error).__name__)
