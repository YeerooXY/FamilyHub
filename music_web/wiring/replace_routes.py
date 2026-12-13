"""Routes and helpers moved out of create_app. Dependencies arrive in `ctx`, so every body keeps its original names."""
from types import SimpleNamespace
import json, os, re, shutil
from flask import g
from ..library import audio_quality
from ..sources import better_quality
from ..sources import lossless_upgrade
from ..library.review_confidence import normal, presentation_title
from .app_errors import ApiError
from ..logs import swallowed


def register(app, ctx):
    allow, background_idle_now, catalogue_lock, catalogue_review, enqueue_acquisition, job_changed, jobs, lib, library_index_now, library_record_now, listening_stats, listening_versions, lock, meta, new_job, playlist_store, prepare_playlist_recording, resources, saved_source, ws = ctx.allow, ctx.background_idle_now, ctx.catalogue_lock, ctx.catalogue_review, ctx.enqueue_acquisition, ctx.job_changed, ctx.jobs, ctx.lib, ctx.library_index_now, ctx.library_record_now, ctx.listening_stats, ctx.listening_versions, ctx.lock, ctx.meta, ctx.new_job, ctx.playlist_store, ctx.prepare_playlist_recording, ctx.resources, ctx.saved_source, ctx.ws

    def review_recording(identifier):
        if not re.fullmatch(r"(?:[A-Za-z0-9_-]{11}|local-[0-9a-f]{16})",identifier): raise ApiError("Choose a saved song.")
        item=saved_source(identifier)
        if not item:raise ApiError("Save this song on the server before requesting review.",404)
        return library_record_now()(item)[0],item['manifest']['import']['library_sha256']

    def review_rate():
        if not allow('catalogue-review:'+g.user,20,60):raise ApiError("Wait before flagging more songs.",429)

    def replacement_busy(identifier):
        with lock:
            return any(j.get('source_id') == identifier and j['state'] in ('queued', 'running') for j in jobs.values())

    def report_source(identifier):
        saved = saved_source(identifier)
        if not saved:
            raise ApiError("This recording is unavailable.", 404)
        manifest = saved['manifest']
        record = manifest['import']
        return dict(id=identifier, sha256=manifest['audio']['sha256'], title=record['title'],
                    artist=record['artist'], duration=manifest['audio']['duration'], verdict='unknown',
                    source_tier=None, stamp=None)

    def replace_source(user, identifier, candidate, automatic, expected_digest, explicit):
        from ..sources.source_quality import analyze, automatic_match, manual_match, replace_saved, ScanPaused, SourceCheckError
        if not background_idle_now()():
            raise ScanPaused()
        old = saved_source(identifier)
        if not old or old['manifest']['audio']['sha256'] != expected_digest or app.intake.video_id(candidate['url']) != candidate['id']:
            raise SourceCheckError('The recording changed. Refresh song review and compare the recordings.')
        old_record = old['manifest']['import']
        if automatic:
            old_digest = old_record['library_sha256']
            if listening_versions.versions.get(identifier, {}).get('source_sha256') == old_digest:
                raise SourceCheckError('This recording has a custom listening edition. Compare the recordings before replacing it.')
            artist, title = automatic['artist'], normal(automatic['title'])
            old_metadata = catalogue_review.overrides(identifier, old_digest)
            old_source = old['manifest']['source']
            old_titles = (old_source.get('title'), old_source.get('track_title'), old_metadata.get('title', old_record['title']))
            if (any(normal(presentation_title(value, artist)) != title for value in old_titles if value)
                    or normal(old_metadata.get('artist', artist)) != normal(artist)):
                raise SourceCheckError('The original title or artist identifies a different edition. Compare the recordings.')
        scanner = app.extensions['music'].source_quality
        with scanner.lock:
            expected = dict(scanner.rows.get(identifier + ':' + expected_digest, {}))
        def progress(*args, **kwargs): pass
        progress.source_replacement = True
        prepare_playlist_recording(user, dict(source_id=candidate['id'], match=candidate), progress)
        resources.wait_background()
        new = saved_source(candidate['id'])
        if not new:
            raise SourceCheckError('The suggested recording could not be prepared.')
        _, manifest, audio = app.intake.load_item(new['item'])
        candidate_source = dict(manifest['source'], duration=manifest['audio']['duration'])
        if explicit:
            candidate = {**candidate, 'title': manifest['import']['title'],
                         'channel': candidate_source.get('channel') or manifest['import']['artist'],
                         'duration': candidate_source['duration']}
            identity = True
        elif automatic:
            new_digest = manifest['import']['library_sha256']
            if listening_versions.versions.get(candidate['id'], {}).get('source_sha256') == new_digest:
                raise SourceCheckError('The suggested recording has a custom listening edition. Compare the recordings before replacing it.')
            identity = automatic_match(dict(automatic, id=identifier), candidate_source)
        else:
            candidate_source.setdefault('title', manifest['import']['title'])
            candidate_source.setdefault('channel', candidate['channel'])
            identity = expected and manual_match(expected, candidate_source)
        if not identity:
            raise SourceCheckError('The prepared recording did not pass the artist, title and duration checks.')
        quality = analyze(audio, manifest['audio']['duration'], background_idle_now(), governor=resources)['verdict']
        if quality == 'suspect' or automatic and quality != 'clean':
            raise SourceCheckError('The suggested recording did not pass the audio quality check.')
        with app.app_context():
            g.user = user
            with scanner.scan_lock, catalogue_lock, catalogue_review.lock, listening_stats.lock:
                if not background_idle_now()():
                    raise ScanPaused()
                if automatic and catalogue_review.overrides(identifier, old_digest) != old_metadata:
                    raise SourceCheckError('Song details changed during verification. Compare the recordings before replacing it.')
                replace_saved(ws, lib, identifier, candidate, saved_source, playlist_store,
                              catalogue_review, listening_stats, app.intake,
                              length=lambda saved: library_record_now()(saved)[0]['duration'], automatic=automatic,
                              expected_digest=expected_digest, verified_digest=manifest['audio']['sha256'], explicit=explicit)
                if library_index_now() is not None:
                    library_index_now().update({identifier: (), candidate['id']: (os.path.basename(new['item']),)})

    def undo_source(identifier, records):
        from ..sources.source_quality import undo_saved
        with app.extensions['music'].source_quality.scan_lock, catalogue_lock, catalogue_review.lock:
            if replacement_busy(identifier) or records.get(identifier, {}).get('state') == 'done' and saved_source(identifier):
                raise ValueError('The original recording already exists or is being prepared.')
            digest = undo_saved(ws, lib, identifier, records, playlist_store, catalogue_review)
            if library_index_now() is not None:
                entry = records[identifier]
                library_index_now().update({identifier: (os.path.basename(entry['item']),), entry['new_id']: ()})
            return digest

    def stage_local(owner, path, fallback=None):
        return better_quality.stage_local(
            owner,
            path,
            workspace=ws,
            intake=app.intake,
            meta=meta,
            new_job=new_job,
            enqueue=enqueue_acquisition,
            changed=job_changed,
            lock=lock,
            fallback=fallback,
        )

    def replace_with_local(old_id, new_id, expected_digest, user):
        from ..sources.source_quality import replace_saved, ScanPaused, SourceCheckError
        if not background_idle_now()():
            raise ScanPaused()
        old, new = saved_source(old_id), saved_source(new_id)
        if not old or not new or old["manifest"]["audio"]["sha256"] != expected_digest:
            raise SourceCheckError("The song changed. Refresh the upgrade list.")
        record, digest = old["manifest"]["import"], old["manifest"]["import"]["library_sha256"]
        if listening_versions.versions.get(old_id, {}).get("source_sha256") == digest:
            raise SourceCheckError("This song has a custom listening edition. Replace it by hand.")
        candidate = dict(id=new_id, title=record["title"], channel=record["artist"],
                         duration=new["manifest"]["audio"]["duration"], source="library")
        scanner = app.extensions["music"].source_quality
        with app.app_context():
            g.user = user
            with scanner.scan_lock, catalogue_lock, catalogue_review.lock, listening_stats.lock:
                if not background_idle_now()():
                    raise ScanPaused()
                replace_saved(ws, lib, old_id, candidate, saved_source, playlist_store, catalogue_review, listening_stats,
                              app.intake, length=lambda saved: library_record_now()(saved)[0]["duration"],
                              automatic=dict(artist=record["artist"], title=record["title"],
                                             lossless=audio_quality.quality(new["manifest"])["lossless"]),
                              expected_digest=expected_digest, verified_digest=new["manifest"]["audio"]["sha256"],
                              tolerance=lossless_upgrade.DURATION_TOLERANCE)
                if library_index_now() is not None:
                    library_index_now().update({old_id: (), new_id: (os.path.basename(new["item"]),)})

    def purge_replaced(old_id):
        """No stale copies: remove the archived recording and mark the journal entry so undo is not offered."""
        archive = os.path.join(ws, ".replaced", old_id)
        shutil.rmtree(archive, ignore_errors=True)
        journal = playlist_store.replacement_journal
        with catalogue_lock:
            try:
                records = json.loads(journal.read_text(encoding="utf-8"))
            except (OSError, ValueError) as error:
                swallowed(__name__, "purge_replaced", error)
                return
            if old_id in records:
                records[old_id]["purged"] = True
                temporary = str(journal) + ".tmp"
                with open(temporary, "w", encoding="utf-8") as file:
                    json.dump(records, file)
                os.replace(temporary, journal)

    return SimpleNamespace(purge_replaced=purge_replaced, replace_source=replace_source, replace_with_local=replace_with_local, replacement_busy=replacement_busy, report_source=report_source, review_rate=review_rate, review_recording=review_recording, stage_local=stage_local, undo_source=undo_source)
