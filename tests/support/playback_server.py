"""The server's own device list, presses, handoffs, music by name and access keys (music_web/listening/playback_devices.py, play_by_name.py,
music_web/access_keys.py) for the browser tests: every app that connects is a device of the person in the header, and a request with an
access key is a program of the person who made it. /fixture/state/... makes it fail, answer slowly or be an older server."""
import re
import sys
import tempfile
import threading
import time
import zlib
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).parents[2]))
from flask import Flask, Response, abort, g, jsonify, request
from music_web import access_keys
from music_web.listening import play_by_name
from music_web.listening.playback_devices import PlaybackDevices, register_playback_devices
from music_web.playlist.playlists import PlaylistStore
from music_web.wiring.app_errors import ApiError

PEOPLE = dict(fixture='June', member='Bo')
app = Flask(__name__)
devices = PlaybackDevices()
state = dict(fail=False, slow=0, older=False, lost=False, away=False)
log = []
folder = Path(tempfile.mkdtemp())
keys = access_keys.AccessKeys(folder / access_keys.STATE_FILE)
# The library of the test host (Program.cs).
ALBUMS = ('Evening Signals', 'Night Windows', 'Long Way Home', 'Early Hours', 'All Along the Water', 'Motion Study', 'Winter Sessions', 'Return to the Coast')
FIRST = ('First Light', 'City Lights', 'Afterglow', 'Northbound', 'Passing Clouds', 'Soft Focus', 'Midwinter', 'Sand and Stone')
GENRES = ('R&B / Soul', 'Rhythm and Blues', 'Drum and Bass', 'DnB', 'Rock', 'Pop', 'Jazz', 'Ambient')
SONGS = [dict(id=f'{number * 10 + part:011}', title=FIRST[number] if part == 1 else f'{album} \u2013 Part {part}', library_album=album, genre=GENRES[number],
              channel=('North Atlas', 'Glass Harbor', 'June Echo', 'Silver Current')[number % 4], duration=203)
         for number, album in enumerate(ALBUMS) for part in (1, 2, 3)]
playlists = PlaylistStore(folder)
playlists.save('fixture', dict(id='a' * 22, name='Sunday cooking', revision=1, tracks=[
    dict(title=song['title'], artist=song['channel'], spotify_uri='', source_id=song['id'], state='saved') for song in (SONGS[9], SONGS[0], SONGS[4])]))


@app.before_request
def person():
    g.user = request.headers.get('X-Person', '')
    if not request.path.startswith('/api/'): return
    # A program with a key gets no answer from FamilyHub, only from something before it.
    if state['away'] and access_keys.sent_key(): abort(502)
    body = request.get_json(silent=True) or {}
    log.append(dict(path=request.path, method=request.method, action=body.get('action'), value=body.get('value'), at=time.monotonic()))
    if state['older'] and (request.path == '/api/playback/wait' or request.path.endswith(('/queue', '/play', '/find')) or request.path.startswith('/api/access-keys')): abort(404)
    if request.path.startswith('/api/access-keys'):
        time.sleep(state['slow'])
        if state['fail']: abort(503)
    if key := access_keys.sent_key(): return access_keys.admit(keys, key, lambda user: True)
    if request.path.startswith('/api/access-keys') and not g.user: raise ApiError('Sign in to continue.', 401)
    # Music that was sent to a device and cannot start there.
    if state['lost'] and request.path.startswith('/api/playback/handoff'): abort(503)
    if request.path == '/api/playback/control':
        time.sleep(state['slow'])
        if state['fail']: abort(503)


@app.post('/api/playback/activity')
def activity():
    """What music_web/wiring/playback_activity_routes.py does with the devices."""
    data = request.get_json()
    info = {**(data.get('device_info') or {}), **{key: data[key] for key in ('status', 'duration', 'queue', 'queue_rev', 'epoch', 'local_play', 'acks') if key in data}}
    if state['older']: info = {key: value for key, value in info.items() if key not in ('volume', 'accepts')}
    command, controls, epoch = devices.report(g.user, data['device_id'], info, data['playing'], data.get('track'), data.get('position'))
    return jsonify(counters_accepted=True, command=command, controls=controls, epoch=epoch, in_background=not state['older'])


@app.get('/api/artwork/<source_id>')
def artwork(source_id):
    """A cover in a colour of its own."""
    hue = zlib.crc32(source_id.encode()) % 360
    return Response(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><path fill="hsl({hue} 45% 45%)" d="M0 0h9v9H0z"/>'
                    f'<circle cx="5" cy="4" r="2.5" fill="hsl({hue} 55% 70%)"/></svg>', mimetype='image/svg+xml')


@app.route('/fixture/state/<name>/<value>', methods=['POST'])
def change(name, value):
    state[name] = float(value) if re.fullmatch(r'[\d.]+', value) else value == 'on'
    return jsonify(state)


@app.get('/fixture/log')
def requests():
    seen = list(log)
    log.clear()
    return jsonify(seen)


@app.get('/fixture/devices')
def rows(): return jsonify(devices.list(request.args.get('user', 'fixture'), ''))


@app.errorhandler(ApiError)
def refused(error): return jsonify(error=error.message), error.code


body = lambda limit: request.get_json()
allow = lambda key, limit, window: True
app.intake = SimpleNamespace(cmd_search=lambda args: dict(results=[]))
history = SimpleNamespace(events=lambda user: [], utc=lambda: datetime.now(timezone.utc), timestamp=lambda value: value)
access_keys.register(app, keys, body, allow, lambda: None, SimpleNamespace(get=lambda user: dict(id=user, name=PEOPLE.get(user, user))))
register_playback_devices(app, body, devices)
play_by_name.register(app, body, allow, devices, lambda: SONGS, lambda: None, playlists, threading.RLock(), history, None, lambda name, artist: None)
app.run('127.0.0.1', int(sys.argv[1]), threaded=True)
