"""Access keys: a program controls the music of one profile with a key, and nothing else."""
import json
import re
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import mock

from music_web.access_keys import MOST, ROUTES, AccessKeys, digest
from music_web.state import STATE_NAMES
from music_web.wiring.app_errors import ApiError
import test_family_profiles as family
from test_music_web import Base, PROFILE_HASH
from test_playback_devices import PC


class Store(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path, self.now = Path(directory.name) / '.access-keys.json', 1_798_675_200.0  # 31 December 2026
        self.keys = self.open()

    def open(self): return AccessKeys(self.path, lambda: self.now)

    def test_a_key_is_readable_once_and_works_after_a_restart(self):
        key = self.keys.create('me', '  Home\n Assistant ')
        self.assertRegex(key, r'^fhk_[A-Za-z0-9_-]{43}$')
        self.assertNotIn(key, self.path.read_text())
        self.assertNotIn(key[4:], json.dumps(self.keys.list('me')))
        user, device = self.open().owner(key)
        self.assertEqual(user, 'me')
        self.assertRegex(device, '^[0-9a-f]{32}$')
        row = self.open().list('me')[0]
        self.assertEqual((row['name'], row['created'], row['used']), ('Home Assistant', '2026-12-31', '2026-12-31'))
        self.assertNotIn('hash', row)

    def test_the_last_use_is_written_once_a_day(self):
        key = self.keys.create('me', 'Shortcut')
        self.assertIsNone(self.keys.list('me')[0]['used'])
        self.keys.owner(key)
        written = self.path.stat().st_mtime_ns
        self.keys.owner(key)
        self.assertEqual(self.path.stat().st_mtime_ns, written)
        self.now += 86400
        self.keys.owner(key)
        self.assertEqual(self.open().list('me')[0]['used'], '2027-01-01')

    def test_wrong_and_removed_keys_open_nothing(self):
        key = self.keys.create('me', 'Shortcut')
        for wrong in ('', 'fhk_', key[:-1], key + 'a', key[:-2] + ('AA' if key[-2:] != 'AA' else 'BB'), digest(key)): self.assertIsNone(self.keys.owner(wrong), wrong)
        identifier = self.keys.list('me')[0]['id']
        with self.assertRaises(ApiError): self.keys.remove('you', identifier)
        self.assertIsNotNone(self.keys.owner(key))
        self.keys.remove('me', identifier)
        self.assertIsNone(self.keys.owner(key))
        self.assertIsNone(self.open().owner(key))

    def test_names_and_number_are_limited(self):
        for name in (None, '', ' \n', 'x' * 41, 5):
            with self.assertRaises(ApiError): self.keys.create('me', name)
        for number in range(MOST): self.keys.create('me', f'Key {number}')
        with self.assertRaises(ApiError) as full: self.keys.create('me', 'One more')
        self.assertEqual(full.exception.code, 409)
        self.keys.create('you', 'Key 1')
        with self.assertRaises(ApiError): self.keys.create('you', 'KEY 1')

    def test_a_damaged_file_does_not_stop_the_server(self):
        for text in ('{"hash":', '[1]', '[{"id": "x"}]', '7'):
            self.path.write_text(text)
            with self.assertLogs('music_web', 'ERROR'): self.assertEqual(self.open().list('me'), [])

    def test_the_nightly_backup_holds_the_keys(self): self.assertIn('.access-keys.json', STATE_NAMES)


class Requests(Base):
    extra = {'FAMILY_PROFILES': True}
    bootstrap, select = family.FamilyProfiles.bootstrap, family.FamilyProfiles.select

    def setUp(self):
        super().setUp()
        self.member, self.token_ = self.select()
        made = self.post(self.member, self.token_, '/api/access-keys', json=dict(name='Home Assistant'))
        self.assertEqual(made.status_code, 201, made.json)
        self.key = made.json['key']
        self.program = self.app.test_client()

    def ask(self, method, path, key=None, client=None, **kw):
        headers = {'Authorization': 'Bearer ' + (key or self.key), **kw.pop('headers', {})}
        return self.go(client or self.program, method, path, origin=False, headers=headers, **kw)

    def check_in(self, client, token, playing=True, device=PC, **info):
        track = dict(id='abcdefghijk', title='Song', channel='Artist') if playing else None
        answer = self.post(client, token, '/api/playback/activity', json=dict(device_id=device, playing=playing, track=track, position=5,
                           device_info=dict(name='Laptop', kind='windows', epoch=0, accepts=['volume', 'stop'], volume=.5, **info)))
        self.assertEqual(answer.status_code, 200, answer.json)
        return answer.json

    def test_a_key_sees_and_controls_the_devices_of_its_profile_only(self):
        self.check_in(self.member, self.token_)
        other, token = self.select('sample-b')
        self.check_in(other, token, device='c' * 32)
        rows = self.ask('GET', '/api/playback/devices').json['devices']
        self.assertEqual([(row['name'], row['this'], row['volume']) for row in rows], [('Laptop', False, .5)])
        self.assertEqual(self.ask('POST', '/api/playback/control', json=dict(to=PC, action='volume', value=.2)).status_code, 202)
        self.assertEqual(self.ask('POST', '/api/playback/control', json=dict(to='c' * 32, action='pause')).status_code, 409)
        self.assertEqual([(press['action'], press['value']) for press in self.check_in(self.member, self.token_)['controls']], [('volume', .2)])
        self.assertEqual(self.ask('POST', '/api/playback/play', json=dict(query='')).json['device']['name'], 'Laptop')

    def test_a_key_says_whose_it_is(self):
        self.assertEqual(self.ask('GET', '/api/access-keys/mine').json, dict(profile=dict(id='sample-a', name='sample-a')))

    def test_a_program_that_asks_all_day_writes_one_row_an_hour(self):
        def rows(): return [json.loads(line) for line in (Path(self.ws) / '.activity.log').read_text(encoding='utf-8').splitlines() if 'playback_devices' in line]
        with mock.patch('music_web.feedback.time.monotonic', side_effect=lambda: self.now):
            for self.now in range(0, 3700, 100): self.ask('GET', '/api/playback/devices')
            self.assertEqual([row.get('skipped_since_last') for row in rows()], [None, 35])
            self.go(self.member, 'GET', '/api/playback/devices')
        self.assertEqual(len(rows()), 3, 'the app of the same person has rows of its own')

    def test_a_key_opens_the_routes_of_the_music_and_no_other(self):
        opened = set()
        for rule in self.app.url_map.iter_rules():
            path = re.sub('<[^>]+>', '1', re.sub(r'<any\((\w+)[^>]*>', r'\1', rule.rule))
            for method in sorted(rule.methods - {'HEAD', 'OPTIONS'}):
                answer = self.ask(method, path, json={} if method != 'GET' else None)
                if answer.status_code == 403 and 'only control music' in (answer.json or {}).get('error', ''): continue
                opened.add(rule.endpoint)
        self.assertEqual(opened, ROUTES)

    def test_a_key_does_not_borrow_the_sign_in_that_comes_along(self):
        self.assertEqual(self.ask('GET', '/api/library', client=self.member).status_code, 403)
        self.assertEqual(self.ask('GET', '/api/playback/devices', key='fhk_' + 'A' * 43, client=self.member).status_code, 401)
        self.assertEqual(self.ask('POST', '/api/access-keys', client=self.member, json=dict(name='Another')).status_code, 403)

    def test_other_requests_still_need_their_origin_and_csrf_token(self):
        for headers in ({}, {'Authorization': 'Bearer something-else'}, {'Authorization': 'Basic ' + self.key}):
            self.assertEqual(self.go(self.member, 'POST', '/api/playback/play', origin=False, headers=headers, json=dict(query='x')).status_code, 403)
        self.assertEqual(self.go(self.member, 'POST', '/api/playback/play', json=dict(query='x')).status_code, 400, 'without a CSRF token')
        self.assertEqual(self.post(self.member, self.token_, '/api/playback/play', json=dict(query='x')).status_code, 409, 'allowed, and no device is open')

    def test_the_limits_of_a_body_and_the_host_check_hold_for_a_key(self):
        self.assertEqual(self.ask('POST', '/api/playback/play', data=b'x' * (2 << 20), headers={'Content-Type': 'application/json'}).status_code, 413)
        self.assertEqual(self.ask('GET', '/api/playback/devices', base_url='https://elsewhere.test').status_code, 400)

    def test_a_program_is_nobody_who_is_online_and_gets_no_cookie(self):
        with mock.patch.object(self.state.resources, 'presence') as presence:
            answer = self.ask('GET', '/api/playback/devices')
            self.ask('GET', '/api/playback/find?type=playlist')
            presence.assert_not_called()
            self.go(self.member, 'GET', '/api/playback/devices')
            presence.assert_called_once()
        self.assertEqual((answer.status_code, answer.headers.get('Set-Cookie')), (200, None))

    def test_a_refusal_can_be_read_aloud(self):
        """A Siri shortcut reads `message` and knows nothing about status codes."""
        for language, wrong, closed in (('en-GB,en;q=0.9', 'This access key does not work.', 'Open FamilyHub on a device first.'),
                                        ('hu-HU,hu;q=0.9,en;q=0.8', 'Ez a hozz\u00e1f\u00e9r\u00e9si kulcs nem m\u0171k\u00f6dik.', 'El\u0151bb nyisd meg a FamilyHubot egy eszk\u00f6z\u00f6n.')):
            for key, status, sentence in (('fhk_' + 'A' * 43, 401, wrong), (self.key, 409, closed)):
                answer = self.ask('POST', '/api/playback/play', key=key, json=dict(query='x'), headers={'Accept-Language': language})
                self.assertEqual(answer.status_code, status)
                self.assertTrue(answer.json['message'].startswith(sentence), answer.json)
                self.assertEqual(answer.json['error'], answer.json['message'])
        self.assertTrue(self.ask('POST', '/api/playback/play', data=b'{', headers={'Content-Type': 'application/json'}).json['message'], 'a broken request')
        self.assertNotIn('message', self.post(self.member, self.token_, '/api/playback/play', json=dict(query='x')).json, 'the app reads `error`')

    def test_a_removed_key_stops_at_once(self):
        identifier = self.go(self.member, 'GET', '/api/access-keys').json['keys'][0]['id']
        other, token = self.select('sample-b')
        self.assertEqual(self.go(other, 'GET', '/api/access-keys').json['keys'], [])
        self.assertEqual(self.go(other, 'DELETE', '/api/access-keys/' + identifier, headers={'X-CSRFToken': token}).status_code, 404)
        self.assertEqual(self.ask('GET', '/api/playback/devices').status_code, 200)
        self.assertEqual(self.go(self.member, 'DELETE', '/api/access-keys/' + identifier, headers={'X-CSRFToken': self.token_}).json['keys'], [])
        refused = self.ask('GET', '/api/playback/devices')
        self.assertEqual(refused.status_code, 401)
        self.assertIn('This access key does not work.', refused.json['error'])


class Passwords(Base):
    extra = {'FAMILY_PROFILES': True, 'REQUIRE_PROFILE_PASSWORDS': True, 'PROFILE_PASSWORD_HASHES': {'sample-a': PROFILE_HASH}}

    def test_a_key_needs_the_password_its_profile_must_have(self):
        keys = self.app.extensions['access_keys']
        for name, status in (('sample-a', 200), ('sample-b', 401), ('nobody', 401)):
            answer = self.go(self.app.test_client(), 'GET', '/api/playback/devices', headers={'Authorization': 'Bearer ' + keys.create(name, 'Key')})
            self.assertEqual(answer.status_code, status, name)


class WithoutFamily(Base):
    def test_a_server_without_family_profiles_has_no_keys(self):
        client, token = self.signed_in()
        self.assertEqual(self.post(client, token, '/api/access-keys', json=dict(name='Key')).status_code, 409)


if __name__ == '__main__': unittest.main()
