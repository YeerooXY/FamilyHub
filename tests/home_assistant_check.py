"""Checks custom_components/familyhub_server in a real Home Assistant, against the server's own code for devices, keys and music by name.

Home Assistant runs on Linux (WSL will do). In an own virtual environment:

    pip install homeassistant home-assistant-frontend hassil home-assistant-intents flask flask-wtf waitress
    python tests/home_assistant_check.py

`--stay` leaves both running afterwards, to look at the screens in a browser. The versions of the three home-assistant packages belong
together; Home Assistant's own manifest files (frontend, conversation) name them.
"""
import argparse
import asyncio
import importlib.metadata
import json
import secrets
import shutil
import socket
import sys
import tempfile
import time
from pathlib import Path

import aiohttp

ROOT = Path(__file__).resolve().parents[1]
VERSION = tuple(map(int, importlib.metadata.version('homeassistant').split('.')[:2]))
CONFIG = """
homeassistant:
  name: Check
http:
  server_host: 127.0.0.1
  server_port: {port}
frontend:
config:
conversation:
logger:
  default: warning
  logs:
    custom_components.familyhub_server: info
"""


def free_port():
    with socket.socket() as probe:
        probe.bind(('127.0.0.1', 0))
        return probe.getsockname()[1]


async def until(what, check, seconds=12):
    """Waits for `check` to answer something true, and returns it."""
    end = time.monotonic() + seconds
    while True:
        value = check()
        if asyncio.iscoroutine(value): value = await value
        if value: return value
        if time.monotonic() > end: raise AssertionError(f'{what}: not within {seconds} s')
        await asyncio.sleep(.1)


def equal(got, wanted, what=''):
    if got != wanted: raise AssertionError(f'{what}\n  got    {got!r}\n  wanted {wanted!r}')


class App:
    """FamilyHub on one device: checks in, carries out what arrives, and says so."""
    opened = []

    def __init__(self, web, server, name, kind='windows', person='fixture', accepts=('volume', 'shuffle', 'repeat', 'stop')):
        self.web, self.server, self.name, self.kind, self.person, self.accepts = web, server, name, kind, person, list(accepts)
        self.volume = .5 if 'volume' in accepts else None
        self.queue, self.playing, self.position, self.at = None, False, 0, time.monotonic()
        self.epoch = self.sequence = self.rev = 0
        self.acks, self.presses, self.task = [], [], None

    def open(self):
        self.id = secrets.token_hex(16)
        self.task = asyncio.create_task(self._run())
        self.opened.append(self.task)
        return self

    def close(self): self.task.cancel()

    def place(self): return self.position + (time.monotonic() - self.at if self.playing else 0)

    def move(self, position, playing=None):
        self.position, self.at = position, time.monotonic()
        if playing is not None: self.playing = playing

    def track(self):
        if not self.queue: return None
        at = self.queue['track_ids'][self.queue['index']]
        return next(dict(id=song['id'], title=song['title'], channel=song['channel']) for song in self.queue['songs'] if song['id'] == at)

    async def _run(self):
        while True:
            self.sequence += 1
            playing, acks = self.playing, self.acks
            local, self.local = getattr(self, 'local', False), False
            info = dict(name=self.name, kind=self.kind, sequence=self.sequence, accepts=self.accepts, can_queue=True, **({} if self.volume is None else dict(volume=self.volume)))
            body = dict(device_id=self.id, playing=playing, status='playing' if playing else 'paused', track=self.track(), position=self.place(), duration=203 if self.queue else None,
                        epoch=self.epoch, local_play=local, acks=acks, queue=self.queue or dict(track_ids=[], index=-1), queue_rev=self.rev, device_info=info)
            async with self.web.post(self.server + '/api/playback/activity', json=body, headers={'X-Person': self.person}) as answer:
                if answer.status != 200: raise RuntimeError(await answer.text())
                data = await answer.json()
            self.epoch, self.acks = data['epoch'], []
            if command := data['command']: self._obey(command)
            for press in data['controls']: self._press(press)
            await asyncio.sleep(.2)

    def _obey(self, command):
        self.acks.append(command['id'])
        if command['action'] == 'pause':
            self.move(self.place(), False)
            return
        resume = command['resume']
        self.queue = dict(track_ids=resume['track_ids'], index=resume['index'], songs=resume['songs'], shuffle=resume.get('shuffle', False), repeat_mode='off')
        self.rev += 1
        self.move(resume['position'], command['playing'])

    def _press(self, press):
        action, value = press['action'], press.get('value')
        self.presses.append((action, press['position'] if action == 'seek' else value))
        if action in ('play', 'pause', 'stop'): self.move(self.place(), action == 'play')
        elif action == 'seek': self.move(press['position'])
        elif action == 'volume': self.volume = value
        elif action in ('shuffle', 'repeat'):
            self.queue = {**self.queue, 'repeat_mode' if action == 'repeat' else 'shuffle': value}
            self.rev += 1
        elif action in ('next', 'previous'):
            self.queue = {**self.queue, 'index': max(0, self.queue['index'] + (1 if action == 'next' else -1))}
            self.rev += 1
            self.move(0)


