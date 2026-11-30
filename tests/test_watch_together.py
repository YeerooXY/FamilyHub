import time
import unittest
from types import SimpleNamespace
from unittest import mock

from tests.test_music_web import Base

from music_web.http_dispatch import RequestDispatcher


API = '/api/watch'
ITEM = {'item_id': '0123456789ABCDEF0123456789ABCDEF', 'type': 'movie', 'title': 'Sample film'}


class WatchTests(Base):
    extra = {'FAMILY_PROFILES': True, 'ALLOWED_USERS': ['sample-a', 'sample-b', 'sample-c']}

    def setUp(self):
        super().setUp()
        self.now = 100
        for extension in ('watch_together', 'listening_rooms'):
            self.app.extensions[extension].clock = lambda: self.now
        self.clients = {member: self.select(member) for member in 'abc'}

    def select(self, member):
        client = self.app.test_client()
        csrf = self.go(client, 'GET', '/api/connect').json['csrf_token']
        response = self.post(client, csrf, '/api/profile/select', json={'profile_id': 'sample-' + member})
        self.assertEqual(response.status_code, 200)
        return client, response.json['csrf_token']

    def call(self, member, method, path, expected=200, **kwargs):
        client, csrf = self.clients[member]
        response = self.go(client, method, path, headers={'X-CSRFToken': csrf}, **kwargs)
        self.assertEqual(response.status_code, expected, response.json)
        return response.json

    def create(self, member='a', **media):
        room = self.call(member, 'POST', API + '/rooms', 201, json=dict(ITEM, **media))['room']
        return f'{API}/{room["id"]}', room

    def invite(self, sender, target, path, expected=201):
        return self.call(sender, 'POST', path + '/invite', expected, json={'target': 'sample-' + target})

    def join(self, member, path):
        return self.call(member, 'POST', path + '/join')['room']

    def poll(self, member, path, query=''):
        return self.call(member, 'GET', path + '/state' + query)['room']

    def change(self, member, path, revision, expected=200, **changes):
        return self.call(member, 'PUT', path + '/state', expected, json=dict(revision=revision, **changes))

    def toggle(self, member, path):
        return self.call(member, 'POST', path + '/break', json={})['room']

    def statuses(self, room):
        return [member['status'] for member in room['members']]

    def test_create_invite_join_leave_and_host_handover(self):
        path, room = self.create(item_id='01234567-89AB-CDEF-0123-456789ABCDEF', title=' Sample film ')
        self.assertEqual(room['item_id'], ITEM['item_id'].lower())
        self.assertEqual(room['title'], 'Sample film')
        self.assertEqual(room['revision'], 1)
        self.assertTrue(room['is_host'])
        self.assertEqual(self.statuses(room), ['watching'])
        self.assertEqual(self.call('a', 'POST', API + '/rooms', json=ITEM)['room'], room)
        self.assertEqual(self.call('b', 'GET', API + '/rooms'), {'room': None})

        poke = self.call('a', 'POST', '/api/listening/pokes', 201, json={'target': 'sample-b'})['id']
        invitation = self.invite('a', 'b', path)['id']
        self.invite('a', 'b', path, 429)
        self.assertEqual(self.call('c', 'GET', API + '/invites')['requests'], [])
        self.call('c', 'DELETE', API + '/invites/' + invitation)
        self.call('b', 'DELETE', '/api/listening/pokes/' + invitation)
        self.call('b', 'DELETE', API + '/invites/' + poke)
        self.assertEqual(self.call('b', 'GET', '/api/listening/pokes')['requests'],
                         [{'id': poke, 'name': 'sample-a', 'sender': 'sample-a'}])
        inbox = self.call('b', 'GET', API + '/invites')['requests']
        self.assertEqual([(item['sender'], item['room_id'], item['title']) for item in inbox],
                         [('sample-a', room['id'], 'Sample film')])
        guest = self.join('b', path)
        self.assertFalse(guest['is_host'])
        self.assertEqual(self.join('b', path), guest)
        self.assertEqual(self.call('b', 'GET', API + '/invites')['requests'], [])
        self.invite('b', 'c', path)
        self.join('c', path)
        self.call('a', 'POST', path + '/leave')
        self.assertEqual(self.poll('c', path)['host_user'], 'sample-b')
        self.assertTrue(self.poll('b', path)['is_host'])
        self.call('b', 'POST', path + '/leave')
        self.assertTrue(self.poll('c', path)['is_host'])
        ended = self.call('c', 'POST', path + '/leave')['room']
        self.assertEqual(ended['state'], 'ended')
        self.assertEqual(self.poll('c', path), ended)
        self.assertEqual(self.call('c', 'GET', API + '/rooms'), {'room': None})
        self.call('b', 'GET', path + '/state', 404)

    def test_expired_and_dismissed_invites_cannot_join(self):
        path, _ = self.create()
        invite = self.invite('a', 'b', path)['id']
        self.call('b', 'DELETE', API + '/invites/' + invite)
        self.call('b', 'POST', path + '/join', 404)
        self.now += 60
        self.invite('a', 'b', path)
        self.now += 120
        self.assertEqual(self.call('b', 'GET', API + '/invites')['requests'], [])
        self.call('b', 'POST', path + '/join', 404)

    def test_playback_revisions_and_late_join_position(self):
        path, created = self.create()
        first = self.change('a', path, created['revision'], position=12.5, playing=True)['room']
        self.assertGreater(first['revision'], created['revision'])
        self.now += 3
        self.invite('a', 'b', path)
        joined = self.join('b', path)
        self.assertEqual(joined['position'], 15.5)
        self.assertEqual(joined['changed_by'], 'sample-a')
        stale = self.change('a', path, first['revision'], 409, position=80)
        self.assertEqual(stale['room']['revision'], joined['revision'])
        self.assertEqual(stale['room']['position'], 15.5)
        paused = self.change('b', path, joined['revision'], playing=False)['room']
        self.assertEqual(paused['changed_by'], 'sample-b')
        self.now += 4
        self.assertEqual(self.poll('a', path)['position'], 15.5)
        seek = self.change('b', path, paused['revision'], position=85)['room']
        self.assertEqual(seek['position'], 85)
        self.assertEqual(self.poll('a', path, f'?since={seek["revision"]}'), {
            'id': created['id'], 'state': 'active', 'revision': seek['revision'], 'messages': [],
        })

    def test_two_person_break_blocks_play_and_resumes(self):
        path, _ = self.create()
        self.invite('a', 'b', path)
        joined = self.join('b', path)
        self.change('a', path, joined['revision'], position=5, playing=True)
        self.now += 2
        away = self.toggle('b', path)
        self.assertEqual(self.statuses(away), ['watching', 'away'])
        self.assertEqual((away['position'], away['reason'], away['playing']), (7, 'break', False))
        blocked = self.change('a', path, away['revision'], 409, playing=True)
        self.assertEqual(blocked['room']['reason'], 'break')
        self.now += 10
        ready = self.toggle('b', path)
        self.assertEqual(self.statuses(ready), ['watching', 'watching'])
        self.assertEqual((ready['position'], ready['reason'], ready['playing']), (7, None, True))
        self.assertGreater(ready['revision'], away['revision'])
        self.now += 3
        self.assertEqual(self.poll('a', path)['position'], 10)

    def test_three_person_break_join_and_extend(self):
        path, _ = self.create()
        self.invite('a', 'b', path)
        self.join('b', path)
        self.toggle('a', path)
        self.invite('b', 'c', path)
        joined = self.join('c', path)
        self.assertEqual(self.statuses(joined), ['away', 'watching', 'watching'])
        self.toggle('b', path)
        self.toggle('c', path)
        self.assertEqual(self.statuses(self.toggle('a', path)), ['ready', 'away', 'away'])
        self.assertEqual(self.statuses(self.toggle('a', path)), ['away', 'away', 'away'])
        self.toggle('b', path)
        waiting = self.toggle('c', path)
        self.assertEqual(self.statuses(waiting), ['away', 'ready', 'ready'])
        self.assertFalse(waiting['playing'])
        resumed = self.toggle('a', path)
        self.assertTrue(resumed['playing'])
        self.assertEqual(self.statuses(resumed), ['watching'] * 3)

    def test_away_host_leaving_releases_break(self):
        path, _ = self.create()
        self.invite('a', 'b', path)
        self.join('b', path)
        self.toggle('a', path)
        self.toggle('b', path)
        ready = self.toggle('b', path)
        self.assertEqual(self.statuses(ready), ['away', 'ready'])
        self.call('a', 'POST', path + '/leave')
        resumed = self.poll('b', path)
        self.assertTrue(resumed['playing'] and resumed['is_host'])
        self.assertIsNone(resumed['reason'])
        self.assertEqual(self.statuses(resumed), ['watching'])
        self.assertGreater(resumed['revision'], ready['revision'])

    def test_chat_limits_cursors_rate_and_retention(self):
        path, _ = self.create()
        self.invite('a', 'b', path)
        joined = self.join('b', path)
        for invalid in (' ', 'x' * 301, True, None):
            self.call('a', 'POST', path + '/chat', 400, json={'text': invalid})
        with mock.patch('music_web.time', wraps=time) as app_time:
            app_time.monotonic.side_effect = lambda: self.now
            first = self.call('a', 'POST', path + '/chat', 201, json={'text': ' <b>Hi</b> '})['message']
            self.assertEqual(first, {'id': 1, 'profile_id': 'sample-a', 'name': 'sample-a', 'text': '<b>Hi</b>'})
            for _ in range(5):
                self.call('a', 'POST', path + '/chat', 201, json={'text': '🍿' * 300})
            self.call('a', 'POST', path + '/chat', 429, json={'text': 'Again'})
            self.call('b', 'POST', path + '/chat', 201, json={'text': 'Guest'})
            poll = self.poll('b', path, f'?since={joined["revision"]}&after=5')
            self.assertNotIn('position', poll)
            self.assertEqual([message['id'] for message in poll['messages']], [6, 7])
            for offset in range(48):
                if offset % 6 == 0:
                    self.now += 10
                self.call('a', 'POST', path + '/chat', 201, json={'text': 'More'})
        messages = self.poll('b', path)['messages']
        self.assertEqual([message['id'] for message in messages], list(range(6, 56)))
        self.assertEqual(self.poll('b', path, '?after=55')['messages'], [])

    def test_credits_and_end_are_shared_and_chat_is_deleted(self):
        path, _ = self.create(type='episode')
        self.invite('a', 'b', path)
        self.invite('a', 'c', path)
        joined = self.join('b', path)
        self.assertFalse(joined['credits'])
        playing = self.change('a', path, joined['revision'], position=7, playing=True)['room']
        self.now += 3
        credits = self.change('b', path, playing['revision'], credits=True)['room']
        self.now += 3
        self.assertEqual(self.poll('a', path)['position'], 13)
        self.assertTrue(self.poll('a', path)['credits'])
        self.assertEqual(credits['changed_by'], 'sample-b')
        self.call('b', 'POST', path + '/chat', 201, json={'text': 'Private'})
        self.call('b', 'POST', path + '/end', 403)
        final = self.call('a', 'POST', path + '/end')['room']
        self.assertEqual((final['state'], final['revision'], final['messages']), ('ended', credits['revision'] + 1, []))
        self.assertEqual(self.poll('b', path, f'?since={credits["revision"]}'), final)
        self.assertEqual(self.call('c', 'GET', API + '/invites')['requests'], [])
        self.call('c', 'GET', path + '/state', 404)
        self.call('b', 'POST', path + '/chat', 404, json={'text': 'Late'})
        _, new_room = self.create('b')
        self.assertEqual(new_room['messages'], [])
        self.now += 300
        self.call('b', 'GET', path + '/state', 404)

    def test_room_isolation_and_one_room_per_profile_across_devices(self):
        path, room = self.create()
        other_path, _ = self.create('b')
        self.assertNotEqual(path, other_path)
        self.call('a', 'POST', API + '/rooms', 409, json=dict(ITEM, type='episode'))
        self.clients['second-b'] = self.select('b')
        self.assertEqual(self.call('second-b', 'GET', API + '/rooms')['room']['id'], other_path.rsplit('/', 1)[1])
        for method, suffix, kwargs in (
                ('GET', '/state', {}), ('POST', '/join', {}), ('POST', '/leave', {}),
                ('PUT', '/state', {'json': {'revision': room['revision'], 'playing': True}}),
                ('POST', '/break', {}), ('POST', '/chat', {'json': {'text': 'Hidden'}}),
                ('POST', '/end', {}), ('POST', '/invite', {'json': {'target': 'sample-c'}})):
            self.call('b', method, path + suffix, 404, **kwargs)
        self.invite('a', 'b', path)
        self.call('second-b', 'POST', path + '/join', 409)
        self.call('b', 'POST', other_path + '/leave')
        self.join('second-b', path)
        self.call('b', 'POST', API + '/rooms', 409, json=ITEM)

    def test_authentication_csrf_and_strict_validation(self):
        self.assertEqual(self.go(self.app.test_client(), 'GET', API + '/rooms').status_code, 401)
        client, _ = self.clients['a']
        self.assertEqual(self.go(client, 'POST', API + '/rooms', json=ITEM).status_code, 400)
        for invalid in ({'item_id': 'https://movies.test'}, {'type': 'series'}, {'title': ' '}, {'extra': True}):
            self.call('a', 'POST', API + '/rooms', 400, json=dict(ITEM, **invalid))
        path, room = self.create()
        for query in ('?since=-1', '?since=1&since=2', '?after=NaN', '?after=9007199254740992', '?watch=1'):
            self.call('a', 'GET', path + '/state' + query, 400)
        for invalid in ({'position': True}, {'position': -1}, {'position': float('inf')}, {'playing': 1},
                        {'credits': 'true'}, {'changed_by': 'sample-b'}, {'reason': 'break'}, {'position': 10**400}, {}):
            self.change('a', path, room['revision'], 400, **invalid)
        self.change('a', path, True, 400, playing=True)
        self.call('a', 'POST', path + '/break', 400, json={'profile_id': 'sample-b'})
        self.call('a', 'POST', path + '/chat', 413, json={'text': 'x' * 5000})
        self.assertEqual(self.poll('a', path), room)


class WatchFamilyOnlyTests(Base):
    def test_legacy_sign_in_has_no_watch_access(self):
        client, csrf = self.signed_in()
        self.assertEqual(self.go(client, 'GET', API + '/rooms').status_code, 409)
        self.assertEqual(self.post(client, csrf, API + '/rooms', json=ITEM).status_code, 409)


class WatchDispatcherTests(unittest.TestCase):
    def test_short_state_poll_uses_control_lane(self):
        dispatcher = RequestDispatcher.__new__(RequestDispatcher)
        dispatcher.pools = {name: mock.Mock() for name in RequestDispatcher.LIMITS}
        request = SimpleNamespace(path=API + '/room/state', query='since=1', command='GET',
                                  headers={'X_FAMILYHUB_ACTIVITY': 'background'})
        channel = SimpleNamespace(requests=[request])
        dispatcher.add_task(channel)
        dispatcher.pools['control'].add_task.assert_called_once_with(channel)
