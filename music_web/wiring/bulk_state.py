"""Routes and helpers moved out of create_app. Dependencies arrive in `ctx`, so every body keeps its original names."""
from types import SimpleNamespace
import json, os, threading, time
from contextlib import suppress
from datetime import datetime
from pathlib import Path
from ..state import state_path
from ..logs import swallowed


def register(app, ctx):
    cfg, jobs, lock, log, ws = ctx.cfg, ctx.jobs, ctx.lock, ctx.log, ctx.ws

    bulk_path = state_path(cfg, ".library-additions.json")

    bulk_file_lock = threading.Lock()

    bulk_revision = bulk_saved_revision = 0

    def save_bulk_queue():
        nonlocal bulk_revision, bulk_saved_revision
        with lock:
            rows = [{key: j[key] for key in ("id", "owner", "source_id", "meta", "created", "retry_at", "retries", "addition_playlists") if key in j}
                    for j in jobs.values() if j.get("library_addition") and j["state"] in ("queued", "running")
                    and not j["cancel"].is_set()]
            bulk_revision += 1
            revision = bulk_revision
        with bulk_file_lock:
            if revision <= bulk_saved_revision:
                return True
            temporary = bulk_path.with_suffix(".json.tmp")
            try:
                with open(temporary, "w", encoding="utf-8") as stream:
                    json.dump(rows, stream)
                os.replace(temporary, bulk_path)
                bulk_saved_revision = revision
            except OSError:
                log.warning("Could not write the library addition queue")
                with suppress(OSError):
                    os.unlink(temporary)
                return False
            return True

    addition_state = {'counts': {}, 'checked': None}

    addition_lock = threading.Lock()

    def music_manifests(root, ids=None):
        for path in root.iterdir():
            name = path.name
            if (app.intake.ID_RE.fullmatch(name) and not name.startswith('edit-')
                    and (ids is None or (name[3:14] if name.startswith('yt-') else name) in ids)):
                try:
                    yield app.intake.read_manifest(str(path))[1]
                except (OSError, ValueError, app.intake.IntakeError) as error:
                    swallowed(__name__, "music_manifests", error)
                    continue

    def songs_added(year):
        with addition_lock:
            if addition_state['checked'] is None or time.monotonic() - addition_state['checked'] >= 3600:
                counts = {}
                root = Path(ws)
                replaced = root / '.replaced'
                archives = [path for path in replaced.iterdir() if path.is_dir()] if replaced.is_dir() else []
                for directory in [root, *archives]:
                    for manifest in music_manifests(directory):
                        record = manifest.get('import') or {}
                        owner, added_at = record.get('added_by'), record.get('added_at')
                        if isinstance(owner, str) and isinstance(added_at, str):
                            try:
                                when = datetime.fromisoformat(added_at)
                            except ValueError:
                                continue
                            owners = counts.setdefault(when.year, {})
                            owners[owner] = owners.get(owner, 0) + 1
                addition_state.update(counts=counts, checked=time.monotonic())
            return addition_state['counts'].get(year, {})

    return SimpleNamespace(addition_lock=addition_lock, addition_state=addition_state, bulk_path=bulk_path, music_manifests=music_manifests, save_bulk_queue=save_bulk_queue, songs_added=songs_added)
