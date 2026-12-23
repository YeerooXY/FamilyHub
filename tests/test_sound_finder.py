"""Hungarian and English sound from a private tracker: what goes first, which copy is taken, and what the account may do."""
import hashlib
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import test_music_web  # noqa: F401 (puts the package on the path)
from music_web.movie import sound_finder
from music_web.movie.indexer_limits import IndexerLimits
from music_web.movie.movie_languages import Attempts
from music_web.movie.server_library import ServerLibrary, Title
from music_web.movie.sound_finder import CATEGORY, DAY, GB, SoundFinder, Wanted

NOON = 1_800_014_400.0  # 15 January 2027, 12:00 UTC
SHOW = 'c' * 32


def stream(language, title=''):
    return dict(Type='Audio', Language=language, Title=title)


def release(title, **details):
    return dict(title=title, guid='https://tracker.test/' + title, size=5 * GB, seeders=8, ageHours=900, imdbId=111, indexerId=12,
                categories=[dict(id=2040)], downloadUrl='http://prowlarr.test/12/download?key=' + title) | details


def torrent(name):
    data = name.encode() + b'.mkv'
    return b'd4:infod6:lengthi9e4:name%d:%see' % (len(data), data)


def ident(name):
    return hashlib.sha1(torrent(name)[7:-1]).hexdigest()


class Downloads:
    """qBittorrent as far as the finder uses it."""

    def __init__(self):
        self.rows, self.sent, self.deleted = [], [], []

    def torrents(self, category):
        return [dict(row) for row in self.rows if row['category'] == category]

    def files(self, hash):
        return next(row['files'] for row in self.rows if row['hash'] == hash)

    def add_file(self, raw, **settings):
        self.sent.append((raw, settings))

    def delete(self, hash):
        self.deleted.append(hash)
        self.rows = [row for row in self.rows if row['hash'] != hash]


