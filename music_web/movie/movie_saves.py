"""Films saved to a phone or computer: the check before a film may leave the server, whose turn it is, and the speed.

A device never receives the library file. It copies the video pieces Jellyfin builds for playback, so nothing else that
was inside the file travels with it. The check still looks for programs and known malware first, and without a working
virus scanner nothing is saved.
"""
from concurrent.futures import ThreadPoolExecutor
import json
import logging
from pathlib import Path
import re
import socket
import struct
import subprocess
from tempfile import TemporaryDirectory
from threading import Lock
import time

from flask import abort, g, jsonify, request, session

from . import release_safety
from .movie_media_urls import ITEM


log = logging.getLogger(__name__)
SAVE_QUERY = 'fhSave'
CLAMD = '/run/clamav/clamd.ctl'
PIECE = 20 << 20  # clamd takes 25 MB per stream on Debian
CONTAINERS = {'matroska', 'webm', 'mov', 'mp4', 'avi', 'mpegts', 'mpeg', 'asf', 'ogg', 'flv'}
ATTACHMENTS = re.compile(r'(?:font/|image/|application/(?:x-)?(?:font|truetype|vnd\.ms-opentype))', re.I)
SIDECARS = {'.srt', '.ass', '.ssa', '.vtt', '.sub', '.idx', '.sup', '.nfo', '.txt', '.jpg', '.jpeg', '.png', '.webp'}
OTHERS = re.compile(r'/api/library/[^/]+/(?:download|playback/|playback-source/)|/api/files/.*(?:download|content)')
BUSY = 20  # seconds after the last film piece or song during which saving stays slow
SLOW = 1 << 20  # bytes per second while others use the server; a streamed film needs about the same
TURN = 90  # seconds without a piece after which another device may start


class Traffic:
    """Whether someone else uses the server now, and which device is saving."""

    def __init__(self, clock=time.monotonic, sleep=time.sleep):
        self.clock, self.sleep, self.lock = clock, sleep, Lock()
        self.others = self.turn = float('-inf')
        self.owner = None

    def other(self):
        self.others = self.clock()

    def claim(self, owner):
        with self.lock:
            now = self.clock()
            if self.owner not in (None, owner) and now - self.turn < TURN:
                return False
            self.owner, self.turn = owner, now
            return True

    def release(self, owner):
        with self.lock:
            if self.owner == owner:
                self.owner = None

    def pace(self, size):
        if self.clock() - self.others < BUSY:
            self.sleep(size / SLOW)


class ScannerDown(Exception):
    """The virus scanner did not answer, so nothing can be called clean."""


def scan(data, path=CLAMD):
    """The name of the malware clamd finds in the bytes, or None."""
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as link:
            link.settimeout(60)
            link.connect(path)
            link.sendall(b'zINSTREAM\0')
            for start in range(0, len(data), 1 << 16):
                part = data[start:start + (1 << 16)]
                link.sendall(struct.pack('!I', len(part)) + part)
            link.sendall(struct.pack('!I', 0))
            reply = b''
            while len(reply) < 4096 and (part := link.recv(1024)):
                reply += part
    except (OSError, AttributeError) as error:  # Windows has no AF_UNIX
        raise ScannerDown(type(error).__name__) from None
    text = reply.rstrip(b'\0\n').decode('utf-8', 'replace')
    if text.endswith(' FOUND'):
        return text.partition(': ')[2][:-6][:80]
    if text != 'stream: OK':
        raise ScannerDown('unexpected answer')
    return None


def ends(path):
    """The first and last part of a file. Whatever hides in a video sits in its header or behind its end."""
    size = path.stat().st_size
    with path.open('rb') as file:
        yield file.read(PIECE)
        if size > PIECE:
            file.seek(max(PIECE, size - PIECE))
            yield file.read(PIECE)


def probe(path):
    result = subprocess.run(['ffprobe', '-v', 'error', '-protocol_whitelist', 'file', '-show_streams', '-show_format', '-of', 'json', str(path)],
                            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=60)
    return json.loads(result.stdout or b'{}')


def attached(path, streams):
    """The contents of each file inside the video, such as fonts and covers, never written under their own names."""
    covers = {stream['index'] for stream in streams if stream.get('codec_type') != 'attachment'}
    if covers:
        # Covers are the first packets of a file. Asking for one stream only, or copying it with ffmpeg, reads the whole film.
        found = subprocess.run(['ffprobe', '-v', 'error', '-protocol_whitelist', 'file', '-show_packets', '-show_data', '-read_intervals',
                                f'%+#{len(covers)}', '-of', 'json', str(path)], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                               stderr=subprocess.DEVNULL, timeout=60)
        packets = [packet for packet in json.loads(found.stdout or b'{}').get('packets') or [] if packet.get('stream_index') in covers]
        if len(packets) != len(covers):
            raise ScannerDown('a cover could not be read')
        for packet in packets:
            # Each line reads "00000010: ffd8 ffe0 ...  text".
            yield bytes.fromhex(''.join(line[10:49] for line in packet.get('data', '').splitlines() if line))[:PIECE]
    for stream in streams:
        number = stream['index']
        if number in covers:
            continue
        with TemporaryDirectory(prefix='film-check-') as folder:
            target = Path(folder) / 'part'
            subprocess.run(['ffmpeg', '-v', 'error', '-protocol_whitelist', 'file', f'-dump_attachment:{number}', str(target),
                            '-i', str(path), '-t', '0', '-map', '0:v:0', '-f', 'null', '-'], stdin=subprocess.DEVNULL,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=60)
            if target.is_file():
                with target.open('rb') as file:
                    yield file.read(PIECE)


