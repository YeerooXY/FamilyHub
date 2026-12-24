"""English and Hungarian subtitles beside every film and episode, without anybody asking.

A title's own subtitles come first. They are written out beside the video, because a player waits about seven minutes for a
subtitle that is still inside a 69 GB film (23 Dec 2026), and because a sound file added later changes the numbers under
which Jellyfin keeps them. What is still missing comes from OpenSubtitles, as far as each day's downloads last.
"""
from datetime import datetime, timedelta, timezone
import logging
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic, sleep

from ..library.audio_tracks import media_command, opened
from ..logs import swallowed
from . import subtitle_sync
from .movie_subtitle_import import CUE_TIME, MEDIA_ERRORS, ass_to_srt, language, read_file, text_tracks, words
from .movie_subtitles import (LANGUAGES, LIBRARY_UNAVAILABLE, MAX_FILE, UNREACHABLE, SubtitleError, subtitle_bytes,
                              write_sidecar)


log = logging.getLogger(__name__)
NEW_DAYS = 14
NEXT_EPISODES = 2
READ_SECONDS = 3600


def in_order(titles, upcoming):
    """New films, the next episodes of shows somebody watches, the other films, then the other episodes."""
    since = (datetime.now(timezone.utc) - timedelta(days=NEW_DAYS)).isoformat()
    films = [title for title in titles if not title.episode]
    episodes = sorted((title for title in titles if title.episode), key=lambda title: title.place)
    soon = []
    for _, item in upcoming:
        place = item.get('ParentIndexNumber') or 0, item.get('IndexNumber') or 0
        soon += [title for title in episodes if title.series == item.get('SeriesId') and title.place >= place][:NEXT_EPISODES]
    return list(dict.fromkeys([title for title in films if title.added > since] + soon + films + episodes))


def known(stream):
    return language(words(stream.get('Language') or ''))


def read_own(ffmpeg, ffprobe, video, codes, minutes):
    """{language: text} from the subtitles inside a video. A track with only signs or forced lines does not count."""
    tracks = [track for track in text_tracks(ffprobe, video) if track['language'] in codes and not track['forced']]
    if not tracks:
        return {}
    found = {}
    with TemporaryDirectory(prefix='movie-own-') as directory:
        args = ['-copyts']  # the times as they stand in the file, like Jellyfin's own copies
        for track in tracks:
            plain = track['codec'] == 'subrip'
            track['file'] = Path(directory) / f"{track['index']}{'.srt' if plain else '.ass'}"
            args += ['-map', f"0:{track['index']}", '-c:s', 'copy' if plain else 'ass', '-fs', str(MAX_FILE), str(track['file'])]
        media_command(ffmpeg, video, args, timeout=READ_SECONDS)
        for track in tracks:
            code = track['language']
            try:
                raw = read_file(track['file'], MAX_FILE - (64 << 10))  # a larger one was cut off
                data = subtitle_bytes(raw, code) if track['codec'] == 'subrip' else ass_to_srt(raw, code)
            except (OSError, ValueError, SubtitleError) as error:
                swallowed(__name__, 'read_own', error)
                continue
            found.setdefault(code, []).append((not track['described'], len(CUE_TIME.findall(data.decode('utf-8'))), data))
    best = {}
    for code, texts in found.items():
        most = max(lines for _, lines, _ in texts)
        if whole := [text for text in texts if text[1] * 4 >= most and text[1] >= minutes]:
            best[code] = max(whole, key=lambda text: text[:2])[2]
    return best


