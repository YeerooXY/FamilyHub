"""Private, in-memory movie and episode sessions for family profiles."""
from collections import deque
import re
import secrets
import threading
import time

from flask import Blueprint, g, jsonify, request

from ..http_limits import WATCH_BODY_LIMIT
from .listening_rooms import RoomError
from ..movie.movie_media import DISMISS_ID


INVITE_CHANNEL = 'watch'
MAX_COUNTER = 2**53 - 1


def only_fields(data, fields):
    if data.keys() - fields:
        raise RoomError('Remove unrecognized fields and try again.')
    return data


def read_cursor(key):
    values = request.args.getlist(key)
    if not values:
        return 0
    if len(values) != 1 or not re.fullmatch(r'[0-9]{1,16}', values[0]) or int(values[0]) > MAX_COUNTER:
        label = 'playback revision' if key == 'since' else 'chat message number'
        raise RoomError(f'Send a valid {label}.')
    return int(values[0])


class WatchRooms:
    def __init__(self, invites, clock=time.monotonic):
        self.invites = invites
        self.clock = clock
        self.lock = threading.Lock()
        self.rooms = {}
        self.ended = {}

    def current(self, identity):
        return next((room for room in self.rooms.values() if identity in room['members']), None)

    def access(self, key, identity):
        room = self.rooms.get(key)
        if room is None or identity not in room['members']:
            raise RoomError('This watch room is unavailable.', 404)
        return room

    def position(self, room, now):
        state = room['playback']
        return state['position'] + (max(0, now - room['updated']) if state['playing'] else 0)

    def snapshot(self, room, identity, since=0, after=0):
        result = dict(id=room['id'], state='active', revision=room['revision'],
                      messages=[message for message in room['chat'] if message['id'] > after])
        if since != room['revision']:
            result.update(room['media'], **room['playback'])
            result.update(position=self.position(room, self.clock()), is_host=room['host'] == identity,
                          host_user=room['host'], members=list(room['members'].values()))
        return result

    def update_playback(self, room, identity, **changes):
        now = self.clock()
        room['playback'].update(position=self.position(room, now), changed_by=identity)
        room['playback'].update(changes)
        room['updated'] = now

    def update_break(self, room, identity):
        on_break = room['playback']['reason'] == 'break'
        away = any(member['status'] == 'away' for member in room['members'].values())
        if away and not on_break:
            self.update_playback(room, identity, playing=False, reason='break')
        elif on_break and not away:
            for member in room['members'].values():
                member['status'] = 'watching'
            self.update_playback(room, identity, playing=True, reason=None)
        room['revision'] += 1

    def prune_ended(self):
        cutoff = self.clock() - 300
        while self.ended:
            oldest = next(iter(self.ended))
            if len(self.ended) <= 128 and self.ended[oldest][0] > cutoff:
                break
            del self.ended[oldest]

    def finish(self, room):
        key = room['id']
        final = dict(id=key, state='ended', revision=room['revision'] + 1, messages=[])
        # Keep only enough information for members to receive the end notification.
        self.ended[key] = (self.clock(), set(room['members']), final)
        self.prune_ended()
        del self.rooms[key]
        self.invites.clear_room_pokes(key, channel=INVITE_CHANNEL)
        return final


