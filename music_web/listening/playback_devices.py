"""Devices a profile is listening on, and handing playback from one to another.

Each open app reports itself with its playback check-in (/api/playback/activity).
Both handoff routes keep the source in its current state until the destination confirms
playback. Only then does the source receive its retained pause command.
"""
import re
import secrets
import threading
import time

from .device_controls import SETTINGS, VALUES, Bell, accepted, outdated
from .device_queue import QUEUEABLE, RECORDING, DeviceError, current_recording, playback_queue, song_names, with_queued_songs

DEVICE = re.compile(r'[a-f0-9]{32}')
KINDS = ('windows', 'mac', 'android', 'iphone', 'ipad', 'other')
# Remote control from the device that sent its playback away.
ACTIONS = ('play', 'pause', 'next', 'previous', 'seek', 'queue', *SETTINGS)
STATUSES = ('playing', 'paused', 'buffering')


def clean_name(value):
    if not isinstance(value, str): return ''
    return re.sub(r'[\x00-\x1f\x7f]+', ' ', value).strip()[:60]


def valid_device(value):
    return isinstance(value, str) and bool(DEVICE.fullmatch(value))


def valid_seconds(value):
    return type(value) in (int, float) and 0 <= value <= 86400


class PlaybackDevices:
    # A device that has not checked in for this long is offline; a command it never collects expires.
    # Native clients check in every five seconds; allow two missed heartbeats.
    ONLINE_SECONDS = 15
    RESUME_TOLERANCE_SECONDS = 5
    HANDOFF_HISTORY_SECONDS = 300
    COMMAND_SECONDS = 30
    MAX_DEVICES = 512
    MAX_EXPIRED_ACTIVATIONS = 512

    def __init__(self, clock=time.monotonic, presence=None):
        self.clock = clock
        self.rooms = None
        self.presence = presence
        self.lock = threading.Lock()
        self.devices = {}
        self.expired_activations = {}
        self.pauses = {}
        self.controls = {}
        self.active = {}
        self.handoffs = {}
        self.pending = {}
        self.bell = Bell()

    def _expire(self, now):
        for user, handoff in list(self.pending.items()):
            if now - handoff['created'] >= self.ONLINE_SECONDS:
                self._finish_handoff(user, 'failed')
        for key in [k for k, h in self.handoffs.items() if now - h['created'] >= self.HANDOFF_HISTORY_SECONDS]:
            del self.handoffs[key]
        for key in [k for k, d in self.devices.items() if now - d['at'] > self.ONLINE_SECONDS * 4]:
            activation = self.devices.pop(key)['activation']
            self.bell.collected(key)
            if activation:
                self.expired_activations[key] = activation
                if len(self.expired_activations) > self.MAX_EXPIRED_ACTIVATIONS:
                    del self.expired_activations[next(iter(self.expired_activations))]
        for key in [k for k, c in self.pauses.items() if now - c['at'] > self.COMMAND_SECONDS]: del self.pauses[key]
        for key in list(self.controls):
            self.controls[key] = [c for c in self.controls[key] if now - c['at'] <= self.COMMAND_SECONDS]
            if not self.controls[key]: del self.controls[key]

    def _presence(self, user, device, playing, session=None, background=False, room_heartbeat=None):
        if self.presence:
            key = (user, device)
            if playing or not background:
                self.presence.presence(key, 'listening' if playing else 'online-idle', self.ONLINE_SECONDS)
            if not playing:
                self.presence.pause(key, session)
            elif room_heartbeat is not None:
                room_heartbeat(session)

    def report(self, user, device_id, info, playing, track=None, position=None, session=None,
               background=False, room_heartbeat=None):
        """Record a check-in and return its handover command, controls and ownership epoch."""
        if not valid_device(device_id): raise DeviceError('Invalid device id.')
        # Apps older than "Connect to a device" send no device_info and cannot take playback over.
        if not isinstance(info, dict):
            with self.lock:
                self._presence(user, device_id, playing, session, background, room_heartbeat)
                return None, [], self.active.get(user, {}).get('epoch', 0)
        activation, sequence = info.get('activation', 0), info.get('sequence', 0)
        epoch, queue_rev = info.get('epoch'), info.get('queue_rev')
        if any(type(value) is not int or not 0 <= value < 2 ** 63
               for value in (activation, sequence, info.get('epoch', 0), info.get('queue_rev', 0))):
            raise DeviceError('Invalid playback activity ordering.')
        following = info.get('following_host', False)
        remote = info.get('remote_device', '')
        local_play = info.get('local_play')
        if type(following) is not bool or type(info.get('local_play', False)) is not bool or not isinstance(remote, str) or remote and not valid_device(remote):
            raise DeviceError('Invalid playback device state.')
        status = info.get('status', 'playing' if playing else 'paused')
        duration = info.get('duration')
        if status not in STATUSES or duration is not None and not valid_seconds(duration):
            raise DeviceError('Invalid playback status or duration.')
        volume = info.get('volume')
        if volume is not None and not VALUES['volume'](volume): raise DeviceError('Invalid playback volume.')
        raw_queue = info.get('queue')
        index_only = isinstance(raw_queue, dict) and 'track_ids' not in raw_queue
        queue = playback_queue(raw_queue) if 'queue' in info and not index_only else None
        acks = info.get('acks', [])
        if (not isinstance(acks, list) or len(acks) > 100
                or any(not isinstance(ack, str) or len(ack) > 64 for ack in acks)):
            raise DeviceError('Invalid playback command acknowledgements.')
        kind = info.get('kind') if info.get('kind') in KINDS else 'other'
        position = position if valid_seconds(position) else None
        with self.lock:
            now = self.clock()
            self._expire(now)
            key = (user, device_id)
            if key not in self.devices and len(self.devices) >= self.MAX_DEVICES: raise DeviceError('Too many active players.', 429)
            previous = self.devices.get(key, {})
            active = self.active.get(user)
            current_epoch = active['epoch'] if active else 0
            previous_queue = previous.get('queue')
            previous_rev = previous.get('queue_rev', 0)
            if index_only:
                if previous_queue is None or queue_rev is None or queue_rev < previous_rev:
                    raise DeviceError('Send the full playback queue.')
                index = raw_queue.get('index')
                if type(index) is not int or not 0 <= index < len(previous_queue['track_ids']):
                    raise DeviceError('Invalid playback queue index.')
                queue = dict(previous_queue, index=index)
            if previous.get('sequence', 0) and sequence <= previous['sequence']:
                return None, [], current_epoch
            previous_activation = previous.get('activation', 0) or self.expired_activations.pop(key, 0)
            if queue_rev is None:
                queue_rev = previous_rev + (queue is not None and queue != previous_queue)
            if queue_rev < previous_rev or queue is None and queue_rev == previous_rev:
                queue, queue_rev = previous_queue, previous_rev
            reported_track, reported_position = track, position
            old_track = previous.get('track')
            same_track = (current_recording(queue) == current_recording(previous_queue)
                          and (track is None or old_track is not None and track['id'] == old_track['id']))
            # Older apps leave the song out of a pause. One that reports an empty list has none: it was stopped while a suggestion loaded.
            emptied = queue is not None and not queue['track_ids']
            if status == 'paused' and same_track:
                if track is None and not emptied:
                    track = old_track
                if position is None:
                    position = previous.get('position')
            # Epoch-aware clients omit empty ack lists. Remember their protocol across heartbeats.
            supports_acks = previous.get('supports_acks', False) or epoch is not None or local_play is not None or 'acks' in info
            device = self.devices[key] = dict(
                id=device_id, name=clean_name(info.get('name')) or 'Unnamed device', kind=kind,
                playing=bool(playing), status=status, track=track, position=position, at=now,
                duration=duration if duration is not None or not same_track else previous.get('duration'),
                queue=queue, queue_rev=queue_rev, session=session, following=following,
                sequence=sequence, activation=activation or previous_activation, supports_acks=supports_acks,
                resting=status == 'paused' and info.get('resting') is True,
                can_queue=info.get('can_queue') is True, accepts=accepted(info.get('accepts')), volume=volume)
            handoff = self.pending.get(user)
            receiving = handoff is not None and handoff['to'] == device_id
            # Legacy clients use activation as a per-device action token.
            if local_play is None:
                local_play = bool(activation and activation != previous_activation)
            epoch_matches = epoch == current_epoch or (epoch is None and 'local_play' not in info)
            if receiving:
                receiving = not self._confirm_handoff(user, handoff, device, reported_track, reported_position, acks, now)
            elif not following and not remote and local_play and epoch_matches:
                self._activate(user, device, now)
                # Button presses meant for the earlier playback no longer apply; songs sent here still belong in the queue,
                # and the volume belongs to the device.
                self.controls[key] = [c for c in self.controls.get(key, []) if c['action'] in ('queue', 'volume')]
            active = self.active.get(user)
            current_epoch = active['epoch'] if active else 0
            command = self.pauses.get(key)
            if command and command['id'] in acks:
                self.pauses.pop(key)
                command = None
            if receiving:
                command = handoff['command']
            # While this device hands its music over, songs queued on it travel with the handoff, or wait here if it fails.
            moving = self.pending.get(user, {}).get('from') == device_id
            waiting = self.controls.pop(key, [])
            self.bell.collected(key)
            held = [c for c in waiting if moving and c['action'] == 'queue']
            if held: self.controls[key] = held
            controls = [{k: v for k, v in c.items() if k != 'at'} for c in waiting if c not in held]
            target = self.devices.get((user, active['id'])) if active else None
            if (not command and not receiving and not following and target and not target['following'] and active['id'] != device_id
                    and now - target['at'] <= self.ONLINE_SECONDS and (playing or remote and remote != active['id'])):
                command = self._pause_command('active-' + str(current_epoch), target, current_epoch)
            if command and command['action'] == 'pause':
                controls = []
            if not receiving:
                listening = playing and (background or not following) and not (command and command['action'] == 'pause')
                self._presence(user, device_id, listening, session, background, room_heartbeat)
            return ({k: v for k, v in command.items() if k != 'at'} if command else None), controls, current_epoch

    def _finish_handoff(self, user, state):
        handoff = self.pending.pop(user)
        handoff['state'] = state
        handoff['command'] = None
        if handoff.get('room') and self.rooms is not None:
            self.rooms.finish_move(handoff['room'], state == 'ready')

    def _confirm_handoff(self, user, handoff, device, track, position, acks, now):
        # The collecting check-in describes playback BEFORE delivery, even if it already matches.
        if not handoff['delivered']:
            handoff['delivered'] = True
            return False
        if handoff['id'] in acks:
            handoff['command'] = None
        legacy = not device['supports_acks']
        resume = handoff['resume']
        if (device['following'] or (handoff['command'] is not None and not legacy)
                or not track or track['id'] != current_recording(resume)
                or device['playing'] != handoff['playing']
                or device['status'] != ('playing' if handoff['playing'] else 'paused')):
            return False
        if position is None:
            # Early players can identify the loaded track without reporting a playhead.
            if not legacy:
                return False
        elif abs(position - resume['position']) > self.RESUME_TOLERANCE_SECONDS:
            return False
        self._finish_handoff(user, 'ready')
        epoch = self._activate(user, device, now)['epoch']
        if handoff['from'] is not None:
            source_key = (user, handoff['from'])
            self.controls.pop(source_key, None)
            self.pauses[source_key] = dict(self._pause_command(secrets.token_hex(8), device, epoch), at=now)
        return True

    def _activate(self, user, target, now):
        if user in self.pending:
            self._finish_handoff(user, 'failed')
        epoch = self.active.get(user, {}).get('epoch', 0) + 1
        active = self.active[user] = dict(id=target['id'], epoch=epoch)
        for key in [key for key in self.pauses if key[0] == user]:
            if key[1] == target['id']:
                del self.pauses[key]
            else:
                self.pauses[key] = dict(self._pause_command(secrets.token_hex(8), target, epoch), at=now)
        # Every other device of this profile that plays or follows learns it now and not at its next check-in.
        for owner, other in self.devices:
            if owner == user and other != target['id']: self.bell.ring((owner, other))
        return active

    @staticmethod
    def _pause_command(command_id, target, epoch):
        return dict(id=command_id, action='pause', device_id=target['id'], from_name=target['name'],
                    playing=target['playing'], position=target['position'], track=target['track'],
                    status=target['status'], duration=target['duration'], epoch=epoch, activation=epoch)

    def list(self, user, device_id=''):
        """Online devices of one profile, the asking device first. A computer that rests behind other windows is listed because music
        can be sent to it. Its paused song would take the place of the asking device's own; a program (access_keys.py) can go on with it."""
        with self.lock:
            now = self.clock()
            self._expire(now)
            rows = [dict(id=d['id'], name=d['name'], kind=d['kind'], playing=d['playing'], position=d['position'],
                         track=None if d['resting'] and device_id not in ('', d['id']) else d['track'],
                         status=d['status'], duration=d['duration'], queue_rev=d['queue_rev'], volume=d['volume'], accepts=d['accepts'],
                         shuffle=(d['queue'] or {}).get('shuffle'), repeat_mode=(d['queue'] or {}).get('repeat_mode'),
                         age=round(now - d['at'], 1), this=d['id'] == device_id,
                         active=self.active.get(user, {}).get('id') == d['id'],
                         # A press on another device that this one has not collected yet.
                         waiting=any(c['action'] != 'queue' for c in self.controls.get(key, ())))
                    for key, d in self.devices.items() if key[0] == user and now - d['at'] <= self.ONLINE_SECONDS]
        return sorted(rows, key=lambda d: (not d['this'], not d['playing'], d['name'].casefold()))

    def queue(self, user, device_id):
        """The songs a device of this profile plays from, for the one that controls it."""
        with self.lock:
            device = self.devices.get((user, device_id))
            if not device or self.clock() - device['at'] > self.ONLINE_SECONDS: raise DeviceError('That device is offline.', 409)
            return dict(queue=device['queue'], queue_rev=device['queue_rev'])

    def transfer(self, user, source, target, resume, playing, rooms=None):
        if type(playing) is not bool: raise DeviceError('Invalid playback state.')
        if not isinstance(resume, dict): raise DeviceError('Play a song first.')
        queue = playback_queue(resume)
        position = resume.get('position')
        if not queue['track_ids'] or not valid_seconds(position):
            raise DeviceError('Play a song first.')
        return self._start_handoff(user, source, target, dict(**queue, position=position), playing, rooms)

    def takeover(self, user, source, target, rooms=None, start_playing=False):
        return self._start_handoff(user, source, target, None, True if start_playing else None, rooms)

    def start(self, user, target, queue, rooms=None):
        """Plays a list that comes from no device, such as music asked for by name (play_by_name.py). What plays elsewhere pauses
        when it starts there."""
        return self._start_handoff(user, None, target, dict(**playback_queue(queue), position=0), True, rooms)

    def _start_handoff(self, user, source, target, resume, playing, rooms):
        if source is not None and not valid_device(source) or not valid_device(target) or source == target:
            raise DeviceError('Choose two different devices.')
        with self.lock:
            now = self.clock()
            self._expire(now)
            sender = self.devices.get((user, source))
            device = self.devices.get((user, target))
            if not device or now - device['at'] > self.ONLINE_SECONDS:
                raise DeviceError('That device is offline.', 409)
            active = self.active.get(user)
            if source is not None and active and active['id'] != source and (user, active['id']) in self.devices:
                raise DeviceError('Playback has moved to another device.', 409)
            if device['following'] or sender and sender['following']:
                raise DeviceError('Leave Listen Together first.', 409)
            hosted = None
            if rooms:
                with rooms.lock:
                    rooms.prune()
                    for room in rooms.rooms.values():
                        # A device that listens along cannot take playback over, and neither can one that hosts. A host may
                        # start another list, as it does by choosing a song.
                        if (device['session'] in room['members'] or source is not None and device['session'] == room['host']
                                or sender and sender['session'] in room['members']):
                            raise DeviceError('Leave Listen Together first.', 409)
                        if sender and room['host'] == sender['session'] and not room.get('moving'):
                            hosted = room
                    if hosted is not None:
                        # The host's session goes with the music: listeners keep the room's clock while it moves, and the
                        # new device takes hosting over when it starts. A failed move hands it back (_finish_handoff).
                        rooms.move_host(hosted['id'], sender['session'], device['session'])
                self.rooms = rooms
            if resume is None:
                queue = sender['queue'] if sender else None
                if not queue or not queue['track_ids']:
                    # Apps up to 3.2.8 report an empty queue while a radio holds songs still to be found: the playing song moves.
                    track = sender['track'] if sender else None
                    if not track or not RECORDING.fullmatch(track['id']):
                        raise DeviceError('The source device has no playback queue.', 409)
                    queue = dict(track_ids=[track['id']], index=0, songs=[{key: track.get(key) or '' for key in ('id', 'title', 'channel')}])
                position = sender['position'] or 0
                age = now - sender['at']
                if sender['status'] == 'playing' and sender['position'] is not None and age <= self.ONLINE_SECONDS:
                    position += age
                position = min(position, sender['duration'] if sender['duration'] is not None else 86400)
                resume = dict(**queue, position=position)
                if playing is None:
                    playing = sender['status'] != 'paused'
            for control in self.controls.get((user, source), []):
                if control['action'] == 'queue': resume = with_queued_songs(resume, control)
            if user in self.pending:
                self._finish_handoff(user, 'failed')
            command_id = secrets.token_hex(8)
            epoch = active['epoch'] if active else 0
            command = dict(id=command_id, action='play', from_name=sender['name'] if sender else '',
                           resume=resume, playing=playing, epoch=epoch, activation=epoch)
            if source is None: command['asked'] = True
            if hosted is not None:
                command['listening_room'] = hosted['id']
            handoff = {'id': command_id, 'from': source, 'to': target, 'resume': resume, 'playing': playing,
                       'state': 'pending', 'created': now, 'delivered': False, 'command': command}
            if hosted is not None:
                handoff['room'] = hosted['id']
            self.handoffs[user, command_id] = self.pending[user] = handoff
            # Presses meant for its earlier music no longer apply. The volume belongs to the device.
            self.controls[user, target] = [c for c in self.controls.get((user, target), []) if c['action'] == 'volume']
            self.bell.ring((user, target))
            result = dict(id=command_id, target=device['name'])
            if sender and now - sender['at'] > self.ONLINE_SECONDS:
                result['source_paused'] = False
            return result

    def handoff_status(self, user, command_id):
        with self.lock:
            self._expire(self.clock())
            handoff = self.handoffs.get((user, command_id))
            if handoff is None:
                raise DeviceError('Handoff not found.', 404)
            return dict(state=handoff['state'], target=handoff['to'])

    def control(self, user, source, target, action, position=None, track_ids=None, songs=None, play_next=False, value=None):
        """Queue a press (play, pause, next, seek, stop, a new volume, shuffle or repeat), or songs to add to its queue, for the
        device this profile's music plays on."""
        if not valid_device(source) or not valid_device(target) or source == target: raise DeviceError('Choose a device.')
        if action not in ACTIONS: raise DeviceError('Unknown playback action.')
        if action == 'seek' and not valid_seconds(position):
            raise DeviceError('Choose a position in the song.')
        if action in VALUES and not VALUES[action](value): raise DeviceError(f'Choose a value for {action}.')
        extra = dict(value=value) if action in VALUES else {}
        if action == 'queue':
            if (not isinstance(track_ids, list) or not 1 <= len(track_ids) <= 1000 or type(play_next) is not bool
                    or any(not isinstance(item, str) or not QUEUEABLE.fullmatch(item) for item in track_ids)):
                raise DeviceError('Choose songs to queue.')
            extra = dict(track_ids=list(track_ids), songs=song_names(songs or []), play_next=play_next)
        with self.lock:
            now = self.clock()
            self._expire(now)
            device = self.devices.get((user, target))
            if not device or now - device['at'] > self.ONLINE_SECONDS: raise DeviceError('That device is offline.', 409)
            if action == 'queue' and self.pending.get(user, {}).get('from') == target:
                raise DeviceError('The music is moving to another device. Try again in a few seconds.', 409)
            queue = self.controls.setdefault((user, target), [])
            if action == 'queue' and not device['can_queue']:
                raise DeviceError(f"{device['name']} cannot take songs from here. Update FamilyHub there first.", 409)
            if action in SETTINGS:
                if action not in device['accepts']:
                    raise DeviceError(f"{device['name']} cannot be changed from here. Update FamilyHub there first.", 409)
                queue[:] = [c for c in queue if not outdated(c['action'], action)]
            if len(queue) >= 8:
                # An old button press may go; a song someone added may not.
                press = next((at for at, waiting in enumerate(queue) if waiting['action'] != 'queue'), None)
                if press is None: raise DeviceError(f"{device['name']} is still adding songs. Try again in a few seconds.", 429)
                queue.pop(press)
            queue.append(dict(id=secrets.token_hex(6), action=action, position=float(position) if action == 'seek' else None, at=now, **extra))
            self.bell.ring((user, target))
            if action in ('play', 'pause', 'stop') and self.pending.get(user, {}).get('to') != target:
                self._presence(user, target, action == 'play')
            return dict(ok=True)


