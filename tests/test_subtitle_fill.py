"""Subtitles for every title without anybody asking: the order, a title's own subtitles, the provider and the retries."""
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from time import monotonic
import unittest
from unittest.mock import Mock, patch
import urllib.error
import urllib.parse

import test_music_web  # noqa: F401 (puts the package on the path)
from music_web.library import audio_tracks
from music_web.movie import subtitle_fill, subtitle_sync
from music_web.movie.movie_languages import Attempts, spot, start
from music_web.movie.movie_subtitles import NO_RESULTS, UNREACHABLE, SubtitleError
from music_web.movie.server_library import ServerLibrary, Title, imdb

DAY = 24 * 60 * 60


def srt(count, text='Line'):
    return ''.join(f'{n}\n00:{n // 60:02d}:{n % 60:02d},000 --> 00:{n // 60:02d}:{n % 60:02d},900\n{text} {n}\n\n'
                   for n in range(1, count + 1)).encode()


def stream(language, external=False, text=True, kind='Subtitle'):
    return dict(Type=kind, Language=language, IsExternal=external, IsTextSubtitleStream=text)


class Case(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.now = [1_800_000_000.0]
        self.attempts = Attempts(self.root / 'state.sqlite3', lambda: self.now[0])
        self.addCleanup(self.attempts.db.close)
        self.library = Mock(spec=ServerLibrary)
        self.library.watching.return_value = False
        self.library.upcoming.return_value = []
        self.provider = Mock()
        self.provider.ready.return_value = True
        self.fill = subtitle_fill.SubtitleFill(self.library, self.attempts, self.provider, lambda: {}, 'ffmpeg', 'ffprobe', rest=0)

    def film(self, name, *streams, **details):
        video = self.root / f'{name}.mkv'
        video.write_bytes(b'video')
        return Title(dict(Id='a' * 32, Type='Movie', MediaStreams=list(streams), **details), video)

    def episode(self, series, season, number, *streams):
        title = self.film(f'{series} S{season:02d}E{number:02d}', *streams)
        return Title(dict(title.item, Type='Episode', SeriesId=series, ParentIndexNumber=season, IndexNumber=number), title.video)

    def run_fill(self, *titles):
        self.library.titles.return_value = list(titles)
        self.fill.run(monotonic() + 60)


class Order(Case):
    def test_new_films_then_next_episodes_then_the_rest(self):
        recent, old = self.film('New', DateCreated='2999-01-01T10:00:00.0000000Z'), self.film('Old', DateCreated='2001-01-01T10:00:00.0000000Z')
        shows = [self.episode('one', 1, number) for number in (4, 3, 2, 1)] + [self.episode('two', 1, 1)]
        upcoming = [('June', dict(SeriesId='one', ParentIndexNumber=1, IndexNumber=2))]
        ordered = subtitle_fill.in_order([*shows, old, recent], upcoming)
        self.assertEqual([str(title) for title in ordered],
                         ['New', 'one S01E02', 'one S01E03', 'Old', 'one S01E01', 'two S01E01', 'one S01E04'])

    def test_a_failure_waits_longer_each_time_and_a_new_file_starts_over(self):
        waits = []
        for _ in range(6):
            self.attempts.failed('film', 'subtitle hu', 'v1')
            start_of_wait = self.now[0]
            while not self.attempts.due('film', 'subtitle hu', 'v1'):
                self.now[0] += DAY
            waits.append(round((self.now[0] - start_of_wait) / DAY))
        self.assertEqual(waits, [2, 4, 8, 16, 30, 30])
        self.attempts.finished('film', 'subtitle hu', 'v1')
        self.now[0] += 1000 * DAY
        self.assertFalse(self.attempts.due('film', 'subtitle hu', 'v1'))
        self.assertTrue(self.attempts.due('film', 'subtitle hu', 'v2'))


class Provider(Case):
    def test_missing_languages_are_fetched_once_and_failures_wait(self):
        film = self.film('Film', stream('hun', external=True), stream('eng', text=False))
        other = self.film('Other')
        self.fill.records = lambda: {film.video: ('june', 'Film.2024.1080p')}
        self.provider.add.side_effect = [True, SubtitleError(NO_RESULTS, 404), SubtitleError('Unreadable', 502)]
        self.run_fill(film, other)
        self.assertEqual([(call.args[0]['Id'], *call.args[2:]) for call in self.provider.add.call_args_list],
                         [('a' * 32, 'en', 'Film.2024.1080p', False), ('a' * 32, 'en', None, False), ('a' * 32, 'hu', None, False)])
        self.library.refresh.assert_called_once_with(film)
        self.run_fill(film, other)
        self.assertEqual(self.provider.add.call_count, 3)
        self.now[0] += 2 * DAY
        self.provider.add.side_effect = [True, True]
        self.run_fill(film, other)
        self.assertEqual(self.provider.add.call_count, 5)

    def test_an_unreachable_provider_or_an_empty_day_costs_no_title_its_turn(self):
        films = [self.film(name) for name in ('One', 'Two')]
        for error in (SubtitleError(UNREACHABLE, 502), SubtitleError('Daily limit', 429), SubtitleError('Sign in', 503)):
            self.provider.add.reset_mock(side_effect=True)
            self.provider.add.side_effect = error
            self.run_fill(*films)
            self.assertEqual(self.provider.add.call_count, 1)
        self.provider.ready.return_value = False
        self.library.watching.reset_mock()
        self.run_fill(*films)
        self.library.watching.assert_not_called()

    def test_nothing_is_read_while_somebody_watches(self):
        self.library.watching.return_value = True
        with patch.object(subtitle_fill, 'read_own') as read:
            self.run_fill(self.film('Film', stream('eng')), self.film('Other'))
        read.assert_not_called()
        self.provider.add.assert_not_called()


@unittest.skipUnless(hasattr(os, 'O_PATH'), 'Linux media paths')
class Timing(Case):
    def setUp(self):
        super().setUp()
        self.film = self.film('Film', stream('eng', external=True), stream('hun', external=True))
        for code in ('en', 'hu'):
            (self.root / f'Film.{code}.srt').write_bytes(srt(3))
        self.provider.add.side_effect = lambda item, library, code, release, again: self.timed(**{code: 'audio'}, way=2) or True

    def timed(self, way=None, **methods):
        path = self.root / subtitle_sync.METADATA
        entries = json.loads(path.read_text()) if path.exists() else {}
        entries.update({f'Film.{code}.srt': dict(dict(way=way) if way else {}, method=method, synced_at='') for code, method in methods.items()})
        path.write_text(json.dumps(entries))

    def fetched(self):
        """The languages that are fetched in one round, each with whether it takes the place of the one that is there."""
        self.provider.add.reset_mock()
        self.run_fill(self.film)
        return [(call.args[2], call.args[4]) for call in self.provider.add.call_args_list]

    def test_what_was_timed_in_the_old_way_is_fetched_again_once(self):
        for method in ('audio', 'offset', 'unknown', 'embedded'):
            self.attempts.db.execute('DELETE FROM attempts')
            self.timed(en=method, hu='english')
            self.assertEqual(self.fetched(), [('en', True), ('hu', True)])
            self.assertEqual(self.fetched(), [])
        self.library.refresh.assert_called_with(self.film)

    def test_an_interrupted_one_is_finished_and_the_others_stay(self):
        for methods, expected in ((dict(en='release', hu='pending'), ['hu']), (dict(en='pending', hu='english', way=2), ['en']),
                                  (dict(en='release', hu='english'), ['hu']), (dict(hu='release'), []),
                                  (dict(en='release', hu='english', way=2), []), (dict(en='unknown', hu='audio', way=2), [])):
            self.attempts.db.execute('DELETE FROM attempts')
            (self.root / subtitle_sync.METADATA).unlink(missing_ok=True)
            self.timed(**methods)
            with self.subTest(methods):
                self.assertEqual(self.fetched(), [(code, True) for code in expected])

    def test_one_that_the_end_of_the_day_interrupted_gets_another_day(self):
        self.timed(en='audio', hu='release')
        self.provider.add.side_effect = lambda *args: self.timed(en='pending', way=2) or True
        self.assertEqual(self.fetched(), [('en', True)])
        self.assertEqual(self.fetched(), [])
        self.now[0] += 2 * DAY
        self.assertEqual(self.fetched(), [('en', True)])

    def test_one_that_is_gone_is_fetched_as_a_missing_one(self):
        self.film.streams.clear()
        self.timed(en='audio', hu='release')
        (self.root / 'Film.en.srt').unlink()
        self.assertEqual(self.fetched(), [('en', False)])

    def test_one_that_is_being_timed_is_left_alone(self):
        self.timed(en='release', hu='pending')
        with patch.object(subtitle_sync, 'RUNNING', {(self.film.video, 'Film.hu.srt')}):
            self.assertEqual(self.fetched(), [])
        self.assertEqual(self.fetched(), [('hu', True)])

    def test_a_failure_waits_and_nothing_is_read_while_somebody_watches(self):
        self.timed(en='unknown', hu='release')
        self.library.watching.return_value = True
        self.assertEqual(self.fetched(), [])
        self.library.watching.return_value = False
        self.provider.add.side_effect = SubtitleError(NO_RESULTS, 404)
        self.assertEqual(len(self.fetched()), 1)
        self.assertEqual(self.fetched(), [])
        self.now[0] += 2 * DAY
        self.assertEqual(len(self.fetched()), 1)
        self.now[0] += 100 * DAY
        self.provider.ready.return_value = False
        self.assertEqual(self.fetched(), [])


@unittest.skipUnless(hasattr(os, 'O_PATH') and shutil.which('ffmpeg') and shutil.which('ffprobe'), 'Linux media paths and FFmpeg')
class Own(Case):
    def build(self, *tracks):
        """A film with text subtitles, each one (language, text, codec, flags)."""
        film = self.root / 'Film.mkv'
        inputs, options = ['-f', 'lavfi', '-i', 'sine=duration=300'], ['-map', '0']
        for index, (language, data, codec, *flags) in enumerate(tracks):
            text = self.root / f'{index}.srt'
            text.write_bytes(data)
            inputs += ['-i', str(text)]
            options += ['-map', str(index + 1), f'-metadata:s:s:{index}', 'language=' + language, f'-c:s:{index}', codec]
            options += [f'-disposition:s:{index}', *flags] if flags else []
        subprocess.run([shutil.which('ffmpeg'), '-v', 'error', '-y', *inputs, *options, '-c:a', 'pcm_s16le', str(film)], check=True, timeout=60)
        streams = [stream(language) for language, *_ in tracks]
        return Title(dict(Id='a' * 32, Type='Movie', MediaStreams=streams, RunTimeTicks=300 * 10 ** 7), film)

    def setUp(self):
        super().setUp()
        self.fill.ffmpeg, self.fill.ffprobe = shutil.which('ffmpeg'), shutil.which('ffprobe')

    def test_the_whole_dialogue_is_written_beside_the_film(self):
        film = self.build(('eng', srt(30, 'Forced'), 'srt', 'forced'), ('eng', srt(250, 'Described'), 'srt', 'hearing_impaired'),
                          ('eng', srt(200, '<i>Hello</i>'), 'srt'), ('eng', srt(20, 'Signs'), 'srt'), ('hun', srt(180, 'Szia'), 'ass'),
                          ('ger', srt(200, 'Hallo'), 'srt'))
        self.run_fill(film)
        english, hungarian = (self.root / f'Film.{code}.srt' for code in ('en', 'hu'))
        self.assertEqual(english.read_bytes().strip(), srt(200, '<i>Hello</i>').strip())
        self.assertEqual(hungarian.read_text(encoding='utf-8').count('Szia'), 180)
        with audio_tracks.opened(self.root, directory=True) as folder:
            self.assertEqual({item['method'] for item in subtitle_sync.timing_snapshot(film.video, folder).values()}, {'release'})
        self.library.refresh.assert_called_once_with(film)
        self.provider.add.assert_not_called()

    def test_a_track_with_only_signs_does_not_count(self):
        film = self.build(('eng', srt(3, 'Signs'), 'srt'))
        self.provider.add.return_value = True
        self.run_fill(film)
        self.assertFalse((self.root / 'Film.en.srt').exists())
        self.assertEqual([call.args[2] for call in self.provider.add.call_args_list], ['en', 'hu'])

    def test_a_broken_film_is_read_again_later(self):
        film = self.build(('eng', srt(200), 'srt'))
        film.video.write_bytes(b'not a film')
        self.provider.add.side_effect = SubtitleError(NO_RESULTS, 404)
        with self.assertLogs('music_web.movie.subtitle_fill', 'WARNING') as log:
            self.run_fill(film)
            self.run_fill(film)
        self.assertEqual(len(log.output), 1)


class Library(unittest.TestCase):
    def setUp(self):
        self.asked, self.answers = [], {}
        self.library = ServerLibrary('http://jf.test', 'fixture', Mock(open=self.upstream))
        self.enterContext(patch.object(audio_tracks, 'LIBRARIES', {'movies': Path('/media/movies'), 'tv': Path('/media/tv')}))

    def upstream(self, request, timeout):
        self.assertEqual(request.get_header('Authorization'), 'MediaBrowser Token="fixture"')
        url = urllib.parse.urlsplit(request.full_url)
        asked = url.path, dict(urllib.parse.parse_qsl(url.query))
        self.asked.append((request.get_method(), *asked))
        answer = self.answers[url.path]
        if isinstance(answer, Exception):
            raise answer
        return io.BytesIO(json.dumps(answer(asked[1]) if callable(answer) else answer).encode())

    def test_titles_come_in_pages_and_only_with_a_file(self):
        items = [dict(Id='a' * 32, Type='Movie', Path=f'/data/movies/Film {n}/Film {n}.mkv') for n in range(3)]
        items += [dict(Id='b' * 32, Type='Movie', Path='/elsewhere/Film.mkv'), dict(Id='c' * 32, Type='Movie')]
        self.answers['/Items'] = lambda query: dict(Items=items[int(query['startIndex']):][:2], TotalRecordCount=len(items))
        self.assertEqual([title.video for title in self.library.titles()],
                         [Path(f'/media/movies/Film {n}/Film {n}.mkv') for n in range(3)])
        self.assertEqual(len(self.asked), 3)

    def test_one_item_is_asked_from_the_list(self):
        self.answers['/Items'] = dict(Items=[dict(Id='a' * 32, ProviderIds=dict(Imdb='tt1190634'))])
        item = self.library.item('Items/' + 'a' * 32, dict(fields='ProviderIds'))
        self.assertEqual(self.asked[-1][2], dict(ids='a' * 32, fields='ProviderIds'))
        self.assertEqual(imdb(item), 'tt1190634')
        self.answers['/Items'] = dict(Items=[])
        self.assertEqual(self.library.item('Items/' + 'a' * 32), {})
        self.assertIsNone(imdb({'ProviderIds': {'Imdb': '../x'}}))

    def test_next_episodes_of_everybody_and_a_failed_refresh(self):
        self.answers['/Users'] = [dict(Id='1', Name='June'), dict(Id='2', Name='Alex')]
        self.answers['/Shows/NextUp'] = lambda query: dict(Items=[dict(SeriesId='s' + query['userId'])])
        self.assertEqual(self.library.upcoming(), [('June', dict(SeriesId='s1')), ('Alex', dict(SeriesId='s2'))])
        self.assertRegex(self.asked[-1][2]['nextUpDateCutoff'], r'^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$')
        title = Title(dict(Id='a' * 32), Path('/media/movies/Film.mkv'))
        self.answers[f'/Items/{"a" * 32}/Refresh'] = urllib.error.HTTPError('http://jf.test', 500, 'broken', {}, io.BytesIO())
        with self.assertLogs('music_web.movie.server_library', 'INFO') as log:
            self.library.refresh(title)
        self.assertEqual(self.asked[-1][0], 'POST')
        self.assertIn('Film', log.output[0])


class Worker(unittest.TestCase):
    def test_it_needs_a_library_and_a_key_and_logs_no_message(self):
        with patch('music_web.movie.movie_languages.Thread') as thread:
            for base, key in (('', 'key'), ('http://jf.test', None), ('http://jf.test', 'two words')):
                start({'JELLYFIN_API_KEY': key}, base, None, None)
        thread.assert_not_called()
        try:
            raise ValueError('http://prowlarr.test/?apikey=secret')
        except ValueError as error:
            self.assertRegex(spot(error), r'^ValueError in test_subtitle_fill\.py:\d+$')


if __name__ == '__main__':
    unittest.main()
