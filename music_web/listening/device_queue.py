"""The queue a device plays from, as devices report it and hand it on."""
import re

RECORDING = re.compile(r'(?:[A-Za-z0-9_-]{11}|local-[0-9a-f]{16})')
# A queued song may still be a suggestion by name; the device that plays it finds the recording.
QUEUEABLE = re.compile(RECORDING.pattern + r'|(?:deezer|spotify):[A-Za-z0-9]{1,64}')


class DeviceError(ValueError):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def song_names(value):
    """Names sent along for songs the receiving device may not know."""
    if (not isinstance(value, list) or len(value) > 200
            or any(not isinstance(song, dict) or not isinstance(song.get('id'), str) or not QUEUEABLE.fullmatch(song['id'])
                   or any(not isinstance(song.get(key), str) or len(song[key]) > 300 for key in ('title', 'channel')) for song in value)):
        raise DeviceError('Invalid song names.')
    return [{key: song[key] for key in ('id', 'title', 'channel')} for song in value]


def playback_queue(value):
    if isinstance(value, dict):
        ids, index = value.get('track_ids'), value.get('index')
        modes = {key: value[key] for key in ('shuffle', 'repeat_mode', 'autoplay', 'radio') if key in value}
        if (isinstance(ids, list) and len(ids) <= 1000
                and all(isinstance(item, str) and RECORDING.fullmatch(item) for item in ids)
                and type(index) is int and (0 <= index < len(ids) if ids else index == -1)
                and type(modes.get('shuffle', False)) is bool
                and modes.get('repeat_mode', 'off') in ('off', 'all', 'one')
                and type(modes.get('autoplay', True)) is bool
                and type(modes.get('radio', False)) is bool):
            queued = value.get('queued') or []
            if not isinstance(queued, list) or len(queued) > len(ids) or any(type(at) is not int or not 0 <= at < len(ids) for at in queued):
                raise DeviceError('Invalid playback queue.')
            # "queued": places of songs the listener queued. They play first, even with shuffle on.
            if queued: modes['queued'] = list(queued)
            if value.get('songs'): modes['songs'] = song_names(value['songs'])
            return dict(track_ids=list(ids), index=index, **modes)
    raise DeviceError('Invalid playback queue.')


def current_recording(queue):
    return queue['track_ids'][queue['index']] if queue and queue['track_ids'] else None


def with_queued_songs(resume, control):
    """The queue as its device would have it after picking up a "queue" control it has not fetched yet."""
    ids, index = resume['track_ids'], resume['index']
    added = [item for item in control['track_ids'] if RECORDING.fullmatch(item)]
    queued = {at for at in resume.get('queued', []) if at > index}
    at = index + 1
    if not control['play_next']:
        while at in queued: at += 1
    added = added[:1000 - at]
    if not added: return resume
    ids = (ids[:at] + added + ids[at:])[:1000]
    places = sorted({p + len(added) if p >= at else p for p in queued} | set(range(at, at + len(added))))
    return {**resume, 'track_ids': ids, 'queued': [p for p in places if p < len(ids)],
            'songs': [*control['songs'], *resume.get('songs', [])][:200]}