class Home:
    """A Home Assistant with the integration, spoken to the way its own web page does."""

    def __init__(self, web, folder, port): self.web, self.folder, self.address, self.number = web, folder, f'http://127.0.0.1:{port}', 0

    async def sign_in(self):
        client = self.address + '/'
        async with self.web.post(self.address + '/api/onboarding/users', json=dict(client_id=client, name='Check', username='check', password='check-check', language='en')) as answer:
            code = (await answer.json())['auth_code']
        async with self.web.post(self.address + '/auth/token', data=dict(grant_type='authorization_code', code=code, client_id=client)) as answer:
            self.headers = {'Authorization': 'Bearer ' + (await answer.json())['access_token']}
        for step, body in (('core_config', {}), ('analytics', {}), ('integration', dict(client_id=client, redirect_uri=client))): await self.post('/api/onboarding/' + step, body)
        self.socket = await self.web.ws_connect(self.address + '/api/websocket', max_msg_size=0)
        await self.socket.receive_json()
        await self.socket.send_json(dict(type='auth', access_token=self.headers['Authorization'][7:]))
        equal((await self.socket.receive_json())['type'], 'auth_ok')

    async def request(self, method, path, body=None):
        async with self.web.request(method, self.address + path, json=body, headers=self.headers) as answer:
            text = await answer.text()
            return answer.status, json.loads(text) if text.startswith(('{', '[')) else text

    async def post(self, path, body): return (await self.request('POST', path, body))[1]

    async def say(self, kind, **values):
        """A command over the web socket: (it worked, the result or the words of the error)."""
        self.number += 1
        await self.socket.send_json(dict(id=self.number, type=kind, **values))
        while (answer := await self.socket.receive_json())['id'] != self.number: pass
        return answer['success'], answer['result'] if answer['success'] else answer['error']['message']

    async def state(self, entity):
        status, row = await self.request('GET', '/api/states/' + entity)
        return row if status == 200 else None

    async def shows(self, entity, state=None, seconds=12, **wanted):
        """Waits until the player shows this."""
        last = None

        async def look():
            nonlocal last
            last = await self.state(entity)
            return last and (state is None or last['state'] == state) and all(last['attributes'].get(key) == value for key, value in wanted.items()) and last
        try: return await until(f'{entity} {state} {wanted}', look, seconds)
        except AssertionError as error: raise AssertionError(f'{error}\n  shows {last}') from None

    async def call(self, service, entity, **values):
        """A service of the media player: None, or the words of the error."""
        worked, answer = await self.say('call_service', domain='media_player', service=service, service_data=values, target=dict(entity_id=entity))
        return None if worked else answer

    async def ask(self, text, language='en'):
        """A sentence for the voice assistant: whether it understood, and what it says."""
        answer = (await self.post('/api/conversation/process', dict(text=text, language=language)))['response']
        return answer['response_type'], answer['speech']['plain']['speech']

    async def flow(self, **start): return await self.post('/api/config/config_entries/flow', dict(handler='familyhub_server', **start))

    async def fill(self, flow, **values): return await self.post('/api/config/config_entries/flow/' + flow['flow_id'], values)


