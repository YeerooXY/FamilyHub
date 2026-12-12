import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from music_web.sources import lossless_finder as finder
from music_web import ApiError
from music_web.sources import better_quality


def release(title, size=250 << 20, seeders=40, infohash='a' * 40, private=False):
    return dict(title=title, size=size, seeders=seeders, infohash=infohash, private=private)


class RankTests(unittest.TestCase):
    def test_real_results_for_fandango(self):
        results = [
            release('ZZ Top - Fandango! (Remastered) (1975) FLAC 88', 222 << 20, 42, 'b' * 40),
            release('ZZ Top - Fandango (2013) [FLAC 24-192]', 1245 << 20, 7, 'c' * 40),
            release('ZZ Top Fandango (RL) PBTHAL (1975 Rock) [Flac 24 96 LP]', 692 << 20, 8, 'd' * 40),
            release('Karaoke REQ ZZ Top Blue Jean Blues (CB)', 13 << 20, 10, 'e' * 40),
            release('ZZ Top - Fandango! (Remastered) (1975) FLAC 88', 222 << 20, 1, 'f' * 40),
        ]
        chosen = finder.best_release(results, 'ZZ Top', 'Fandango! (Remastered)')
        self.assertEqual(chosen['infohash'], 'b' * 40)

    def test_what_is_refused(self):
        wanted = ('Queen', 'The Works')
        self.assertIsNotNone(finder.rank(release('Queen - The Works (2011 Deluxe Remaster FLAC) 88'), *wanted))
        for title, reason in [
                ('Queen - The Works (1984) MP3 320', 'not flac'),
                ('Queen - Complete Discography FLAC', 'discography'),
                ('Queen - Greatest Hits FLAC', 'other album'),
                ('Queen - The Works [Deluxe Edition] [2CD] [2026] [Hi-Res] [FLAC-24Bit]', 'hi-res'),
                ('Queen - The Works LP vinyl FLAC', 'vinyl'),
                ('Beastie Boys - The Works FLAC', 'other artist')]:
            self.assertIsNone(finder.rank(release(title), *wanted), reason)
        self.assertIsNone(finder.rank(release('Queen - The Works FLAC', size=10 << 20), *wanted), 'too small')
        self.assertIsNone(finder.rank(release('Queen - The Works FLAC', size=3000 << 20), *wanted), 'too big')
        self.assertIsNone(finder.rank(release('Queen - The Works FLAC', seeders=1), *wanted), 'nobody seeding')
        self.assertIsNone(finder.rank(release('Queen - The Works FLAC', private=True), *wanted), 'private trackers are left alone')
        self.assertIsNone(finder.rank(release('Queen - The Works FLAC', infohash=None), *wanted), 'no hash to build a link from')

    def test_the_artist_must_open_the_release_name(self):
        self.assertIsNone(finder.rank(release('Beach House - Devotion (2008) FLAC'), 'HOUSE', 'HOUSE'))
        self.assertIsNone(finder.rank(release('Beach House - Devotion (2008) FLAC'), 'House', 'Devotion'))
        self.assertIsNotNone(finder.rank(release('The Beach Boys - Pet Sounds (1966) FLAC'), 'Beach Boys', 'Pet Sounds'))

    def test_lossy_fallback_takes_only_320_or_v0(self):
        wanted = ('Ben Harper', 'Burn To Shine')
        self.assertIsNotNone(finder.rank(release('Ben Harper - Burn To Shine (1999) MP3 320', size=120 << 20), *wanted, lossy=True))
        self.assertIsNotNone(finder.rank(release('Ben Harper - Burn To Shine [MP3 V0]', size=90 << 20), *wanted, lossy=True))
        self.assertIsNone(finder.rank(release('Ben Harper - Burn To Shine (1999) MP3 128kbps', size=60 << 20), *wanted, lossy=True))
        self.assertIsNone(finder.rank(release('Ben Harper - Burn To Shine FLAC', size=250 << 20), *wanted, lossy=True))
        self.assertIsNone(finder.rank(release('Ben Harper - Burn To Shine (1999) MP3 320', size=120 << 20), *wanted), 'flac search wants flac')

    def test_magnet_carries_the_hash_and_trackers(self):
        link = finder.magnet(release('Queen - The Works FLAC', infohash='ABCDEF' + '0' * 34))
        self.assertTrue(link.startswith('magnet:?xt=urn:btih:abcdef' + '0' * 34))
        self.assertIn('tracker.opentrackr.org', link)

    def test_tracker_search_uses_only_explicitly_public_indexers(self):
        search = finder.Prowlarr({'api_key': 'test'})
        indexers = [dict(id=1, privacy='public'), dict(id=2, privacy='private'), dict(id=3)]
        rows = [dict(indexerId=identifier, title='Queen The Works FLAC', infoHash=f'{identifier:040x}')
                for identifier in (1, 2, 3, 4)]
        with patch.object(search, '_get', side_effect=[indexers, rows]) as get:
            [result] = search.search('Queen The Works')
        self.assertEqual(result['infohash'], '1'.zfill(40))
        self.assertIn('indexerIds=1', get.call_args.args[0])
        self.assertNotIn('indexerIds=2', get.call_args.args[0])


