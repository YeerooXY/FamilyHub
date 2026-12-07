import unittest

from music_web.sources import release_picker as picker

GB = 10 ** 9


def release(title, gb, seeders=40):
    return dict(title=title, size=int(gb * GB), seeders=seeders)


class VideoPicks(unittest.TestCase):
    def test_camera_copies_and_upscales_are_never_picked(self):
        rows = [release('Film 2026 1080p CAMRip Dublado', 2), release('Film 2026 1080p HDTC x264', 2),
                release('Film 2026 2160p AI upscaled', 20), release('Film 2026 1080p BluRay x264', 8)]
        self.assertEqual([(slot, row['title']) for slot, row in picker.pick_video(rows, 120)],
                         [('best', 'Film 2026 1080p BluRay x264')])

    def test_three_slots_choose_different_files(self):
        rows = [release('Film 2019 2160p BluRay REMUX HDR Atmos', 60), release('Film 2019 1080p BluRay x264', 12),
                release('Film 2019 1080p WEB-DL x265', 4), release('Film 2019 720p WEBRip', 1.2, seeders=4)]
        picks = picker.pick_video(rows, 120)
        self.assertEqual([slot for slot, _ in picks], ['best', 'middle', 'budget'])
        self.assertEqual(len({row['title'] for _, row in picks}), 3)
        self.assertEqual(picks[0][1]['title'], 'Film 2019 2160p BluRay REMUX HDR Atmos')
        self.assertEqual(picks[1][1]['title'], 'Film 2019 1080p BluRay x264')
        self.assertEqual(picks[2][1]['title'], 'Film 2019 720p WEBRip')

    def test_the_middle_ground_is_never_bigger_than_the_best_pick(self):
        # Scary Movie 2, 7 Dec 2026: a 9.7 GB 1080p Blu-ray was the middle ground under a 6.7 GB 1080p best pick.
        rows = [release('Scary Movie 2 2001 1080p BluRay DDP5.1 x264', 6.7, seeders=19),
                release('Scary Movie 2 2001 1080p BluRay x264', 9.7, seeders=60),
                release('Scary Movie 2 2001 1080p BluRay H265 AC3', 2.0, seeders=17)]
        picks = picker.pick_video(rows, 83)
        best = picks[0][1]
        self.assertEqual(best['title'], 'Scary Movie 2 2001 1080p BluRay DDP5.1 x264')
        self.assertTrue(all(row['size'] < best['size'] for slot, row in picks if slot == 'middle'))
        self.assertNotIn('Scary Movie 2 2001 1080p BluRay x264', [row['title'] for _, row in picks])

    def test_a_poorly_shared_file_is_not_the_best_and_unknown_length_uses_the_middle_by_size(self):
        rows = [release('Film 1080p BluRay x264', 8, seeders=5), release('Film 1080p WEB-DL x264', 5, seeders=30),
                release('Film 1080p WEBRip x264', 3, seeders=30), release('Film 720p HDTV', 1, seeders=30)]
        slots = dict(picker.pick_video(rows))
        self.assertEqual(slots['best']['title'], 'Film 1080p WEB-DL x264')
        self.assertNotEqual(slots['middle']['title'], slots['best']['title'])

    def test_the_middle_ground_is_a_1080p_copy(self):
        # Alien (1979) came back with two 4K files as best and middle; the middle should be 1080p.
        rows = [release('Alien 1979 2160p BluRay DV DTS', 24.8, seeders=60), release('Alien 1979 2160p BluRay HDR DTS-HD MA 5.1', 23.5),
                release('Alien 1979 1080p BluRay x264 DTS', 14), release('Alien 1979 720p BluRay', 1.9)]
        slots = dict(picker.pick_video(rows, 117))
        self.assertEqual(slots['middle']['title'], 'Alien 1979 1080p BluRay x264 DTS')
        # Without a 1080p file in the usual range, any 1080p file is still preferred over 4K.
        rows[2] = release('Alien 1979 1080p WEB-DL', 4)
        self.assertEqual(dict(picker.pick_video(rows, 117))['middle']['title'], 'Alien 1979 1080p WEB-DL')

    def test_nothing_eligible_gives_no_picks(self):
        self.assertEqual(picker.pick_video([release('Film 480p DVDRip', 1), release('Film 1080p', 5, seeders=1)], 100), [])

    def test_resolution_words(self):
        self.assertEqual([picker.resolution(title) for title in ('x 2160p', 'x 4K', 'x UHD', 'x FHD', 'x HD', 'x DTS HD MA', 'x')],
                         [2160, 2160, 2160, 1080, 720, 0, 0])


class AudioPicks(unittest.TestCase):
    def test_flac_of_the_right_album_beats_lossy_and_other_albums(self):
        def row(title, size_mb, seeders=20):
            return dict(title=title, size=size_mb * 2 ** 20, seeders=seeders, infohash='a' * 40)
        rows = [row('Beach House - Depression Cherry (2015) [FLAC]', 300), row('Beach House - Teen Dream (2010) [FLAC]', 300),
                row('Beach House - Depression Cherry (2015) 320', 90), row('House - Depression Cherry [FLAC]', 300)]
        picks = picker.pick_audio(rows, 'Beach House', 'Depression Cherry')
        self.assertEqual([(slot, item['title']) for slot, item in picks], [('lossless', 'Beach House - Depression Cherry (2015) [FLAC]')])
        lossy = picker.pick_audio(rows[2:3], 'Beach House', 'Depression Cherry')
        self.assertEqual(lossy[0][0], 'lossy')


class AudioPrewarm(unittest.TestCase):
    def test_lossy_is_searched_only_when_nobody_shares_flac(self):
        def row(title, mb):
            return dict(title=title, size=mb * 2 ** 20, seeders=20, infohash='c' * 40)
        queries = []

        def search(query):
            queries.append(query)
            return [row('Beach House - Depression Cherry (2015) [FLAC]', 300)] if query.endswith('FLAC') else                 [row('Beach House - Depression Cherry (2015) 320', 90)]

        picks = picker.audio_picks(search, 'Beach House', 'Depression Cherry')
        self.assertEqual([slot for slot, _ in picks], ['lossless'])
        self.assertEqual(queries, ['Beach House Depression Cherry FLAC'])
        queries.clear()
        nothing = lambda query: queries.append(query) or ([] if query.endswith('FLAC') else [row('Beach House - Depression Cherry 320', 90)])
        self.assertEqual([slot for slot, _ in picker.audio_picks(nothing, 'Beach House', 'Depression Cherry')], ['lossy'])
        self.assertEqual(queries, ['Beach House Depression Cherry FLAC', 'Beach House Depression Cherry 320'])


if __name__ == '__main__':
    unittest.main()