def register_playback_devices(app, body, devices):
    from flask import g, jsonify, request
    app.extensions['playback_bell'] = devices.bell

    @app.errorhandler(DeviceError)
    def device_error(error): return jsonify(error=str(error)), error.status

    @app.get('/api/playback/devices')
    def playback_devices():
        return jsonify(devices=devices.list(g.user, request.args.get('device_id', '')))

    @app.get('/api/playback/devices/<device_id>/queue')
    def playback_device_queue(device_id): return jsonify(devices.queue(g.user, device_id))

    @app.get('/api/playback/wait')
    def wait_for_press():
        """Answers as soon as another device sends this one something. The device then checks in, which hands it over."""
        device = request.args.get('device_id')
        if not valid_device(device): raise DeviceError('Choose a device.')
        rang = devices.bell.wait((g.user, device))
        # The waiting is no work of the server: it stays out of the timings (perf_metrics.py).
        request.environ['familyhub.perf_start'] = time.perf_counter()
        return jsonify(ring=rang is True, full=rang is None)

    @app.post('/api/playback/transfer')
    def transfer_playback():
        data = body(65536)
        return jsonify(devices.transfer(g.user, data.get('from'), data.get('to'), data.get('resume'),
                                        data.get('playing', True), app.extensions.get('listening_rooms'))), 202

    @app.get('/api/playback/handoff/<command_id>')
    def playback_handoff(command_id):
        return jsonify(devices.handoff_status(g.user, command_id))

    @app.post('/api/playback/takeover')
    def takeover_playback():
        data = body(4096)
        return jsonify(devices.takeover(g.user, data.get('from'), data.get('to'), app.extensions.get('listening_rooms'),
                                        start_playing=data.get('start_playing') is True)), 202

    @app.post('/api/playback/control')
    def control_playback():
        data = body(65536)
        # A program with an access key is no device of its own.
        source = getattr(g, 'key_device', None) or data.get('from')
        return jsonify(devices.control(g.user, source, data.get('to'), data.get('action'), data.get('position'),
                                       data.get('track_ids'), data.get('songs'), data.get('play_next', False), data.get('value'))), 202
