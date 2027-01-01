"""Private, in-memory movie and episode sessions for family profiles.

Everyone plays the film on their own device; the room keeps where it is and whether it runs. After a jump, a change of
film or a stall it waits until every device here has loaded that moment, and then starts at one agreed time."""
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
LOST = 8              # seconds without a question before someone counts as lost: the film goes on without them
GONE = 600            # after this long a lost person leaves the room
GONE_ON_BREAK = 1800  # a locked phone asks nothing, and a break is when phones get locked
LOADING = 25          # the longest wait for someone who is still loading
LEAD = 1.2            # seconds between deciding to start and starting, so every device hears of it in time
JUMP = 2              # a smaller change of position needs no waiting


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
        self.refresh()
        return next((room for room in self.rooms.values() if identity in room['members']), None)

    def access(self, key, identity):
        room = self.rooms.get(key)
        if room is not None and identity in room['members']:
            self.see(room, identity)
        self.refresh()
        room = self.rooms.get(key)
        if room is None or identity not in room['members']:
            raise RoomError('This watch room is unavailable.', 404)
        return room

    def see(self, room, identity):
        room['seen'][identity] = self.clock()
        if room['members'][identity]['status'] == 'lost':
            room['members'][identity]['status'] = 'watching'
            room['revision'] += 1

    def refresh(self):
        """Time passes for every room: people who vanished are lost, later they leave, and a long wait ends."""
        now = self.clock()
        for room in list(self.rooms.values()):
            for identity, member in list(room['members'].items()):
                quiet = now - room['seen'][identity]
                if quiet > (GONE_ON_BREAK if member['status'] == 'away' or len(room['members']) == 1 else GONE):
                    self.remove(room, identity)
                elif quiet > LOST and member['status'] not in ('away', 'lost'):
                    member['status'] = 'lost'
                    room['revision'] += 1
            if room['id'] in self.rooms:
                self.settle(room)

    def add(self, room, identity, name):
        room['members'][identity] = dict(profile_id=identity, name=name, status='watching')
        room['known'].add(identity)
        room['seen'][identity] = self.clock()

    def remove(self, room, identity):
        """Takes someone out. The last one out ends the room, and its final state is returned."""
        if len(room['members']) == 1:
            return self.finish(room)
        del room['members'][identity], room['seen'][identity]
        if room['host'] == identity:
            room['host'] = next(iter(room['members']))
        self.update_break(room, identity)
        self.settle(room)

    def position(self, room, now):
        state = room['playback']
        return state['position'] + (max(0, now - room['updated']) if state['playing'] else 0)

    def snapshot(self, room, identity, since=0, after=0):
        result = dict(id=room['id'], state='active', revision=room['revision'],
                      messages=[message for message in room['chat'] if message['id'] > after])
        if since != room['revision']:
            now = self.clock()
            result.update(room['media'], **room['playback'])
            result.update(position=self.position(room, now), is_host=room['host'] == identity, host_user=room['host'],
                          members=list(room['members'].values()), wait=room['wait'],
                          starts_in=max(0, room['updated'] - now) if room['playback']['playing'] else 0)
        return result

    def update_playback(self, room, identity, **changes):
        now, state = self.clock(), room['playback']
        rolled = state['credits']
        state.update(position=self.position(room, now), changed_by=identity)
        state.update(changes)
        room['updated'] = now
        # The credits belong to a place in the film: whoever goes back to before it ends them for everyone.
        if state['credits'] and not rolled:
            room['credits_from'] = state['position']
        elif state['credits'] and state['position'] < room['credits_from'] - JUMP:
            state['credits'] = False

    def here(self, room):
        return [member for member in room['members'].values() if member['status'] not in ('away', 'lost', 'choosing')]

    def start(self, room, identity):
        """Everyone starts at the same moment, a little later than now. Someone alone starts at once."""
        self.update_playback(room, identity, playing=True, reason=None)
        if len(self.here(room)) > 1:
            room['updated'] += LEAD

    def wait_for(self, room, identity, loading=None):
        """Holds the film until everyone here (or only the one named) has this moment ready. Someone alone goes on."""
        here = self.here(room)
        for member in here if len(here) > 1 else ():
            if loading in (None, member['profile_id']):
                member['status'] = 'loading'
        self.update_playback(room, identity, playing=False, reason='loading')
        room['wait'] += 1
        room['waiting'] = self.clock()
        self.settle(room)

    def loaded(self, room):
        for member in room['members'].values():
            if member['status'] == 'loading':
                member['status'] = 'watching'

    def settle(self, room):
        """Starts the film once nobody here is loading any more, or when the wait took too long."""
        if room['playback']['reason'] != 'loading':
            return
        if self.clock() - room['waiting'] < LOADING and any(
                member['status'] == 'loading' for member in room['members'].values()):
            return
        self.loaded(room)
        changed_by = room['playback']['changed_by']
        if any(member['status'] == 'away' for member in room['members'].values()):
            self.update_playback(room, changed_by, playing=False, reason='break')
        else:
            self.start(room, changed_by)
        room['revision'] += 1

    def update_break(self, room, identity):
        on_break = room['playback']['reason'] == 'break'
        away = any(member['status'] == 'away' for member in room['members'].values())
        if away and not on_break:
            self.loaded(room)
            self.update_playback(room, identity, playing=False, reason='break')
        elif on_break and not away:
            for member in self.here(room):
                member['status'] = 'watching'
            self.start(room, identity)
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

    def read_media(data):
        item_id, kind, title = (data.get(key) for key in ('item_id', 'type', 'title'))
        if not isinstance(item_id, str) or not re.fullmatch(DISMISS_ID, item_id, re.I):
            raise RoomError('Choose a valid Jellyfin item.')
        if kind not in ('movie', 'episode'):
            raise RoomError('Choose a movie or episode.')
        if not isinstance(title, str) or not re.fullmatch(r'[^\x00-\x1f\x7f\ud800-\udfff]{1,300}', title.strip()):
            raise RoomError('Enter a title of 1 to 300 characters.')
        return dict(item_id=item_id.lower().replace('-', ''), type=kind, title=title.strip())

    def read_revision(data):
        revision = data.pop('revision', None)
        if type(revision) is not int or not 1 <= revision <= MAX_COUNTER:
            raise RoomError('Send the playback revision you received.')
        return revision

    def check_position(position):
        if type(position) not in (int, float) or not 0 <= position <= 86400:
            raise RoomError('Send a valid playback position in seconds.')

    def outdated(room, message='The room changed. Use the latest state and try again.'):
        return jsonify(error=message, room=rooms.snapshot(room, g.user)), 409

    @api.route('/rooms', methods=['GET', 'POST'])
    def current_room():
        if request.method in ('GET', 'HEAD'):
            with rooms.lock:
                room = rooms.current(g.user)
                return jsonify(room=rooms.snapshot(room, g.user) if room else None)
        data = only_fields(body(WATCH_BODY_LIMIT), {'item_id', 'type', 'title', 'position', 'playing'})
        media, position, playing = read_media(data), data.get('position', 0), data.get('playing', False)
        check_position(position)
        if type(playing) is not bool:
            raise RoomError('Send true or false for playback and credits.')
        name = profile_store.get(g.user)['name']
        with rooms.lock:
            existing = rooms.current(g.user)
            if existing:
                if (existing['host'] == g.user and existing['media']['item_id'] == media['item_id']
                        and existing['media']['type'] == media['type']):
                    return jsonify(room=rooms.snapshot(existing, g.user))
                raise RoomError('Leave your current watch room first.', 409)
            key = secrets.token_urlsafe(16)
            # The film may run already on the device that opens the room, so it goes on from there.
            playback = dict(position=position, playing=playing, credits=False, reason=None, changed_by=g.user)
            room = dict(id=key, host=g.user, members={}, seen={}, known=set(), media=media, playback=playback,
                        updated=rooms.clock(), revision=1, wait=0, waiting=0, chat=deque(maxlen=50))
            rooms.add(room, g.user, name)
            rooms.rooms[key] = room
            return jsonify(room=rooms.snapshot(room, g.user)), 201

    @api.get('/invites')
    def pending_invites():
        with rooms.lock:
            mine = rooms.current(g.user)
            # A second invitation to the same room replaces the first.
            invites = {invite['room_id']: invite for invite in rooms.invites.pending_pokes(g.user, channel=INVITE_CHANNEL)}
            answer = [dict(invite, **rooms.rooms[key]['media']) for key, invite in invites.items()]
            others = [member for member in rooms.here(mine) if member['profile_id'] != g.user] if mine else []
            if others and mine['members'][g.user]['status'] == 'lost':
                # Their app closed while the others went on: this is the way back in.
                answer.append(dict(mine['media'], id=mine['id'], room_id=mine['id'], kind='return',
                                   sender=others[0]['profile_id'], name=others[0]['name']))
            return jsonify(requests=answer)

    @api.delete('/invites/<invite_id>')
    def dismiss_invite(invite_id):
        empty_body()
        with rooms.lock:
            invites = rooms.invites.pending_pokes(g.user, channel=INVITE_CHANNEL)
            for invite in invites:
                if invite['id'] == invite_id:
                    rooms.invites.clear_room_pokes(invite['room_id'], channel=INVITE_CHANNEL, target=g.user)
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
            mine = rooms.current(g.user)
            room = rooms.rooms.get(key)
            if room is None:
                raise RoomError('This watch room is unavailable.', 404)
            if g.user not in room['members']:
                # Whoever was in the room may come back, for example after a lost connection.
                invites = rooms.invites.pending_pokes(g.user, channel=INVITE_CHANNEL)
                if g.user not in room['known'] and not any(invite['room_id'] == key for invite in invites):
                    raise RoomError('This watch room is unavailable.', 404)
                if mine:
                    raise RoomError('Leave your current watch room first.', 409)
                rooms.add(room, g.user, name)
                room['revision'] += 1
                rooms.invites.clear_room_pokes(key, channel=INVITE_CHANNEL, target=g.user)
            rooms.see(room, g.user)
            return jsonify(room=rooms.snapshot(room, g.user))

    @api.post('/<key>/leave')
    def leave(key):
        empty_body()
        with rooms.lock:
            final = rooms.remove(rooms.access(key, g.user), g.user)
            return jsonify(left=True, room=final) if final else jsonify(left=True)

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
        revision = read_revision(changes)
        if not changes:
            raise RoomError('Send a playback change.')
        if 'position' in changes:
            check_position(changes['position'])
        for field in ('playing', 'credits'):
            if field in changes and type(changes[field]) is not bool:
                raise RoomError('Send true or false for playback and credits.')

        with rooms.lock:
            room = rooms.access(key, g.user)
            if revision != room['revision']:
                return outdated(room)
            waiting = room['playback']['reason']
            if changes.get('playing') and waiting:
                return outdated(room, 'It goes on when everyone is ready.')
            jump = 'position' in changes and abs(changes['position'] - rooms.position(room, rooms.clock())) > JUMP
            if changes.get('playing') is False and waiting == 'loading':
                rooms.loaded(room)
                changes['reason'] = None
            rooms.update_playback(room, g.user, **changes)
            if jump and (room['playback']['playing'] or room['playback']['reason'] == 'loading'):
                rooms.wait_for(room, g.user)
            room['revision'] += 1
            return jsonify(room=rooms.snapshot(room, g.user))

    @api.put('/<key>/media')
    def change_media(key):
        """Watch next: everyone in the room goes on to another film or episode, from the place where the chooser starts."""
        data = only_fields(body(WATCH_BODY_LIMIT), {'revision', 'item_id', 'type', 'title', 'position'})
        revision, media, position = read_revision(data), read_media(data), data.get('position', 0)
        check_position(position)
        with rooms.lock:
            room = rooms.access(key, g.user)
            if room['media']['item_id'] != media['item_id']:
                if revision != room['revision']:
                    return outdated(room)
                room['media'] = media
                rooms.update_playback(room, g.user, position=position, credits=False)
                for member in room['members'].values():
                    if member['status'] == 'choosing':
                        member['status'] = 'watching'
                rooms.wait_for(room, g.user)
                room['revision'] += 1
            return jsonify(room=rooms.snapshot(room, g.user))

    @api.post('/<key>/choose')
    def choose(key):
        """Someone looks for the next title in the library. The others stay with this one and do not wait for them."""
        choosing = only_fields(body(WATCH_BODY_LIMIT), {'choosing'}).get('choosing')
        if type(choosing) is not bool:
            raise RoomError('Send true or false for choosing.')
        with rooms.lock:
            room = rooms.access(key, g.user)
            member = room['members'][g.user]
            if (member['status'] == 'choosing') != choosing:
                member['status'] = 'choosing' if choosing else 'watching'
                rooms.update_break(room, g.user)
                rooms.settle(room)
            return jsonify(room=rooms.snapshot(room, g.user))

    @api.post('/<key>/loading')
    def loading(key):
        """This device ran out of film. The others go back to that moment and wait, so nobody misses anything."""
        position = only_fields(body(WATCH_BODY_LIMIT), {'position'}).get('position')
        check_position(position)
        with rooms.lock:
            room = rooms.access(key, g.user)
            now_at = rooms.position(room, rooms.clock())
            # A weak connection may hold the others up three times in ten minutes; after that it catches up by itself.
            if (room['playback']['playing'] and now_at - position < 15 and len(rooms.here(room)) > 1
                    and allow(('watch-wait', g.user), 3, 600)):
                rooms.update_playback(room, g.user, position=min(position, now_at))
                rooms.wait_for(room, g.user, g.user)
                room['revision'] += 1
            return jsonify(room=rooms.snapshot(room, g.user))

    @api.post('/<key>/loaded')
    def loaded(key):
        wait = only_fields(body(WATCH_BODY_LIMIT), {'wait'}).get('wait')
        if type(wait) is not int or not 0 <= wait <= MAX_COUNTER:
            raise RoomError('Send the number of the wait you received.')
        with rooms.lock:
            room = rooms.access(key, g.user)
            member = room['members'][g.user]
            if wait == room['wait'] and member['status'] == 'loading':
                member['status'] = 'watching'
                room['revision'] += 1
                rooms.settle(room)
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