def named(stream):
    return {key.lower(): str(value) for key, value in (stream.get('tags') or {}).items()}


def problem(path, scan=scan, probe=probe, attached=attached):
    """Why this film may not be saved, or None. Raises ScannerDown when that cannot be told."""
    beside = [file for file in path.parent.iterdir() if file.is_file() and not file.is_symlink()]
    if release_safety.program({'name': file.name} for file in beside):
        return 'program'
    found = probe(path)
    streams = found.get('streams') or []
    if (not CONTAINERS & set(str((found.get('format') or {}).get('format_name', '')).split(','))
            or not any(stream.get('codec_type') == 'video' for stream in streams)):
        return 'not_video'
    # ffmpeg lists an attached picture as a video stream, also when the "picture" is a program with a picture's type.
    inside = [stream for stream in streams if stream.get('codec_type') == 'attachment'
              or (stream.get('disposition') or {}).get('attached_pic') or named(stream).get('filename')]
    for stream in inside:
        tags = named(stream)
        if release_safety.program([{'name': tags.get('filename', '')}]) or not ATTACHMENTS.match(tags.get('mimetype', '')):
            return 'program'
    small = [file for file in beside if file.name.startswith(path.stem) and file.suffix.lower() in SIDECARS]
    for parts in (ends(path), attached(path, inside), *(ends(file) for file in small)):
        for data in parts:
            if name := scan(data):
                log.warning('film save refused: malware=%s', name)
                return 'malware'
    return None


REASONS = {'program': 'This copy has a program in it, so it was not saved. Tell the server admin.',
           'malware': 'The virus check found a problem in this copy, so it was not saved. Tell the server admin.',
           'not_video': 'This file is not a video, so it was not saved. Tell the server admin.'}


def register(app, cfg, body, allow, audio_library, traffic, check=problem):
    from ..library.audio_tracks import target_path
    pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix='film-check')
    results, lock = {}, Lock()

    @app.before_request
    def notice_others():
        if OTHERS.match(request.path):
            traffic.other()

    def run(key, path):
        try:
            answer = check(path) or 'clean'
        except ScannerDown as error:
            log.error('film check unavailable: scanner=%s', error)
            answer = 'unavailable'
        except (OSError, ValueError, subprocess.SubprocessError) as error:
            log.warning('film check failed cause=%s', type(error).__name__)
            answer = 'unavailable'
        with lock:
            results[key] = answer

    @app.post('/api/movies/saves/check')
    def movie_save_check():
        """Where the check of one film stands. The device asks again while it says checking or waiting."""
        data = body()
        item_id = data.get('item')
        if g.user not in cfg.get('JELLYFIN_PROFILES', {}):
            return jsonify(error='Movies are not set up for this profile.'), 404
        if not isinstance(item_id, str) or not re.fullmatch(ITEM, item_id, re.I):
            abort(400)
        if not allow('movie-save:' + g.user, 60, 60):
            return jsonify(error='Wait a minute before saving more films.'), 429
        library = audio_library(data.get('ticket'))
        try:
            item = library('Items/' + item_id, {'fields': 'Path,MediaSources'})
            path = target_path((item.get('MediaSources') or [item])[0])
            if path.is_symlink():
                raise ValueError('linked file')
            facts = path.stat()
        except (OSError, ValueError, AttributeError, KeyError) as error:
            log.warning('film check failed cause=%s', type(error).__name__)
            return jsonify(error='The server could not open this film. Try again.'), 502
        key = str(path), facts.st_size, facts.st_mtime_ns
        with lock:
            answer = results.get(key)
            if answer is None:
                results[key] = 'checking'
                while len(results) > 200:
                    results.pop(next(iter(results)))
                pool.submit(run, key, path)
                answer = 'checking'
            elif answer == 'unavailable':
                del results[key]  # the next request tries again
        if answer in REASONS:
            return jsonify(state='refused', error=REASONS[answer])
        if answer == 'unavailable':
            return jsonify(state='unavailable', error='The virus check on the server is not running, so films cannot be saved. Tell the server admin.')
        if answer == 'clean':
            answer = 'ready' if traffic.claim((g.user, session.get('sid'))) else 'waiting'
        return jsonify(state=answer)

    @app.post('/api/movies/saves/done')
    def movie_save_done():
        """A device finished, paused or removed its film, so the next one may start."""
        traffic.release((g.user, session.get('sid')))
        return jsonify(done=True)
