"""Volume, shuffle, repeat and stop on another device of the profile, and the bell that calls it."""
import threading
import time
import unittest

from music_web.listening.device_controls import Bell
from music_web.listening.playback_devices import DeviceError, PlaybackDevices
import test_family_profiles as family
from test_music_web import Base
from test_playback_devices import Clock, OTHER, PC, PHONE

TRACK = dict(id='abcdefghijk', title='Song', channel='Artist')
QUEUE = dict(track_ids=['abcdefghijk', 'bcdefghijkl'], index=0, shuffle=False, repeat_mode='off')
TAKES = ['volume', 'shuffle', 'repeat', 'stop']


class Changes(unittest.TestCase):
    def setUp(self):
        self.clock = Clock()
        self.devices = PlaybackDevices(self.clock)
        self.play()

    def play(self, **fields):
        return self.devices.report('me', PC, dict(name='Desk PC', kind='windows', can_queue=True, accepts=TAKES, volume=.5,
                                                  queue=QUEUE, **fields), True, TRACK, 10)

    def waiting(self):
        return [(c['action'], c.get('value')) for c in self.play()[1]]

    def test_the_list_says_what_a_device_plays_like_and_what_it_takes(self):
        row = self.devices.list('me')[0]
        self.assertEqual((row['volume'], row['shuffle'], row['repeat_mode'], row['accepts']), (.5, False, 'off', tuple(TAKES)))
        self.devices.report('me', PHONE, dict(name='Pixel', kind='android'), False)
        old = next(row for row in self.devices.list('me') if row['id'] == PHONE)
        self.assertEqual((old['volume'], old['shuffle'], old['repeat_mode'], old['accepts']), (None, None, None, ()))

    def test_only_the_latest_wish_reaches_the_device(self):
        for value in (.6, .7, 1): self.devices.control('me', PHONE, PC, 'volume', value=value)
        self.devices.control('me', PHONE, PC, 'shuffle', value=True)
        self.devices.control('me', PHONE, PC, 'next')
        self.devices.control('me', PHONE, PC, 'repeat', value='all')
        self.devices.control('me', PHONE, PC, 'repeat', value='one')
        self.assertEqual(self.waiting(), [('volume', 1), ('shuffle', True), ('next', None), ('repeat', 'one')])
        self.assertEqual(self.waiting(), [], 'each press reaches the device once')

    def test_the_list_says_when_a_press_was_not_collected_yet(self):
        waits = lambda: self.devices.list('me')[0]['waiting']
        self.assertFalse(waits())
        self.devices.control('me', PHONE, PC, 'queue', track_ids=['bcdefghijkl'])
        self.assertFalse(waits(), 'songs for its queue may wait')
        self.devices.control('me', PHONE, PC, 'pause')
        self.assertTrue(waits())
        self.play()
        self.assertFalse(waits())

    def test_a_long_drag_of_the_volume_pushes_nothing_out(self):
        self.devices.control('me', PHONE, PC, 'next')
        for step in range(40): self.devices.control('me', PHONE, PC, 'volume', value=step / 40)
        self.assertEqual(self.waiting(), [('next', None), ('volume', 39 / 40)])

    def test_stop_ends_the_presses_before_it_and_keeps_queued_songs_and_the_volume(self):
        self.devices.control('me', PHONE, PC, 'queue', track_ids=['bcdefghijkl'])
        self.devices.control('me', PHONE, PC, 'volume', value=.2)
        for action in ('next', 'pause', 'play'): self.devices.control('me', PHONE, PC, action)
        self.devices.control('me', PHONE, PC, 'shuffle', value=True)
        self.devices.control('me', PHONE, PC, 'stop')
        self.assertEqual([action for action, _ in self.waiting()], ['queue', 'volume', 'stop'])

    def test_a_song_started_there_keeps_the_new_volume_and_drops_the_other_presses(self):
        self.devices.control('me', PHONE, PC, 'volume', value=.2)
        self.devices.control('me', PHONE, PC, 'shuffle', value=True)
        self.assertEqual([c['action'] for c in self.play(activation=7)[1]], ['volume'])

    def test_the_queue_of_a_device_is_for_its_own_profile_while_it_is_online(self):
        self.assertEqual(self.devices.queue('me', PC), dict(queue=QUEUE, queue_rev=1))
        for user, device in (('other', PC), ('me', PHONE), ('me', None)):
            with self.subTest(user=user, device=device), self.assertRaises(DeviceError): self.devices.queue(user, device)
        self.clock.now = 16
        with self.assertRaises(DeviceError): self.devices.queue('me', PC)

    def test_a_stopped_device_leaves_the_list_of_players(self):
        self.devices.report('me', PC, dict(name='Desk PC', status='paused', queue=dict(track_ids=[], index=-1)), False)
        row = self.devices.list('me')[0]
        self.assertEqual((row['track'], row['playing'], row['status']), (None, False, 'paused'))

    def test_a_stop_while_a_suggestion_loads_leaves_no_song(self):
        """A suggestion without a recording is left out of the reported list, which is then empty before the stop and after it."""
        empty = dict(track_ids=[], index=-1)
        self.devices.report('me', PC, dict(name='Desk PC', status='buffering', queue=dict(empty, shuffle=True, repeat_mode='one', autoplay=True), queue_rev=2),
                            False, dict(TRACK, id='deezer:123'), 0)
        row = self.devices.list('me')[0]
        self.assertEqual((row['track']['id'], row['shuffle'], row['repeat_mode']), ('deezer:123', True, 'one'))
        self.devices.report('me', PC, dict(name='Desk PC', status='paused', queue=empty, queue_rev=3), False)
        self.assertIsNone(self.devices.list('me')[0]['track'])

    def test_a_pause_without_a_song_keeps_it_while_the_list_names_one(self):
        self.play(status='playing')
        self.devices.report('me', PC, dict(name='Desk PC', status='paused'), False)
        row = self.devices.list('me')[0]
        self.assertEqual((row['track'], row['position']), (TRACK, 10))

    def test_a_song_that_rests_on_a_computer_takes_no_bar_away(self):
        """A computer behind other windows stays in the list, as music can be sent to it. Other apps then keep their own song."""
        report = lambda status, **fields: self.devices.report('me', PC, dict(name='Desk PC', kind='windows', queue=QUEUE, status=status, **fields),
                                                              status == 'playing', TRACK, 10)
        seen = lambda *asks: self.devices.list('me', *asks)[0]['track']
        report('paused')
        self.assertEqual(seen(PHONE), TRACK)
        report('paused', resting=True)
        self.assertIsNone(seen(PHONE))
        self.assertEqual((seen(), seen(PC)), (TRACK, TRACK), 'a program can go on with it')
        for status, fields in (('playing', dict(resting=True)), ('buffering', dict(resting=True)), ('paused', dict(resting='yes')), ('paused', {})):
            report(status, **fields)
            with self.subTest(status=status, **fields): self.assertEqual(seen(PHONE), TRACK)

    def test_wrong_values_and_devices_that_do_not_take_them_are_refused(self):
        for action, value in (('volume', None), ('volume', True), ('volume', 1.01), ('volume', -.1), ('volume', float('nan')), ('volume', '1'),
                              ('shuffle', None), ('shuffle', 1), ('repeat', 'two'), ('repeat', None), ('repeat', []), ('repeat', {})):
            with self.subTest(action=action, value=value), self.assertRaises(DeviceError):
                self.devices.control('me', PHONE, PC, action, value=value)
        self.devices.report('me', PHONE, dict(name='Pixel', kind='android', accepts=['shuffle', 'repeat', 'stop', 'fly', 3]), True)
        self.assertEqual(next(row for row in self.devices.list('me') if row['id'] == PHONE)['accepts'], ('shuffle', 'repeat', 'stop'))
        with self.assertRaises(DeviceError) as refused: self.devices.control('me', PC, PHONE, 'volume', value=.5)
        self.assertEqual(refused.exception.status, 409)
        self.assertIn('Pixel', str(refused.exception))
        self.devices.report('other', OTHER, dict(name='Their PC', accepts=TAKES), True)
        with self.assertRaises(DeviceError): self.devices.control('me', PHONE, OTHER, 'stop')
        for volume in (2, -1, 'loud', True, float('nan')):
            with self.subTest(volume=volume), self.assertRaises(DeviceError):
                self.devices.report('me', PC, dict(name='Desk PC', volume=volume), True)


