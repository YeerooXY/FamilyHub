"""Library index worker, moved out of create_app."""
import json, os, threading, time
from contextlib import suppress
from ..logs import swallowed
from ..state import state_path
from ..resources import background_request, lower_background_priority
from ..library.library_index import LibraryIndex
from ..library import library_loudness

TURN_SECONDS = 60  # What measuring and preparing each get before the index is brought up to date again.


def due(retries, key):
    return time.monotonic() >= retries.get(key, (0, 0))[1]


def put_off(retries, key, first, longest):
    """The more often a song failed, the later it is tried again. With a fixed wait, enough songs that always fail come
    round again before the rest of the library gets its turn (24 Dec 2026: 517 of them held back 9,783 songs)."""
    tries = retries.get(key, (0, 0))[0]
    retries[key] = tries + 1, time.monotonic() + min(longest, first * 2 ** tries)


def start(app, ctx):
    index_thread = library_index = None
    background_idle, catalogue_review, cfg, finished_audio, index_stop, lib, library_dependencies, library_dependency_stamp, library_measurement, listening_versions, log, loudness_directory, prepare_record, project_library_record, prepare_record, resources, saved_source, ws = ctx.background_idle, ctx.catalogue_review, ctx.cfg, ctx.finished_audio, ctx.index_stop, ctx.lib, ctx.library_dependencies, ctx.library_dependency_stamp, ctx.library_measurement, ctx.listening_versions, ctx.log, ctx.loudness_directory, ctx.prepare_record, ctx.project_library_record, ctx.prepare_record, ctx.resources, ctx.saved_source, ctx.ws
    if cfg.get('LIBRARY_INDEX_WORKER', cfg['PUBLIC_ORIGIN'] != 'https://music.test'):
        library_index = LibraryIndex(state_path(cfg, '.library-index.sqlite3'), ws, app.intake.ID_RE,
                                     [ws, lib, cfg['REQUIRE_FINISHED_AUDIO'], 'audio-quality-v1'], library_dependencies,
                                     library_dependency_stamp, project_library_record)
        app.extensions['music'].library_index = library_index
        loudness_retry = {}

        def measure_library_loudness(proceed):
            rows = library_index.read('SELECT id, folders, dependencies FROM sources ORDER BY id')
            if rows is None:
                return False
            deadline = time.monotonic() + TURN_SECONDS
            attempted = False

            def pending(digest):
                return due(loudness_retry, digest) and library_measurement(digest) is None

            for identifier, folders, dependencies in rows:
                if not background_idle() or library_index.wake.is_set() or not proceed():
                    return False
                edition = listening_versions.versions.get(identifier, {})
                entry_digests = {row[3] for row in json.loads(dependencies)}
                if edition.get('source_sha256') in entry_digests:
                    entry_digests.add(edition['sha256'])
                if not any(pending(digest) for digest in entry_digests):
                    continue
                result = saved_source(identifier, candidates=json.loads(folders))
                if not result:
                    for digest in entry_digests:
                        put_off(loudness_retry, digest, 600, 86400)
                    continue
                record = result['manifest']['import']
                original_digest = record['library_sha256']
                sources = [(original_digest, os.path.join(lib, *record['path'].split('/')))]
                if edition.get('source_sha256') == original_digest and pending(edition['sha256']):
                    try:
                        if selected := listening_versions.select(identifier, original_digest):
                            sources.append((selected[0]['sha256'], selected[1]))
                    except (OSError, ValueError, app.intake.IntakeError):
                        put_off(loudness_retry, edition['sha256'], 600, 86400)
                for digest, path in sources:
                    if not pending(digest):
                        continue
                    if not background_idle() or index_stop.is_set() or (attempted and time.monotonic() >= deadline):
                        return False
                    attempted = True
                    try:
                        library_loudness.measure(app.intake, path, library_loudness.measurement_path(loudness_directory, digest))
                    except Exception as error:  # One odd song must not end the worker.
                        put_off(loudness_retry, digest, 600, 86400)
                        swallowed(__name__, 'measure_library_loudness', error)
                    else:
                        loudness_retry.pop(digest, None)
                        library_index.update({identifier: ()})
            return True

        prepare_retry = {}
        playlist_songs = {'checked': 0.0, 'ids': set()}

        def in_a_playlist():
            # With thousands of songs left, the ones people put in playlists get their finished version first.
            if time.monotonic() >= playlist_songs['checked']:
                playlist_songs.update(checked=time.monotonic() + 300, ids=ctx.playlist_recordings())
            return playlist_songs['ids']

        def prepare_library_audio(proceed):
            """Purify library songs that have no finished version yet (folder imports skip this at import time).

            Returns False when its turn is over, so the idle loop comes straight back for the next ones, and True when
            every song is done or only retries remain."""
            rows = library_index.read('SELECT id, folders, dependencies FROM sources ORDER BY id')
            if rows is None:
                return False
            deadline = time.monotonic() + TURN_SECONDS
            try:
                done = {name[:-5] for name in os.listdir(finished_audio.directory) if name.endswith('.json')}
            except OSError:
                done = set()
            wanted = in_a_playlist()
            for identifier, folders, dependencies in sorted(rows, key=lambda row: row[0] not in wanted):
                if not background_idle() or library_index.wake.is_set() or not proceed():
                    return False
                if not due(prepare_retry, identifier):
                    continue
                entries = json.loads(dependencies)
                if not entries:
                    continue
                edition = listening_versions.versions.get(identifier, {})
                digest = entries[0][3]
                selected = edition.get('sha256', digest) if edition.get('source_sha256') == digest else digest
                if finished_audio.key(selected) in done:
                    continue
                result = saved_source(identifier, candidates=json.loads(folders))
                if not result:
                    put_off(prepare_retry, identifier, 3600, 7 * 86400)
                    continue
                try:
                    prepare_record(finished_audio, listening_versions, lib, result['item'], result['manifest'],
                                   background=lambda: True)
                except Exception as error:  # One odd song must not end the worker.
                    put_off(prepare_retry, identifier, 3600, 7 * 86400)
                    swallowed(__name__, 'prepare_library_audio', error)
                else:
                    prepare_retry.pop(identifier, None)
                    library_index.update({identifier: ()})
                if time.monotonic() >= deadline:
                    return False
            return True

        def reconcile_library():
            lower_background_priority()
            background_request.set(True)

            def proceed():
                resources.yield_to_requests(index_stop.is_set)
                return not index_stop.is_set()

            while not index_stop.is_set():
                library_index.wake.clear()
                if background_idle():
                    with app.app_context():
                        complete = library_index.reconcile(proceed)
                        if complete:
                            with suppress(OSError):
                                catalogue_review.flush()
                            if cfg.get('LIBRARY_LOUDNESS_WORKER', cfg['PUBLIC_ORIGIN'] != 'https://music.test'):
                                app.intake.CONTROL.background = True
                                app.intake.CONTROL.cancel = index_stop
                                try:
                                    # Neither waits for the other to end: songs that could not be measured once held
                                    # back every finished version.
                                    complete = measure_library_loudness(proceed)
                                    if cfg.get('LIBRARY_PREPARE_WORKER', True):
                                        complete = prepare_library_audio(proceed) and complete
                                finally:
                                    app.intake.CONTROL.background = False
                                    app.intake.CONTROL.cancel = None
                else:
                    complete = False
                library_index.wake.wait(30 if complete else 2)

        index_thread = threading.Thread(target=reconcile_library, name='library-index', daemon=True)
        index_thread.start()
    return index_thread, library_index