class Case(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.now, self.records, self.rows = [NOON], {}, []
        attempts = Attempts(self.root / 'state.sqlite3', lambda: self.now[0])
        self.addCleanup(attempts.db.close)
        self.library = Mock(spec=ServerLibrary)
        self.library.watching.return_value = False
        self.library.upcoming.return_value = []
        self.library.item.return_value = dict(ProviderIds=dict(Imdb='tt0000222'))
        self.subtitles = SimpleNamespace(library=self.library, attempts=attempts, records=lambda: self.records, write_own=Mock(),
                                         ffmpeg='ffmpeg', ffprobe='ffprobe')
        rule = {'profiles': ['owner'], 'daily_limit': 2, 'minimum_age_days': 7}
        self.limits = IndexerLimits(dict(STATE_DIR=self.root), {'restricted_indexers': {'12': rule}}, lambda: self.now[0])
        self.downloads, self.prowlarr = Downloads(), Mock()
        self.prowlarr.find.side_effect = lambda *asked: list(self.rows)
        self.prowlarr.torrent.side_effect = lambda link: torrent(link.split('key=')[1])
        self.finder = self.make()

    def make(self, older_from='2027-01-01'):
        return SoundFinder(self.subtitles, self.limits, self.downloads, self.prowlarr, self.root,
                           dict(indexer_id=12, profiles=['owner'], older_from=older_from), {'owner-films'}, lambda: self.now[0])

    def film(self, name='Film (2020)', *languages, **details):
        video = self.root / f'{name}.mkv'
        video.write_bytes(name.encode())
        return Title(dict(Id='a' * 32, Type='Movie', ProviderIds=dict(Imdb='tt0000111'),
                          MediaStreams=[stream(language) for language in languages or ('eng',)], **details), video)

    def episode(self, number, *languages, season=1):
        title = self.film(f'Show S{season:02d}E{number:02d}', *languages)
        return Title(dict(title.item, Type='Episode', SeriesId=SHOW, ParentIndexNumber=season, IndexNumber=number), title.video)

    def round(self, *titles, minutes=6):
        """The next round of the worker."""
        self.library.titles.return_value = list(titles)
        self.finder.run(monotonic() + 60)
        self.now[0] += minutes * 60

    def taken(self):
        """The releases that were sent to qBittorrent."""
        return [raw.split(b':')[-1].decode().removesuffix('.mkvee') for raw, _ in self.downloads.sent]

    def arrive(self, name, *files, state='stalledUP', **details):
        """The download is there and finished."""
        for file in files or (f'{name}.mkv',):
            (self.root / file).parent.mkdir(parents=True, exist_ok=True)
            (self.root / file).write_bytes(b'video')
        self.downloads.rows = [row for row in self.downloads.rows if row['hash'] != ident(name)] + [dict(
            hash=ident(name), name=name, category=CATEGORY, state=state, progress=1, save_path='/data/downloads', size=5 * GB,
            ratio=0, seeding_time=0, files=[dict(name=file, size=5, progress=1, priority=1) for file in files or (f'{name}.mkv',)]) | details]

    def state(self):
        return dict(self.finder.db.execute('SELECT release, state FROM copies'))


class Choice(Case):
    def choose(self, *titles, place=(), edition='', largest=12 * GB, code='hu'):
        wanted = Wanted('new', 'film', code, 'v1', 'tt0000111', largest, place, sound_finder.edition(edition))
        best = self.finder.choose([row if isinstance(row, dict) else release(row) for row in titles], wanted)
        return best and best['title']

    def test_hd_then_both_languages_then_the_smallest(self):
        ranked = [release('Film.2020.720p.BluRay.HUN.ENG-A', size=4 * GB), release('Film.2020.1080p.WEB.DUAL.HUN-B', size=6 * GB),
                  release('Film.2020.1080p.BluRay.HUN-C', size=3 * GB), release('Film.2020.DVDRip.HUN.ENG-D', size=GB)]
        while ranked:
            self.assertEqual(self.choose(*reversed(ranked)), ranked.pop(0)['title'])

    def test_copies_that_cannot_help_are_left_out(self):
        good = 'Film.2020.1080p.WEB-DL.HUN.ENG-A'
        self.assertEqual(self.choose(good), good)
        for title in ('Film.2020.1080p.WEB-DL.ENG-A', 'Film.2020.1080p.HuNSUB-A', 'Film.2020.HDCAM.HUN-A', 'Film.2020.1080p.3D.HUN-A',
                      'Film.2020.Extended.1080p.HUN-A', 'Film.S01.1080p.HUN-A', 'Film.S01E02.1080p.HUN-A', 'Film.2020.MD.HUN-A'):
            self.assertIsNone(self.choose(title), title)
        for details in (dict(size=13 * GB), dict(size=0), dict(seeders=0), dict(ageHours=100), dict(ageHours=None), dict(imdbId=112),
                        dict(indexerId=3), dict(categories=[dict(id=2070)])):
            self.assertIsNone(self.choose(release(good, **details)), str(details))
        self.assertEqual(self.choose(release(good, imdbId=0)), good)  # the tracker did not say which film it is

    def test_an_extended_film_needs_an_extended_copy(self):
        extended = 'Extended.Film.2020.EXTENDED.1080p.HUN-A'
        self.assertEqual(self.choose('Extended.Film.2020.1080p.HUN-A', extended, edition='Extended.Film.2020.Extended.2160p'), extended)
        self.assertEqual(self.choose(extended, 'Extended.Film.2020.1080p.HUN-A', edition='Extended Film (2020)'), 'Extended.Film.2020.1080p.HUN-A')

    def test_a_season_and_an_episode(self):
        season, single = 'Show.S02.1080p.HUN.ENG-A', 'Show.S02E03.1080p.HUN.ENG-A'
        others = 'Show.S01.1080p.HUN-A', 'Show.S01-S03.1080p.HUN-A', 'Show.S02E04.1080p.HUN-A', 'Show.2020.1080p.HUN-A'
        self.assertEqual(self.choose(*others, single, season, place=(2,)), season)
        self.assertEqual(self.choose(*others, season, single, place=(2, 3)), single)
        self.assertIsNone(self.choose(*others, place=(2,)))


class Order(Case):
    def wanted(self, *titles):
        self.finder.titles = list(titles)
        return [(found.kind, Path(found.key).stem or found.key, found.code) for found in self.finder.wanted()]

    def test_own_films_first_and_films_of_others_never(self):
        own, others, older, unknown, silent = (self.film(name) for name in ('Own', 'Others', 'Older', 'Unknown', 'Silent'))
        silent.streams = [stream('und'), stream('und')]
        self.records = {own.video: ('owner', 'Own.2020'), others.video: ('june', 'Others.2020'), unknown.video: (None, 'Unknown.2020')}
        titles = older, others, unknown, silent, own
        self.assertEqual(self.wanted(*titles), [('new', 'Own', 'hu'), ('older', 'Older', 'hu'), ('older', 'Unknown', 'hu')])
        self.finder = self.make(older_from='2027-01-16')
        self.assertEqual(self.wanted(*titles), [('new', 'Own', 'hu')])
        self.now[0] += DAY
        self.assertEqual(len(self.wanted(*titles)), 3)
        self.finder = self.make(older_from=None)
        self.assertEqual(self.wanted(*titles), [('new', 'Own', 'hu')])

    def test_what_a_film_lacks(self):
        for languages, lacks in ((('eng',), ['hu']), (('hun',), ['en']), (('kor',), ['hu', 'en']), (('eng', 'hun'), []), (('und',), ['hu'])):
            self.assertEqual(sound_finder.lacking(self.film('Film', *languages)), lacks, languages)
        film = self.film('Film', 'eng')
        film.streams.append(stream('hun', 'Kommentár'))
        self.assertEqual(sound_finder.lacking(film), ['hu'])
        film.beside('.hu.mka').write_bytes(b'')
        self.assertEqual(sound_finder.lacking(film), [])

    def test_only_shows_of_the_account_and_the_next_season_near_the_end(self):
        episodes = [self.episode(number, season=season) for season in (1, 2, 3) for number in (1, 2, 3, 4)]
        at = lambda person, season, number: [(person, dict(SeriesId=SHOW, ParentIndexNumber=season, IndexNumber=number))]
        self.library.upcoming.return_value = at('June', 1, 1)
        self.assertEqual(self.wanted(*episodes), [])
        self.library.upcoming.return_value = at('Owner-Films', 1, 2)
        self.assertEqual(self.wanted(*episodes), [('show', '1', 'hu')])
        self.library.upcoming.return_value = at('Owner-Films', 1, 3)
        self.assertEqual(self.wanted(*episodes), [('show', '1', 'hu'), ('show', '2', 'hu')])
        # The whole season has it already, or only episodes that were watched lack it.
        for episode in episodes[2:4]:
            episode.streams.append(stream('hun'))
        self.assertEqual(self.wanted(*episodes), [('show', '2', 'hu')])

    def test_shows_and_older_films_take_turns(self):
        self.library.upcoming.return_value = [('owner-films', dict(SeriesId=SHOW, ParentIndexNumber=1, IndexNumber=1))]
        titles = [self.film('Older one'), self.film('Older two'), *(self.episode(number) for number in (1, 2, 3, 4))]
        self.rows = [release('Film.2020.1080p.HUN-A'), release('Show.S01.1080p.HUN-A', imdbId=222)]
        kinds = []
        for _ in range(8):
            self.round(*titles, minutes=12 * 60)
            kinds.append(self.taken()[-1])
            self.downloads.rows = []
        self.assertEqual(kinds[:4], ['Show.S01.1080p.HUN-A', 'Show.S01.1080p.HUN-A', 'Film.2020.1080p.HUN-A', 'Film.2020.1080p.HUN-A'])


class Account(Case):
    """Two downloads a day belong to one person, who keeps one of them."""

    def setUp(self):
        super().setUp()
        self.films = [self.film(f'Film {number}') for number in (1, 2)]
        self.records = {film.video: ('owner', 'Film.2020') for film in self.films}

    def test_one_a_day_and_a_free_one_for_the_person(self):
        self.rows = [release('Film.2020.1080p.HUN-A'), release('Film.2020.1080p.HUN-B')]
        self.round(*self.films)
        self.assertEqual(self.taken(), ['Film.2020.1080p.HUN-A'])
        self.assertEqual(self.downloads.sent[0][1], dict(category='familyhub-dubs', ratioLimit=2, seedingTimeLimit=20160,
                                                         inactiveSeedingTimeLimit=-1, shareLimitAction='Stop'))
        self.arrive('Film.2020.1080p.HUN-A', state='downloading', progress=.4)
        self.round(*self.films)
        self.assertEqual(self.prowlarr.find.call_count, 1)  # one after the other
        self.arrive('Film.2020.1080p.HUN-A')
        with patch.object(sound_finder, 'add_language', return_value='uncertain'):
            self.round(*self.films)
        self.assertEqual(len(self.taken()), 1)
        self.assertTrue(self.limits.reserve(12))  # the person's own download still fits
        self.now[0] += DAY
        self.round(*self.films)
        self.assertEqual(self.taken(), ['Film.2020.1080p.HUN-A', 'Film.2020.1080p.HUN-B'])

    def test_no_copy_costs_no_download_and_waits_longer_each_time(self):
        for days in (2, 4, 8):
            self.round(*self.films)
            self.round(*self.films)
            asked = self.prowlarr.find.call_count
            self.now[0] += (days - 1) * DAY
            self.round(*self.films)
            self.assertEqual(self.prowlarr.find.call_count, asked)
            self.now[0] += DAY
        self.assertEqual(self.prowlarr.find.call_args.args, ('movie', '{ImdbId:tt0000111}', 12))
        self.assertTrue(self.limits.reserve(12, spare=1))

    def test_a_refusal_pauses_a_day_and_another_copy_goes_first(self):
        self.rows = [release('Film.2020.1080p.HUN-A'), release('Film.2020.1080p.HUN-B')]
        for answer in (OSError, ValueError):
            self.prowlarr.torrent.side_effect = answer
            with self.assertLogs('music_web.movie.sound_finder', 'WARNING') as log:
                self.round(*self.films)
            self.assertNotIn('prowlarr', log.output[0])
            self.round(*self.films)
            self.assertTrue(self.limits.reserve(12, spare=1))
            self.now[0] += DAY
        self.assertEqual([call.args[0][-1] for call in self.prowlarr.torrent.call_args_list], ['A', 'B'])
        self.prowlarr.torrent.side_effect = lambda link: torrent(link.split('key=')[1])
        self.now[0] += DAY
        self.round(*self.films)
        self.assertEqual(self.taken(), ['Film.2020.1080p.HUN-A'])
        self.assertEqual(self.state(), {'Film.2020.1080p.HUN-A': 'loading', 'Film.2020.1080p.HUN-B': 'refused'})

    def test_a_download_that_a_person_waits_for_goes_first(self):
        self.rows = [release('Film.2020.1080p.HUN-A')]
        waiting = dict(hash='f' * 40, category='familyhub', state='downloading', added_on=self.now[0], files=[])
        self.downloads.rows = [waiting]
        self.round(*self.films)
        self.prowlarr.find.assert_not_called()
        waiting['state'] = 'stalledDL'
        self.round(*self.films)
        self.assertEqual(self.prowlarr.find.call_count, 1)

    def test_a_download_that_crawls_for_days_holds_nothing_up(self):
        self.rows = [release('Film.2020.1080p.HUN-A')]
        self.downloads.rows = [dict(hash='f' * 40, category='familyhub', state='downloading', added_on=self.now[0] - 3 * DAY, files=[])]
        self.round(*self.films)
        self.assertEqual(self.taken(), ['Film.2020.1080p.HUN-A'])

    def test_a_failed_hand_over_still_counts_as_a_download(self):
        self.rows = [release('Film.2020.1080p.HUN-A')]
        with patch.object(self.downloads, 'add_file', side_effect=OSError), self.assertLogs('music_web.movie.sound_finder', 'WARNING'):
            self.round(*self.films)
        self.assertEqual(self.state(), {'Film.2020.1080p.HUN-A': 'lost'})
        self.assertIsNone(self.limits.reserve(12, spare=1))

    def test_a_torrent_without_a_video_is_not_started(self):
        self.rows = [release('Film.2020.1080p.HUN-A')]
        self.prowlarr.torrent.side_effect = lambda link: b'd4:infod6:lengthi9e4:name8:Film.isoee'
        self.round(*self.films)
        self.assertEqual((self.taken(), self.state()), ([], {'Film.2020.1080p.HUN-A': 'unmatched'}))


class Sound(Case):
    def test_a_film_gets_its_sound_and_the_copy_stays_until_it_was_shared(self):
        film, name = self.film(), 'Film.2020.1080p.HUN-A'
        self.records, self.rows = {film.video: ('owner', 'Film.2020')}, [release(name)]
        self.round(film)
        self.arrive(name, 'Film/Film.mkv', 'Film/Sample/sample.mkv')

        def add(ffmpeg, ffprobe, video, source, code, assume):
            self.assertEqual((video, source, code, assume), (film.video, self.root / 'Film/Film.mkv', 'hu', True))
            self.subtitles.write_own.assert_called_once_with(film, film.stamp())
            film.beside('.hu.mka').write_bytes(b'sound')
            return 'added'

        with patch.object(sound_finder, 'add_language', side_effect=add) as added:
            self.round(film)
            self.round(film)
        added.assert_called_once()
        self.library.refresh.assert_called_once_with(film)
        self.assertEqual(self.state(), {name: 'added'})
        for state, details, gone in (('stalledUP', dict(ratio=3), False), ('stoppedUP', dict(ratio=.9, seeding_time=49 * 3600), False),
                                     ('stoppedUP', dict(ratio=.9, seeding_time=50 * 3600), True)):
            self.arrive(name, 'Film/Film.mkv', state=state, **details)
            self.round(film)
            self.assertEqual(self.downloads.deleted, [ident(name)] if gone else [])

    def test_downloads_that_the_finder_did_not_start_are_never_removed(self):
        self.arrive('Dune.Part.Two', state='stoppedUP', ratio=5)
        self.round()
        self.assertEqual(self.downloads.deleted, [])

    def test_three_copies_that_do_not_match_are_enough(self):
        film = self.film()
        self.records = {film.video: ('owner', 'Film.2020')}
        self.rows = [release('Film.2020.1080p.HUN-' + letter) for letter in 'ABCDE']
        with patch.object(sound_finder, 'add_language', side_effect=['uncertain', OSError, 'missing']):
            for _ in range(12):
                self.round(film, minutes=12 * 60)
                if self.taken():
                    self.arrive(self.taken()[-1])
        self.assertEqual(self.state(), {'Film.2020.1080p.HUN-' + letter: 'unmatched' for letter in 'ABC'})
        self.library.refresh.assert_not_called()

    def test_a_season_goes_on_where_somebody_interrupted_it(self):
        episodes, name = [self.episode(number) for number in (1, 2, 3)], 'Show.S01.1080p.HUN.ENG-A'
        self.library.upcoming.return_value = [('Owner-Films', dict(SeriesId=SHOW, ParentIndexNumber=1, IndexNumber=2))]
        self.rows = [release(name, imdbId=222, size=20 * GB)]
        self.round(*episodes)
        self.assertEqual(self.prowlarr.find.call_args.args, ('tvsearch', '{ImdbId:tt0000222}{Season:1}', 12))
        self.arrive(name, *(f'Show/Show.S01E{number:02d}.mkv' for number in (1, 2, 3)))
        self.library.watching.side_effect = [False, True] + [False] * 5
        sources = []

        def add(ffmpeg, ffprobe, video, source, code, assume):
            sources.append((video.stem, source.name))
            Title(dict(Id='a' * 32), video).beside('.hu.mka').write_bytes(b'')
            return 'added'

        with patch.object(sound_finder, 'add_language', side_effect=add):
            self.round(*episodes)
            self.assertEqual((len(sources), self.state()), (1, {name: 'loading'}))
            self.round(*episodes)
        self.assertEqual(sources, [(f'Show S01E{number:02d}', f'Show.S01E{number:02d}.mkv') for number in (1, 2, 3)])
        self.assertEqual(self.state(), {name: 'added'})

    def test_the_next_episode_when_there_is_no_whole_season(self):
        episodes = [self.episode(number) for number in (1, 2, 3, 4)]
        self.library.upcoming.return_value = [('Owner-Films', dict(SeriesId=SHOW, ParentIndexNumber=1, IndexNumber=2))]
        self.rows = [release(f'Show.S01E{number:02d}.1080p.HUN-A', imdbId=222, size=2 * GB) for number in (1, 3, 4)]
        self.round(*episodes)
        self.assertEqual(self.taken(), ['Show.S01E03.1080p.HUN-A'])
        copy, = self.finder.db.execute('SELECT key FROM copies').fetchone()
        self.assertEqual(copy, str(episodes[2].video))

    def test_a_download_that_was_removed_by_hand_is_not_started_again(self):
        film = self.film()
        self.records, self.rows = {film.video: ('owner', 'Film.2020')}, [release('Film.2020.1080p.HUN-A')]
        self.round(film)
        self.round(film, minutes=2 * 24 * 60)
        self.round(film)
        self.assertEqual((self.taken(), self.state()), (['Film.2020.1080p.HUN-A'], {'Film.2020.1080p.HUN-A': 'lost'}))


class Settings(unittest.TestCase):
    def test_it_runs_only_with_complete_settings(self):
        account = dict(url='http://qb.test', user='u', password='p')
        with TemporaryDirectory() as folder:
            dubs = dict(indexer_id=12, profiles=['owner', 'gone'])
            cfg = dict(JELLYFIN_PROFILES=dict(owner=dict(username='Owner-Films')), MOVIE_RELEASE_SEARCH=dict(api_key='k'),
                       MOVIE_DOWNLOADS=dict(dubs=dubs, qbittorrent=account, **{'import': dict(downloads_dir=folder)}))
            subtitles = SimpleNamespace(library=None, attempts=Attempts(':memory:'))
            finder = sound_finder.sound_finder(cfg, subtitles, None)
            self.assertEqual((finder.viewers, finder.profiles, finder.older_from), ({'owner-films'}, {'owner', 'gone'}, '9999-12-31'))
            subtitles.attempts.db.close()
            self.assertIsNone(sound_finder.sound_finder({}, subtitles, None))
            for broken in (dict(dubs, indexer_id='12'), dict(dubs, profiles=None)):
                with self.assertLogs('music_web.movie.sound_finder', 'ERROR'):
                    self.assertIsNone(sound_finder.sound_finder(dict(cfg, MOVIE_DOWNLOADS=dict(cfg['MOVIE_DOWNLOADS'], dubs=broken)), subtitles, None))


if __name__ == '__main__':
    unittest.main()
