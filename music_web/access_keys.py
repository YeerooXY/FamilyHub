"""Access keys: how another program (Home Assistant, a Siri shortcut) controls the music of one profile without signing in.

A person makes a key in Settings and gives it to that program, which sends it as `Authorization: Bearer fhk_…`. A key opens the few
routes in `ROUTES` and nothing else. The server keeps only its SHA-256, so a key is readable once, when it is made.
"""
import hashlib
import json
import logging
import re
import secrets
import threading
import time
from datetime import datetime, timezone

from flask import g, jsonify, request
from flask_wtf.csrf import CSRFProtect

from .state import state_path, write_json
from .wiring.app_errors import ApiError
from .wiring.app_text import HTTP_TEXT, in_hungarian

STATE_FILE = '.access-keys.json'
MOST = 10
KEY = re.compile(r'fhk_[A-Za-z0-9_-]{43}')
# Flask's names of the routes a key opens: whose it is, the devices, what they play, presses on them, and finding music.
ROUTES = {'my_access_key', 'playback_devices', 'playback_device_queue', 'playback_handoff', 'control_playback', 'find_by_name', 'play_by_name', 'artwork'}
WRONG = ('This access key does not work. Make a new one in FamilyHub, under Settings, Accounts.',
         'Ez a hozzáférési kulcs nem működik. Készíts újat a FamilyHubban: Beállítások, Fiókok.')
log = logging.getLogger('music_web')


def digest(key):
    return hashlib.sha256(key.encode()).hexdigest()


class AccessKeys:
    def __init__(self, path, clock=time.time):
        self.path, self.clock, self.lock = path, clock, threading.Lock()
        self.keys = {}
        try:
            self.keys = {row['hash']: row for row in json.loads(path.read_text(encoding='utf-8'))}
        except FileNotFoundError:
            pass
        except (OSError, ValueError, TypeError, KeyError) as error:
            # The server starts without them: music in the app matters more, and a key is quickly made again.
            log.error('The access keys could not be read: %s', type(error).__name__)

    def _today(self):
        return datetime.fromtimestamp(self.clock(), timezone.utc).date().isoformat()

    def _save(self, keys):
        write_json(self.path, list(keys.values()))
        self.keys = keys

    def list(self, user):
        with self.lock:
            return [{name: row[name] for name in ('id', 'name', 'created', 'used')} for row in self.keys.values() if row['user'] == user]

    def create(self, user, name):
        """The new key, which nobody can read again later."""
        name = ' '.join(re.sub(r'[\x00-\x1f\x7f]', ' ', name).split()) if isinstance(name, str) else ''
        if not 1 <= len(name) <= 40: raise ApiError('Name the key in 1 to 40 characters.')
        with self.lock:
            mine = [row for row in self.keys.values() if row['user'] == user]
            if len(mine) >= MOST: raise ApiError(f'You can have up to {MOST} access keys. Remove one first.', 409)
            if any(row['name'].casefold() == name.casefold() for row in mine): raise ApiError('You already have a key with this name.', 409)
            key = 'fhk_' + secrets.token_urlsafe(32)
            row = dict(id=secrets.token_hex(8), user=user, name=name, hash=digest(key), created=self._today(), used=None)
            self._save({**self.keys, row['hash']: row})
        return key

    def remove(self, user, identifier):
        with self.lock:
            kept = {known: row for known, row in self.keys.items() if (row['user'], row['id']) != (user, identifier)}
            if len(kept) == len(self.keys): raise ApiError('This access key was already removed.', 404)
            self._save(kept)

    def owner(self, key):
        """(profile, device id) behind a key, or None. The device id stands for the program among the devices of the profile."""
        if not KEY.fullmatch(key): return None
        with self.lock:
            row = self.keys.get(digest(key))
            if row is None: return None
            if row['used'] != self._today():
                try:
                    self._save({**self.keys, row['hash']: {**row, 'used': self._today()}})
                except OSError as error:
                    log.warning('The last use of an access key was not saved: %s', type(error).__name__)
            return row['user'], digest('device:' + row['id'])[:32]


def sent_key():
    """The key of this request. Another scheme or another kind of token is no access key."""
    scheme, _, token = request.headers.get('Authorization', '').partition(' ')
    return token.strip() if scheme.lower() == 'bearer' and token.strip().startswith('fhk_') else None


def admit(keys, key, profile_exists):
    """Lets a request with a key in as its profile, for the routes a key opens. A sign-in that came along does not count."""
    owner = keys.owner(key)
    if owner is None or not profile_exists(owner[0]):
        raise ApiError(WRONG[in_hungarian()], 401)
    if request.endpoint is None: raise ApiError(HTTP_TEXT[404], 404)
    if request.endpoint not in ROUTES: raise ApiError('An access key can only control music.', 403)
    g.user, g.key_device = owner


class Protect(CSRFProtect):
    def protect(self, *args, **kwargs):
        # Another site can make a browser send its cookie, but it does not know the key.
        if getattr(g, 'key_device', None) is None: super().protect(*args, **kwargs)


def register(app, keys, body, allow, require_family, profiles):
    app.extensions['access_keys'] = keys

    @app.after_request
    def refusal_to_read_aloud(answer):
        """A shortcut reads `message` aloud whatever comes back, so a refusal gives its reason there as well."""
        if answer.status_code >= 400 and sent_key() and answer.is_json:
            data = answer.get_json()
            answer.set_data(json.dumps({'message': data.get('error'), **data}))
        return answer

    @app.get('/api/access-keys')
    def list_access_keys():
        require_family()
        return jsonify(keys=keys.list(g.user))

    @app.get('/api/access-keys/mine')
    def my_access_key():
        """Whose music a key controls. The program shows the name, and notices when a new key is somebody else's."""
        require_family()
        profile = profiles.get(g.user)
        return jsonify(profile=dict(id=profile['id'], name=profile['name']))

    @app.post('/api/access-keys')
    def create_access_key():
        require_family()
        if not allow('access-keys:' + g.user, 20, 3600): raise ApiError('Wait a little before making more keys.', 429)
        key = keys.create(g.user, body(1024).get('name'))
        return jsonify(key=key, keys=keys.list(g.user)), 201

    @app.delete('/api/access-keys/<identifier>')
    def remove_access_key(identifier):
        require_family()
        keys.remove(g.user, identifier)
        return jsonify(keys=keys.list(g.user))


def open_store(cfg):
    return AccessKeys(state_path(cfg, STATE_FILE))
