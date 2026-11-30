import tempfile
import unittest
from pathlib import Path

from music_web import lossless_finder as finder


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

    def scan(self, force=False):
        self.scans += 1

    def snapshot(self):
        return dict(proposals=[dict(row, status=self.decisions.get(row['id'], {}).get('status', 'proposed')) for row in self.rows])

    def approve(self, old_id, user):
        self.approved.append((old_id, user))
        self.decisions[old_id] = dict(status='queued')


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
        self.upgrades.decisions['z1'] = dict(status='done')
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
        self.upgrades.decisions['z1'] = dict(status='failed')
        worker.step()
        worker.step()
        self.assertEqual(len(self.torrents.added), 1)                          # a failed first swap holds everything else

        self.upgrades.decisions['z1'] = dict(status='done')                    # once one has worked the limit lifts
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
        self.library = {(f'band{i}', 'song'): [dict(id=f'b{i}', artist=f'Band{i}', album=f'Album{i}', kbps=100 + i)] for i in range(10)}
        self.catalogue = {f'Band{i} Album{i} FLAC': [release(f'Band{i} - Album{i} FLAC', infohash=f'{i:040x}')] for i in range(10)}
        worker = self.make()
        worker.canary = False
        for _ in range(20):
            worker.step()
            for ident in list(self.torrents.progress):
                self.torrents.progress[ident] = 1.0
                for row in worker.state['albums'].values():
                    for old in row['songs']:
                        self.upgrades.rows.append(dict(id=old, eligible=True))
                        self.upgrades.decisions.setdefault(old, dict(status='done'))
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


if __name__ == '__main__':
    unittest.main()
