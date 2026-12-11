"""One saved edit changes a playlist's details, order and songs together."""
import test_family_profiles as family
from test_music_web import Base
from music_web.playlist.playlists import PlaylistStore
import test_native_music_api as native


class PlaylistEdits(Base):
    extra = {'FAMILY_PROFILES': True, 'ADMIN_USERS': ['sample-a']}
    bootstrap = family.FamilyProfiles.bootstrap
    select = family.FamilyProfiles.select

    def setUp(self):
        super().setUp()
        self.client, self.token = self.select('sample-a')
        self.store = PlaylistStore(self.ws)
        self.pid = 'e' * 22
        self.store.save('sample-a', {'id': self.pid, 'name': 'Mix', 'revision': 1, 'shared': True, 'tracks': [
            {'title': name, 'artist': 'Artist', 'duration': 60, 'state': 'unmatched', 'spotify_uri': 'deezer:' + name}
            for name in ('One', 'Two', 'Three')]})

    def edit(self, revision=1, **data):
        return self.go(self.client, 'PATCH', '/api/playlists/' + self.pid, json={'revision': revision, **data},
                       headers={'X-CSRFToken': self.token})

    def titles(self):
        return [row['title'] for row in self.store.read('sample-a', self.pid)['tracks']]

    def test_reorders_removes_adds_and_renames_in_one_revision(self):
        native.NativeMusicApi.recording(self, native.FIRST)
        response = self.edit(details={'name': 'Renamed'}, tracks=[2, {'id': native.FIRST},
            {'id': native.SECOND, 'title': 'Online', 'artist': 'Band', 'duration': 200}, 0])
        self.assertEqual(response.status_code, 200, response.json)
        saved = self.store.read('sample-a', self.pid)
        self.assertEqual((saved['name'], saved['revision']), ('Renamed', 2))
        self.assertEqual(self.titles(), ['Three', 'First', 'Online', 'One'])
        self.assertEqual([row['state'] for row in saved['tracks']][1:3], ['saved', 'ready'])
        self.assertEqual(saved['tracks'][2]['source_id'], native.SECOND)
        self.assertEqual(saved['tracks'][2]['added_by'], 'sample-a')

    def test_a_song_already_in_the_playlist_is_added_once(self):
        song = {'id': native.SECOND, 'title': 'Online', 'artist': 'Band', 'duration': 200}
        self.assertEqual(self.edit(tracks=[0, song, song]).status_code, 200)
        self.assertEqual(self.edit(revision=2, tracks=[1, 0, song]).status_code, 200)
        self.assertEqual(self.titles(), ['Online', 'One'])

    def test_invalid_edits_change_nothing(self):
        song = {'id': native.SECOND, 'title': 'Online', 'artist': 'Band', 'duration': 200}
        for tracks in ('0', [0, 0], [3], [-1], [True], [None], [{'id': 'bad'}], [{**song, 'title': ''}],
                       [{**song, 'duration': 'x'}], [{'id': 'local-' + '0' * 16}]):
            with self.subTest(tracks=tracks):
                self.assertEqual(self.edit(details={'name': 'Changed'}, tracks=tracks).status_code, 400)
        self.assertEqual(self.edit(revision=9, tracks=[0]).status_code, 409)
        saved = self.store.read('sample-a', self.pid)
        self.assertEqual((saved['name'], saved['revision'], len(saved['tracks'])), ('Mix', 1, 3))

    def test_every_playlist_recording_is_known_to_background_work(self):
        self.store.save('sample-b', {'id': 'f' * 22, 'name': 'Other', 'revision': 1, 'tracks': [
            {'title': 'A', 'artist': 'B', 'duration': 1, 'source_id': native.FIRST},
            {'title': 'C', 'artist': 'D', 'duration': 1, 'match': {'id': native.SECOND}}]})
        (self.store.root / 'broken').mkdir()
        (self.store.root / 'broken' / 'x.json').write_text('{')
        self.assertEqual(self.store.recordings(), {native.FIRST, native.SECOND})


if __name__ == '__main__':
    import unittest
    unittest.main()
