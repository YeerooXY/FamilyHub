"""Library index worker, moved out of create_app."""
import json, os, threading, time
from contextlib import suppress
from ..state import state_path
from ..resources import background_request, lower_background_priority
from ..library.library_index import LibraryIndex
from ..library import library_loudness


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
            deadline = time.monotonic() + 15
            attempted = False

            def pending(digest):
                return time.monotonic() >= loudness_retry.get(digest, 0) and library_measurement(digest) is None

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
                    continue
                record = result['manifest']['import']
                original_digest = record['library_sha256']
                sources = [(original_digest, os.path.join(lib, *record['path'].split('/')))]
                if edition.get('source_sha256') == original_digest and pending(edition['sha256']):
                    try:
                        if selected := listening_versions.select(identifier, original_digest):
                            sources.append((selected[0]['sha256'], selected[1]))
                    except (OSError, ValueError, app.intake.IntakeError):
                        loudness_retry[edition['sha256']] = time.monotonic() + 600
                for digest, path in sources:
                    if not pending(digest):
                        continue
                    if not background_idle() or index_stop.is_set() or (attempted and time.monotonic() >= deadline):
                        return False
                    attempted = True
                    try:
                        library_loudness.measure(app.intake, path, library_loudness.measurement_path(loudness_directory, digest))
                    except (OSError, ValueError, app.intake.IntakeError):
                        loudness_retry[digest] = time.monotonic() + 600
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
            """Purify one library song that has no finished version yet (folder imports skip this at import time).

            Returns False after preparing a song, so the idle loop comes straight back for the next one, and True when
            every song is done or only retries remain."""
            rows = library_index.read('SELECT id, folders, dependencies FROM sources ORDER BY id')
            if rows is None:
                return False
            try:
                done = {name[:-5] for name in os.listdir(finished_audio.directory) if name.endswith('.json')}
            except OSError:
                done = set()
            wanted = in_a_playlist()
            for identifier, folders, dependencies in sorted(rows, key=lambda row: row[0] not in wanted):
                if not background_idle() or library_index.wake.is_set() or not proceed():
                    return False
                if time.monotonic() < prepare_retry.get(identifier, 0):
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
                    continue
                try:
                    prepare_record(finished_audio, listening_versions, lib, result['item'], result['manifest'],
                                   background=lambda: True)
                except (OSError, ValueError, app.intake.IntakeError):
                    prepare_retry[identifier] = time.monotonic() + 3600
                    log.warning('Could not purify a library song; retrying in an hour')
                    return False
                library_index.update({identifier: ()})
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
                                    complete = measure_library_loudness(proceed)
                                    if complete and cfg.get('LIBRARY_PREPARE_WORKER', True):
                                        complete = prepare_library_audio(proceed)
                                finally:
                                    app.intake.CONTROL.background = False
                                    app.intake.CONTROL.cancel = None
                else:
                    complete = False
                library_index.wake.wait(30 if complete else 2)

        index_thread = threading.Thread(target=reconcile_library, name='library-index', daemon=True)
        index_thread.start()
    return index_thread, library_index
