"""Compatibility, size, and cache checks for the opt-in music lists."""

import gzip
import time
from unittest.mock import patch

import test_family_profiles as family
import test_native_music_api as native
from test_music_web import Base
from music_web.library import library_lite
from music_web.playlist.playlists import PlaylistStore


LIBRARY = '/api/library'
PLAYLISTS = '/api/playlists'
FIRST, SECOND = native.FIRST, native.SECOND


class LiteResponses(Base):
    def assert_http_variants(self, client, path):
        full = self.go(client, 'GET', path)
        lite = self.go(client, 'GET', path + '?lite=1')
        self.assertEqual(full.status_code, 200)
        self.assertEqual(lite.status_code, 200)
        self.assertTrue(lite.json['lite'])
        self.assertNotEqual(full.headers['ETag'], lite.headers['ETag'])
        for variant, current, other in ((path, full, lite), (path + '?lite=1', lite, full)):
            matched = self.go(client, 'GET', variant, headers={'If-None-Match': current.headers['ETag']})
            cross = self.go(client, 'GET', variant, headers={'If-None-Match': other.headers['ETag']})
            self.assertEqual((matched.status_code, matched.data), (304, b''))
            self.assertEqual((cross.status_code, cross.data), (200, current.data))
        gzip_lite = self.go(client, 'GET', path + '?lite=1', headers={'Accept-Encoding': 'gzip'})
        self.assertEqual(gzip_lite.headers['Content-Encoding'], 'gzip')
        self.assertIn('Accept-Encoding', gzip_lite.vary)
        self.assertEqual(gzip_lite.headers['ETag'], lite.headers['ETag'])
        self.assertEqual(gzip.decompress(gzip_lite.data), lite.data)
        self.assertEqual(self.go(client, 'GET', path + '?lite=0').data, full.data)
        return full, lite

    def test_library_fields_size_and_full_response_bytes(self):
        for number in range(24):
            native.NativeMusicApi.recording(self, f'{number:011}', title=f'Fixture Track {number}')
        client, _ = self.signed_in()
        measurement = dict(lufs=-8.76, true_peak=2.12, gain_db=-7.24)
        analysis = dict(bpm=112, key='8A', key_name='A minor')
        with (patch('music_web.profile', return_value=measurement),
              patch('music_web.library.song_analysis.SongAnalysis.metadata', return_value=analysis)):
            full, lite = self.assert_http_variants(client, LIBRARY)
            self.assertLessEqual(len(lite.data), len(full.data) * .60)
            for number, (old, compact) in enumerate(zip(full.json['results'], lite.json['results'], strict=True)):
                source = f'{number:011}'
                self.assertEqual(old['id'], source)
                self.assertEqual(old['url'], 'https://www.youtube.com/watch?v=' + source)
                self.assertEqual(old['download_url'], f'{LIBRARY}/{source}/download')
                self.assertEqual(old['playback_info_url'], f'{LIBRARY}/{source}/playback-info')
                self.assertEqual(len(old['download_sha256']), 64)
                self.assertEqual(old['download_extension'], '.wav')
                self.assertTrue(old['over_peak'])
                expected = {key: old[key] for key in ('id', 'title', 'channel', 'library_album', 'genre', 'duration',
                    'saved', 'added_at', 'download_size', 'playback_version', 'playback_gain_db', 'bpm', 'key', 'key_name', 'quality')}
                self.assertEqual(compact, dict(expected, loudness_lufs=old['lufs'], true_peak_db=old['true_peak']))
            self.assertEqual(len(lite.json['results']), 24)
            filtered = self.go(client, 'GET', LIBRARY + '?genre_filters=1')
            lite_filtered = self.go(client, 'GET', LIBRARY + '?genre_filters=1&lite=1')
            self.assertEqual(lite_filtered.json, {**filtered.json, **lite.json})
            for query in ('q=fixture', 'limit=1', 'after=00000000000', 'artist=Artist', 'album=Album',
                          'genre=Unsorted', 'genre=%26', 'id=00000000000', 'limit=0', 'after=bad'):
                with self.subTest(query=query):
                    ordinary = self.go(client, 'GET', LIBRARY + '?' + query)
                    opted_in = self.go(client, 'GET', LIBRARY + '?' + query + '&lite=1')
                    self.assertEqual((opted_in.status_code, opted_in.data), (ordinary.status_code, ordinary.data))
                    self.assertEqual(opted_in.headers.get('ETag'), ordinary.headers.get('ETag'))

    def test_projection_preserves_alternate_urls_and_omits_trim_details(self):
        for url in ('https://youtu.be/' + FIRST, 'https://www.youtube.com/watch?v=' + FIRST + '&t=12', ''):
            row = library_lite.lite_recording(dict(id=FIRST, url=url, preparing=True, listening_version='trimmed',
                original_duration=120, source_start=5, source_end=95, loudness_lufs=-16, true_peak_db=-1.5))
            self.assertEqual(row, dict(id=FIRST, url=url, preparing=True, listening_version='trimmed',
                                      loudness_lufs=-16, true_peak_db=-1.5))

    def test_playlist_entries_reference_library_and_keep_unmatched_fallbacks(self):
        native.NativeMusicApi.recording(self)
        client, _ = self.signed_in()
        store = PlaylistStore(self.ws)
        pid = 'p' * 22
        member = dict(title='First', artist='Artist', album='Imported Album', duration=.02, state='saved',
                      source_id=FIRST, added_by='sample-a', added_at='2026-01-01', spotify_uri='spotify:track:saved')
        unmatched = dict(title='Missing', artist='Unknown', album='Other', duration=180, state='ready',
                         match=dict(id=SECOND, url='https://www.youtube.com/watch?v=' + SECOND),
                         candidates=[dict(id=SECOND)], spotify_uri='spotify:track:missing')
        store.save('sample-a', dict(id=pid, name='Fixture', revision=1, tracks=[member] * 16 + [unmatched]))
        full, lite = self.assert_http_variants(client, PLAYLISTS)
        self.assertLessEqual(len(lite.data), len(full.data) * .60)
        old, compact = full.json['playlists'][0], lite.json['playlists'][0]
        self.assertIn('download_sha256', old['tracks'][0]['match'])
        self.assertEqual({**compact, 'tracks': old['tracks']}, old)
        expected = {key: member[key] for key in ('source_id', 'state', 'added_by', 'added_at', 'spotify_uri', 'album')}
        self.assertEqual(compact['tracks'][:-1], [dict(expected, position=i) for i in range(16)])
        expected = {key: value for key, value in unmatched.items() if key not in ('match', 'candidates')}
        self.assertEqual(compact['tracks'][-1], dict(expected, position=16, source_id=SECOND))
        self.assertEqual(store.read('sample-a', pid)['tracks'], old['tracks'])

    def test_empty_lists_still_have_distinct_etags(self):
        client, _ = self.signed_in()
        for path, key in ((LIBRARY, 'results'), (PLAYLISTS, 'playlists')):
            full, lite = self.assert_http_variants(client, path)
            self.assertEqual(full.data, ('{"' + key + '":[]}\n').encode())
            self.assertEqual(lite.json, {key: [], 'lite': True})


