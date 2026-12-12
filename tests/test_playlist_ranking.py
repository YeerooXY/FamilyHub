import unittest
from music_web.playlist.playlists import rank_matches, preferred_match, source_tier
from unittest.mock import Mock


class RepeatedEditionTests(unittest.TestCase):
    def test_repeated_distributor_label_matches_same_edition_only(self):
        track = dict(title='Halo - Radio Edit', artist='Max Melvin', duration=217)
        row = dict(id='ZW8nQ6TWKz4', title='Halo (Radio Edit) (Radio Edit)',
                   channel='Max Melvin - Topic', duration=217, kind='topic')
        self.assertTrue(rank_matches(track, [row])[0]['recommended'])
        self.assertFalse(rank_matches(dict(track, title='Halo'), [row])[0]['recommended'])
        self.assertFalse(rank_matches(dict(track, title='Halo - Sunset Mix'), [row])[0]['recommended'])

class NamelessUploadTests(unittest.TestCase):
    def test_choice_without_channel_is_saved_as_text(self):
        # A Kino upload came back with no channel; the Windows app crashed showing it (12 Dec 2026).
        track = dict(title='Последний герой', artist='Kino', duration=200)
        row = dict(id='abcdefghijk', title='Kino - The Last Hero / Кино - Последний Герой', channel=None, duration=200)
        choice = rank_matches(track, [row, dict(id='untitled', title=None, channel=None)])
        self.assertEqual([(r['title'], r['channel']) for r in choice],
                         [('Kino - The Last Hero / Кино - Последний Герой', ''), ('', '')])


class PlaylistRankingTests(unittest.TestCase):
    def test_source_tiers_and_official_sources_beat_reuploads(self):
        track = dict(title='Dynamite', artist='Taio Cruz', duration=203)
        for channel, tier in [('Taio Cruz - Topic', 1), ('TaioCruzVEVO', 2),
                              ('Taio Cruz', 2), ('TaioCruz', 2), ('Taio Cruz Official', 2),
                              ('Island Records', 2), ('Universal Music', 2), ('ArenBLady', 3),
                              ('taiocruzfanmusic', 3), ('Taio Cruz Lyrics', 3), ('Taio Cruz Fans', 3)]:
            self.assertEqual(source_tier(dict(channel=channel), track['artist']), tier)
        fan = dict(id='fan', title='Taio Cruz - Dynamite', channel='ArenBLady', duration=203)
        official = dict(fan, id='official', channel='TaioCruzVEVO')
        topic = dict(fan, id='topic', title='Dynamite', channel='Taio Cruz - Topic')
        ranked = rank_matches(track, [fan, official, topic])
        self.assertEqual([r['source_tier'] for r in ranked], [1, 2, 3])
        self.assertEqual(preferred_match(list(reversed(ranked)))['id'], 'topic')
        self.assertEqual(preferred_match(rank_matches(track, [fan, official]))['id'], 'official')
        self.assertTrue(rank_matches(track, [dict(official, title='Dynamite')])[0]['recommended'])
        self.assertEqual(preferred_match(rank_matches(track, [fan]))['source_tier'], 3)

    def test_topic_fallback_search_is_bounded_and_reuses_matching(self):
        track = dict(title='Song', artist='Artist, Guest', duration=200)
        fan = dict(id='fan', title='Artist - Song', channel='Fan', duration=200)
        topic = dict(fan, id='topic', title='Song', channel='Artist - Topic')
        search = Mock(return_value=dict(results=[topic]))
        self.assertEqual(preferred_match(rank_matches(track, [fan], search))['id'], 'topic')
        self.assertEqual(search.call_count, 1)
        self.assertEqual(search.call_args.args[0].query, 'Artist - Topic Song')
        search.reset_mock()
        rank_matches(track, [topic], search)
        search.assert_not_called()
        search.return_value = dict(results=[dict(topic, duration=20)])
        self.assertEqual(preferred_match(rank_matches(track, [fan], search))['id'], 'fan')

    def row(self, title, **kw):
        return dict(id='abcdefghijk', title=title, channel='Artist', duration=200, **kw)

    def test_topic_wins_over_reposts_and_first_matching_upload_is_automatic(self):
        track=dict(title='Song', artist='Artist', duration=200)
        repost=self.row('Artist - Song', kind='other')
        topic={**self.row('Song', kind='topic'), 'id':'lmnopqrstuv'}
        self.assertEqual(preferred_match(rank_matches(track,[repost,topic]))['id'],topic['id'])
        self.assertEqual(preferred_match(rank_matches(track,[repost,{**repost,'id':'lmnopqrstuv'}]))["id"], repost["id"])
        self.assertEqual(preferred_match(rank_matches(track,[topic,{**topic,'id':'zzzzzzzzzzz'}]))["id"], topic["id"])

    def test_feature_credits_and_named_remix_survive_normalization(self):
        cases=[('Song (feat. Guest)','Artist - Song (feat. Guest)'),
               ('Song - Guest Remix','Artist - Song (Guest Remix)'),
               ('Song - Guest Remix','Artist - Song - Guest Remix')]
        for expected,actual in cases:
            self.assertTrue(rank_matches(dict(title=expected,artist='Artist',duration=200),[self.row(actual)])[0]['recommended'])
        track=dict(title='Song - Guest Remix',artist='Artist',duration=200)
        for wrong in ['Artist - Song (Other Remix)','Artist - Song','Artist - Song (Guest Remix) (Slowed)']:
            self.assertFalse(rank_matches(track,[self.row(wrong)])[0]['recommended'])

    def test_preserves_unknown_qualifiers_and_rejects_wrong_artist_duration(self):
        track=dict(title='Song',artist='Artist',duration=200)
        for wrong in ['Artist - Song (Demo)','Artist - Song (Reversed)','Artist - Song (Karaoke)']:
            self.assertFalse(rank_matches(track,[self.row(wrong)])[0]['recommended'])
        row={**self.row('Song',kind='topic'),'channel':'Other'}
        self.assertIsNone(preferred_match(rank_matches(track,[row])))
        self.assertIsNone(preferred_match(rank_matches(track,[{**self.row('Song'), 'duration':100}])))

    def test_duplicate_source_is_not_ambiguous(self):
        row=self.row('Artist - Song')
        self.assertEqual(len(rank_matches(dict(title='Song',artist='Artist',duration=200),[row,row])),1)


