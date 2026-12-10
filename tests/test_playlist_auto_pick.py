"""Playlist matching picks the artist's own exact-title upload when the length is within a few seconds."""
import unittest
from music_web.library.review_confidence import pick_artist_exact


def row(channel, title, duration, kind='video'):
    return {'channel': channel, 'title': title, 'duration': duration, 'kind': kind, 'id': title + str(duration)}


class AutoPick(unittest.TestCase):
    def test_spotify_label_and_remaster_noise_do_not_block_the_artist_upload(self):
        cases = [
            ({'artist': 'Mark Ambor', 'title': 'Run Rudolph Run - Spotify Singles Holiday', 'duration': 156},
             [row('Polo Music Official', 'Mark Ambor - Run Rudolph Run - Spotify Singles Holiday', 242),
              row('Mark Ambor', 'Mark Ambor - Run Rudolph Run (Spotify Singles Holiday)', 154)], 154),
            ({'artist': 'Frank Sinatra', 'title': 'Have Yourself A Merry Little Christmas - Remastered 1999', 'duration': 207},
             [row('Frank Sinatra', 'Have Yourself A Merry Little Christmas (Remastered 1999)', 208),
              row('Creative Chaos', 'Frank Sinatra - Have Yourself A Merry Little Christmas', 217)], 208),
            ({'artist': 'Céline Dion', 'title': 'Ave Maria', 'duration': 296},
             [row('Céline Dion', 'Ave Maria', 296), row('Céline Dion', 'Céline Dion - Ave Maria (Official Audio)', 298),
              row('ملك الملوك', 'Celine Dion - Ave Maria', 291)], 296),
            ({'artist': 'Mud', 'title': 'Lonely This Christmas', 'duration': 213},
             [row('Mud', 'Lonely This Christmas', 215), row('Mud', 'Lonely This Christmas', 217), row('Mud', 'Lonely This Christmas', 211)], 215),
        ]
        for track, candidates, expected in cases:
            picked = pick_artist_exact(track, candidates)
            self.assertIsNotNone(picked, track['title'])
            self.assertEqual(picked['duration'], expected, track['title'])

    def test_other_editions_other_uploaders_and_distant_lengths_stay_in_review(self):
        track = {'artist': 'Mud', 'title': 'Lonely This Christmas', 'duration': 213}
        self.assertIsNone(pick_artist_exact(track, [row('Mud', 'Lonely This Christmas (Live)', 213)]))
        self.assertIsNone(pick_artist_exact(track, [row('Random Uploader', 'Mud - Lonely This Christmas', 213)]))
        self.assertIsNone(pick_artist_exact(track, [row('Mud', 'Lonely This Christmas', 260)]))
        self.assertIsNone(pick_artist_exact(track, [row('Mud', 'Lonely This Christmas (Sped Up)', 213)]))
        self.assertIsNone(pick_artist_exact({'artist': 'Mud', 'title': 'Lonely This Christmas'}, [row('Mud', 'Lonely This Christmas', 213)]))


if __name__ == '__main__':
    unittest.main()
