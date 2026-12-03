"""Register movie audio routes and run their background jobs."""
from copy import deepcopy
import json
import os
from pathlib import Path
import re
import secrets
import stat
import subprocess
from threading import Lock, Thread
from time import monotonic

from flask import abort, g, jsonify

from ..movie.movie_media import ITEM
from ..resources import lower_background_priority
from ..state import state_path, write_json


def register(app, cfg, body, allow, access, audio_library):
    from . import audio_tracks as tracks

    lock, listing = Lock(), Lock()
    state = state_path(cfg, '.movie-audio-jobs.json') if cfg.get('STATE_DIR') else None
    jobs = {}
    busy = False
    catalogue = []
    catalogue_until = 0.
    probe_cache = {}

    def save():
        write_json(state, list(jobs.values()))

    if state and state.exists():
        for job in json.loads(state.read_bytes())[-tracks.HISTORY:]:
            if job['state'] in ('Waiting', 'Matching audio', 'Writing audio'):
                job['state'] = 'Interrupted'
                for result in job['results']:
                    if result['state'] in ('Waiting', 'Matching audio', 'Writing audio'):
                        result['state'] = 'Interrupted'
            jobs[job['id']] = job

    def require(operation, count):
        if not access():
            abort(403)
        if not allow('movie-audio-' + operation + ':' + g.user, count, 60):
            abort(429)

    def tools():
        try:
            return app.intake.tool('ffmpeg'), app.intake.tool('ffprobe')
        except app.intake.IntakeError:
            abort(503, 'FFmpeg and FFprobe are required.')

    def list_sources():
        nonlocal catalogue, catalogue_until
        if monotonic() >= catalogue_until:
            catalogue = list(tracks.candidates())
            probe_cache.clear()
            catalogue_until = monotonic() + 30
        return catalogue

    def safe_streams(ffprobe, path):
        try:
            return tracks.probe_audio(ffprobe, path)
        except (OSError, ValueError, subprocess.SubprocessError):
            return []

    @app.post('/api/movies/audio-sources')
    def movie_audio_sources():
        require('sources', 18)
        data = body(4096)
        ident, offset = data.get('item'), data.get('offset')
        if (not isinstance(ident, str) or not re.fullmatch(ITEM, ident, re.I)
                or offset is not None and (type(offset) is not int or not 0 <= offset <= 8000)):
            abort(400)
        library = audio_library(data.get('ticket'))
        item = {}
        if offset is None:
            try:
                item = library('Items/' + ident)
            except (OSError, ValueError):
                return jsonify(error='Could not check the library title. Try again.'), 502
            if not isinstance(item, dict) or item.get('Id') != ident:
                abort(404)
        _, ffprobe = tools()
        if not listing.acquire(blocking=False):
            return jsonify(error='Wait for the current source check to finish.'), 409
        try:
            rows = list_sources()
            if offset is None:
                ranked = [(tracks.source_match(item, path, folder), (root, path, folder)) for root, path, folder in rows]
                ranked.sort(key=lambda pair: pair[0], reverse=True)
                page = [row for score, row in ranked[:tracks.PAGE] if score]
            else:
                page = rows[offset:offset + tracks.PAGE]
            results = []
            ticks = item.get('RunTimeTicks')
            runtime = ticks / 1e7 if item.get('Type') == 'Movie' and type(ticks) is int and ticks > 0 else None
            own = tracks.library_inodes(item) if offset is None else set()
            for root, path, folder in page:
                if tracks.same_as_library(path, folder, own):
                    continue
                if path not in probe_cache:
                    sample = next((file for _, file, group in rows
                                   if folder and not group and file.parent == path and tracks.EPISODE.search(file.stem)), path)
                    probe_cache[path] = safe_streams(ffprobe, sample)
                streams = probe_cache[path]
                if runtime and not any(stream.get('duration') and abs(stream['duration'] - runtime) <= runtime * 0.1
                                       for stream in streams):
                    continue
                if streams:
                    results.append(dict(id=tracks.source_id(path), name=str(path.relative_to(root)) if path != root else root.name,
                                        location='Imports' if root == tracks.SOURCES[-1] else 'Completed downloads',
                                        folder=folder, streams=streams))
            next_page = (0 if len(results) < len(rows) else None) if offset is None else (
                offset + tracks.PAGE if offset + tracks.PAGE < len(rows) else None)
            return jsonify(sources=results, next=next_page)
        finally:
            listing.release()

    def summary(job):
        keys = ('id', 'item', 'name', 'state', 'progress', 'results', 'error')
        return deepcopy({key: job[key] for key in keys if key in job})

    def items(user):
        with lock:
            return [summary(job) for job in reversed(list(jobs.values())) if job['profile'] == user]

    def set_job(job, episode_index=None, **changes):
        with lock:
            job.update(changes)
            if episode_index is not None:
                job['results'][episode_index]['state'] = changes['state']
            save()

    def run(job, library, ident, choice, rows, stream_index, language, title, ffmpeg, ffprobe):
        nonlocal busy
        lower_background_priority()
        try:
            item = library('Items/' + ident, {'fields': 'Path'})
            if item.get('Type') not in ('Movie', 'Episode', 'Season'):
                raise ValueError('Choose a movie, episode or season.')
            pairs = tracks.episode_pairs(library, item, choice, rows)
            if not pairs:
                raise ValueError('No episodes matched the source folder.')
            set_job(job, name=f"Adding {title} audio to {item['Name']}" +
                    (f' ({len(pairs)} episodes)' if choice[2] else ''))
            stream_language = None
            if choice[2]:
                folder_sample = next(file for _, file, group in rows
                                     if not group and file.parent == choice[1] and tracks.EPISODE.search(file.stem))
                selected = next((s for s in tracks.probe_audio(ffprobe, folder_sample) if s['index'] == stream_index), None)
                if not selected:
                    raise ValueError('The selected audio stream is unavailable.')
                stream_language = selected['language']
            set_job(job, results=[dict(id=secrets.token_hex(16), title=episode['Name'], state='Waiting')
                                  for episode, _, _ in pairs])
            for index, (episode, root, source) in enumerate(pairs):
                result = dict(job['results'][index], state='Failed')
                private = None
                try:
                    video = tracks.target_path(episode)
                    sidecar_name = f'{video.stem}.{language}.mka'
                    if os.path.lexists(video.with_name(sidecar_name)):
                        raise ValueError('An added track already exists for this language.')
                    with tracks.opened(video) as video_fd, tracks.opened(source) as source_fd:
                        original = tracks.fingerprint(os.fstat(source_fd))
                        video_stamp = tracks.fingerprint(os.fstat(video_fd))
                        if original[:2] == video_stamp[:2]:
                            raise ValueError('Choose a different source from the library video.')
                    source_tracks = tracks.probe_audio(ffprobe, source, original)
                    target_tracks = tracks.probe_audio(ffprobe, video, video_stamp)
                    selected = next((s for s in source_tracks if s['index'] == stream_index and
                                     (stream_language is None or s['language'] == stream_language)), None)
                    if not selected and stream_language not in (None, 'und'):
                        selected = next((s for s in source_tracks if s['language'] == stream_language), None)
                    target_index = tracks.english(target_tracks)
                    if target_index is None and len(target_tracks) == 1 and target_tracks[0]['language'] == 'und':
                        target_index = target_tracks[0]['index']
                    if not selected or target_index is None:
                        raise ValueError('The selected audio or the library English track is unavailable.')
                    if max(selected['duration'] or 0, *(s['duration'] or 0 for s in target_tracks)) > tracks.MAX_SECONDS:
                        raise ValueError('Choose audio shorter than six hours.')
                    reference = tracks.english(source_tracks)
                    set_job(job, index, state='Matching audio', progress=index / len(pairs))
                    report = tracks.match_track(ffmpeg, video, source, target_index, reference,
                                         selected['index'], original, video_stamp)
                    result['report'] = report
                    set_job(job, index, state='Writing audio', progress=(index + .6) / len(pairs))
                    output, stamp = tracks.write_sidecar(ffmpeg, ffprobe, source, video, selected, language,
                                                  title, report, original, video_stamp)
                    result.update(state='Added', refresh_pending=False)
                    private = dict(source=str(source), root=str(root), source_stamp=original,
                                   sidecar=str(output), sidecar_stamp=stamp)
                    try:
                        item_id = episode['Id']
                        if not re.fullmatch(ITEM, item_id, re.I):
                            raise ValueError('Invalid library item.')
                        library(f'Items/{item_id}/Refresh', {'MetadataRefreshMode': 'FullRefresh'}, refresh=True)
                    except (OSError, ValueError):
                        result['refresh_pending'] = True
                except FileExistsError:
                    result['error'] = 'An added track already exists for this language.'
                except ValueError as error:
                    result['error'] = str(error) if type(error) is ValueError else 'Could not read the audio file.'
                except (OSError, subprocess.SubprocessError, ImportError):
                    tracks.log.warning('Could not add audio for job %s', job['id'])
                    result['error'] = 'Could not read or write the audio. Check the media and folder permissions.'
                with lock:
                    job['results'][index] = dict(result, can_delete=private is not None)
                    if private is not None:
                        job['files'][result['id']] = private
                    save()
            states = [result['state'] for result in job['results']]
            set_job(job, state='Added' if all(s == 'Added' for s in states) else
                    'Some tracks added' if 'Added' in states else 'Failed', progress=1.)
        except ValueError as error:
            set_job(job, state='Failed', error=str(error) if type(error) is ValueError else 'Could not read the library.')
        except Exception:
            tracks.log.exception('Audio job %s failed', job['id'])
            set_job(job, state='Failed', error='Could not finish adding audio.')
        finally:
            with lock:
                busy = False

    @app.post('/api/movies/audio-track')
    def movie_audio_track():
        nonlocal busy
        require('start', 6)
        data = body(2048)
        ident, source, index = (data.get(key) for key in ('item', 'source', 'stream_index'))
        language = data.get('language', 'hu')
        title = data.get('title', tracks.LANGUAGES.get(language, ('', language))[1] if isinstance(language, str) else '')
        if (not isinstance(ident, str) or not re.fullmatch(ITEM, ident, re.I)
                or not isinstance(source, str) or not re.fullmatch(r'[a-f0-9]{64}', source)
                or type(index) is not int or not 0 <= index <= 1023
                or not isinstance(language, str) or not (language in tracks.LANGUAGES or re.fullmatch(r'[a-z]{3}', language))
                or not isinstance(title, str) or not 0 < len(title.strip()) <= 60 or not tracks.safe_name(title.strip())):
            abort(400)
        if state is None:
            return jsonify(error='Audio jobs need a configured server state directory.'), 503
        library = audio_library(data.get('ticket'))
        ffmpeg, ffprobe = tools()
        with lock:
            if busy:
                return jsonify(error='Wait for the current audio job to finish.'), 409
            busy = True
        try:
            if not listing.acquire(blocking=False):
                return jsonify(error='Wait for the current source check to finish.'), 409
            try:
                rows = list_sources()
                choice = next((row for row in rows if tracks.source_id(row[1]) == source), None)
            finally:
                listing.release()
            if not choice:
                return jsonify(error='The source is unavailable. Check the source list again.'), 404
            job = dict(id=secrets.token_hex(16), profile=g.user, item=ident,
                       name=f'Adding {title.strip()} audio', state='Waiting', progress=0., results=[], files={})
            with lock:
                jobs[job['id']] = job
                while len(jobs) > tracks.HISTORY:
                    del jobs[next(iter(jobs))]
                save()
                reply = summary(job)
            worker = Thread(target=run, args=(job, library, ident, choice, rows, index, language, title.strip(), ffmpeg, ffprobe),
                            name='movie-audio-track', daemon=True)
            worker.start()
        finally:
            if 'worker' not in locals() or worker.ident is None:
                with lock:
                    busy = False
        return jsonify(reply), 202

    @app.post('/api/movies/audio-track/<job_id>/delete-source')
    def movie_audio_delete(job_id):
        require('delete', 12)
        data = body(1024)
        result_id = data.get('result')
        _, ffprobe = tools()
        with lock:
            job = jobs.get(job_id)
            if not job or job['profile'] != g.user:
                abort(404)
            if job['state'] in ('Waiting', 'Matching audio', 'Writing audio'):
                return jsonify(error='Wait for the audio job to finish.'), 409
            if result_id is None and len(job['files']) == 1:
                result_id = next(iter(job['files']))
            files = job['files'].get(result_id) if isinstance(result_id, str) else None
            if not files:
                return jsonify(error='This source is already removed or unavailable.'), 409
            source, sidecar = Path(files['source']), Path(files['sidecar'])
            root = Path(files['root'])
            if root not in tracks.SOURCES or not source.is_relative_to(root) or not any(sidecar.is_relative_to(p) for p in tracks.LIBRARIES.values()):
                abort(409)
            try:
                with tracks.opened(sidecar) as added, tracks.opened(source.parent, directory=True) as folder:
                    if tracks.fingerprint(os.fstat(added)) != files['sidecar_stamp'] or not tracks.probe_audio(ffprobe, sidecar, files['sidecar_stamp']):
                        return jsonify(error='The added track could not be verified. The source was kept.'), 409
                    observed = os.stat(source.name, dir_fd=folder, follow_symlinks=False)
                    if tracks.fingerprint(observed) != files['source_stamp'] or not stat.S_ISREG(observed.st_mode):
                        return jsonify(error='The source file changed. It was kept.'), 409
                    os.unlink(source.name, dir_fd=folder)
            except (OSError, ValueError, subprocess.SubprocessError):
                return jsonify(error='Could not verify the track or remove the source.'), 409
            del job['files'][result_id]
            next(result for result in job['results'] if result['id'] == result_id)['can_delete'] = False
            save()
            return jsonify(summary(job))

    return items
