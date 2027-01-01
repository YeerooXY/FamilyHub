"""Music by name on a device of the same profile, for a program with an access key such as Home Assistant or a Siri shortcut.

`find_music.py` decides what the words mean. This module collects what the person can play, makes a list of it, and hands the list to
the device the way "Play here" does (playback_devices.py).
"""
import logging
import random
import threading
from collections import Counter, OrderedDict
from types import SimpleNamespace

from flask import g, jsonify, request

from ..library.review_confidence import recording_labels
from ..playlist.playlists import library_match_key
from ..wiring.app_errors import ApiError
from ..wiring.app_text import in_hungarian
from .device_queue import RECORDING
from .find_music import ANYTHING, ASKED, DAILY, Found, Library, fit, plain, search, shelf, split_request, words
from .home_albums import match_tracks
from .home_radio import shortcuts

# Songs in a mix of an artist or a genre, and seconds an album waits for its real order.
MIX, ORDER_SECONDS = 200, 2.5
# A request by name comes from no device.
NOBODY = '0' * 32
# A voice assistant reads these aloud, in the language its request prefers.
TEXTS = {
    'plays': ('Playing {0} on {1}.', '{0} indul itt: {1}.'),
    'goes on': ('The music goes on on {0}.', 'Folytatódik a zene itt: {0}.'),
    'by': ('{0} by {1}', '{1}: {0}'),
    'daily': ('Daily mix', 'Napi mix'),
    'nothing': ('Nothing was found for {0}.', 'Nincs találat erre: {0}.'),
    'empty': ('There is no music in the library yet.', 'Még nincs zene a könyvtárban.'),
    'closed': ('Open FamilyHub on a device first.', 'Előbb nyisd meg a FamilyHubot egy eszközön.'),
    'which': ('Say which device to use: {0}.', 'Mondd meg, melyik eszközön szóljon: {0}.'),
    'unknown': ('FamilyHub is not open on {0}. It is open on: {1}.', 'A FamilyHub nincs nyitva itt: {0}. Itt van nyitva: {1}.'),
    'gone': ('This music is no longer there. Search for it again.', 'Ez a zene már nincs meg. Keress rá újra.'),
    'online': ('YouTube did not answer. Try again in a moment.', 'A YouTube nem válaszolt. Próbáld újra egy kicsit később.'),
    'wait': ('Too many requests. Wait a minute.', 'Túl sok kérés. Várj egy percet.'),
}
log = logging.getLogger('music_web')


def say(text, *values):
    return TEXTS[text][in_hungarian()].format(*values)


def choose(devices, wanted):
    """The device a request means, by id or name. Without either: the one this profile's music is on, or the only one that is open."""
    if not devices: raise ApiError(say('closed'), 409)
    if wanted:
        fits = [(0 if device['id'] == wanted else fit(words(device['name']), words(wanted)), device) for device in devices]
        best = min((value for value, _ in fits if value is not None), default=None)
        devices, open_now = [device for value, device in fits if value is not None and value == best], devices
        if not devices: raise ApiError(say('unknown', wanted, ', '.join(device['name'] for device in open_now)), 409)
    current = next((device for device in devices if device['active']), None) or next((device for device in devices if device['playing']), None)
    if current: return current
    names = list(dict.fromkeys(device['name'] for device in devices))
    if len(names) > 1: raise ApiError(say('which', ', '.join(names)), 409)
    # An app that was opened again is here twice for a moment.
    return min(devices, key=lambda device: device['age'])


def soon(work, seconds):
    """What `work` returns within this time, or None. It runs on, so its cache is filled the next time."""
    done = []

    def run():
        try: done.append(work())
        except Exception as error: log.info('An album kept the order of the library: %s', type(error).__name__)

    thread = threading.Thread(target=run, name='album-order', daemon=True)
    thread.start()
    thread.join(seconds)
    return done[0] if done else None


