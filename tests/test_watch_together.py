import time
import unittest
from types import SimpleNamespace
from unittest import mock

from tests.test_music_web import Base

from music_web.http_dispatch import RequestDispatcher
from music_web.listening.watch_together import GONE, GONE_ON_BREAK, LEAD, LOADING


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

    def pair(self, **media):
        """A room where two people watch."""
        path, _ = self.create(**media)
        self.invite('a', 'b', path)
        return path, self.join('b', path)

    def loaded(self, member, path):
        wait = self.poll(member, path)['wait']
        return self.call(member, 'POST', path + '/loaded', json={'wait': wait})['room']

    def play(self, path, room, position=0):
        """The film runs at this position for both, and everyone had it loaded."""
        self.change('a', path, room['revision'], position=position, playing=True)
        for member in 'ab' if position else '':
            self.loaded(member, path)
        self.now += LEAD if position else 0
        return self.poll('a', path)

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
        self.now += 60
        self.invite('a', 'b', path)
        self.now += 840
        inbox = self.call('b', 'GET', API + '/invites')['requests']
        self.assertEqual(len(inbox), 1)  # the second invitation replaced the first
        self.now += 60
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
        path, joined = self.pair()
        self.play(path, joined, 5)
        self.now += 2
        away = self.toggle('b', path)
        self.assertEqual(self.statuses(away), ['watching', 'away'])
        self.assertEqual((away['position'], away['reason'], away['playing']), (7, 'break', False))
        blocked = self.change('a', path, away['revision'], 409, playing=True)
        self.assertEqual(blocked['room']['reason'], 'break')
        self.now += 10
        self.poll('a', path)
        ready = self.toggle('b', path)
        self.assertEqual(self.statuses(ready), ['watching', 'watching'])
        self.assertEqual((ready['position'], ready['reason'], ready['playing']), (7, None, True))
        self.assertGreater(ready['revision'], away['revision'])
        self.assertAlmostEqual(ready['starts_in'], LEAD)
        self.now += LEAD + 3
        self.assertAlmostEqual(self.poll('a', path)['position'], 10)

    def test_a_jump_waits_until_both_loaded_and_starts_together(self):
        path, joined = self.pair()
        playing = self.play(path, joined)
        self.now += 4
        nudged = self.change('a', path, playing['revision'], position=5)['room']
        self.assertTrue(nudged['playing'])  # a second more or less needs no waiting
        jumped = self.change('a', path, nudged['revision'], position=600)['room']
        self.assertEqual((jumped['playing'], jumped['reason'], jumped['position']), (False, 'loading', 600))
        self.assertEqual(self.statuses(jumped), ['loading', 'loading'])
        self.now += 2
        half = self.loaded('a', path)
        self.assertEqual((half['playing'], self.statuses(half)), (False, ['watching', 'loading']))
        blocked = self.change('a', path, half['revision'], 409, playing=True)
        self.assertEqual(blocked['room']['reason'], 'loading')
        old = self.call('b', 'POST', path + '/loaded', json={'wait': half['wait'] - 1})['room']
        self.assertEqual(old['reason'], 'loading')  # this device had loaded the moment before the jump
        started = self.loaded('b', path)
        self.assertEqual((started['playing'], started['reason'], started['position']), (True, None, 600))
        self.assertAlmostEqual(started['starts_in'], LEAD)
        self.assertEqual(self.statuses(started), ['watching', 'watching'])
        self.now += 1
        waiting = self.poll('a', path)
        self.assertEqual(waiting['position'], 600)
        self.assertAlmostEqual(waiting['starts_in'], LEAD - 1)
        self.now += LEAD
        self.assertAlmostEqual(self.poll('b', path)['position'], 601)
        for body in ({'wait': True}, {'wait': -1}, {}, {'wait': 1, 'profile_id': 'sample-b'}):
            self.call('a', 'POST', path + '/loaded', 400, json=body)

    def test_a_wait_ends_by_itself_and_a_pause_or_break_replaces_it(self):
        path, joined = self.pair()
        playing = self.play(path, joined)
        self.change('a', path, playing['revision'], position=100)
        for _ in range(LOADING - 1):  # both keep asking, but one of them never gets the film loaded
            self.now += 1
            self.poll('a', path), self.poll('b', path)
        self.assertEqual(self.loaded('a', path)['reason'], 'loading')
        self.now += 1
        started = self.poll('b', path)
        self.assertEqual((started['playing'], started['position'], self.statuses(started)), (True, 100, ['watching'] * 2))

        jumped = self.change('b', path, started['revision'], position=300)['room']
        paused = self.change('a', path, jumped['revision'], playing=False)['room']
        self.assertEqual((paused['playing'], paused['reason'], self.statuses(paused)), (False, None, ['watching'] * 2))
        self.assertFalse(self.loaded('b', path)['playing'])

        playing = self.play(path, self.poll('a', path), 400)
        self.change('a', path, playing['revision'], position=700)
        away = self.toggle('b', path)
        self.assertEqual((away['reason'], self.statuses(away)), ('break', ['watching', 'away']))
        jumped = self.change('a', path, away['revision'], position=20)['room']
        self.assertEqual((jumped['reason'], jumped['position']), ('break', 20))
        self.assertTrue(self.toggle('b', path)['playing'])

    def test_a_stall_holds_the_others_up_three_times_at_most(self):
        path, joined = self.pair()
        self.play(path, joined, 50)
        for _ in range(3):
            self.now += 6
            at = self.poll('a', path)['position']
            held = self.call('b', 'POST', path + '/loading', json={'position': at - 2})['room']
            self.assertEqual((held['reason'], self.statuses(held)), ('loading', ['watching', 'loading']))
            self.assertAlmostEqual(held['position'], at - 2)
            self.assertTrue(self.loaded('b', path)['playing'])
            self.now += LEAD
        self.now += 6
        self.poll('a', path)
        self.assertTrue(self.call('b', 'POST', path + '/loading', json={'position': 50})['room']['playing'])
        far = self.call('a', 'POST', path + '/loading', json={'position': 1})['room']
        self.assertTrue(far['playing'])  # that far behind it catches up by itself
        for body in ({'position': 'now'}, {'position': -1}, {}):
            self.call('a', 'POST', path + '/loading', 400, json=body)

    def test_someone_alone_never_waits(self):
        path, room = self.create(position=640.5, playing=True)
        self.assertEqual((room['position'], room['playing'], room['starts_in']), (640.5, True, 0))
        jumped = self.change('a', path, room['revision'], position=30)['room']
        self.assertEqual((jumped['playing'], jumped['reason'], jumped['starts_in']), (True, None, 0))
        self.assertTrue(self.call('a', 'POST', path + '/loading', json={'position': 29})['room']['playing'])
        following = self.call('a', 'PUT', path + '/media', json=dict(
            ITEM, item_id='b' * 32, title='Second film', revision=self.poll('a', path)['revision']))['room']
        self.assertEqual((following['title'], following['position'], following['playing']), ('Second film', 0, True))
        for invalid in ({'position': -1}, {'position': 'x'}, {'playing': 'yes'}):
            self.call('b', 'POST', API + '/rooms', 400, json=dict(ITEM, **invalid))

    def test_everyone_goes_on_to_the_next_title_together(self):
        path, joined = self.pair(type='episode')
        playing = self.play(path, joined, 60)
        credits = self.change('b', path, playing['revision'], credits=True)['room']
        following = dict(ITEM, type='episode', item_id='c' * 32, title='Second episode')
        self.call('a', 'PUT', path + '/media', 409, json=dict(following, revision=playing['revision']))
        self.call('a', 'PUT', path + '/media', 400, json=dict(following, revision=credits['revision'], item_id='x'))
        changed = self.call('b', 'PUT', path + '/media', json=dict(following, revision=credits['revision']))['room']
        self.assertEqual((changed['item_id'], changed['position'], changed['credits'], changed['reason']),
                         ('c' * 32, 0, False, 'loading'))
        # Both pressed "watch next" at once: the second request finds the title already chosen.
        again = self.call('a', 'PUT', path + '/media', json=dict(following, revision=credits['revision']))['room']
        self.assertEqual(again['revision'], changed['revision'])
        self.loaded('a', path)
        self.assertTrue(self.loaded('b', path)['playing'])
        self.call('c', 'PUT', path + '/media', 404, json=dict(following, revision=1))
        # The third one is half watched already: everyone goes on from the place where the chooser goes on.
        third = dict(ITEM, type='episode', item_id='d' * 32, title='Third episode')
        revision = self.poll('b', path)['revision']
        for wrong in (-1, True, '600', 60 * 60 * 24 * 2):
            self.call('b', 'PUT', path + '/media', 400, json=dict(third, revision=revision, position=wrong))
        saved = self.call('b', 'PUT', path + '/media', json=dict(third, revision=revision, position=600.5))['room']
        self.assertEqual((saved['item_id'], saved['position'], saved['reason']), ('d' * 32, 600.5, 'loading'))

    def test_a_lost_person_is_not_waited_for_and_finds_the_way_back(self):
        path, joined = self.pair()
        playing = self.play(path, joined)
        for _ in range(9):
            self.now += 1
            self.poll('a', path)
        alone = self.poll('a', path)
        self.assertEqual(self.statuses(alone), ['watching', 'lost'])
        self.assertGreater(alone['revision'], playing['revision'])
        self.assertTrue(self.change('a', path, alone['revision'], position=500)['room']['playing'])
        way_back = self.call('b', 'GET', API + '/invites')['requests']
        self.assertEqual([(item['kind'], item['name'], item['room_id']) for item in way_back],
                         [('return', 'sample-a', joined['id'])])
        self.assertEqual(self.statuses(self.join('b', path)), ['watching', 'watching'])
        self.assertEqual(self.call('b', 'GET', API + '/invites')['requests'], [])
        for _ in range(GONE // 5 + 1):
            self.now += 5
            self.poll('a', path)
        self.assertEqual(self.statuses(self.poll('a', path)), ['watching'])
        # Whoever was in the room may come back without a new invitation.
        self.assertEqual(self.statuses(self.join('b', path)), ['watching', 'watching'])
        self.call('c', 'POST', path + '/join', 404)

    def test_a_break_waits_for_a_locked_phone_and_an_empty_room_ends(self):
        path, joined = self.pair()
        self.play(path, joined)
        self.toggle('b', path)
        for _ in range(GONE // 5 + 1):
            self.now += 5
            self.poll('a', path)
        self.assertEqual(self.poll('a', path)['reason'], 'break')
        self.assertTrue(self.toggle('b', path)['playing'])
        self.now += GONE + 1  # the last one out keeps the room for a while
        self.assertEqual(self.statuses(self.poll('a', path)), ['watching'])
        self.now += GONE_ON_BREAK + 1
        self.assertEqual(self.call('b', 'GET', API + '/rooms'), {'room': None})
        self.assertEqual(self.poll('a', path)['state'], 'ended')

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
        path, joined = self.pair(type='episode')
        self.invite('a', 'c', path)
        self.assertFalse(joined['credits'])
        playing = self.play(path, joined, 7)
        self.now += 3
        credits = self.change('b', path, playing['revision'], credits=True)['room']
        self.now += 3
        self.assertAlmostEqual(self.poll('a', path)['position'], 13)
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
        self.now += 301
        self.call('b', 'GET', path + '/state', 404)

    def test_going_back_before_the_credits_ends_them_for_everyone(self):
        path, joined = self.pair()
        playing = self.play(path, joined, 5000)
        rolling = self.change('b', path, playing['revision'], credits=True)['room']
        self.now += 60
        # Another place in the credits, and the few seconds of a slow connection, are still the credits.
        for position in (5200, rolling['position'] - 1):
            self.change('a', path, self.poll('a', path)['revision'], position=position, playing=False)
            self.assertTrue(self.poll('b', path)['credits'])
        back = self.change('a', path, self.poll('a', path)['revision'], position=4000)['room']
        self.assertFalse(back['credits'])
        self.assertFalse(self.poll('b', path)['credits'])
        self.assertTrue(self.change('b', path, back['revision'], credits=True, position=5100)['room']['credits'])

    def test_whoever_chooses_the_next_title_is_not_waited_for(self):
        path, joined = self.pair()
        self.play(path, joined, 5000)
        self.invite('a', 'c', path)
        playing = self.join('c', path)
        for wrong in ({}, {'choosing': 1}, {'choosing': True, 'item_id': 'c' * 32}):
            self.call('a', 'POST', path + '/choose', 400, json=wrong)
        chosen = self.call('a', 'POST', path + '/choose', json={'choosing': True})['room']
        self.assertEqual(self.statuses(chosen), ['choosing', 'watching', 'watching'])
        self.assertGreater(chosen['revision'], playing['revision'])
        self.assertEqual(self.call('a', 'POST', path + '/choose', json={'choosing': True})['room']['revision'], chosen['revision'])
        # The others go back for another look. The one who chooses has no film open.
        jumped = self.change('b', path, chosen['revision'], position=600)['room']
        self.assertEqual(self.statuses(jumped), ['choosing', 'loading', 'loading'])
        self.loaded('b', path)
        self.assertTrue(self.loaded('c', path)['playing'])
        # The new title is there: from now on everyone is waited for again.
        following = dict(ITEM, item_id='c' * 32, title='Second film')
        changed = self.call('a', 'PUT', path + '/media', json=dict(following, revision=self.poll('a', path)['revision']))['room']
        self.assertEqual(self.statuses(changed), ['loading'] * 3)
        # Whoever has to be waited for and goes to choose instead holds nobody up, and may change their mind.
        self.loaded('b', path)
        self.loaded('c', path)
        self.assertTrue(self.call('a', 'POST', path + '/choose', json={'choosing': True})['room']['playing'])
        self.assertEqual(self.statuses(self.call('a', 'POST', path + '/choose', json={'choosing': False})['room']), ['watching'] * 3)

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
                ('PUT', '/media', {'json': dict(ITEM, revision=room['revision'])}),
                ('POST', '/loading', {'json': {'position': 1}}), ('POST', '/loaded', {'json': {'wait': 0}}),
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