async def voice(home):
    """Sentences of Home Assistant's own assistant. English ones exist since 2025.9, Hungarian ones since 2026.3."""
    equal(await home.ask('play north atlas on desk pc'), ('action_done', 'Playing media'))
    await home.shows('media_player.desk_pc', 'playing', media_artist='North Atlas')
    equal((await home.ask('play the album night windows on pixel 9'))[0], 'action_done')
    await home.shows('media_player.pixel_9', 'playing', media_artist='Glass Harbor')
    await home.shows('media_player.desk_pc', 'paused')
    equal((await home.ask('play some music on desk pc'))[0], 'action_done')
    await home.shows('media_player.desk_pc', 'playing')
    equal((await home.ask('play sunday cooking on desk pc'))[0], 'action_done')
    await home.shows('media_player.desk_pc', 'playing', media_title='Northbound', media_artist='Silver Current')
    equal(await home.ask('play the podcast sunday cooking on desk pc'), ('error', (await home.ask('play the podcast nothing at all on desk pc'))[1]), 'no podcasts here')
    equal((await home.ask('set desk pc volume to 30%'))[0], 'action_done')
    await home.shows('media_player.desk_pc', volume_level=.3)
    equal((await home.ask('next track on desk pc'))[0], 'action_done')
    await home.shows('media_player.desk_pc', 'playing', media_title='First Light')
    equal((await home.ask('pause desk pc'))[0], 'action_done')
    await home.shows('media_player.desk_pc', 'paused')

    # A name of its own, as docs/HOME_ASSISTANT.md advises, and the sentences that stand there.
    device = next(row['id'] for row in (await home.say('config/device_registry/list'))[1] if row['name'] == 'Desk PC')
    async def rename(name): equal((await home.say('config/device_registry/update', device_id=device, name_by_user=name))[0], True)
    await rename('Kitchen PC')
    await home.shows('media_player.desk_pc', friendly_name='Kitchen PC')
    equal((await home.ask('play june echo on kitchen pc'))[0], 'action_done')
    await home.shows('media_player.desk_pc', 'playing', media_artist='June Echo')
    if VERSION >= (2026, 3):
        await rename('Konyhai gép')
        await home.shows('media_player.desk_pc', friendly_name='Konyhai gép')
        for text, state, shown in (('Játszd le a következőt North Atlas a konyhai gépen', 'playing', dict(media_artist='North Atlas')), ('Játszd le a következőt Night Windows a konyhai gép eszközre', 'playing', dict(media_artist='Glass Harbor')),
                                   ('Játszd le a következőt Sunday Cooking a konyhai gépen', 'playing', dict(media_title='Northbound')), ('Konyhai gép következő szám', 'playing', dict(media_title='First Light')),
                                   ('Állítsd a konyhai gép hangerejét 40%-ra', 'playing', dict(volume_level=.4)), ('Állítsd meg a konyhai gépet', 'paused', {}), ('Játszd le a következőt napi mix a konyhai gépen', 'playing', {})):
            equal((await home.ask(text, 'hu'))[0], 'action_done', text)
            await home.shows('media_player.desk_pc', state, **shown)
    await rename(None)