def one_of_each(tracks):
    """A song saved twice plays once."""
    songs = {}
    for track in tracks: songs.setdefault(library_match_key(track['title'], track['channel']), track)
    return list(songs.values())


def queue_of(tracks, shuffle):
    """The list as a device takes it over. The names help a device whose copy of the library is older."""
    tracks = tracks[:1000]
    names = [dict(id=track['id'], title=(track.get('title') or '')[:200], channel=(track.get('channel') or '')[:200]) for track in tracks[:MIX]]
    return dict(track_ids=[track['id'] for track in tracks], index=0, songs=names, **({} if shuffle is None else dict(shuffle=shuffle)))


def register(app, body, allow, devices, library_tracks, get_index, playlist_store, catalogue_lock, history, profiles, album):
    """`album(name, artist)` looks an album up with its songs in order. `profiles` is None without family profiles."""
    gate = threading.Lock()
    kept = SimpleNamespace(stamp=None, library=None, tracks={})
    # What YouTube had for a wish the library could not fulfil, so that the result can be played by its id.
    offered = OrderedDict()

    def library():
        index = get_index()
        stamp = index.generation if index is not None and index.ready else None
        with gate:
            if stamp is None or kept.stamp != stamp:
                tracks = [track for track in library_tracks() if not track.get('preparing') and RECORDING.fullmatch(track['id'])]
                kept.stamp, kept.library, kept.tracks = stamp, Library(tracks), {track['id']: track for track in tracks}
            return kept.library, kept.tracks

    def playlists(tracks):
        """(id, name, own, songs) of the playlists this person sees. An album that was only opened is no playlist."""
        rows = []
        with catalogue_lock:
            for owner in [g.user, *(profile['id'] for profile in (profiles.list() if profiles else ()) if profile['id'] != g.user)]:
                for playlist in playlist_store.list(owner):
                    if playlist.get('album_view') or owner != g.user and not (playlist.get('shared') is True or g.user in playlist.get('co_authors', [])):
                        continue
                    sources = (row.get('source_id') or (row.get('match') or {}).get('id') for row in playlist['tracks'])
                    rows.append((playlist['id'], playlist['name'], owner == g.user, [tracks[source] for source in sources if source in tracks]))
        return rows

    def events():
        return [] if profiles and profiles.preferences(g.user).get('listening_history_paused') else history.events(g.user)

    def plays():
        return Counter(event['recording_id'] for event in events())

    def online(query, artist):
        """The first song YouTube has for a wish that the library cannot fulfil."""
        wish = f'{artist} {split_request(query)[0]}'.strip()[:200]
        try:
            rows = app.intake.cmd_search(SimpleNamespace(query=wish, limit=10, offset=0, main_only=True))['results']
        except Exception as error:
            log.warning('A search by name failed: %s', type(error).__name__)
            raise ApiError(say('online'), 503)
        row = next((row for row in rows if isinstance(row.get('duration'), (int, float)) and 45 <= row['duration'] <= 1200), None)
        if row is None: return []
        title, channel = recording_labels({**row, 'kind': 'youtube'})
        found = Found('song', row['id'], title, channel, [dict(id=row['id'], title=title, channel=channel)])
        with gate:
            offered[found.id] = found
            while len(offered) > 100: offered.popitem(last=False)
        return [found]

    def matches(query, kind, artist, limit):
        shelves, tracks = library()
        found, wish = search(shelves, playlists(tracks), query, kind, artist, plays(), limit), plain(query)
        # "Some music" is no name, and "daily mix" is one unless a playlist has it.
        if kind in (None, 'playlist') and not artist and (wish in ANYTHING or DAILY.fullmatch(wish) and not (found and found[0].fit == 0)):
            return [daily()]
        return found or (online(query, artist) if kind in (None, 'song', 'artist') and plain(f'{query} {artist}') else [])

    def daily():
        """The Daily mix of Home, for a wish without a name."""
        tracks = library()[1]
        mix = next((row for row in shortcuts(list(tracks.values()), events(), [], history.utc(), history.timestamp) if row['key'] == 'daily'), None)
        if mix is None: raise ApiError(say('empty'), 404)
        return Found('playlist', 'daily', say('daily'), '', [tracks[identifier] for identifier in mix['track_ids']])

    def in_order(found, shuffle):
        """The songs of a result in the order they play in."""
        songs = one_of_each(found.tracks) if found.kind != 'playlist' else list(found.tracks)
        if shuffle or shuffle is None and not found.ordered:
            random.shuffle(songs)
        elif found.kind == 'album' and len(songs) > 1:
            listed = soon(lambda: album(found.name, found.artist), ORDER_SECONDS)
            places = {}
            for row in match_tracks(listed['tracks'], songs) if listed else (): places.setdefault(row.get('source_id'), len(places))
            songs.sort(key=lambda track: places.get(track['id'], len(places)))
        elif not found.ordered:
            count = plays()
            songs.sort(key=lambda track: -count[track['id']])
        return songs if found.ordered else songs[:MIX]

    def shown(found):
        cover = next((track['id'] for track in found.tracks if len(track['id']) == 11), None)
        return dict(id=found.id, type=found.kind, name=found.name, artist=found.artist, songs=len(found.tracks),
                    cover=f'/api/artwork/{cover}' if cover else None)

    def text(value, most):
        if value is None: return ''
        if not isinstance(value, str) or len(value) > most: raise ApiError('Send a shorter text.')
        return ' '.join(value.split())

    def asked(values):
        kind = text(values.get('type'), 20) or 'any'
        if kind not in ASKED: raise ApiError('Choose a playlist, artist, album, song or genre.')
        return text(values.get('query'), 200), ASKED[kind], text(values.get('artist'), 200)

    @app.get('/api/playback/find')
    def find_by_name():
        """What a name can mean, the best first. A kind without a name lists everything of that kind."""
        if not allow('find-by-name:' + g.user, 60, 60): raise ApiError(say('wait'), 429)
        query, kind, artist = asked(request.args)
        limit = min(max(request.args.get('limit', 20, type=int), 1), 2000)
        if query or artist: return jsonify(results=[shown(found) for found in matches(query, kind, artist, limit)])
        shelves, tracks = library()
        return jsonify(results=[shown(found) for found in shelf(shelves, playlists(tracks), kind)[:limit]])

    @app.post('/api/playback/play')
    def play_by_name():
        """Plays what a name or the id of a result stands for on one of this person's devices."""
        if not allow('play-by-name:' + g.user, 30, 60): raise ApiError(say('wait'), 429)
        data = body(4096)
        query, kind, artist = asked(data)
        identifier, shuffle = text(data.get('id'), 700), data.get('shuffle')
        if shuffle not in (None, True, False): raise ApiError('Send shuffle as true or false.')
        device = choose(devices.list(g.user), text(data.get('device'), 100))
        if identifier:
            shelves, tracks = library()
            found = daily() if identifier == 'playlist:daily' else shelves.opened(identifier, playlists(tracks)) or offered.get(identifier)
            if found is None: raise ApiError(say('gone'), 404)
        elif kind is None and not artist and plain(query) in ANYTHING:
            if device['track']:
                devices.control(g.user, NOBODY, device['id'], 'play')
                return jsonify(device=dict(id=device['id'], name=device['name']), playing=None, message=say('goes on', device['name'])), 202
            found = daily()
        else:
            results = matches(query, kind, artist, 1)
            if not results: raise ApiError(say('nothing', query or artist), 404)
            found = results[0]
        sent = devices.start(g.user, device['id'], queue_of(in_order(found, shuffle), shuffle), app.extensions.get('listening_rooms'))
        name = say('by', found.name, found.artist) if found.artist else found.name
        return jsonify(id=sent['id'], device=dict(id=device['id'], name=device['name']), playing=shown(found),
                       message=say('plays', name, device['name'])), 202
