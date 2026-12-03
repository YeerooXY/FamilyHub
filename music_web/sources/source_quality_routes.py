"""Register source quality routes and run their scan and replacement workers."""
import queue
import threading

from ..library.catalogue_review import ReviewError
from ..resources import background_request, lower_background_priority, observe
from .source_replacement import SourceCheckError


def register(app, scanner, pending, review, intake, admin, idle, busy, replace, undo, body, report_source,
             enabled, automatic_user):
    from flask import jsonify, request, g

    from . import source_quality as quality

    def visible(key, row):
        return (not row.get('dismissed') and not row.get('replaced_by')
                and (scanner.active_keys is None or key in scanner.active_keys))

    def enqueue(key, row, candidate, user, explicit=None):
        scanner.save(key, dict(row, replacing=True, queued=True, replacement_error=None,
                               explicit=bool(explicit), automatic_skipped=bool(explicit) or row.get('automatic_skipped', False)))
        pending.put((key, row['id'], candidate, user, None, row['sha256'], explicit))

    def enqueue_explicit(key, row, url):
        if not isinstance(url, str) or len(url) > 1024:
            raise ReviewError('Enter a YouTube recording link.')
        try:
            candidate_id = intake.video_id(url.strip())
        except intake.IntakeError:
            raise ReviewError('Enter a YouTube recording link.')
        if candidate_id == row['id']:
            raise ReviewError('Choose a different recording.')
        if replace is None:
            raise ReviewError('Replacement is unavailable on this server.', 409)
        details = dict(title=row['title'], artist=row['artist'])
        candidate = dict(id=candidate_id, url=intake.WATCH + candidate_id, title=row['title'], channel=row['artist'])
        enqueue(key, row, candidate, g.user, details)

    @app.post('/api/catalogue/reports/replace')
    def replace_report():
        if not admin():
            raise ReviewError('Only the admin can review song reports.', 403)
        data = body(2048)
        report_key = data.get('key')
        with review.lock:
            report = review.data['reports'].get(report_key) if isinstance(report_key, str) else None
            if not report or report['resolved']:
                raise ReviewError('Song report not found.', 404)
        identifier = report['id']
        original = report_source(identifier)
        key = identifier + ':' + original['sha256']
        with scanner.lock:
            row = scanner.rows.get(key, original)
            if row.get('replacing') or row.get('replaced_by'):
                raise ReviewError('This recording has a replacement in progress or already applied.', 409)
            enqueue_explicit(key, row, data.get('url'))
        return jsonify(state='replacing'), 202

    def automatic_job():
        if not automatic_user or not idle():
            return None
        with scanner.lock:
            rows = [(key, row) for key, row in scanner.rows.items() if visible(key, row) and not any(
                row.get(flag) for flag in ('replacing', 'automatic_skipped', 'replacement_error'))]
            journal = scanner.replacements()
        for key, row in rows:
            event = journal.get(row['id'], {})
            if (event.get('state') in ('done', 'undoing', 'undone', 'pending')
                    or any(entry['new_id'] == row['id'] and entry['state'] in ('done', 'undoing') for entry in journal.values())
                    or not (row['verdict'] == 'suspect' or row['source_tier'] == 3)):
                continue
            candidate = quality.automatic_match(row, row.get('proposed_replacement'))
            if not candidate or busy(row['id']) or busy(candidate['id']) or not idle():
                continue
            with scanner.lock:
                if scanner.rows.get(key) is not row:
                    continue
                if not review.reserve_automatic('source replacement'):
                    return None
                scanner.save(key, dict(row, replacing=True, queued=True, replacement_error=None))
            details = dict(title=row['title'], artist=row['artist'], duration=row['duration'], damaged=row['verdict'] == 'suspect')
            return (key, row['id'], candidate, automatic_user, details, row['sha256'], None)

    def work():
        background_request.set(True)
        while not scanner.stop.is_set():
            try:
                job = pending.get(timeout=30)
            except queue.Empty:
                job = None
            if job is None:
                try:
                    job = automatic_job()
                except Exception as error:
                    app.logger.warning('Automatic source selection: %s', type(error).__name__)
                    continue
            if job is None:
                continue
            key, identifier, candidate, user, automatic, digest, explicit = job
            try:
                while not idle() or busy(identifier) or busy(candidate['id']):
                    if scanner.stop.wait(30):
                        return
                with scanner.replace_lock:
                    with scanner.lock:
                        scanner.save(key, dict(scanner.rows[key], queued=False))
                    with scanner.replacement_activity.track(candidate['title']), observe(getattr(intake, 'RESOURCES', None), 'source replacement'):
                        replace(user, identifier, candidate, automatic, digest, explicit)
                    with scanner.lock:
                        scanner.save(key, dict(scanner.rows[key], replacing=False, queued=False, replaced_by=candidate['id']))
            except quality.ScanPaused:
                with scanner.lock:
                    scanner.save(key, dict(scanner.rows[key], replacing=not automatic, queued=not automatic))
                if not automatic:
                    pending.put(job)
            except Exception as error:
                app.logger.warning('Source replacement failed: %s', type(error).__name__)
                with scanner.lock:
                    scanner.save(key, dict(scanner.rows[key], replacing=False, queued=False,
                                           automatic_skipped=bool(automatic or explicit), replacement_error=str(error) if isinstance(error, SourceCheckError) else (
                                               'Automatic replacement stopped. Compare the recordings before trying again.' if automatic else
                                               'Replacement failed. Review the saved recording and try again.')))

    if replace is not None:
        threading.Thread(target=work, name='source-replace', daemon=True).start()

    @app.post('/api/catalogue/source-quality/replace-all')
    def source_quality_replace_all():
        if not admin():
            return jsonify(error='Only the admin can review source quality.'), 403
        data = request.get_json(silent=True)
        group = data.get('group') if isinstance(data, dict) else None
        if group not in ('damaged', 'unofficial'):
            return jsonify(error='Choose damaged or unofficial songs.'), 400
        if replace is None:
            return jsonify(error='Replacement is not available on this server.'), 409
        queued = 0
        with scanner.lock:
            for key, row in list(scanner.rows.items()):
                if not visible(key, row) or row.get('replacing') or (row.get('verdict') == 'suspect') != (group == 'damaged'):
                    continue
                candidate = quality.manual_match(row, row.get('proposed_replacement'))
                if candidate:
                    enqueue(key, row, candidate, g.user)
                    queued += 1
        return jsonify(state='replacing', queued=queued), 202

    @app.post('/api/catalogue/source-quality/<identifier>/<action>')
    def source_quality_action(identifier, action):
        if not admin():
            return jsonify(error='Only the admin can review source quality.'), 403
        if action == 'undo':
            if undo is None or not scanner.replace_lock.acquire(blocking=False):
                return jsonify(error='Wait for the active replacement, then try Undo again.'), 409
            try:
                if busy(identifier):
                    return jsonify(error='This recording is being prepared. Try Undo again when it finishes.'), 409
                digest = undo(identifier, scanner.replacements())
                with scanner.lock:
                    key = identifier + ':' + digest
                    if key in scanner.rows:
                        scanner.save(key, dict(scanner.rows[key], replaced_by=None, replacing=False, queued=False,
                                               automatic_skipped=True, replacement_error=None))
                        if scanner.active_keys is not None:
                            scanner.active_keys.add(key)
            except ValueError as error:
                return jsonify(error=str(error)), 409
            except OSError:
                return jsonify(error='The recording could not be restored. Try Undo again.'), 409
            finally:
                scanner.replace_lock.release()
            return jsonify(state='undone')
        if action not in ('replace', 'dismiss'):
            return jsonify(error='Unknown source quality action.'), 404
        data = body(2048) if action == 'replace' else None
        with scanner.lock:
            found = next(((key, row) for key, row in scanner.rows.items() if row['id'] == identifier and visible(key, row)), None)
            if not found:
                return jsonify(error='Song review not found.'), 404
            key, row = found
            if row.get('replacing'):
                return jsonify(error='This song is being replaced.'), 409
            if action == 'dismiss':
                scanner.save(key, dict(row, dismissed=True))
                return jsonify(state='done')
            if 'url' in data:
                enqueue_explicit(key, row, data['url'])
                return jsonify(state='replacing'), 202
            candidate = row.get('proposed_replacement')
            if not isinstance(data, dict) or not candidate or data.get('candidate_id') != candidate['id']:
                return jsonify(error='Choose the proposed official recording.'), 400
            candidate = quality.manual_match(row, candidate)
            if not candidate:
                return jsonify(error='Choose an official recording with a matching title, artist and duration, within 15 seconds of this song.'), 400
            if replace is None:
                return jsonify(error='Replacement is not available on this server.'), 409
            enqueue(key, row, candidate, g.user)
        return jsonify(state='replacing'), 202

    @app.get('/api/catalogue/source-quality')
    def source_quality():
        if not admin():
            return jsonify(error='Only the admin can review source quality.'), 403
        return jsonify(scanner.snapshot())

    def scan():
        lower_background_priority()
        background_request.set(True)
        while not scanner.stop.wait(30):
            deferred = False
            try:
                deferred = scanner.scan_once()
            except Exception as error:
                app.logger.warning('Source quality: %s', type(error).__name__)
            if scanner.stop.wait(90 if deferred else 1800 if idle() else 0):
                return

    if enabled:
        threading.Thread(target=scan, name='source-quality', daemon=True).start()
