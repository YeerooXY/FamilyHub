"""Routes and helpers moved out of create_app. Dependencies arrive in `ctx`, so every body keeps its original names."""
from types import SimpleNamespace
import os
from concurrent.futures import Future, TimeoutError as FutureTimeout
from pathlib import Path
from ..library.genres import artist_name
from ..library.review_confidence import recording_labels
from ..library.library_index import file_stamp, library_folders, source_id as folder_source_id
from ..library import library_loudness, text_repair
from .app_errors import ApiError
from ..logs import swallowed


def register(app, ctx):
    catalogue_review, finished_audio, genre_labels, lib, library_index_now, library_record, listening_versions, loudness_directory, music_manifests, pending_scan, resources, saved_source, scan_lock, song_analysis, ws = ctx.catalogue_review, ctx.finished_audio, ctx.genre_labels, ctx.lib, ctx.library_index_now, ctx.library_record, ctx.listening_versions, ctx.loudness_directory, ctx.music_manifests, ctx.pending_scan, ctx.resources, ctx.saved_source, ctx.scan_lock, ctx.song_analysis, ctx.ws

    def library_dependencies(folders):
        found = []
        for folder in folders:
            try:
                _, manifest = app.intake.read_manifest(os.path.join(ws, folder))
                record = manifest.get('import')
                if record and manifest['edit'] is None and manifest['source']['kind'] in ('youtube', 'local'):
                    found.append([folder, manifest['audio']['file'], record['path'], record['library_sha256'],
                                  artist_name(manifest['source'], record)])
            except (OSError, ValueError, app.intake.IntakeError) as error:
                swallowed(__name__, "library_dependencies", error)
                continue
        return found

    def library_dependency_stamp(identifier, dependencies):
        stamps = []
        for folder, audio, path, digest, artist in dependencies:
            overrides = catalogue_review.overrides(identifier, digest)
            genre = genre_labels.cache.get((overrides.get('artist') or artist).casefold(), {}).get('genre')
            edition = listening_versions.versions.get(identifier, {})
            if edition.get('source_sha256') != digest:
                edition = {}
            selected = edition.get('sha256', digest)
            finished = os.path.join(finished_audio.directory, finished_audio.key(selected))
            stamps.append([file_stamp(os.path.join(ws, folder, audio)), file_stamp(os.path.join(lib, path)),
                           file_stamp(os.path.join(ws, edition['file'])) if edition else None,
                           file_stamp(finished + '.json'), file_stamp(finished + '.flac'),
                           file_stamp(os.path.join(ws, '.playback-' + selected + '.json')),
                           file_stamp(library_loudness.measurement_path(loudness_directory, digest)),
                           file_stamp(library_loudness.measurement_path(loudness_directory, selected)) if selected != digest else None,
                           overrides, genre, edition, song_analysis.rows.get(identifier + ':' + digest)])
        return stamps

    def project_library_record(identifier, candidates):
        try:
            result = saved_source(identifier, candidates=candidates)
            if result:
                manifest = result['manifest']
                record, source = manifest['import'], manifest['source']
                # Songs still waiting for their finished version are listed now and play from the original until it exists (29 Nov 2026).
                track, _ = library_record(result, allow_unfinished=True, measure_missing=False)
                digest = record['library_sha256']
                return track, record.get('added_at'), digest, source['kind'], catalogue_review.overrides(identifier, digest)
        except (OSError, ValueError, ApiError, app.intake.IntakeError) as error:
            swallowed(__name__, "project_library_record", error)

    def refresh_library_item(path):
        if library_index_now() is not None:
            folder = os.path.basename(path)
            if app.intake.ID_RE.fullmatch(folder) and (identifier := folder_source_id(folder)):
                library_index_now().update({identifier: (folder,)})

    def library_tracks(keep_going=None):
        if library_index_now() is not None and (tracks := library_index_now().query()) is not None:
            return tracks
        if keep_going is not None:
            return scan_library(keep_going, background=True)
        with scan_lock:
            leader = pending_scan[0] is None
            if leader:
                pending_scan[0] = Future()
            scan = pending_scan[0]
        if leader:
            try:
                scan.set_result(scan_library(lambda: True))
            except BaseException as error:
                # Waiting requests must always be released, even when the scan ends in something other than an Exception.
                scan.set_exception(error)
                if not isinstance(error, Exception):
                    raise
            finally:
                with scan_lock:
                    pending_scan[0] = None
        try:
            # Short wait: during a cold start the first scan is slow, and parked requests must not fill every worker (29 Nov 2026, 22:11).
            return [track.copy() for track in scan.result(timeout=8)]
        except FutureTimeout:
            raise ApiError("The library is busy. Try again in a moment.", 503)

    def scan_library(keep_going, *, background=False):
        rows = []
        sources = library_folders(ws, app.intake.ID_RE)
        for identifier, candidates in sorted(sources.items()):
            if background:
                resources.yield_to_requests(lambda: not keep_going())
            if not keep_going():
                break
            if projected := project_library_record(identifier, sorted(candidates)):
                rows.append(projected[0])
        return rows

    def history_metadata(ids):
        # The index sits on the fast disk. One file per song on the big one took the leaderboard 14 s (28 Dec 2026).
        index = library_index_now()
        tracks = index.labels(ids) if index is not None else {}
        ids = set(ids) - tracks.keys()
        if not ids:
            return tracks
        for manifest in music_manifests(Path(ws), ids):
            source, record = manifest['source'], manifest.get('import')
            identifier = source.get('id', manifest['id'])
            if identifier not in ids or identifier in tracks and not record:
                continue
            overrides = catalogue_review.overrides(identifier, record['library_sha256']) if record else {}
            record = record or {}
            title, artist = recording_labels(source, record)
            title, artist, album = text_repair.repair([title, artist, record.get('album')])
            artist = overrides.get('artist') or artist
            with genre_labels.lock:
                genre = genre_labels.cache.get(artist.casefold(), {}).get('genre')
            tracks[identifier] = dict(title=overrides.get('title') or title,
                                      channel=artist, library_album=overrides.get('album') or (album if album != 'Selected recordings' else None) or source.get('album'),
                                      genre=overrides.get('genre') or genre)
        return tracks

    return SimpleNamespace(history_metadata=history_metadata, library_dependencies=library_dependencies, library_dependency_stamp=library_dependency_stamp, library_tracks=library_tracks, project_library_record=project_library_record, refresh_library_item=refresh_library_item)
