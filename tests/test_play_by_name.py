"""Music by name on a device: which device, which songs in which order, and what a voice assistant reads aloud."""
from tempfile import TemporaryDirectory
from threading import RLock
from types import SimpleNamespace
from unittest.mock import Mock, patch
import time
import unittest

from flask import Flask, g, jsonify, request

from music_web.listening import play_by_name
from music_web.listening.playback_devices import PlaybackDevices, register_playback_devices
from music_web.playlist.playlists import PlaylistStore
from music_web.wiring.app_errors import ApiError
from test_playback_devices import Clock, OTHER, PC, PHONE


def song(number, title, channel, album='', genre='Pop'):
    return dict(id=f'song{number:07}', title=title, channel=channel, library_album=album, genre=genre, duration=200)


SONGS = [song(1, 'First Light', 'North Atlas', 'Evening Signals', 'Rock'), song(2, 'Last Light', 'North Atlas', 'Evening Signals', 'Rock'),
         song(3, 'Middle Light', 'North Atlas', 'Evening Signals', 'Rock'), song(4, 'First Light', 'North Atlas', 'Evening Signals', 'Rock'),
         song(5, 'Hello', 'Ann Lee'), song(6, 'Hello', 'Bo Kim'), dict(song(7, 'Half There', 'Bo Kim'), preparing=True)]
IDS = [row['id'] for row in SONGS]
ONLINE = [dict(id='livestream1', title='Live radio', channel='Radio', duration=None),
          dict(id='youtubesong', title='Cloud Nine (Official Video)', channel='Ada Moon', duration=201)]