class OtherArtistsTopicTests(unittest.TestCase):
    def test_another_artists_topic_upload_is_not_the_wanted_recording(self):
        track = dict(title='Mockingbird', artist='Eminem', duration=250)
        cover = dict(id='cover', title='Eminem - Mockingbird', channel='ASTIYAN - Topic', duration=250, kind='topic')
        official = dict(id='real', title='Mockingbird', channel='Eminem - Topic', duration=250, kind='topic')
        self.assertEqual(source_tier(cover, 'Eminem'), 3)
        self.assertFalse(rank_matches(track, [cover])[0]['recommended'])
        self.assertIsNone(preferred_match(rank_matches(track, [cover])))
        ranked = rank_matches(track, [cover, official])
        self.assertEqual(preferred_match(ranked)['id'], 'real')

    def test_topic_of_a_listed_guest_or_combined_name_still_matches(self):
        track = dict(title='Song', artist='Artist A, Artist B', duration=200)
        for channel in ('Artist A - Topic', 'Artist B - Topic', 'Artist A & Artist B - Topic'):
            row = dict(id='x', title='Song', channel=channel, duration=200, kind='topic')
            self.assertEqual(source_tier(row, track['artist']), 1, channel)
        for channel in ('Artist A - Topic', 'Artist A & Artist B - Topic'):
            row = dict(id='x', title='Song', channel=channel, duration=200, kind='topic')
            self.assertTrue(rank_matches(track, [row])[0]['recommended'], channel)


class PlainEditionTests(unittest.TestCase):
    track = dict(title="Auld Lang Syne - The New Year's Anthem (Album Version)", artist='Mariah Carey', duration=227)

    def recommended(self, title, track=None, duration=228, channel='karo kaco'):
        row = dict(id='x', title=title, channel=channel, duration=duration, kind='audio')
        return rank_matches(track or self.track, [row])[0]['recommended']

    def test_album_version_label_does_not_block_a_match(self):
        self.assertTrue(self.recommended("Mariah Carey - Auld Lang Syne (The New Year's Anthem)"))
        self.assertTrue(self.recommended("Mariah Carey - Auld Lang Syne - The New Year's Anthem (Album Version)"))

    def test_remaster_labels_are_plain_editions(self):
        track = dict(title='Dynamite - 2011 Remaster', artist='Taio Cruz', duration=203)
        self.assertTrue(self.recommended('Taio Cruz - Dynamite', track, 203))

    def test_real_alterations_still_reject(self):
        for title in ("Mariah Carey - Auld Lang Syne (The New Year's Anthem) (Remix)",
                      "Mariah Carey - Auld Lang Syne (The New Year's Anthem) Live",
                      "Mariah Carey - Auld Lang Syne (The New Year's Anthem) Slowed",
                      "Mariah Carey - Auld Lang Syne (The New Year's Anthem) Karaoke"):
            self.assertFalse(self.recommended(title), title)
        self.assertFalse(self.recommended("Mariah Carey - Auld Lang Syne (The New Year's Anthem)", duration=300))