class Ringing(unittest.TestCase):
    def setUp(self):
        self.devices = PlaybackDevices()
        self.report(PC, True)
        self.report(PHONE, False)

    def report(self, device, playing, user='me', **fields):
        return self.devices.report(user, device, dict(name=device[:4], accepts=TAKES, **fields), playing, TRACK if playing else None, 10)

    def listen(self, device, user='me', seconds=5):
        answers = []
        thread = threading.Thread(target=lambda: answers.append(self.devices.bell.wait((user, device), seconds)), daemon=True)
        thread.start()
        deadline = time.monotonic() + 2
        while (user, device) not in self.devices.bell.waiting and thread.is_alive() and time.monotonic() < deadline: time.sleep(.005)
        def answer():
            thread.join(2)
            self.assertFalse(thread.is_alive(), 'the device still waits')
            return answers[0]
        return answer

    def test_a_press_calls_its_device_at_once_and_nobody_else(self):
        here, elsewhere, stranger = self.listen(PC), self.listen(PHONE, seconds=.3), self.listen(PC, 'other', seconds=.3)
        started = time.monotonic()
        self.devices.control('me', PHONE, PC, 'volume', value=.3)
        self.assertTrue(here())
        self.assertLess(time.monotonic() - started, .25)
        self.assertFalse(elsewhere())
        self.assertFalse(stranger())
        self.assertEqual([c['action'] for c in self.report(PC, True)[1]], ['volume'], 'the check-in hands it out')
        self.assertFalse(self.devices.bell.wait(('me', PC), .05), 'a collected press does not call again')

    def test_a_press_between_two_waits_is_not_missed(self):
        self.devices.control('me', PHONE, PC, 'next')
        self.assertTrue(self.devices.bell.wait(('me', PC), 5))
        self.assertFalse(self.devices.bell.wait(('me', PC), .05), 'one press calls once, even when its check-in is late')
        self.devices.control('me', PHONE, PC, 'next')
        self.report(PC, True)
        self.assertFalse(self.devices.bell.wait(('me', PC), .05), 'the regular check-in was faster')

    def test_moving_the_music_calls_the_new_device_and_then_the_old_one(self):
        new = self.listen(PHONE)
        self.devices.transfer('me', PC, PHONE, dict(track_ids=[TRACK['id']], index=0, position=10), True)
        self.assertTrue(new())
        old = self.listen(PC)
        self.report(PHONE, False)
        self.report(PHONE, True)
        self.assertTrue(old())
        self.assertEqual(self.report(PC, True)[0]['action'], 'pause')

    def test_music_started_on_one_device_calls_the_other(self):
        other = self.listen(PC)
        self.report(PHONE, True, activation=5)
        self.assertTrue(other())
        self.assertEqual(self.report(PC, True)[0]['action'], 'pause')

    def test_a_new_wait_replaces_the_lost_one_and_the_number_is_limited(self):
        lost = self.listen(PC)
        found = self.listen(PC)
        self.assertFalse(lost())
        bell = self.devices.bell
        others = [self.listen(PC, f'person-{number}') for number in range(Bell.MOST - 1)]
        self.assertIsNone(bell.wait(('late', PC), 5), 'a full bell answers at once')
        self.devices.control('me', PHONE, PC, 'stop')
        self.assertTrue(found())
        bell.close()
        self.assertFalse(any(answer() for answer in others), 'a stopping server lets everybody go')
        self.assertFalse(bell.wait(('late', PC), 5))
        self.assertEqual(bell.waiting, {})