class LitePermissions(Base):
    extra = {'FAMILY_PROFILES': True, 'ADMIN_USERS': ['sample-a']}
    bootstrap = family.FamilyProfiles.bootstrap
    select = family.FamilyProfiles.select

    def test_profile_and_playlist_visibility_apply_to_both_forms(self):
        store = PlaylistStore(self.ws)
        for pid, permissions in (('p', {}), ('s', {'shared': True}), ('c', {'co_authors': ['sample-b']})):
            store.save('sample-a', dict(id=pid * 22, name=pid, revision=1, tracks=[], **permissions))
        admin, _ = self.select()
        member, _ = self.select('sample-b')
        anonymous = self.app.test_client()
        for path in (LIBRARY, PLAYLISTS):
            legacy = self.go(anonymous, 'GET', path)
            lite = self.go(anonymous, 'GET', path + '?lite=1')
            self.assertEqual(legacy.status_code, 401)
            self.assertEqual((lite.status_code, lite.data), (legacy.status_code, legacy.data))
            self.assertEqual(self.go(member, 'GET', path + '?lite=1').status_code, 200)
        for client, visible in ((admin, {'p', 's', 'c'}), (member, {'s', 'c'})):
            legacy = self.go(client, 'GET', PLAYLISTS).json['playlists']
            lite = self.go(client, 'GET', PLAYLISTS + '?lite=1').json['playlists']
            self.assertEqual({row['name'] for row in lite}, visible)
            self.assertEqual(lite, legacy)


class LiteIndexedCache(Base):
    extra = {'LIBRARY_INDEX_WORKER': True}

    def test_library_reuses_body_until_index_writes_and_reconciles(self):
        first, _, manifest, _ = native.NativeMusicApi.recording(self, FIRST)
        index = self.state.library_index
        index.wake.set()
        deadline = time.monotonic() + 10
        while index.get(FIRST) is None and time.monotonic() < deadline:
            time.sleep(.02)
        self.assertIsNotNone(index.get(FIRST))
        client, _ = self.signed_in()
        url = LIBRARY + '?lite=1'
        with patch.object(index, 'query', wraps=index.query) as query:
            initial = self.go(client, 'GET', url)
            self.assertEqual(initial.status_code, 200)
            self.assertEqual(initial.json['results'][0]['title'], 'First')
            self.assertEqual(self.go(client, 'GET', url).data, initial.data)
            self.assertTrue(index.reconcile())
            self.assertEqual(self.go(client, 'GET', url + '&genre_filters=1').json['results'], initial.json['results'])
            self.assertEqual(query.call_count, 1)

            manifest['import']['title'] = 'Renamed'
            self.intake.write_manifest(str(first), manifest)
            index.update({FIRST: (first.name,)})
            updated = self.go(client, 'GET', url, headers={'If-None-Match': initial.headers['ETag']})
            self.assertEqual(updated.status_code, 200)
            self.assertEqual(updated.json['results'][0]['title'], 'Renamed')
            self.assertEqual(query.call_count, 2)

            native.NativeMusicApi.recording(self, SECOND, 'Second')
            self.assertTrue(index.reconcile())
            reconciled = self.go(client, 'GET', url, headers={'If-None-Match': updated.headers['ETag']})
            self.assertEqual(reconciled.status_code, 200)
            self.assertEqual({row['id'] for row in reconciled.json['results']}, {FIRST, SECOND})
            self.assertEqual(query.call_count, 3)