class Playing(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.clock, self.user, self.songs, self.events = Clock(), 'me', list(SONGS), []
        self.devices = PlaybackDevices(self.clock)
        self.store = PlaylistStore(directory.name)
        self.album = Mock(side_effect=ValueError('not known'))
        self.profiles = SimpleNamespace(list=lambda: [dict(id='me'), dict(id='you')], preferences=lambda user: {})
        history = SimpleNamespace(events=lambda user: self.events, utc=lambda: play_by_name_now, timestamp=lambda value: value)
        app = Flask(__name__)
        app.intake = SimpleNamespace(cmd_search=Mock(return_value=dict(results=[])))
        self.search = app.intake.cmd_search
        app.before_request(lambda: setattr(g, 'user', self.user))
        app.errorhandler(ApiError)(lambda error: (jsonify(error=error.message), error.code))
        self.allowed = Mock(return_value=True)
        body = lambda limit: request.get_json()
        register_playback_devices(app, body, self.devices)
        play_by_name.register(app, body, self.allowed, self.devices, lambda: self.songs, lambda: None, self.store, RLock(), history, self.profiles, self.album)
        self.client = app.test_client()

    def open(self, device, name, playing=False, track=None, user='me', **info):
        return self.devices.report(user, device, dict(name=name, kind='windows', epoch=self.devices.active.get(user, {}).get('epoch', 0), **info), playing, track, 0)

    def play(self, status=202, headers=None, **data):
        answer = self.client.post('/api/playback/play', json=data, headers=headers)
        self.assertEqual(answer.status_code, status, answer.json)
        return answer.json

    def sent(self, device=PC, name='Laptop'):
        """What the device collects with its next check-in."""
        command = self.open(device, name)[0]
        self.assertIsNotNone(command, 'nothing was sent')
        return command

    def test_the_songs_of_an_artist_reach_the_device_as_a_mix(self):
        self.open(PC, 'Laptop')
        answer = self.play(query='north atlas')
        self.assertEqual((answer['device'], answer['message']), (dict(id=PC, name='Laptop'), 'Playing North Atlas on Laptop.'))
        self.assertEqual({key: answer['playing'][key] for key in ('type', 'name', 'songs')}, dict(type='artist', name='North Atlas', songs=4))
        command = self.sent()
        self.assertEqual((command['action'], command['asked'], command['playing'], command['from_name']), ('play', True, True, ''))
        resume = command['resume']
        self.assertEqual(len(resume['track_ids']), 3, 'a song saved twice plays once')
        self.assertEqual((resume['index'], resume['position'], resume.get('shuffle')), (0, 0, None), 'the shuffle setting of the device stays')
        self.assertIn(dict(id=IDS[1], title='Last Light', channel='North Atlas'), resume['songs'])
        self.assertEqual(self.client.get(f"/api/playback/handoff/{answer['id']}").json, dict(state='pending', target=PC))

    def test_it_counts_as_started_when_the_device_plays_it_and_pauses_the_one_before(self):
        track = dict(id=IDS[4], title='Hello', channel='Ann Lee')
        self.open(PHONE, 'Phone', True, track, activation=1, sequence=1, local_play=True)
        self.open(PC, 'Laptop')
        sent = self.play(query='hello by bo kim', device='Laptop')
        command = self.sent()
        self.assertIsNone(self.open(PHONE, 'Phone', True, track, activation=1, sequence=2)[0], 'the phone plays on until the laptop has started')
        self.assertEqual(self.open(PC, 'Laptop', True, dict(id=IDS[5], title='Hello', channel='Bo Kim'), acks=[command['id']], status='playing')[0], None)
        self.assertEqual(self.client.get(f"/api/playback/handoff/{sent['id']}").json['state'], 'ready')
        self.assertEqual([row['name'] for row in self.devices.list('me') if row['active']], ['Laptop'])
        paused = self.open(PHONE, 'Phone', True, track, activation=1, sequence=3)[0]
        self.assertEqual((paused['action'], paused['device_id']), ('pause', PC))

    def test_an_album_plays_in_its_own_order_and_once_each(self):
        self.open(PC, 'Laptop')
        rows = [dict(title=title, artist='North Atlas', duration=200, spotify_uri=f'deezer:{number}')
                for number, title in enumerate(('First Light', 'Middle Light', 'Not Here', 'Last Light'))]
        self.album.side_effect = None
        self.album.return_value = dict(tracks=rows)
        self.play(query='evening signals')
        self.assertEqual(self.sent()['resume']['track_ids'], [IDS[0], IDS[2], IDS[1]])
        self.album.assert_called_once_with('Evening Signals', 'North Atlas')

    def test_an_album_does_not_wait_long_for_its_order(self):
        self.open(PC, 'Laptop')
        self.album.side_effect = lambda *_: time.sleep(1)
        with patch.object(play_by_name, 'ORDER_SECONDS', .05):
            started = time.perf_counter()
            self.play(query='the album evening signals')
        self.assertLess(time.perf_counter() - started, .8)
        self.assertEqual(self.sent()['resume']['track_ids'], IDS[:3])

    def test_playlists_keep_their_order_and_only_visible_ones_are_found(self):
        def save(owner, pid, name, rows, **more):
            self.store.save(owner, dict(id=pid, name=name, revision=1, tracks=[dict(title='x', artist='y', spotify_uri='', source_id=IDS[row], state='saved') for row in rows], **more))
        save('me', 'a' * 22, 'Slow evenings', (5, 0, 4))
        save('you', 'b' * 22, 'Road trip', (2, 1), shared=True)
        save('you', 'c' * 22, 'Secret list', (2, 1))
        save('me', 'd' * 22, 'Hidden album', (2, 1), album_view=True)
        self.open(PC, 'Laptop')
        self.play(query='slow evenings')
        self.assertEqual(self.sent()['resume']['track_ids'], [IDS[5], IDS[0], IDS[4]])
        self.play(query='playlist road trip')
        self.assertEqual(self.sent()['resume']['track_ids'], [IDS[2], IDS[1]])
        self.play(query='slow evenings', shuffle=True)
        shuffled = self.sent()['resume']
        self.assertEqual((sorted(shuffled['track_ids']), shuffled['shuffle']), (sorted([IDS[5], IDS[0], IDS[4]]), True))
        self.assertEqual([row['name'] for row in self.client.get('/api/playback/find?type=playlist').json['results']], ['Road trip', 'Slow evenings'])
        for hidden in ('secret list', 'hidden album'): self.play(404, query=hidden, type='playlist')

    def test_a_result_can_be_played_by_its_id(self):
        self.open(PC, 'Laptop')
        found = self.client.get('/api/playback/find?q=ignored&query=hello&type=track').json['results']
        self.assertEqual([(row['id'], row['artist'], row['cover']) for row in found],
                         [('song:' + IDS[4], 'Ann Lee', '/api/artwork/' + IDS[4]), ('song:' + IDS[5], 'Bo Kim', '/api/artwork/' + IDS[5])])
        self.play(id=found[1]['id'])
        self.assertEqual(self.sent()['resume']['track_ids'], [IDS[5]])
        self.assertEqual(self.play(404, id='song:songgone000')['error'], 'This music is no longer there. Search for it again.')

    def test_what_the_library_lacks_comes_from_youtube(self):
        self.open(PC, 'Laptop')
        self.search.return_value = dict(results=ONLINE)
        self.assertEqual(self.play(query='play cloud nine by ada moon'.removeprefix('play '))['message'], 'Playing Cloud Nine by Ada Moon on Laptop.')
        self.assertEqual(self.search.call_args.args[0].query, 'cloud nine by ada moon')
        resume = self.sent()['resume']
        self.assertEqual((resume['track_ids'], resume['songs']), (['youtubesong'], [dict(id='youtubesong', title='Cloud Nine', channel='Ada Moon')]))
        self.assertEqual(self.client.get('/api/playback/find?query=cloud nine').json['results'][0]['id'], 'song:youtubesong')
        self.play(id='song:youtubesong')
        self.search.side_effect = RuntimeError('offline')
        self.assertIn('YouTube did not answer', self.play(503, query='something new')['error'])
        self.search.reset_mock(side_effect=True)
        self.play(404, query='something new', type='playlist')
        self.search.assert_not_called()
        self.search.return_value = dict(results=[])
        self.assertEqual(self.play(404, query='something new')['error'], 'Nothing was found for something new.')

    def test_the_device_is_the_named_one_the_one_that_plays_or_the_only_one(self):
        self.assertEqual(self.play(409, query='hello')['error'], 'Open FamilyHub on a device first.')
        self.open(PC, 'Kitchen-PC')
        self.assertEqual(self.play(query='hello')['device']['name'], 'Kitchen-PC')
        self.open(PHONE, 'Phone')
        self.assertEqual(self.play(409, query='hello')['error'], 'Say which device to use: Kitchen-PC, Phone.')
        for name in ('kitchen pc', 'the kitchen', 'Kitchen-PC', PC): self.assertEqual(self.play(query='hello', device=name)['device']['id'], PC, name)
        self.assertEqual(self.play(409, query='hello', device='bedroom')['error'], 'FamilyHub is not open on bedroom. It is open on: Kitchen-PC, Phone.')
        self.open(PHONE, 'Phone', True, dict(id=IDS[4], title='Hello', channel='Ann Lee'), activation=1, sequence=1, local_play=True)
        self.assertEqual(self.play(query='hello')['device']['name'], 'Phone')
        self.open(OTHER, 'Tablet', user='you')
        self.assertIn('Phone', self.play(409, query='hello', device='Tablet')['error'])

    def test_an_app_that_was_opened_again_is_one_device(self):
        self.open(PC, 'Laptop')
        self.clock.now = 10
        self.open(OTHER, 'Laptop')
        self.assertEqual(self.play(query='hello')['device']['id'], OTHER)
        self.assertEqual(self.play(query='hello', device='laptop')['device']['id'], OTHER)

    def test_a_wish_without_a_name_goes_on_or_starts_the_daily_mix(self):
        self.open(PC, 'Laptop')
        started = self.play(query='some music')
        self.assertEqual(started['message'], 'Playing Daily mix on Laptop.')
        self.assertEqual(len(self.sent()['resume']['track_ids']), 5)
        self.open(PC, 'Laptop', False, dict(id=IDS[4], title='Hello', channel='Ann Lee'), status='paused')
        for query in ('', 'music', 'zenét'):
            self.assertEqual(self.play(query=query, headers={'Accept-Language': 'hu-HU,hu;q=0.9,en;q=0.8'})['message'], 'Folytatódik a zene itt: Laptop.')
        self.assertIn('play', [press['action'] for press in self.open(PC, 'Laptop', False, dict(id=IDS[4], title='Hello', channel='Ann Lee'), status='paused')[1]])
        self.songs.clear()
        self.open(PHONE, 'Phone')
        self.assertEqual(self.play(404, device='phone')['error'], 'There is no music in the library yet.')

    def test_the_daily_mix_has_a_name_and_an_id(self):
        self.open(PC, 'Laptop')
        for query in ('daily mix', 'My daily mix', 'a napi mixet', 'napi válogatást', 'some music', 'valami zenét'):
            rows = self.client.get('/api/playback/find', query_string=dict(query=query)).json['results']
            self.assertEqual([(row['id'], row['type'], row['name'], row['songs']) for row in rows], [('playlist:daily', 'playlist', 'Daily mix', 5)], query)
        self.assertEqual(self.play(id='playlist:daily', headers={'Accept-Language': 'hu'})['message'], 'Napi mix indul itt: Laptop.')
        self.assertEqual(len(self.sent()['resume']['track_ids']), 5)
        self.search.assert_not_called()
        self.store.save('me', dict(id='e' * 22, name='Daily mix', revision=1, tracks=[dict(title='x', artist='y', spotify_uri='', source_id=IDS[1], state='saved')]))
        self.play(query='daily mix')
        self.assertEqual(self.sent()['resume']['track_ids'], [IDS[1]], "a person's own playlist with that name")

    def test_answers_come_in_the_language_of_the_request(self):
        self.open(PC, 'Laptop')
        hungarian = {'Accept-Language': 'hu-HU'}
        self.assertEqual(self.play(query='hello', artist='ann lee', headers=hungarian)['message'], 'Ann Lee: Hello indul itt: Laptop.')
        self.assertEqual(self.play(404, query='nincs ilyen', headers=hungarian)['error'], 'Nincs találat erre: nincs ilyen.')
        for texts in play_by_name.TEXTS.values(): self.assertEqual(texts[0].count('{'), texts[1].count('{'))

    def test_a_volume_set_just_before_reaches_the_device_too(self):
        self.open(PC, 'Laptop', accepts=['volume'])
        self.devices.control('me', PHONE, PC, 'volume', value=.3)
        self.devices.control('me', PHONE, PC, 'next')
        self.play(query='hello')
        command, controls, _ = self.open(PC, 'Laptop', accepts=['volume'])
        self.assertEqual((command['action'], [(press['action'], press['value']) for press in controls]), ('play', [('volume', .3)]))

    def test_a_device_that_listens_along_is_left_alone_and_a_host_may_start_music(self):
        self.open(PC, 'Laptop', following_host=True)
        self.assertEqual(self.play(409, query='hello')['error'], 'Leave Listen Together first.')

    def test_requests_are_checked(self):
        self.open(PC, 'Laptop')
        for data in (dict(query='x' * 201), dict(query=7), dict(query='hello', type='film'), dict(query='hello', shuffle='yes'), dict(query='hello', device=[PC])):
            self.play(400, **data)
        self.allowed.return_value = False
        self.play(429, query='hello')
        self.assertEqual(self.client.get('/api/playback/find?query=hello').status_code, 429)


from datetime import datetime, timezone
play_by_name_now = datetime(2026, 12, 31, 12, tzinfo=timezone.utc)

if __name__ == '__main__': unittest.main()