class FakeTorrents:
    def __init__(self):
        self.added, self.progress, self.limited = [], {}, []

    def add(self, link):
        self.added.append(link)
        self.progress[link.split('btih:')[1][:40]] = 0.0

    def info(self, ident):
        return None if ident not in self.progress else dict(progress=self.progress[ident], content_path='/downloads/' + ident)

    def limit(self, ident):
        self.limited.append(ident)


class FakeUpgrades:
    def __init__(self):
        self.decisions, self.rows, self.scans, self.approved = {}, [], 0, []
        self.added_albums = []

    def release(self, path):
        return Path(path)

    def release_proposals(self, folder, target=None):
        self.scans += 1
        return [dict(row, digest=row['id']) for row in self.rows]

    def add_album(self, folder, artist, album, user, lossless_only=False):
        self.added_albums.append((folder, artist, album, user, lossless_only))

    def approve(self, old_id, user, *, proposal=None):
        self.approved.append((old_id, user))
        self.decisions[old_id] = dict(status='queued', digest=proposal['digest'])


class FinderTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.now = [1_000_000.0]
        self.torrents, self.upgrades, self.log, self.queries = FakeTorrents(), FakeUpgrades(), [], []
        self.library = {('queen', 'tear it up'): [dict(id='s1', artist='Queen', album='The Works', kbps=128),
                                                  dict(id='s2', artist='Queen', album='The Works', kbps=128)],
                        ('zz top', 'tush'): [dict(id='z1', artist='ZZ Top', album='Fandango!', kbps=65)]}
        self.catalogue = {'Queen The Works FLAC': [release('Queen - The Works (2011 Deluxe Remaster FLAC) 88', infohash='1' * 40)],
                          'ZZ Top Fandango! FLAC': [release('ZZ Top - Fandango! (Remastered) (1975) FLAC 88', infohash='2' * 40)]}

    def make(self):
        def search(query):
            self.queries.append(query)
            return self.catalogue.get(query, [])
        return finder.Finder('unused', self.temporary.name, search, self.torrents, self.upgrades, 'admin', self.log.append,
                             clock=lambda: self.now[0], songs=lambda workspace: self.library)

    def test_weakest_album_first_then_swap_then_limit(self):
        worker = self.make()
        worker.canary = False
        worker.step()
        self.assertEqual(self.queries[0], 'ZZ Top Fandango! FLAC')           # 65 kbps goes before 128 kbps
        self.assertEqual(len(self.torrents.added), 1)
        worker.step()                                                          # a second album starts: two at a time
        self.assertEqual(len(self.torrents.added), 2)
        self.upgrades.rows = [dict(id='z1', eligible=True), dict(id='s1', eligible=True), dict(id='s2', eligible=False)]
        worker.step()
        self.assertEqual(self.upgrades.approved, [])                           # nothing is swapped before a download ends
        self.torrents.progress['2' * 40] = 1.0
        worker.step()
        self.assertEqual(self.upgrades.approved, [('z1', 'admin')])
        self.assertEqual(self.upgrades.scans, 1)
        self.upgrades.decisions['z1'] = dict(status='done', digest='z1')
        worker.step()
        self.assertEqual(self.torrents.limited, ['2' * 40])                    # share limits only once the songs are in
        self.assertEqual([row['status'] for row in worker.state['albums'].values()], ['done', 'downloading'])

    def test_canary_swaps_one_song_then_the_rest_and_stops_after_a_failure(self):
        self.library = {('queen', 'a'): [dict(id='s1', artist='Queen', album='The Works', kbps=128),
                                         dict(id='s2', artist='Queen', album='The Works', kbps=128)],
                        ('zz top', 'tush'): [dict(id='z1', artist='ZZ Top', album='Fandango!', kbps=65)]}
        worker = self.make()
        worker.canary = True
        worker.step()
        worker.step()
        self.assertEqual(len(self.torrents.added), 1)                          # one album at a time until a swap has worked
        self.upgrades.rows = [dict(id='z1', eligible=True)]
        self.torrents.progress['2' * 40] = 1.0
        worker.step()
        self.assertEqual(self.upgrades.approved, [('z1', 'admin')])
        self.upgrades.decisions['z1'] = dict(status='failed', digest='z1')
        worker.step()
        worker.step()
        self.assertEqual(len(self.torrents.added), 1)                          # a failed first swap holds everything else

        self.upgrades.decisions['z1'] = dict(status='done', digest='z1')        # once one has worked the limit lifts
        worker.step()
        self.assertEqual(len(self.torrents.added), 2)

    def test_albums_searched_before_the_lossy_fallback_are_searched_again_at_once(self):
        self.catalogue = {}
        worker = self.make()
        key = 'zz top|fandango'
        worker.state['albums'][key] = dict(artist='ZZ Top', album='Fandango!', songs=['z1'], tried=self.now[0], status='no_release')
        worker.step()
        self.assertIn('ZZ Top Fandango! 320', self.queries)

    def test_no_release_is_retried_after_a_week_only(self):
        self.catalogue = {}
        worker = self.make()
        worker.step()
        first = len(self.queries)
        self.assertEqual(first, 4)                                             # both albums searched in one pass, none found
        worker.step()
        self.assertEqual(len(self.queries), first)
        self.now[0] += 8 * 86400
        worker.step()
        self.assertGreater(len(self.queries), first)

    def test_daily_limit_and_restart(self):
        self.assertEqual(finder.DAILY_LIMIT, 15)
        self.library = {(f'band{i}', 'song'): [dict(id=f'b{i}', artist=f'Band{i}', album=f'Album{i}', kbps=100 + i)] for i in range(18)}
        self.catalogue = {f'Band{i} Album{i} FLAC': [release(f'Band{i} - Album{i} FLAC', infohash=f'{i:040x}')] for i in range(18)}
        worker = self.make()
        worker.canary = False
        for _ in range(20):
            worker.step()
            for ident in list(self.torrents.progress):
                self.torrents.progress[ident] = 1.0
                for row in worker.state['albums'].values():
                    for old in row['songs']:
                        self.upgrades.rows.append(dict(id=old, eligible=True))
                        self.upgrades.decisions.setdefault(old, dict(status='done', digest=old))
        self.assertEqual(len(self.torrents.added), finder.DAILY_LIMIT)
        again = self.make()
        self.assertEqual(len(again.state['started']), finder.DAILY_LIMIT)    # the day's count survives a restart

    def test_a_client_hiccup_waits_instead_of_failing(self):
        worker = self.make()
        worker.step()
        key = next(iter(worker.state['albums']))

        def down(ident):
            raise ConnectionError('qBittorrent restarted')

        self.torrents.info = down
        worker.step()
        self.assertEqual(worker.state['albums'][key]['status'], 'downloading')
        self.assertTrue(any('waits' in line for line in self.log))

    def test_a_vanished_torrent_is_retried_later_and_search_errors_do_not_crash(self):
        worker = self.make()
        worker.step()
        key = next(iter(worker.state['albums']))
        del self.torrents.progress[worker.state['albums'][key]['hash']]
        self.now[0] += 2 * 3600
        worker.step()
        self.assertEqual(worker.state['albums'][key]['status'], 'failed')

        def broken(query):
            raise OSError('offline')

        Path(self.temporary.name, 'x').mkdir()
        failing = finder.Finder('unused', self.temporary.name + '/x', broken, self.torrents, self.upgrades, 'admin', self.log.append,
                                clock=lambda: self.now[0], songs=lambda workspace: self.library)
        failing.step()
        self.assertTrue(any('search failed' in line for line in self.log))

    def manual(self, worker, **fields):
        worker.requests = better_quality.Requests(Path(self.temporary.name, '.requests.json'), worker.album, worker.clock)
        return dict(dict(id='s1', artist='Queen', title='Tear It Up', album='The Works', digest='s1'), **fields)

    def test_manual_job_uses_same_pass_and_ignores_full_automatic_allowance(self):
        worker = self.make()
        song = self.manual(worker)
        worker.state['started'] = [self.now[0]] * finder.DAILY_LIMIT
        requests = worker.requests
        started = requests.start('listener', song, ApiError)
        self.assertEqual(started['state'], 'searching')
        self.assertEqual(requests.start('listener', song, ApiError), started)
        self.assertEqual(requests.list('other'), [])
        worker.step()
        self.assertEqual(requests.list('listener')[0]['state'], 'found')
        worker.step()
        self.assertEqual(requests.list('listener')[0]['percent'], 0)
        ident = '1' * 40
        self.torrents.progress[ident] = .45
        worker.step()
        self.assertEqual(requests.list('listener')[0]['percent'], 45)
        self.torrents.progress[ident] = 1
        self.upgrades.rows = [dict(id='s1', eligible=True)]
        worker.step()
        self.assertEqual(requests.list('listener')[0]['state'], 'swapping')
        self.assertEqual(self.upgrades.approved, [('s1', 'listener')])
        self.upgrades.decisions['s1'].update(status='done', new_id='local-0000000000000000')
        worker.step()
        self.assertEqual(requests.list('listener')[0]['state'], 'done')
        self.assertEqual(requests.list('listener')[0]['new_source_id'], 'local-0000000000000000')
        self.assertEqual(worker.state['started'], [self.now[0]] * 15)
        self.assertEqual(self.upgrades.added_albums[0][1:], ('Queen', 'The Works', 'listener', True))

    def test_unknown_album_search_checks_recording_before_accepting_album(self):
        worker = self.make()
        worker.automatic = False
        song = self.manual(worker, album='')
        self.catalogue['Queen Tear It Up FLAC'] = [release('Queen - The Works [FLAC]')]
        worker.requests.start('listener', song, ApiError)
        worker.step()
        worker.step()
        self.assertEqual(self.queries, ['Queen Tear It Up FLAC'])
        self.torrents.progress['a' * 40] = 1
        worker.step()
        worker.step()
        worker.step()
        job = worker.requests.list('listener')[0]
        self.assertEqual(job['state'], 'no_release')
        self.assertEqual(job['retry_after'], better_quality.timestamp(self.now[0] + finder.RETRY_SECONDS))
        self.assertEqual(self.upgrades.approved, [])
        self.assertEqual(worker.requests.start('listener', song, ApiError), job)
        self.assertEqual(worker.state['started'], [])

    def test_profile_allowance_survives_restart(self):
        worker = self.make()
        song = self.manual(worker)
        for i in range(10):
            worker.requests.start('listener', dict(song, id=f's{i}'), ApiError)
        stored = better_quality.Requests(worker.requests.path, worker.album, worker.clock)
        with self.assertRaises(ApiError) as raised:
            stored.start('listener', dict(song, id='s10'), ApiError)
        self.assertEqual(raised.exception.code, 429)
        self.assertEqual(stored.start('other', song, ApiError)['state'], 'searching')

    def test_search_failure_has_plain_reason(self):
        worker = self.make()
        worker.automatic = False
        song = self.manual(worker)
        worker.requests.start('listener', song, ApiError)

        def disconnected(query):
            raise OSError('private server address')

        worker.search = disconnected
        worker.step()
        job = worker.requests.list('listener')[0]
        self.assertEqual((job['state'], job['reason']), ('failed', 'Release search is unavailable. Try again later.'))


