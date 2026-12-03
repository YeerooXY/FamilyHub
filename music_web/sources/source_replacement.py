"""Archive and restore recordings with the source replacement journal."""
import copy
import json
import os
from pathlib import Path
import shutil
import time

from ..playlist.playlists import repoint_recording
from ..library.review_confidence import MATCH_DURATION_SECONDS, close_duration
from ..state import state_path


class SourceCheckError(ValueError):
    pass


def write_json(path, value):
    temporary = path.with_suffix('.tmp')
    temporary.write_text(json.dumps(value, ensure_ascii=False), encoding='utf-8')
    temporary.replace(path)


def replace_saved(workspace, library, old_id, candidate, saved_source, playlists, review, stats, intake, length=None,
                  automatic=None, expected_digest=None, verified_digest=None, explicit=None, tolerance=MATCH_DURATION_SECONDS):
    """Archive originals and retain metadata snapshots for manual undo and crash recovery."""
    workspace, library = Path(workspace), Path(library)
    old, new = saved_source(old_id), saved_source(candidate['id'])
    if not old or not new:
        raise SourceCheckError('Both recordings must be saved before replacement.')
    if expected_digest is not None and old['manifest']['audio']['sha256'] != expected_digest:
        raise SourceCheckError('The original recording changed before replacement.')
    if verified_digest is not None and new['manifest']['audio']['sha256'] != verified_digest:
        raise SourceCheckError('The replacement recording changed after verification.')
    old_record, new_record = old['manifest']['import'], new['manifest']['import']
    # Compare the lengths people hear: uploads often carry extra silence that is trimmed away.
    measure = length or (lambda saved: saved['manifest']['audio']['duration'])
    if explicit is None and not close_duration(measure(old), measure(new), tolerance):
        raise SourceCheckError(f'After trimming silence, the recordings differ by more than {tolerance} seconds.')
    item = Path(old['item'])
    target = library.joinpath(*old_record['path'].split('/'))
    new_target = library.joinpath(*new_record['path'].split('/'))
    if (item.parent.resolve() != workspace.resolve() or not intake.inside(str(target), str(library))
            or not intake.inside(str(new_target), str(library))
            or target.resolve() == new_target.resolve()):
        raise SourceCheckError('The original recording cannot be safely archived.')
    archive = workspace / '.replaced' / old_id
    journal = playlists.replacement_journal
    records = json.loads(journal.read_text(encoding='utf-8')) if journal.exists() else {}
    if records.get(candidate['id'], {}).get('state') in ('done', 'pending', 'undoing') or any(
            event['new_id'] == old_id and event['state'] in ('done', 'undoing') for event in records.values()):
        raise SourceCheckError('Undo the earlier source replacement before replacing this recording.')
    if archive.exists() and records.get(old_id, {}).get('state') not in ('rolled_back', 'undone'):
        raise SourceCheckError('A previous replacement archive needs review before retrying.')
    moves = ((target, archive / 'library' / target.name), (item, archive / item.name))
    if any(os.path.lexists(destination) for _, destination in moves):
        raise SourceCheckError('The replacement archive already contains files for this recording.')
    archive.mkdir(parents=True, exist_ok=True)
    entry = dict(new_id=candidate['id'], match=dict(candidate), state='pending', item=str(item), library_file=str(target),
                 old_sha256=old['manifest']['audio']['sha256'], backups=[])
    if automatic:
        entry['automatic'] = {**automatic, 'fixed_at': int(time.time())}
    if explicit:
        entry['explicit'] = {**explicit, 'fixed_at': int(time.time())}
    new_digest = new_record['library_sha256']
    previous_entry = review.data['overrides'].get(candidate['id'], {})
    if previous_entry.get('sha256') != new_digest:
        previous_entry = {}
    previous_values = previous_entry.get('values', {})
    transferred = {key: value for key, value in review.overrides(old_id, old_record['library_sha256']).items()
                   if not explicit and key not in previous_values and (new_record.get('automatic_title') is not False or key not in new_record)}
    if automatic and transferred:
        entry['transferred_metadata'] = dict(sha256=new_digest, values=transferred)
    records[old_id] = entry

    def backup(path):
        if path.exists():
            destination = archive / ('metadata-' + str(len(entry['backups'])) + '.json')
            shutil.copy2(path, destination)
            entry['backups'].append(dict(path=str(path), backup=str(destination)))

    changes = []
    for path in playlists.root.glob('*/*.json'):
        data = json.loads(path.read_text(encoding='utf-8'))
        changed = False
        for row in data['tracks']:
            if row.get('source_id') == old_id or (row.get('match') or {}).get('id') == old_id:
                repoint_recording(row, old_id, entry)
                changed = True
        if changed:
            data['revision'] = data.get('revision', 0) + 1
            backup(path)
            changes.append((path, data))
    review.flush()
    backup(review.path)
    lyrics = state_path(playlists.root.parent, '.lyrics') / (old_id + '.json')
    new_lyrics = lyrics.with_name(candidate['id'] + '.json')
    backup(new_lyrics)
    entry['lyrics_created'] = str(new_lyrics) if not explicit and lyrics.exists() and not new_lyrics.exists() else None
    write_json(journal, records)
    old_review, old_devices = copy.deepcopy(review.data), copy.deepcopy(stats.devices)
    moved = []
    try:
        if transferred:
            review.data['overrides'][candidate['id']] = dict(previous_entry, sha256=new_digest,
                                                            values={**previous_values, **transferred})
            review.dirty = True
            review.flush()
        for device in stats.devices.values():
            track = device.get('track')
            if isinstance(track, dict) and track.get('id') == old_id:
                track.update(id=candidate['id'])
        # Statistics contain aggregate counters, so their persisted totals need no conversion.
        for path, data in changes:
            write_json(path, data)
        if entry['lyrics_created']:
            shutil.copy2(lyrics, new_lyrics)
        for source, destination in moves:
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(source), str(destination))
            moved.append((source, destination))
        entry['state'] = 'done'
        write_json(journal, records)
    except Exception:
        for source, destination in reversed(moved):
            shutil.move(str(destination), str(source))
        for row in entry['backups']:
            shutil.copy2(row['backup'], row['path'])
        if entry['lyrics_created']:
            Path(entry['lyrics_created']).unlink(missing_ok=True)
        review.data, stats.devices = old_review, old_devices
        review.dirty = True
        review.flush()
        entry['state'] = 'rolled_back'
        write_json(journal, records)
        raise


