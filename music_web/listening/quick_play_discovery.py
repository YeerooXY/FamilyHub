"""Bounded background pages for the Quick play preview."""

import logging
import threading
import time
from collections import OrderedDict, defaultdict
from http.client import HTTPException

from . import similar_songs
from ..playlist.playlists import PlaylistError, reuse_library_match
from .quick_play import PREVIEW_LIMIT, title_language
from ..library.song_facts import artist_key

log = logging.getLogger(__name__)
PAGE_SIZE = PREVIEW_LIMIT // 2


class Discovery:
    def __init__(self):
        self.lock = threading.Lock()
        self.pages = OrderedDict()
        self.active = False

    def fetch(self, artist, offset, key):
        rows, lifetime, complete = [], 300, False
        try:
            read = similar_songs._bounded_reader(12)

            def page(path):
                try:
                    return read(f"{path}&index={offset}" if "/top?" in path and offset else path)
                except PlaylistError as error:
                    raise OSError("Deezer catalogue page unavailable") from error

            rows = similar_songs.artist_songs(artist, [], read=page, limit=PAGE_SIZE)[:PAGE_SIZE]
            lifetime, complete = 3600, True
        except PlaylistError:
            complete = True
        except (OSError, HTTPException, ValueError, TypeError, AttributeError, OverflowError) as error:
            log.info("quick play: Deezer page unavailable (%s)", type(error).__name__)
        finally:
            with self.lock:
                self.pages[key] = (time.monotonic() + lifetime, rows, complete)
                self.pages.move_to_end(key)
                if len(self.pages) > 256:
                    self.pages.popitem(last=False)
                self.active = False

    def cached(self, seeds, *, extend):
        rows, pending, complete = [], False, True
        distinct = {}
        for artist in seeds:
            if key := artist_key(artist):
                distinct.setdefault(key, artist)
            if len(distinct) == 2:
                break
        pages = [(artist, 0) for artist in distinct.values()]
        if len(pages) == 1:
            pages.append((pages[0][0], PAGE_SIZE))
        with self.lock:
            for artist, offset in pages:
                key = (artist_key(artist), offset)
                entry = self.pages.get(key)
                if entry and entry[0] > time.monotonic():
                    self.pages.move_to_end(key)
                    rows.extend(entry[1])
                    complete &= entry[2]
                    if len(distinct) == 1 and not offset and not entry[1]:
                        break
                elif extend and not pending:
                    pending = True
                    if not self.active:
                        self.active = True
                        threading.Thread(target=self.fetch, args=(artist, offset, key), daemon=True).start()
        return rows, pending, complete


def new_recordings(rows, library, languages, year):
    by_artist = defaultdict(list)
    for row in library:
        by_artist[artist_key(row.get("channel", ""))].append(row)
    saved_ids = {row["id"] for row in library}
    for row in rows:
        artist = row["channel"]
        key = artist_key(artist)
        if row["id"] in saved_ids or reuse_library_match({**row, "artist": artist}, by_artist[key]) is not None:
            continue
        language = languages.get(key) or title_language(f"{row.get('title', '')} {artist}")
        yield {**row, "_quick_play_language": language, "_quick_play_year": year(row["id"])}