class Routes(Base):
    extra = {'FAMILY_PROFILES': True}
    bootstrap = family.FamilyProfiles.bootstrap
    select = family.FamilyProfiles.select

    def test_a_change_travels_from_one_app_to_the_other(self):
        client, token = self.select()
        check_in = lambda **more: self.post(client, token, '/api/playback/activity', json=dict(device_id=PC, playing=True, track=TRACK,
            position=5, device_info=dict(name='Desk PC', kind='windows', accepts=TAKES, volume=.5, queue=QUEUE, **more)))
        self.assertEqual(check_in().status_code, 200)
        press = lambda **body: self.post(client, token, '/api/playback/control', json={'from': PHONE, 'to': PC, **body})
        self.assertEqual(press(action='volume', value=.25).status_code, 202)
        self.assertEqual(self.go(client, 'GET', '/api/playback/wait?device_id=' + PC).json, dict(ring=True, full=False))
        self.assertEqual([(c['action'], c['value']) for c in check_in().json['controls']], [('volume', .25)])
        self.assertEqual(press(action='volume', value=3).status_code, 400)
        self.assertEqual(press(action='explode').status_code, 400)
        row = self.go(client, 'GET', '/api/playback/devices?device_id=' + PHONE).json['devices'][0]
        self.assertEqual((row['volume'], row['accepts'], row['shuffle'], row['repeat_mode']), (.5, TAKES, False, 'off'))
        self.assertEqual(self.go(client, 'GET', '/api/playback/devices/' + PC + '/queue').json, dict(queue=QUEUE, queue_rev=1))
        self.assertEqual(self.go(client, 'GET', '/api/playback/devices/' + OTHER + '/queue').status_code, 409)

    def test_the_bell_needs_a_session_and_a_device(self):
        self.assertEqual(self.go(self.app.test_client(), 'GET', '/api/playback/wait?device_id=' + PC).status_code, 401)
        client, _ = self.select()
        for query in ('', '?device_id=', '?device_id=../x'):
            self.assertEqual(self.go(client, 'GET', '/api/playback/wait' + query).status_code, 400)