async def check(home, web, server, say):
    async def make_key(person, name):
        async with web.post(server + '/api/access-keys', json=dict(name=name), headers={'X-Person': person}) as answer:
            data = await answer.json()
            return data['key'], next(row['id'] for row in data['keys'] if row['name'] == name)

    key, _ = await make_key('fixture', 'Home Assistant')
    other, _ = await make_key('member', 'Home Assistant')
    pc = App(web, server, 'Desk PC').open()
    App(web, server, 'Pixel 9', 'android', accepts=('shuffle', 'repeat', 'stop')).open()
    App(web, server, 'Attic', person='member').open()

    say('the form')
    flow = await home.flow()
    equal((flow['step_id'], [row['name'] for row in flow['data_schema']]), ('user', ['url', 'api_key']))
    for url, value, errors in (('two words', key, dict(url='invalid_address')), (f'http://127.0.0.1:{free_port()}', key, dict(base='cannot_connect')),
                               (home.address, key, dict(base='cannot_connect')), (server, 'fhk_' + 'A' * 43, dict(api_key='invalid_key')), (server, 'nonsense', dict(api_key='invalid_key'))):
        equal((await home.fill(flow, url=url, api_key=value))['errors'], errors, url)
    made = await home.fill(flow, url=f' {server}/settings ', api_key=f' {key}\n')
    equal((made['type'], made['title']), ('create_entry', 'June'), str(made))
    entry = made['result']['entry_id']
    again = await home.flow()
    equal((await home.fill(again, url=server, api_key=key))['reason'], 'already_configured')

    say('the devices of this person')
    row = await home.shows('media_player.desk_pc', 'idle', volume_level=.5, is_volume_muted=False, friendly_name='Desk PC')
    features = row['attributes']['supported_features']
    row = await home.shows('media_player.pixel_9', 'idle')
    equal(features & ~row['attributes']['supported_features'], 4 | 8, 'a phone keeps its volume to itself')
    equal(await home.state('media_player.attic'), None, 'the device of somebody else')
    devices = (await home.say('config/device_registry/list'))[1]
    equal(sorted((row['name'], row['manufacturer'], row['model']) for row in devices if row['manufacturer'] == 'FamilyHub'), [('Desk PC', 'FamilyHub', 'Windows PC'), ('Pixel 9', 'FamilyHub', 'Android')])

    equal(await home.call('play_media', 'media_player.desk_pc', media_content_type='artist', media_content_id='north atlas'), None)
    row = await home.shows('media_player.desk_pc', 'playing', media_artist='North Atlas', media_duration=203, media_content_type='music')
    async with web.get(home.address + row['attributes']['entity_picture']) as answer: equal((answer.status, answer.content_type), (200, 'image/svg+xml'), 'the cover')
    if VERSION >= (2025, 9):
        say('the voice assistant')
        await voice(home)

    say('presses')
    pc.presses.clear()
    for service, values, press in (('media_pause', {}, ('pause', None)), ('media_play', {}, ('play', None)), ('media_seek', dict(seek_position=60), ('seek', 60)), ('volume_set', dict(volume_level=.42), ('volume', .42)),
                                   ('volume_up', {}, ('volume', .52)), ('volume_mute', dict(is_volume_muted=True), ('volume', 0)), ('volume_mute', dict(is_volume_muted=False), ('volume', .52)),
                                   ('shuffle_set', dict(shuffle=True), ('shuffle', True)), ('repeat_set', dict(repeat='one'), ('repeat', 'one')), ('media_next_track', {}, ('next', None)),
                                   ('media_previous_track', {}, ('previous', None)), ('media_stop', {}, ('stop', None))):
        equal(await home.call(service, 'media_player.desk_pc', **values), None, service)
        shown = await home.state('media_player.desk_pc')
        try: await until(service, lambda: pc.presses[-1:] == [press], 3)
        except AssertionError as error: raise AssertionError(f'{error}\n  arrived {pc.presses}\n  wanted {press}\n  shows {shown}') from None
        wanted = dict(media_pause=('state', 'paused'), media_play=('state', 'playing'), media_seek=('media_position', 60), volume_set=('volume_level', .42), shuffle_set=('shuffle', True), repeat_set=('repeat', 'one')).get(service)
        if wanted: equal(shown['state'] if wanted[0] == 'state' else shown['attributes'][wanted[0]], wanted[1], f'{service} shows at once')
    await home.shows('media_player.desk_pc', 'paused', volume_level=.52, shuffle=True, repeat='one')

    say('a song that plays writes no new state')
    equal(await home.call('media_play', 'media_player.desk_pc'), None)
    await asyncio.sleep(3)
    before = await home.state('media_player.desk_pc')
    await asyncio.sleep(11)
    after = await home.state('media_player.desk_pc')
    changed = {name: (before['attributes'].get(name), value) for name, value in after['attributes'].items() if before['attributes'].get(name) != value}
    equal((after['last_updated'], after['state'], changed), (before['last_updated'], 'playing', {}))

    say('music by name and by id')
    for values, title in ((dict(media_content_type='track', media_content_id='afterglow'), 'Afterglow'), (dict(media_content_type='playlist', media_content_id='sunday cooking'), 'Northbound'),
                          (dict(media_content_type='music', media_content_id='song:00000000041'), 'Passing Clouds')):
        equal(await home.call('play_media', 'media_player.desk_pc', **values), None)
        await home.shows('media_player.desk_pc', 'playing', media_title=title)
    equal(await home.call('play_media', 'media_player.desk_pc', media_content_type='music', media_content_id='zzz zzz'), 'Nothing was found for zzz zzz.')
    for values in (dict(media_content_type='music', media_content_id='https://example.test/a.mp3'), dict(media_content_type='music', media_content_id='media-source://tts/x')):
        equal(await home.call('play_media', 'media_player.desk_pc', **values), 'Validation error: FamilyHub plays its own music only. Give the name of a song, an artist, an album, a playlist or a genre')
    equal(await home.call('play_media', 'media_player.desk_pc', media_content_type='music', media_content_id='x', enqueue='add'), 'Validation error: FamilyHub cannot add music to the end of the list from here. Play it instead')

    say('the media browser')
    async def browse(**where): return (await home.say('media_player/browse_media', entity_id='media_player.desk_pc', **where))[1]
    root = await browse()
    equal([(row['title'], row['can_play'], row['can_expand']) for row in root['children']],
          [('Daily mix', True, False), ('Playlists', False, True), ('Artists', False, True), ('Albums', False, True), ('Genres', False, True)])
    artists = await browse(**{name: root['children'][2][name] for name in ('media_content_type', 'media_content_id')})
    equal([row['title'] for row in artists['children']], ['Glass Harbor', 'June Echo', 'North Atlas', 'Silver Current'])
    async with web.get(home.address + artists['children'][0]['thumbnail']) as answer: equal((answer.status, answer.content_type), (200, 'image/svg+xml'), 'a picture in the browser')
    albums = await browse(media_content_type='album', media_content_id='all:album')
    equal(albums['children'][0]['title'], 'All Along the Water – North Atlas')
    for row, artist in ((root['children'][0], None), (artists['children'][1], 'June Echo'), (albums['children'][0], 'North Atlas')):
        equal(await home.call('play_media', 'media_player.desk_pc', media_content_type=row['media_content_type'], media_content_id=row['media_content_id']), None, row['title'])
        await until(row['title'], lambda: pc.playing and (artist is None or pc.track()['channel'] == artist))
    async def search(text, **more): return [(row['title'], row['media_class']) for row in (await home.say('media_player/search_media', entity_id='media_player.desk_pc', search_query=text, **more))[1]['result']]
    equal((await search('afterglow'))[0], ('Afterglow – June Echo', 'track'))
    equal(await search('light', media_filter_classes=['artist', 'album']), [])
    equal({kind for _, kind in await search('light')}, {'track'})
    equal(await search('north', media_content_type='artist', media_content_id='all:artist'), [('North Atlas', 'artist')])

    say('two devices with one name are one player that keeps still')
    twins = [App(web, server, 'iPhone', 'iphone', accepts=()).open() for _ in range(2)]
    await home.shows('media_player.iphone', 'idle')
    equal(await home.state('media_player.iphone_2'), None)
    equal(await home.call('play_media', 'media_player.iphone', media_content_type='artist', media_content_id='june echo'), None)
    await home.shows('media_player.iphone', 'playing', media_artist='June Echo')
    seen = set()
    for _ in range(70):
        seen.add((await home.state('media_player.iphone'))['state'])
        await asyncio.sleep(.1)
    equal(seen, {'playing'})

    say('closed and opened again')
    async def remove(name):
        device = next(row['id'] for row in (await home.say('config/device_registry/list'))[1] if row['name'] == name)
        return (await home.say('config/device_registry/remove_config_entry', device_id=device, config_entry_id=entry))[0]
    equal(await remove('iPhone'), False, 'FamilyHub is open on it')
    for app in (*twins, pc): app.close()
    await home.shows('media_player.desk_pc', 'unavailable', 25)
    await home.shows('media_player.iphone', 'unavailable', 5)
    equal(await remove('iPhone'), True)
    equal(await home.state('media_player.iphone'), None)
    pc.open()
    await home.shows('media_player.desk_pc', 'paused', 20)
    equal(await home.call('media_play', 'media_player.desk_pc'), None)
    await until('the press reaches the new start of the app', lambda: pc.playing, 3)

    say('the server goes away and comes back')
    async with web.post(server + '/fixture/state/away/on'): pass
    await home.shows('media_player.desk_pc', 'unavailable', 12)
    async with web.post(server + '/fixture/state/away/off'): pass
    await home.shows('media_player.desk_pc', 'playing', 20)

    say('a removed key')
    async with web.get(server + '/api/access-keys', headers={'X-Person': 'fixture'}) as answer: identifier = (await answer.json())['keys'][0]['id']
    async with web.delete(server + '/api/access-keys/' + identifier, headers={'X-Person': 'fixture'}): pass
    async def asked(): return next((row for row in (await home.say('config_entries/flow/progress'))[1] if row['handler'] == 'familyhub_server'), None)
    flow = await until('Home Assistant asks for a new key', asked, 15)
    equal((flow['context']['source'], flow['step_id']), ('reauth', 'reauth_confirm'))
    equal((await home.fill(flow, api_key=other))['errors'], dict(api_key='other_person'))
    fresh, _ = await make_key('fixture', 'Home Assistant 2')
    equal((await home.fill(flow, api_key=fresh))['reason'], 'reauth_successful')
    await home.shows('media_player.desk_pc', 'playing', 15)

    say('another person, another connection')
    flow = await home.flow()
    equal((await home.fill(flow, url=server.removeprefix('http://'), api_key=other))['errors'], dict(base='cannot_connect'), 'without http:// it is https')
    equal((await home.fill(flow, url=server, api_key=other))['title'], 'Bo')
    await home.shows('media_player.attic', 'idle')
    flow = await home.flow(entry_id=entry)
    equal(flow['step_id'], 'reconfigure')
    equal((await home.fill(flow, url=server, api_key=other))['errors'], dict(api_key='other_person'))
    equal((await home.fill(flow, url=server, api_key=fresh))['reason'], 'reconfigure_successful')
    await home.shows('media_player.desk_pc', 'playing', 15)

    say('in Hungarian')
    equal((await home.say('config/core/update', language='hu'))[0], True)
    await home.post(f'/api/config/config_entries/entry/{entry}/reload', {})
    await home.shows('media_player.desk_pc', 'playing')
    equal([row['title'] for row in (await browse())['children']], ['Napi mix', 'Lejátszási listák', 'Előadók', 'Albumok', 'Műfajok'])
    equal(await home.call('play_media', 'media_player.desk_pc', media_content_type='music', media_content_id='zzz zzz'), 'Nincs találat erre: zzz zzz.')
    for category, name, text in (('exceptions', 'exceptions.no_answer.message', 'A FamilyHub nem válaszol.'), ('config', 'config.step.user.title', 'FamilyHub csatlakoztatása')):
        texts = (await home.say('frontend/get_translations', language='hu', category=category, integration=['familyhub_server']))[1]['resources']
        equal(texts['component.familyhub_server.' + name], text)
    equal((await home.say('config/core/update', language='en'))[0], True)