def undo_saved(workspace, library, old_id, records, playlists, review):
    """Resume a restore from its journal, changing only entries still using this replacement."""
    entry = records.get(old_id, {})
    if not (entry.get('automatic') or entry.get('explicit')) or entry.get('state') not in ('done', 'undoing', 'undone'):
        raise ValueError('This replacement is unavailable. Refresh the review in Server work.')
    if entry['state'] == 'undone':
        return entry['old_sha256']
    root = Path(workspace)
    archive = root / '.replaced' / old_id
    item, library_file = Path(entry['item']), Path(entry['library_file'])
    if item.resolve().parent != root.resolve() or not library_file.resolve().is_relative_to(Path(library).resolve()):
        raise ValueError('The original recording cannot be restored outside the library and workspace.')
    moves = ((archive / 'library' / library_file.name, library_file), (archive / item.name, item))
    for source, destination in moves:
        if os.path.lexists(source) == os.path.lexists(destination) or entry['state'] == 'done' and not source.exists():
            raise ValueError('The original file cannot be restored safely. Check the replacement archive.')
    entry['state'] = 'undoing'
    journal = playlists.replacement_journal
    write_json(journal, records)
    for source, destination in moves:
        if source.exists():
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(source), str(destination))
    for path in playlists.root.glob('*/*.json'):
        data = json.loads(path.read_text(encoding='utf-8'))
        changed = False
        for track in data['tracks']:
            origins = track.get('replacement_origins', {})
            if old_id not in origins:
                continue
            origin = origins.pop(old_id)
            if (track.get('source_id') or (track.get('match') or {}).get('id')) == entry['new_id']:
                for field in ('source_id', 'match', 'state', 'job_id'):
                    track.pop(field, None)
                track.update(origin)
            if not origins:
                track.pop('replacement_origins', None)
            changed = True
        if changed:
            data['revision'] = data.get('revision', 0) + 1
            write_json(path, data)
    transferred = entry.get('transferred_metadata')
    if transferred:
        saved = review.data['overrides'].get(entry['new_id'], {})
        if saved.get('sha256') == transferred['sha256']:
            remaining = {key: value for key, value in saved['values'].items()
                         if key in saved.get('manual', ()) or transferred['values'].get(key) != value}
            if remaining != saved['values']:
                review.data['overrides'][entry['new_id']] = dict(saved, values=remaining)
                review.dirty = True
                review.flush()
    entry['state'] = 'undone'
    write_json(journal, records)
    return entry['old_sha256']