class SubtitleFill:
    def __init__(self, library, attempts, provider, records, ffmpeg, ffprobe, rest=1):
        self.library, self.attempts, self.provider, self.records = library, attempts, provider, records
        self.ffmpeg, self.ffprobe, self.rest = ffmpeg, ffprobe, rest

    def lacking(self, title):
        """The languages that have no text subtitle in a file of its own."""
        there = {known(stream) for stream in title.streams if stream.get('Type') == 'Subtitle' and stream.get('IsExternal')
                 and stream.get('IsTextSubtitleStream')}
        return [code for code in LANGUAGES if code not in there and not os.path.lexists(title.beside(f'.{code}.srt'))]

    def inside(self, title, stamp):
        """The missing languages that the video itself holds and that were not read yet."""
        held = {known(stream) for stream in title.streams if stream.get('Type') == 'Subtitle' and not stream.get('IsExternal')
                and stream.get('IsTextSubtitleStream')}
        codes = [code for code in self.lacking(title) if code in held]
        return codes if codes and self.attempts.due(title.video, 'own subtitles', stamp) else []

    def untimed(self, title, stamp):
        """The languages whose subtitle needs another go: a restart ended its turn, or the old way of timing (see
        subtitle_match) went by the sound, which moved many lines by minutes, or gave up."""
        if not os.path.lexists(title.video.with_name(subtitle_sync.METADATA)):
            return []
        try:
            with opened(title.video.parent, directory=True) as folder:
                entries, _ = subtitle_sync.metadata(folder)
        except (OSError, ValueError) as error:
            swallowed(__name__, 'untimed', error)
            return []
        names = {code: title.beside(f'.{code}.srt').name for code in LANGUAGES}
        methods = {code: (entries.get(name) or {}).get('method') for code, name in names.items()}
        poor = {'audio', 'offset', 'unknown'} | ({'english'} if methods['en'] != 'release' else set())
        late = [code for code, name in names.items() if methods[code] == 'pending'
                or methods[code] in poor and entries[name].get('way') != subtitle_sync.WAY]
        return [code for code in late if os.path.lexists(title.beside(f'.{code}.srt'))
                and not subtitle_sync.sync_running(title.video, names[code])
                and self.attempts.due(title.video, 'timing ' + code, stamp)]

    def write_own(self, title, stamp):
        """Writes the video's own subtitles beside it. Reading them takes minutes in a large film."""
        codes = self.inside(title, stamp)
        if not codes:
            return False
        try:
            texts = read_own(self.ffmpeg, self.ffprobe, title.video, codes, title.minutes)
            with opened(title.video.parent, directory=True) as folder, opened(title.video) as video:
                owner = os.fstat(video)
                for code, text in texts.items():
                    name = title.beside(f'.{code}.srt').name
                    write_sidecar(title.video, folder, owner, name, text)
                    subtitle_sync.record_timing(title.video, folder, owner, name, 'release')
        except MEDIA_ERRORS + (SubtitleError,) as error:
            log.warning('The subtitles inside %s could not be written beside it: %s', title, type(error).__name__)
            self.attempts.failed(title.video, 'own subtitles', stamp)
            return False
        self.attempts.finished(title.video, 'own subtitles', stamp)
        return bool(texts)

    def fetch(self, title, stamp, code, release, again):
        """One subtitle from OpenSubtitles. Raises SubtitleError when no other title could get one now either."""
        job = ('timing ' if again else 'subtitle ') + code
        try:
            added = self.provider.add(title.item, self.library.item, code, release, again)
        except SubtitleError as error:
            if error.status in (429, 503) or str(error) in (UNREACHABLE, LIBRARY_UNAVAILABLE):
                raise
            self.attempts.failed(title.video, job, stamp)
            return False
        self.attempts.finished(title.video, job, stamp)
        return added

    def run(self, until):
        records = self.records()
        for title in in_order(self.library.titles(), self.library.upcoming()):
            if monotonic() >= until:
                return
            stamp = title.stamp()
            if not stamp:
                continue  # removed since the library listed it
            late = self.untimed(title, stamp)
            wanted = [code for code in LANGUAGES if code in late
                      or code in self.lacking(title) and self.attempts.due(title.video, 'subtitle ' + code, stamp)]
            if not self.inside(title, stamp) and not (wanted and self.provider.ready()):
                continue
            if self.library.watching():
                return  # Reading a whole film could slow the one that is playing.
            added = self.write_own(title, stamp)
            try:
                for code in wanted:
                    if self.provider.ready() and (code in late or code in self.lacking(title)):
                        added |= self.fetch(title, stamp, code, records.get(title.video, (None, None))[1], code in late)
                        sleep(self.rest)
            except SubtitleError as error:
                log.info('Subtitles wait for the provider: %s', error)
                return
            finally:
                if added:
                    self.library.refresh(title)
