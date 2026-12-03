from unittest.mock import patch

from test_music_web import Base
from test_native_music_api import FIRST, SECOND, NativeMusicApi as RecordingFixture


JOBS = '/api/library/better-quality'
START = f'/api/library/{FIRST}/better-quality'


class BetterQualityApi(Base):
    extra = {'FAMILY_PROFILES': True, 'MOVIE_RELEASE_SEARCH': {'api_key': 'fixture'},
             'MOVIE_DOWNLOADS': {'qbittorrent': {'url': 'https://downloads.test'}}}

    def setUp(self):
        with patch('music_web.sources.better_quality.Thread'):
            super().setUp()

    def select(self, profile='sample-a'):
        client = self.app.test_client()
        csrf = self.go(client, 'GET', '/api/connect').json['csrf_token']
        selected = self.post(client, csrf, '/api/profile/select', json={'profile_id': profile})
        self.assertEqual(selected.status_code, 200)
        return client, selected.json['csrf_token']

    def test_requires_authentication_and_csrf_and_refuses_lossless(self):
        RecordingFixture.recording(self)
        guest = self.app.test_client()
        self.assertEqual(self.go(guest, 'GET', JOBS).status_code, 401)
        self.assertEqual(self.go(guest, 'POST', START).status_code, 401)
        client, csrf = self.select()
        self.assertEqual(self.go(client, 'POST', START).status_code, 400)
        reply = self.post(client, csrf, START)
        self.assertEqual(reply.status_code, 409)
        self.assertEqual(reply.json['error'], 'This recording is already lossless.')
        self.assertEqual(self.go(client, 'GET', JOBS).json, {'jobs': []})

    def test_request_and_list_are_profile_scoped(self):
        item, _, manifest, _ = RecordingFixture.recording(self)
        manifest['audio'].update(codec='aac', bit_rate=128000)
        self.intake.write_manifest(str(item), manifest)
        client, csrf = self.select()
        reply = self.post(client, csrf, START)
        self.assertEqual(reply.status_code, 202)
        job = reply.json['job']
        self.assertEqual((job['source_id'], job['state']), (FIRST, 'searching'))
        self.assertEqual(self.go(client, 'GET', JOBS).json['jobs'], [job])
        other, _ = self.select('sample-b')
        self.assertEqual(self.go(other, 'GET', JOBS).json['jobs'], [])

    def test_quality_in_library_and_search_uses_stored_audio(self):
        item, _, manifest, _ = RecordingFixture.recording(self)
        manifest['audio'].update(codec='aac', bit_rate=127501)
        self.intake.write_manifest(str(item), manifest)
        expected = dict(codec='aac', bitrate_kbps=128, lossless=False, source='youtube')
        unknown = dict(codec=None, bitrate_kbps=None, lossless=False, source='youtube')
        client, csrf = self.select()
        for suffix in ('', '?lite=1', '?q=first'):
            [track] = self.go(client, 'GET', '/api/library' + suffix).json['results']
            self.assertEqual(track['quality'], expected)
        staged = 'abcdefghij0'
        RecordingFixture.recording(self, source_id=staged, imported=False)
        results = [dict(id=source_id, title='First', channel='Artist', kind='topic')
                   for source_id in (FIRST, SECOND, staged)]
        with patch.object(self.intake, 'cmd_search', return_value={'results': results}), \
                patch.object(self.intake, 'warm_metadata'):
            reply = self.post(client, csrf, '/api/search', json={'query': 'artist'})
        staged_quality = dict(codec='pcm_s16le', bitrate_kbps=128, lossless=True, source='youtube')
        self.assertEqual([row['quality'] for row in reply.json['results']], [expected, unknown, staged_quality])