if __name__ == '__main__':
    unittest.main()


class WholeAlbumTests(FinderTests):
    """Get album (owner, 12 Dec 2026): a torrent of the whole album first, the songs one by one when none is found."""

    def requests(self, worker):
        from music_web.sources.album_requests import AlbumRequests
        requests = AlbumRequests(Path(self.temporary.name) / 'album-requests.json', worker.album, worker.clock,
                                 worker.forget_keys.add)
        worker.album_requests = requests
        return requests

    def test_whole_album_downloads_and_imports_every_song(self):
        worker = self.make()
        worker.automatic = False
        requests = self.requests(worker)
        requests.start('listener', 'pid1', 'Queen', 'The Works')
        self.assertEqual(requests.public('Queen', 'The Works'), dict(state='searching'))
        worker.step(run_automatic=False)
        self.assertEqual(requests.public('Queen', 'The Works'), dict(state='searching'))   # found, waiting to start
        worker.step(run_automatic=False)
        self.assertEqual(requests.public('Queen', 'The Works'), dict(state='downloading', percent=0))
        self.torrents.progress['1' * 40] = 1
        worker.step(run_automatic=False)
        self.assertEqual(requests.public('Queen', 'The Works'), dict(state='done'))
        self.assertEqual(self.upgrades.added_albums[0][1:4], ('Queen', 'The Works', 'listener'))
        self.assertEqual(self.upgrades.approved, [], 'no library song is swapped for a whole album')
        fallbacks = []
        requests.settle(lambda owner, pid: fallbacks.append(pid))
        self.assertEqual(fallbacks, [])

    def test_no_release_downloads_the_songs_one_by_one(self):
        worker = self.make()
        worker.automatic = False
        requests = self.requests(worker)
        requests.start('listener', 'pid2', 'Nobody', 'Unknown Songs')
        worker.step(run_automatic=False)
        self.assertIn('Nobody Unknown Songs 320', self.queries, 'a 320 kbps album is tried before songs one by one')
        self.assertEqual(requests.public('Nobody', 'Unknown Songs'), dict(state='songs'))
        fallbacks = []
        requests.settle(lambda owner, pid: fallbacks.append((owner, pid)))
        requests.settle(lambda owner, pid: fallbacks.append((owner, pid)))
        self.assertEqual(fallbacks, [('listener', 'pid2')])
        # Asking again later searches again instead of reusing the old answer.
        self.now[0] += 60
        requests.start('listener', 'pid3', 'Nobody', 'Unknown Songs')
        self.assertEqual(requests.public('Nobody', 'Unknown Songs'), dict(state='searching'))
        worker.step(run_automatic=False)
        self.assertEqual(self.queries.count('Nobody Unknown Songs FLAC'), 2)