def register_watch_together(app, body, require_family, profile_store, allow):
    rooms = WatchRooms(app.extensions['listening_rooms'])
    app.extensions['watch_together'] = rooms
    api = Blueprint('watch_together', __name__, url_prefix='/api/watch')

    @api.before_request
    def check_request():
        require_family()
        if request.args and (request.endpoint != 'watch_together.state' or request.method not in ('GET', 'HEAD')
                             or set(request.args) - {'since', 'after'}):
            raise RoomError('Remove unrecognized query parameters and try again.')

    def empty_body():
        if request.get_data():
            only_fields(body(WATCH_BODY_LIMIT), set())

    @api.route('/rooms', methods=['GET', 'POST'])
    def current_room():
        if request.method in ('GET', 'HEAD'):
            with rooms.lock:
                room = rooms.current(g.user)
                return jsonify(room=rooms.snapshot(room, g.user) if room else None)
        media = only_fields(body(WATCH_BODY_LIMIT), {'item_id', 'type', 'title'})
        item_id, kind, title = (media.get(key) for key in ('item_id', 'type', 'title'))
        if not isinstance(item_id, str) or not re.fullmatch(DISMISS_ID, item_id, re.I):
            raise RoomError('Choose a valid Jellyfin item.')
        if kind not in ('movie', 'episode'):
            raise RoomError('Choose a movie or episode.')
        if not isinstance(title, str) or not re.fullmatch(r'[^\x00-\x1f\x7f\ud800-\udfff]{1,300}', title.strip()):
            raise RoomError('Enter a title of 1 to 300 characters.')
        media = dict(item_id=item_id.lower().replace('-', ''), type=kind, title=title.strip())
        name = profile_store.get(g.user)['name']
        with rooms.lock:
            existing = rooms.current(g.user)
            if existing:
                if (existing['host'] == g.user and existing['media']['item_id'] == media['item_id']
                        and existing['media']['type'] == kind):
                    return jsonify(room=rooms.snapshot(existing, g.user))
                raise RoomError('Leave your current watch room first.', 409)
            key = secrets.token_urlsafe(16)
            members = {g.user: dict(profile_id=g.user, name=name, status='watching')}
            playback = dict(position=0, playing=False, credits=False, reason=None, changed_by=g.user)
            room = dict(id=key, host=g.user, members=members, media=media, playback=playback,
                        updated=rooms.clock(), revision=1, chat=deque(maxlen=50))
            rooms.rooms[key] = room
            return jsonify(room=rooms.snapshot(room, g.user)), 201

    @api.get('/invites')
    def pending_invites():
        with rooms.lock:
            invites = rooms.invites.pending_pokes(g.user, channel=INVITE_CHANNEL)
            return jsonify(requests=[dict(invite, **rooms.rooms[invite['room_id']]['media']) for invite in invites])

    @api.delete('/invites/<invite_id>')
    def dismiss_invite(invite_id):
        empty_body()
        with rooms.lock:
            invites = rooms.invites.pending_pokes(g.user, channel=INVITE_CHANNEL)
            if any(invite['id'] == invite_id for invite in invites):
                rooms.invites.dismiss_poke(g.user, invite_id, channel=INVITE_CHANNEL)
        return jsonify(ok=True)

    @api.post('/<key>/invite')
    def invite(key):
        data = only_fields(body(WATCH_BODY_LIMIT), {'target'})
        target = profile_store.get(data.get('target'))['id']
        with rooms.lock:
            room = rooms.access(key, g.user)
            if target in room['members']:
                raise RoomError('This profile is already in the watch room.', 409)
            invite_id = rooms.invites.poke(g.user, room['members'][g.user]['name'], target, key, channel=INVITE_CHANNEL)
            return jsonify(id=invite_id), 201

    @api.post('/<key>/join')
    def join(key):
        empty_body()
        name = profile_store.get(g.user)['name']
        with rooms.lock:
            room = rooms.rooms.get(key)
            if room is None:
                raise RoomError('This watch room is unavailable.', 404)
            if g.user not in room['members']:
                invites = rooms.invites.pending_pokes(g.user, channel=INVITE_CHANNEL)
                if not any(invite['room_id'] == key for invite in invites):
                    raise RoomError('This watch room is unavailable.', 404)
                if rooms.current(g.user):
                    raise RoomError('Leave your current watch room first.', 409)
                room['members'][g.user] = dict(profile_id=g.user, name=name, status='watching')
                room['revision'] += 1
                rooms.invites.clear_room_pokes(key, channel=INVITE_CHANNEL, target=g.user)
            return jsonify(room=rooms.snapshot(room, g.user))

    @api.post('/<key>/leave')
    def leave(key):
        empty_body()
        with rooms.lock:
            room = rooms.access(key, g.user)
            if len(room['members']) == 1:
                return jsonify(left=True, room=rooms.finish(room))
            del room['members'][g.user]
            if room['host'] == g.user:
                room['host'] = next(iter(room['members']))
            rooms.update_break(room, g.user)
            return jsonify(left=True)

    @api.route('/<key>/state', methods=['GET', 'PUT'])
    def state(key):
        if request.method in ('GET', 'HEAD'):
            since, after = read_cursor('since'), read_cursor('after')
            with rooms.lock:
                if key in rooms.ended:
                    rooms.prune_ended()
                    ended = rooms.ended.get(key)
                    if ended and g.user in ended[1]:
                        return jsonify(room=ended[2])
                return jsonify(room=rooms.snapshot(rooms.access(key, g.user), g.user, since, after))

        changes = only_fields(body(WATCH_BODY_LIMIT), {'revision', 'position', 'playing', 'credits'})
        revision = changes.pop('revision', None)
        if type(revision) is not int or not 1 <= revision <= MAX_COUNTER:
            raise RoomError('Send the playback revision you received.')
        if not changes:
            raise RoomError('Send a playback change.')
        if 'position' in changes:
            position = changes['position']
            if type(position) not in (int, float) or not 0 <= position <= 86400:
                raise RoomError('Send a valid playback position in seconds.')
        for field in ('playing', 'credits'):
            if field in changes and type(changes[field]) is not bool:
                raise RoomError('Send true or false for playback and credits.')

        with rooms.lock:
            room = rooms.access(key, g.user)
            if revision != room['revision']:
                return jsonify(error='The room changed. Use the latest state and try again.',
                               room=rooms.snapshot(room, g.user)), 409
            if changes.get('playing') and room['playback']['reason'] == 'break':
                return jsonify(error='Playback resumes when everyone is ready.',
                               room=rooms.snapshot(room, g.user)), 409
            rooms.update_playback(room, g.user, **changes)
            room['revision'] += 1
            return jsonify(room=rooms.snapshot(room, g.user))

    @api.post('/<key>/break')
    def toggle_break(key):
        empty_body()
        with rooms.lock:
            room = rooms.access(key, g.user)
            member = room['members'][g.user]
            member['status'] = 'ready' if member['status'] == 'away' else 'away'
            rooms.update_break(room, g.user)
            return jsonify(room=rooms.snapshot(room, g.user))

    @api.post('/<key>/chat')
    def chat(key):
        data = only_fields(body(WATCH_BODY_LIMIT), {'text'})
        text = data.get('text')
        if not isinstance(text, str) or not re.fullmatch(r'[^\x00\ud800-\udfff]{1,300}', text.strip()):
            raise RoomError('Enter a message of 1 to 300 characters.')
        with rooms.lock:
            room = rooms.access(key, g.user)
            if not allow(('watch-chat', g.user), 6, 10):
                raise RoomError('Wait a few seconds before sending another message.', 429)
            message_id = room['chat'][-1]['id'] + 1 if room['chat'] else 1
            message = dict(id=message_id, profile_id=g.user, name=room['members'][g.user]['name'], text=text.strip())
            room['chat'].append(message)
            return jsonify(message=message), 201

    @api.post('/<key>/end')
    def end(key):
        empty_body()
        with rooms.lock:
            room = rooms.access(key, g.user)
            if room['host'] != g.user:
                raise RoomError('Only the host can end the watch room.', 403)
            return jsonify(room=rooms.finish(room))

    app.register_blueprint(api)