async def main():
    options = argparse.ArgumentParser()
    options.add_argument('--stay', action='store_true', help='leave Home Assistant and the test server running')
    options.add_argument('--port', type=int, default=0)
    options = options.parse_args()
    port, server_port = options.port or free_port(), free_port()
    folder = Path(tempfile.mkdtemp(prefix='familyhub-ha-'))
    (folder / 'configuration.yaml').write_text(CONFIG.format(port=port))
    shutil.copytree(ROOT / 'custom_components', folder / 'custom_components', ignore=shutil.ignore_patterns('__pycache__'))
    server = await asyncio.create_subprocess_exec(sys.executable, '-B', str(ROOT / 'tests/support/playback_server.py'), str(server_port), stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
    hass = await asyncio.create_subprocess_exec(sys.executable, '-m', 'homeassistant', '--config', str(folder), '--skip-pip', stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
    began = time.monotonic()

    def say(what): print(f'{time.monotonic() - began:5.1f} s  {what}', flush=True)
    try:
        async with aiohttp.ClientSession(cookie_jar=aiohttp.DummyCookieJar()) as web:
            async def answers(url):
                try:
                    async with web.get(url) as answer: return answer.status < 500
                except aiohttp.ClientError: return False
            await until('the test server', lambda: answers(f'http://127.0.0.1:{server_port}/fixture/log'), 60)
            await until('Home Assistant', lambda: answers(f'http://127.0.0.1:{port}/api/onboarding'), 120)
            home = Home(web, folder, port)
            await home.sign_in()
            say('Home Assistant runs')
            await check(home, web, f'http://127.0.0.1:{server_port}', say)
            say('the log')
            for line in (folder / 'home-assistant.log').read_text(encoding='utf-8').splitlines():
                # "Invalid domain" is Home Assistant's own: after a change of language it looks for the texts of "familyhub_server.media_player".
                if 'familyhub' in line.lower() and ' INFO ' not in line and 'Invalid domain' not in line: print('   ', line[:220])
            print('PASS', flush=True)
            if options.stay:
                print(f'Home Assistant: http://127.0.0.1:{port} (check / check-check), FamilyHub: http://127.0.0.1:{server_port}, folder {folder}', flush=True)
                await asyncio.Event().wait()
    finally:
        for app in App.opened: app.cancel()
        await asyncio.gather(*App.opened, return_exceptions=True)
        for process in (hass, server):
            if process.returncode is None: process.terminate()
        await asyncio.gather(hass.wait(), server.wait())
        shutil.rmtree(folder, ignore_errors=True)


if __name__ == '__main__': asyncio.run(main())
