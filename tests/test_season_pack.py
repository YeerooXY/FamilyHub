import unittest

from music_web.movie import movie_search
from music_web.movie.movies import season_pack


class SeasonPackTest(unittest.TestCase):
    wanted = movie_search.words('Misfits')

    def test_title_naming_the_season_twice_is_a_season_pack(self):
        self.assertTrue(season_pack('Misfits (2009) Season 2 S02 (1080p BDRip x265 HEVC 10bit AAC 2 0 RCVR)', self.wanted, 2))

    def test_single_marker_still_matches(self):
        self.assertTrue(season_pack('Misfits S02 BDRip x265 ION265', self.wanted, 2))

    def test_other_season_and_multi_season_packs_are_rejected(self):
        self.assertFalse(season_pack('Misfits S03 BDRip', self.wanted, 2))
        self.assertFalse(season_pack('Misfits 2009 S01 S05 Complete 1080p', self.wanted, 2))
        self.assertFalse(season_pack('Misfits S02E03 720p', self.wanted, 2))


if __name__ == '__main__':
    unittest.main()
